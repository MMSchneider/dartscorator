# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Exercise the actual trainer HTTPS protocol on loopback with synthetic detector images."""

import io
import zipfile
import json
from pathlib import Path
import secrets
import shutil
import ssl
import tempfile
import threading
import unittest
from unittest.mock import patch

import cv2
import numpy as np

from src.remote import BASE, Delivery, Trainer, digest, encode, pair
from src.trainer_kit import trainer_kit
from src.training_jobs import TrainingJobs
from src.vision import Vision
from training.export_d2 import match_tips
from training.trainer import Queue, Server, certificate, validate


class TipTest(unittest.TestCase):
    """Keep misses and extra tips separate even in tightly grouped throws."""

    def test_assignment(self):
        """One detected tip cannot explain two annotations."""
        self.assertEqual(match_tips([[.4, .4]], [], 480), [])
        self.assertEqual(match_tips([[.4, .4]], [[.4, .4], [.41, .4]], 480), [0])
        self.assertEqual(len(match_tips([[.4, .4], [.42, .4]], [[.43, .4], [.41, .4]], 480)), 2)


@unittest.skipUnless(shutil.which("openssl"), "Local TLS test requires the OpenSSL command")
class RemoteTest(unittest.TestCase):
    """Use a fresh private trainer state directory and scoring database for each connection."""

    def setUp(self):
        """Start the authenticated service without importing TensorFlow or opening a camera."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.host = self.root / "host"
        self.host.mkdir()
        self.pin = certificate(self.root)
        self.queue = Queue(self.root, self.root / "pack")
        self.queue.ready = True
        server = Server(("127.0.0.1", 0), self.queue)
        self.port = server.server_port
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, kwargs=dict(poll_interval=.02), daemon=True).start()
        self.addCleanup(server.shutdown)
        self.secret = secrets.token_hex(32)
        (self.root / "pair").write_text(self.secret)
        pair(self.host, "127.0.0.1", self.pin + ":" + self.secret, self.port)
        self.delivery = Delivery(self.host)
        self.vision = Vision(self.host / "vision.sqlite3", None, None, BASE)
        self.addCleanup(self.vision.db.close)
        self.db = self.vision.db
        for n in range(3):
            meta = dict(modelVersion=BASE, gameId="private", split="training" if n < 2 else "held-out",
                        xy=[[.2, .2], [.8, .8], [.8, .2], [.2, .8]], geometry=dict(crop="full camera frame"))
            image = cv2.imencode(".jpg", np.full((32, 32, 3), n * 100, np.uint8))[1].tobytes()
            self.db.execute("INSERT INTO samples VALUES(?,?,?)", (str(n), json.dumps(meta), image))
        self.db.commit()

    def test_computers(self):
        """Legacy pairings survive upgrades and consent never follows a destination switch."""
        path = self.host / "trainer.json"
        legacy = json.loads(path.read_bytes())["computers"][self.pin]
        del legacy["name"]
        path.write_bytes(encode(legacy))
        args = (self.host / "vision.sqlite3", self.vision, self.root, None,
                self.root / "base.onnx", self.root / "config.yaml", .25, 2, .1)
        jobs = TrainingJobs(*args)
        jobs.enable(True)
        second = dict(legacy, token="b"*64, pin="a"*64, name="Office")
        with patch("src.training_jobs.redeem", return_value=second):
            jobs.configure_computer(dict(action="pair"))
        self.assertFalse(jobs.status()["enabled"])
        self.assertNotIn(second["token"], json.dumps(jobs.status()))
        jobs.enable(True)
        jobs.configure_computer(dict(action="rename", id=second["pin"], name="Home"))
        jobs = TrainingJobs(*args)
        self.assertTrue(jobs.status()["enabled"])
        self.assertIn("Home", [item["name"] for item in jobs.status()["computers"]])
        jobs.configure_computer(dict(action="select", id=self.pin))
        self.assertFalse(jobs.status()["enabled"])
        jobs.configure_computer(dict(action="forget", id=self.pin))
        self.assertEqual(jobs.status()["selectedComputer"], "local")
        self.assertNotIn(legacy["token"], path.read_text())
        with self.assertRaises(ValueError):
            jobs.configure_computer(dict(action="select", id=self.pin))

    def test_setup_archive(self):
        """Private packs, pairing state and training photos must stay outside the kit."""
        with zipfile.ZipFile(io.BytesIO(trainer_kit(Path(__file__).resolve().parents[1]))) as kit:
            self.assertTrue(kit.getinfo("Vision3-Trainer/Start Trainer - Mac.command").external_attr >> 16 & 0o100)
            self.assertFalse(any(name.endswith((".zip", ".jpg", ".pkl", ".json")) for name in kit.namelist()))

    def test_pairing(self):
        """A pairing secret works once. An unexpected server certificate prevents all uploads."""
        self.assertTrue(self.delivery.check())
        with self.assertRaises(PermissionError):
            pair(self.host, "127.0.0.1", self.pin + ":" + self.secret, self.port)
        with self.assertRaises(ssl.SSLError):
            Trainer("127.0.0.1", "0" * 64, "test", self.port).request("GET", "health")
        (self.root / "credential").unlink()
        with self.assertRaises(PermissionError):
            self.delivery.check()

    def test_transfer(self):
        """Resume after one upload and queue exactly once without game metadata or held-out files."""
        pauses = iter([False, True])
        self.delivery.advance(self.db, lambda: next(pauses), .25, .1, 2)
        job = self.delivery.job
        folder = self.root / ("job-" + job["id"])
        self.assertEqual(len(list(folder.glob("*.jpg"))), 1)
        self.assertNotIn("private", (folder / "input.json").read_text())
        restarted = Delivery(self.host)
        restarted.advance(self.db, lambda: False, .25, .1, 2)
        self.assertEqual(len(list(folder.glob("*.jpg"))), 2)
        self.assertEqual((folder / "phase").read_text(), "Queued")
        (folder / "phase").write_text("Running")
        Queue(self.root, self.queue.pack)
        self.assertEqual((folder / "phase").read_text(), "Queued")
        with patch("training.trainer.subprocess.run") as runner:
            checkpoint = self.queue.pack / "runs/deepdarts_d2/best.weights.h5"
            checkpoint.parent.mkdir(parents=True)
            checkpoint.write_bytes(b"fixture")
            self.queue.train(folder)
            runner.assert_called_once()
        manifest = json.loads((folder / "manifest.json").read_bytes())
        self.assertEqual(len(manifest["samples"]), 2)
        self.assertEqual(manifest["epochs"], 4)
        (folder / "phase").write_text("Complete")
        (folder / "progress.json").write_text('{"phase":"Rejected"}')
        restarted.advance(self.db, lambda: False, .25, .1, 2)
        self.assertTrue(Delivery(self.host).job["done"])
        self.assertEqual(restarted.status, "Rejected")

    def test_opt_in_and_correction(self):
        """Local scheduling consent cannot enable uploads. Cancel stale queued evidence."""
        self.db.execute("INSERT INTO settings VALUES ('retraining','true')")
        jobs = TrainingJobs(self.host / "vision.sqlite3", self.vision, self.root, None,
                            self.root / "base.onnx", self.root / "config.yaml", .25, 2, .1)
        self.assertFalse(jobs.status()["enabled"])
        jobs.enable(True)
        self.assertTrue(jobs.status()["enabled"])
        self.delivery.advance(self.db, lambda: True, .25, .1, 2)
        self.db.execute("DELETE FROM samples WHERE id='0'")
        self.delivery.advance(self.db, lambda: False, .25, .1, 2)
        self.assertFalse(list(self.root.glob("job-*")))

    def test_x01_opt_in(self):
        """Check consent, trainer payload and candidate invalidation through actual loopback TLS."""
        import sqlite3
        from src.visits import initialize
        archive = sqlite3.connect(self.host / "gameplay.sqlite3")
        self.addCleanup(archive.close)
        initialize(archive)
        photo = cv2.imencode(".jpg", np.full((32, 32, 3), 77, np.uint8))[1].tobytes()
        sha = digest(photo)
        example = dict(image=sha, field="20", xy=[[.4, .4]] * 5, geometry=dict(crop="full camera frame"))
        archive.execute("INSERT INTO images VALUES (?,?)", (sha, photo))
        archive.execute("""INSERT INTO visits(id,kind,reason,split,metadata,labels)
                           VALUES('private-visit','manual','','train',?,?)""",
                        (json.dumps(dict(model=BASE, detectorExample=example)), '["20","1","5"]'))
        archive.commit()
        jobs = TrainingJobs(self.host / "vision.sqlite3", self.vision, self.root, None,
                            self.root / "base.onnx", self.root / "config.yaml", .25, 3, .1)
        self.assertEqual(jobs.status()["tipCount"], 0)
        jobs.enable(True, "x01:" + self.delivery.setting)
        self.assertEqual(jobs.status()["tipCount"], 1)
        self.delivery.advance(self.db, lambda: False, .25, .1, 3)
        folder = self.root / ("job-" + self.delivery.job["id"])
        self.assertEqual((folder / (sha + ".jpg")).read_bytes(), photo)
        self.assertNotIn("private-visit", (folder / "input.json").read_text())
        self.db.execute("INSERT INTO training_jobs VALUES(1,'Approved',?,1,1,3,'')", (BASE,))
        self.db.execute("INSERT INTO training_job_tips VALUES(1,?,?)",
                        (self.delivery.setting, json.dumps(self.delivery.job["tips"])))
        self.db.commit()
        self.assertEqual(jobs.status()["approved"], 1)
        archive.execute("UPDATE visits SET labels='[\"1\",\"1\",\"5\"]'")
        archive.commit()
        self.assertIsNone(jobs.status()["approved"])
        self.assertEqual(jobs.status()["tipCount"], 0)

    def test_confirmed_throw(self):
        """Transfer only the labelled after-image, excluding names, game IDs and stale labels."""
        before, after = [r[0] for r in self.db.execute("SELECT image FROM samples ORDER BY id LIMIT 2")]
        self.db.execute("DELETE FROM samples")
        meta = dict(modelVersion=BASE, gameId="secret", split="training", xy=[[.5, .5]] * 5,
                    geometry=dict(crop=[.5, .5, .8], cameraId="private"))
        self.db.execute("INSERT INTO throws VALUES(1,?,?,?)", (json.dumps(meta), before, after))
        self.db.execute("INSERT INTO confirmed_labels VALUES(1,'secret','turn',?)", (json.dumps(meta),))
        manifest, sources = Delivery.snapshot(self.db, .25, .1)
        self.assertEqual(list(sources), [digest(after)])
        self.assertEqual(manifest["samples"][0]["xy"], meta["xy"])
        self.assertNotIn(b"secret", encode(manifest))
        self.assertNotIn(b"private", encode(manifest))
        self.db.execute("DELETE FROM confirmed_labels")
        self.assertIsNone(Delivery.image(self.db, *sources[digest(after)]))

    def test_candidate_delivery(self):
        """Refuse rejected and corrupted exports, then stage a verified candidate once."""
        self.delivery.advance(self.db, lambda: False, .25, .1, 2)
        job = self.delivery.job
        folder = self.root / ("job-" + job["id"])
        (folder / "phase").write_text("Complete")
        (folder / "progress.json").write_text('{"phase":"Rejected"}')
        with self.assertRaises(PermissionError):
            self.delivery.client.request("GET", "jobs/" + job["id"] + "/artifacts/candidate.onnx")
        totals = dict(wrong=0, extra=0, missed=0)
        report = dict(phase="Approved", onnx=dict(sha256=digest(b"model")), weightsSha256=digest(b"weights"),
                      evaluation=dict(emptyFrames=10, activeRawPhantoms=3, candidateRawPhantoms=1,
                                      acceptedPhantoms=[0, 0], d2=dict(passed=True),
                                      realThrows=dict(throws=8, active=totals, candidate=totals)))
        (folder / "progress.json").write_bytes(encode(report))
        (folder / "candidate.onnx").write_bytes(b"corrupt")
        (folder / "candidate.weights.h5").write_bytes(b"weights")
        jobs = TrainingJobs(self.host / "vision.sqlite3", self.vision, self.root, None,
                            self.root / "base.onnx", self.root / "config.yaml", .25, 2, .1)
        with self.assertRaises(ValueError):
            jobs.stage_remote(self.db, self.delivery, report)
        self.assertIsNone(jobs.status()["approved"])
        (folder / "candidate.onnx").write_bytes(b"model")
        with patch.object(jobs, "load_model") as load:
            self.delivery.advance(self.db, lambda: False, .25, .1, 2, jobs.stage_remote)
            self.assertEqual(jobs.status()["approved"], 1)
            self.assertEqual(self.vision.model, BASE)
            jobs.switch("activate", boundary=True)
            self.assertTrue(load.call_args.args[0]["runtime"].endswith("candidate.onnx"))
            jobs.switch("rollback")
            self.assertEqual(self.vision.model, BASE)

    def test_bad_image(self):
        """Reject a wrong JPEG hash and out-of-bounds labels."""
        manifest, _ = Delivery.snapshot(self.db, .25, .1)
        raw = encode(manifest)
        path = "jobs/" + digest(raw)
        client = self.delivery.client
        sha = client.request("PUT", path, raw)["missing"][0]
        with self.assertRaises(ValueError):
            client.request("PUT", path + "/" + sha, b"wrong")
        manifest["samples"][0]["xy"][0][0] = 2
        with self.assertRaises(ValueError):
            validate(manifest)
