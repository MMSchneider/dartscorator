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

"""Synthetic full-board visits and deterministic training fixtures. No camera or network required."""

import hashlib
import json
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import cv2
import numpy as np

from src import score_head as head
from src.learning import Learning, examples
from src.visits import Archive, initialize, proposed_tip, revisit_sequence, tip_view, validate_event


class LearningTest(unittest.TestCase):
    """Keep the original JPEG, labels and model lineage inspectable across restarts."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "gameplay.sqlite3"
        self.vision = SimpleNamespace(
            model="base", enabled=True, camera=1, mode="auto", ready=True, region=None, reference=None, state=""
        )
        self.worker = Learning(self.path, self.vision)
        self.db = self.worker.connect()
        self.archive = Archive(self.db, self.worker.options)
        self.event = dict(game="g", turn="1-1-1-0", player="p", action="open")
        self.base = np.random.default_rng(42).integers(50, 205, (512, 512, 3), dtype=np.uint8)
        self.now = 100.0

    def tearDown(self):
        self.worker.close()
        self.db.close()
        self.temp.cleanup()

    def camera(self, count, displacement=0, confidence=0.9, *, detected=None, frames=4):
        """Draw count physical darts and vary the number detected independently on each frame."""
        frame = self.base.copy()
        darts = []
        for i in range(count):
            x = 130 + i * 110
            cv2.line(frame, (x, 250), (x + 50, 190), (255, 255, 255), 12)
            darts.append(dict(x=x / 512, y=250 / 512, confidence=confidence, label="20"))
        result = dict(
            board=dict(
                anchors=[[x + displacement, y] for x, y in ((0.5, 0.1), (0.5, 0.9), (0.1, 0.5), (0.9, 0.5))]
            ),
            darts=darts,
            _maps=np.zeros(450),
        )
        jpeg = cv2.imencode(".jpg", frame)[1].tobytes()
        for index in range(frames):
            if detected is not None:
                result["darts"] = darts[:detected[index]]
            self.now += 0.25
            self.archive.frame(jpeg, result, self.now, dict(camera="0", model="base", verifiedEmpty=False))
        return jpeg

    def send(self, action, values=None):
        """Submit one valid scoring transition at the synthetic camera time."""
        event = dict(self.event, action=action)
        if values is not None:
            event["scores"] = values
        self.archive.event(validate_event(event), self.now)

    def test_feedback_commits_and_timeout(self):
        """Show accepted manual images only after commit, scoped to this game, including undo."""
        self.worker.archive = self.archive
        self.worker.last_game = time.monotonic()
        self.send("open")
        self.camera(0)
        self.camera(0)
        self.send("confirm", [1, 2, 3])
        self.assertTrue(self.worker.feedback("g")["pending"])
        self.archive.expire(self.now + 3)
        self.db.commit()
        skipped = self.worker.feedback("g")
        self.assertFalse(skipped["outcome"]["saved"])
        self.assertEqual(skipped["outcome"]["reason"], "Board clear")
        self.assertEqual(self.db.execute("SELECT count(*) FROM images").fetchone()[0], 0)
        self.event["turn"] = "2"
        self.send("open")
        self.camera(3)
        self.send("confirm", [1, 2, 3])
        self.assertEqual(self.worker.feedback("g")["count"], 0)
        self.camera(0)
        self.db.commit()
        saved = self.worker.feedback("g")
        self.assertTrue(saved["outcome"]["saved"])
        self.assertEqual(saved["count"], 1)
        self.assertIsNone(self.worker.feedback("other")["outcome"])
        self.send("cancel")
        self.db.commit()
        self.assertEqual(self.worker.feedback("g")["count"], 0)
        self.assertFalse(self.worker.feedback("g")["outcome"]["saved"])
        self.send("confirm", [3, 4, 5])
        self.db.commit()
        self.assertTrue(self.worker.feedback("g")["outcome"]["saved"])

    def test_individual_throws(self):
        """Keep consecutive stable images even with missed tips and delayed confirmation."""
        self.worker.configure({"sequence": True})
        self.archive.options = self.worker.options
        self.send("open")
        frames = [self.camera(n, detected=[0] * 4) for n in range(4)]
        self.camera(0)
        self.send("confirm", [20, 20, "D25"])
        self.db.commit()
        item = next(i for i in self.worker.gallery(0, "all")["items"] if len(i["labels"]) == 3)
        self.assertEqual(item["sequence"], [False] * 3)
        for index, raw in enumerate(frames):
            self.assertEqual(self.worker.photo(item["id"], False, step=index), raw)
        with self.assertRaises(ValueError):
            self.worker.photo(item["id"], False, step=4)
        self.worker.review_image(item["id"], item["revision"], "delete")
        self.assertEqual(self.db.execute("SELECT jpeg FROM images").fetchall(), [(frames[0],)])

    def test_shaft_localization(self):
        """Locate either direction without scores and invert zoom or perspective for storage."""
        mask = np.zeros((256, 256), np.uint8)
        cv2.rectangle(mask, (80, 95), (95, 109), 1, -1)
        cv2.line(mask, (95, 102), (135, 102), 1, 3)
        anchors = [[.5, .1], [.5, .9], [.1, .5], [.9, .5]]
        for crop in ([.5, .5, .6, .6], dict(matrix=[[1, 0, .1], [0, 1, 0], [.1, 0, 1]])):
            meta = dict(anchors=anchors, crop=crop, dimensions=[1280, 720])
            for rotation in range(4):
                tip = proposed_tip(np.rot90(mask, rotation).copy(), dict(metadata=meta, tips=[]))
                self.assertEqual(tip["source"], "shaft")
                self.assertIsNone(tip["confidence"])
                point = tip_view(tip["x"], tip["y"], meta) * 256
                expected = np.array([140, 102])
                for _ in range(rotation):
                    expected = np.array([expected[1], 255 - expected[0]])
                np.testing.assert_allclose(point, expected, atol=3)
        # Multiple detector matches cannot be disambiguated by the fallback.
        meta["crop"] = None
        self.assertIsNone(proposed_tip(mask, dict(metadata=meta, tips=[(x/256, 102/256, .9) for x in (80, 135)])))
        for invalid in (np.zeros_like(mask), np.ones_like(mask), np.maximum(mask, mask[:, ::-1])):
            self.assertIsNone(proposed_tip(invalid, dict(metadata=meta, tips=[])))

    def test_replay_sequence(self):
        """Fill only absent proposals once, without revising scores or existing detector points."""
        self.worker.options["sequence"] = True
        self.send("open")
        for n in range(4):
            self.camera(n)
        self.send("confirm", [1, 2, 3])
        raw, labels = self.db.execute("SELECT metadata,labels FROM visits").fetchone()
        meta = json.loads(raw)
        del meta["tipVersion"]
        meta["sequence"][2]["tip"] = None
        self.db.execute("UPDATE visits SET metadata=?", (json.dumps(meta),))
        with patch("src.visits.proposed_tip", return_value={"source": "shaft"}) as locate:
            self.assertTrue(revisit_sequence(self.db))
            self.assertFalse(revisit_sequence(self.db))
            locate.assert_called_once()
        raw, current = self.db.execute("SELECT metadata,labels FROM visits").fetchone()
        self.assertEqual(current, labels)
        steps = json.loads(raw)["sequence"]
        self.assertEqual(steps[1], meta["sequence"][1])
        self.assertEqual(steps[2]["tip"]["source"], "shaft")

    def test_tip_review_and_delivery(self):
        """Only opted-in single-dart photos can leave training games. Recheck on every read."""
        from src.remote import BASE, Delivery, digest
        from src.training_jobs import TrainingJobs
        from src.vision import Vision
        self.worker.options["sequence"] = True
        self.send("open")
        frames = [self.camera(n) for n in range(4)]
        self.send("confirm", [1, 2, 3])
        self.db.commit()
        raw = json.loads(self.db.execute("SELECT metadata FROM visits").fetchone()[0])
        raw["model"] = self.worker.base = BASE
        first = raw["sequence"][1]["tip"]
        self.db.execute("UPDATE visits SET metadata=?,labels=?,split='train'",
                        (json.dumps(raw), json.dumps([first["field"], "2", "3"])))
        self.db.commit()
        item = self.worker.gallery(0, "tips")["items"][0]
        request = dict(id=item["id"], revision=item["revision"], step=1,
                       tipRevision=0, decision="confirm", singleDart=True)
        for edits in [dict(singleDart=False), dict(point=[2, .5], framed=False), dict(step=0)]:
            with self.assertRaises(ValueError):
                self.worker.review_tip(dict(request, **edits))
        result = self.worker.review_tip(dict(request, framed=True, point=[first["x"], first["y"]]))
        self.assertEqual(result["detectorMethod"], "confirmed")
        with self.assertRaises(LookupError):
            self.worker.review_tip(request)
        v = Vision(self.path.with_name("vision.sqlite3"), None, None, BASE)
        self.addCleanup(v.db.close)
        db = v.db
        self.assertFalse(Delivery.snapshot(db, .25, .1, "test")[1])
        db.execute("INSERT INTO settings VALUES ('x01:test','true')")
        db.commit()
        manifest, sources = Delivery.snapshot(db, .25, .1, "test")
        self.assertEqual(set(sources), {digest(frames[1])})
        self.assertEqual(set(manifest["samples"][0]), {"sha", "xy", "crop"})
        source = sources[digest(frames[1])]
        self.assertEqual(Delivery.image(db, *source, destination="test"), frames[1])
        evidence = {item["id"]: digest(source[2].encode())}
        self.assertTrue(TrainingJobs.tips_current(db, "test", BASE, evidence))
        self.db.execute("UPDATE visits SET split='validation'")
        self.db.commit()
        self.assertFalse(Delivery.snapshot(db, .25, .1, "test")[1])
        self.db.execute("UPDATE visits SET split='train'")
        self.db.commit()
        self.worker.review_tip(dict(request, tipRevision=1, decision="reject"))
        self.assertFalse(TrainingJobs.tips_current(db, "test", BASE, evidence))
        self.assertIsNone(Delivery.image(db, *source, destination="test"))
        self.assertEqual(self.worker.gallery(0, "all")["items"][0]["revision"], item["revision"])

    def test_automatic_example(self):
        """Require one detector hit, independent shape agreement, field margin and a clear baseline."""
        from src.board import canonical_cal_points_norm
        from src.visits import detector_example
        mask = np.zeros((256, 256), np.uint8)
        cv2.rectangle(mask, (68, 71), (83, 85), 1, -1)
        cv2.line(mask, (83, 78), (123, 78), 1, 3)
        anchors = canonical_cal_points_norm().tolist()
        meta = dict(anchors=anchors, model="base", dimensions=[256, 256])
        tip = proposed_tip(mask, dict(metadata=meta, tips=[(.5, 78/256, .99)]))
        self.assertTrue(tip.get("corroborated"))
        first = dict(image="example", tip=tip, anchors=anchors, singleDetection=True)
        meta["sequence"] = [{}, first, {}, {}]
        detector_example(meta)
        self.assertNotIn("detectorExample", meta)
        meta["sequence"][0]["verifiedEmpty"] = True
        detector_example(meta)
        self.assertEqual(meta["detectorExample"]["method"], "automatic")
        first["singleDetection"] = False
        detector_example(meta)
        self.assertNotIn("detectorExample", meta)

    def test_tip_diagnostics(self):
        """Report marker coordinates for the original, zoomed and perspective-corrected views."""
        tip = dict(x=.375, y=.625, confidence=.92, field="D12")
        metadata = dict(dimensions=[1024, 512], crop=[.5, .5, .5, .5],
                        sequence=[{}, {"tip": tip}, {"tip": None}, {"tip": None}])
        first, second, _ = Learning.tip_diagnostics(metadata)
        self.assertIsNone(second)
        self.assertEqual(first["original"], [.375, .625])
        self.assertEqual(first["framed"], [.25, .75])
        metadata["crop"] = dict(matrix=[[1, 0, .125], [0, 1, -.125], [0, 0, 1]])
        self.assertEqual(Learning.tip_diagnostics(metadata)[0]["framed"], [.5, .5])

    def test_sequence_correction(self):
        """Match current scores dynamically and suppress revoked or conflicting proposals."""
        self.worker.options["sequence"] = True
        self.send("open")
        for n in range(4):
            self.camera(n)
        self.send("confirm", [1, 2, 3])
        steps = json.loads(self.db.execute("SELECT metadata FROM visits").fetchone()[0])["sequence"]
        self.assertTrue(all(step["tip"] for step in steps[1:]))
        self.send("cancel")
        self.db.commit()
        self.assertEqual(self.worker.gallery(0, "all")["items"][0]["sequence"], [False] * 3)
        self.send("confirm", [step["tip"]["field"] for step in steps[1:]])
        self.db.commit()
        self.assertEqual(self.worker.gallery(0, "all")["items"][0]["sequence"], [True] * 3)

    def test_sequence_storage_limit(self):
        """An archive with room for one photo still keeps the confirmed visit."""
        self.worker.options.update(sequence=True, storageMB=1)
        self.send("open")
        for n in range(4):
            raw = self.camera(n)
        self.db.execute("INSERT INTO images VALUES('existing', zeroblob(?))", (1048576 - len(raw),))
        self.send("confirm", [1, 2, 3])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM images").fetchone()[0], 2)
        self.assertNotIn("sequence", json.loads(self.db.execute("SELECT metadata FROM visits").fetchone()[0]))

    def test_sequence_final_evidence(self):
        """An earlier detection must not become a proposed tip for a later JPEG."""
        self.worker.options["sequence"] = True
        self.send("open")
        for n in range(4):
            self.camera(n)
        self.camera(3, detected=[0] * 4)
        self.send("confirm", [1, 2, 3])
        steps = json.loads(self.db.execute("SELECT metadata FROM visits").fetchone()[0])["sequence"]
        self.assertIsNone(steps[-1]["tip"])

    def test_missing_step(self):
        """A missing intermediate frame cannot prevent normal X01 learning or shift labels."""
        self.worker.options["sequence"] = True
        self.send("open")
        for n in (0, 1, 3):
            self.camera(n)
        self.send("confirm", [1, 2, 3])
        self.db.commit()
        self.assertEqual(self.worker.gallery(0, "all")["items"][0]["sequence"], [])
        self.assertEqual(self.db.execute("SELECT count(*) FROM images").fetchone()[0], 1)

    def test_visit_and_correction(self):
        self.send("open")
        self.camera(0)
        self.camera(1)
        self.send("dart")
        self.camera(2)
        raw = self.camera(3)
        self.send("confirm", [20, 20, "D25"])
        self.send("confirm", [20, 20, "D25"])
        self.camera(0)
        self.assertEqual(
            self.db.execute("SELECT kind,reason FROM visits ORDER BY kind").fetchall(),
            [("empty", ""), ("manual", "")],
        )
        self.assertEqual(
            self.db.execute(
                "SELECT jpeg FROM images WHERE hash=?", (hashlib.sha256(raw).hexdigest(),)
            ).fetchone()[0],
            raw,
        )
        self.send("cancel")
        self.assertEqual(
            self.db.execute("SELECT reason FROM visits WHERE kind='manual'").fetchone()[0], "cancelled"
        )
        self.send("confirm", ["T4", "S5", "DB"])
        self.db.commit()
        other = Learning(self.path, self.vision)
        self.assertEqual(other.status()["total"], 2)
        self.assertEqual(
            json.loads(self.db.execute("SELECT labels FROM visits WHERE kind='manual'").fetchone()[0]),
            ["T4", "5", "D25"],
        )
        self.assertEqual(self.db.execute("SELECT count(*) FROM images").fetchone()[0], 2)

    def test_delayed_and_duplicate(self):
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.camera(0)
        self.send("confirm", [18, 5, 6])
        self.event["turn"] = "2"
        self.send("open")
        self.camera(3)
        self.send("confirm", [1, 2, 3])
        self.assertEqual(self.db.execute("SELECT count(*) FROM visits WHERE kind='manual'").fetchone()[0], 1)

    def test_incomplete_disconnect_and_cancel(self):
        self.send("open")
        self.camera(0)
        self.camera(2)
        with self.assertRaises(ValueError):
            self.send("confirm", [1, 2])
        self.send("cancel")
        self.event["game"] = "other"
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.now += 20
        self.send("confirm", [1, 2, 3])
        self.camera(3, 0.09)
        self.assertEqual(self.db.execute("SELECT count(*) FROM visits").fetchone()[0], 0)

    def test_manual_labels_survive_detector_errors(self):
        """Train on confirmed scores even when tip predictions fluctuate or miss every dart."""
        self.worker.archive = self.archive
        self.archive.options = {**self.worker.options, "retention": "accepted"}
        for detected in range(4):
            with self.subTest(detected=detected):
                self.event["game"] = "missed-" + str(detected)
                self.send("open")
                self.base = np.roll(self.base, 8, axis=0)
                self.camera(0)
                raw = self.camera(3, confidence=0.15, detected=[1, 2, (detected + 1) % 4, detected])
                self.assertEqual(self.archive.stage, "Ready for scores")
                self.send("confirm", ["T4", 5, 0])
                self.db.commit()
                game = self.event["game"]
                self.assertTrue(self.worker.feedback(game)["outcome"]["saved"])
                sid, split, metadata, jpeg = self.db.execute(
                    "SELECT id,split,metadata,jpeg FROM visits JOIN images ON image=hash WHERE game=?", (game,)
                ).fetchone()
                self.assertEqual(jpeg, raw)
                self.assertEqual(json.loads(metadata)["scores"], ["20"] * detected)
                row = next(row for row in examples(self.db, "base", split) if row[0] == sid)
                np.testing.assert_array_equal(row[2][2], head.target(["T4", "5", "0"]))

    def test_confirm_during_last_throw(self):
        """Do not label the earlier one-dart image while the final pose is settling."""
        self.send("open")
        self.camera(0)
        self.camera(1)
        self.camera(3, frames=1)
        self.send("confirm", [20, 1, 5])
        self.assertIsNotNone(self.archive.pending)
        raw = self.camera(3, detected=[0, 0, 0, 0])
        self.assertEqual(self.db.execute("SELECT jpeg FROM images").fetchone()[0], raw)

    def test_confirm_during_removal(self):
        """A settled return to empty can still resolve the preceding visit with missed tips."""
        self.send("open")
        self.camera(0)
        raw = self.camera(3, detected=[2] * 4)
        self.camera(0, frames=1)
        self.send("confirm", [20, 1, 5])
        self.camera(0)
        self.assertEqual(self.db.execute(
            "SELECT jpeg FROM visits JOIN images ON image=hash WHERE kind='manual'"
        ).fetchone()[0], raw)

    def test_order_and_empty(self):
        np.testing.assert_array_equal(head.target(["20", "20", "T4"]), head.target(["T4", "20", "20"]))
        self.assertNotEqual(head.target([])[-1], head.target(["0"] * 3)[-1])
        self.assertEqual(
            [head.normalize(k) for k in ("B", "DB", "S5", "D7", "T4", 0)], ["25", "D25", "5", "D7", "T4", "0"]
        )
        with self.assertRaises(ValueError):
            head.normalize("T25")

    def dataset(self):
        """Synthetic frozen features with repeatable mistakes on both tasks."""
        for n in range(90):
            empty = n % 3 == 0
            labels = ["EMPTY_BOARD"] if empty else ["20", "20", "T4"]
            x = np.zeros(head.INPUTS, np.float32)
            x[int(empty) : 100 : 2] = 0.7
            base = (head.target(["20", "20", "5"]) * 2 - 1) * 1.5
            self.db.execute(
                """INSERT INTO visits(id,game,turn,kind,reason,metadata,labels,split,vector,base,updated)
                  VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    str(n),
                    str(n),
                    "1",
                    "empty" if empty else "manual",
                    "",
                    '{"model":"base","brightness":125}',
                    json.dumps(labels),
                    "train" if n < 72 else "validation",
                    x.tobytes(),
                    base.tobytes(),
                    time.time(),
                ),
            )
        self.db.commit()
        self.worker.options.update(batch=16, minimum=5, cpu=100)

    def test_priority_validation(self):
        """Upgrade a training-only archive, reserve new games and keep their assignments stable."""
        self.dataset()
        self.db.execute("DELETE FROM visits WHERE CAST(id AS INTEGER)>=40")
        self.db.execute("UPDATE visits SET fingerprint=zeroblob(4096),kind=CASE WHEN CAST(id AS INTEGER)<11 THEN 'empty' ELSE 'manual' END")
        self.db.execute("DROP TABLE game_splits")
        initialize(self.db)
        self.worker.options["minimum"] = 24
        stats = self.worker.readiness(self.db)
        self.assertEqual((stats["waiting"], stats["visits"], stats["empty"]), (40, 29, 11))
        self.assertTrue(stats["prioritizeValidation"])
        self.assertEqual(self.archive.game_split("0", "base"), "train")
        games = [g for g in ("alpha", "beta", "gamma", "delta", "epsilon", "zeta")
                 if int(hashlib.sha256(g.encode()).hexdigest(), 16) % 5]
        self.event["game"] = games[0]
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.send("confirm", [20, 20, 20])
        self.camera(0)
        self.worker.archive = self.archive
        self.worker.last_game = time.monotonic()
        stats = self.worker.readiness(self.db)
        self.assertEqual((stats["currentSplit"], stats["validationVisits"], stats["validationEmpty"]),
                         ("validation", 1, 1))
        self.assertEqual(self.archive.game_split(games[1], "base"), "validation")
        for i in range(6):
            self.db.execute("""INSERT INTO visits(id,game,turn,kind,reason,metadata,split,updated)
                VALUES(?,?,?,?,?,?,'validation',?)""",
                ("v" + str(i), games[1], str(i), "manual" if i < 4 else "empty",
                 "awaiting review" if i == 5 else "", '{"model":"base"}', i))
        self.assertTrue(self.worker.readiness(self.db)["prioritizeValidation"])
        self.db.execute("UPDATE visits SET reason='' WHERE id='v5'")
        self.assertFalse(self.worker.readiness(self.db)["prioritizeValidation"])
        self.db.commit()
        initialize(self.db)
        reopened = Archive(self.db, self.worker.options)
        self.assertEqual(reopened.game_split(games[0], "base"), "validation")
        self.assertEqual(reopened.game_split(games[2], "base"), "train")
        self.assertEqual(self.worker.readiness(self.db)["waiting"], 40)

    def test_setup_progress(self):
        """Only eligible examples count toward each independent training gate."""
        self.dataset()
        self.db.execute("UPDATE visits SET reason='awaiting review' WHERE id='1'")
        self.db.commit()
        counts = self.worker.status()["readiness"]
        self.assertEqual([counts[k] for k in ("waiting", "visits", "empty", "review",
                                              "validationVisits", "validationEmpty")],
                         [71, 47, 24, 1, 12, 6])

    def test_candidate_resume_rollback(self):
        self.dataset()
        self.worker.busy_until = time.monotonic() + 2
        self.assertFalse(self.worker.candidate(self.db))
        self.assertIsNone(self.worker.active[0])
        self.worker.busy_until = 0
        self.assertTrue(self.worker.candidate(self.db))
        status = self.worker.status()
        self.assertEqual(status["decision"], "active", status)
        self.assertEqual(status["used"], 72)
        self.assertEqual(len(examples(self.db, "base", "train")), 72)
        restored = Learning(self.path, self.vision)
        self.assertEqual(restored.active[0], status["active"])
        self.db.execute("UPDATE visits SET revision=2, reason='cancelled' WHERE id='3'")
        self.db.commit()
        restored.monitor(self.db)
        self.assertIsNone(restored.active[0])

    def test_regression_and_resource_limits(self):
        old = dict(
            visits=10,
            boards=4,
            emptyRecall=0.9,
            falseEmpty=0,
            empty=0.9,
            exact=0.6,
            brier=0.1,
            milliseconds=1,
            bytes=100,
        )
        self.assertFalse(head.acceptable(old, dict(old, empty=0.8, exact=0.8), self.worker.options))
        self.worker.cpu = 95
        self.assertTrue(self.worker.paused())
        self.worker.cpu = 0
        self.assertFalse(self.worker.paused())
        self.worker.configure(dict(training=False))
        self.assertTrue(self.worker.paused())
        self.assertTrue(self.worker.options["collection"])
        with self.assertRaises(ValueError):
            self.worker.configure(dict(gpu=True))

    def test_bounded_and_nonblocking(self):
        self.worker.start()
        self.worker.submit(self.event)
        start = time.perf_counter()
        for _ in range(1000):
            self.worker.observe(b"", {}, time.time(), 0.5)
        self.assertLess(time.perf_counter() - start, 0.25)
        self.assertLessEqual(self.worker.frames.qsize(), 2)
        self.assertTrue(self.worker.paused())
        self.worker.close()
        self.assertFalse(any(t.is_alive() for t in self.worker.threads))

    def test_reset_archive(self):
        """Guard against concurrent captures and remove every split and learned state atomically."""
        self.dataset()
        self.worker.archive = self.archive
        self.worker.configure({"review": True})
        self.worker.candidate(self.db)
        self.db.execute("INSERT INTO images VALUES('img',?)", (b"example",))
        self.db.execute("UPDATE visits SET image='img'")
        self.db.execute("INSERT OR REPLACE INTO progress VALUES('base','{}',NULL)")
        self.db.commit()
        snapshot = self.worker.gallery(0, "validation")["archive"]
        self.assertEqual(snapshot["count"], 90)
        self.db.execute("UPDATE visits SET revision=revision+1 WHERE id='1'")
        self.db.commit()
        with self.assertRaises(LookupError):
            self.worker.reset_archive(snapshot["revision"])
        self.assertEqual(self.worker.status()["total"], 90)
        self.archive.candidate = {"at": 1}
        self.archive.limit = True
        snapshot = self.worker.gallery(1, "train")["archive"]
        self.assertEqual(self.worker.reset_archive(snapshot["revision"]), 90)
        for table in ("visits", "game_splits", "images", "members", "models", "progress"):
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0], 0)
        self.assertIsNone(self.archive.candidate)
        self.assertFalse(self.archive.limit)
        self.assertIsNone(self.worker.active[0])
        self.assertTrue(self.worker.options["review"])
        self.assertEqual(self.worker.gallery(0, "all")["total"], 0)

    def test_perspective_history(self):
        """A saved warp survives camera changes, and missing detections count as disagreements."""
        self.dataset()
        correction = dict(matrix=np.eye(3).tolist(), side=128, crop=None)
        raw = cv2.imencode(".jpg", self.base)[1].tobytes()
        self.db.execute("INSERT INTO images VALUES('pic',?)", (raw,))
        for sid, crop, scores in [("1", correction, ["T4", "20", "20"]), ("2", None, ["20"])]:
            meta = dict(model="base", camera="2", crop=crop, scores=scores)
            self.db.execute("UPDATE visits SET metadata=?, image='pic' WHERE id=?", (json.dumps(meta), sid))
        self.db.commit()
        self.assertEqual(self.worker.camera_accuracy(), [
            dict(camera="2", corrected=False, total=1, matches=0, fields=1, entered=3),
            dict(camera="2", corrected=True, total=1, matches=1, fields=3, entered=3)])
        photo = self.worker.photo("1", False, framed=True)
        self.assertEqual(cv2.imdecode(np.frombuffer(photo, np.uint8), 0).shape, (128, 128))
        self.assertEqual(self.worker.photo("1", False), raw)

    def test_historical_view(self):
        """Both framing modes follow capture metadata and preserve the original bytes."""
        self.send("open")
        self.camera(0)
        raw = self.camera(3)
        self.send("confirm", [18, 5, 6])
        self.camera(0)
        for crop, side in [([.25, .6, .5], 256), ([.5, .5, .25, .25], 128)]:
            self.db.execute("UPDATE visits SET metadata=json_set(metadata,'$.crop',json(?))",
                            (json.dumps(crop),))
            self.db.commit()
            item = next(i for i in self.worker.gallery(0, "all")["items"] if i["labels"] != ["EMPTY_BOARD"])
            self.assertTrue(item["framed"])
            self.assertEqual(self.worker.photo(item["id"], False), raw)
            for thumb in (True, False):
                data = self.worker.photo(item["id"], thumb, framed=True)
                view = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                self.assertEqual(view.shape[:2], (side, side))

    def test_review_eligibility_and_removal(self):
        """Hold new photos by choice and retain their original split through review and deletion."""
        self.worker.archive = self.archive
        self.worker.configure({"review": True, "retention": "accepted"})
        self.send("open")
        self.camera(0)
        raw = self.camera(3, detected=[1] * 4)
        self.send("confirm", [18, 5, 6])
        self.camera(0)
        self.db.commit()
        held = self.worker.gallery(0, "review")
        self.assertEqual(held["total"], 2)
        item = next(i for i in held["items"] if i["labels"] != ["EMPTY_BOARD"])
        sid, split = item["id"], item["split"]
        self.assertEqual(item["reason"], "awaiting review")
        self.assertFalse(examples(self.db, "base", split))
        self.assertEqual(self.worker.photo(sid, False), raw)
        self.assertLess(len(self.worker.photo(sid, True)), len(raw))
        self.worker.review_image(sid, 1, "approve")
        self.assertEqual(self.worker.gallery(0, split)["total"], 1)
        self.assertEqual(examples(self.db, "base", split)[0][3], ["18", "5", "6"])
        with self.assertRaises(LookupError):
            self.worker.review_image(sid, 1, "delete")
        self.worker.review_image(sid, 2, "exclude")
        self.assertFalse(examples(self.db, "base", split))
        self.worker.review_image(sid, 3, "delete")
        self.assertEqual(self.worker.gallery(0, "all")["total"], 1)
        with self.assertRaises(LookupError):
            self.worker.photo(sid, False)
        self.assertEqual(self.db.execute("SELECT count(*) FROM images").fetchone()[0], 1)
        self.assertEqual(self.worker.feedback("g")["count"], 0)

    def test_review_cannot_resurrect_undo(self):
        """Only an X01 correction can replace cancelled labels."""
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.send("confirm", [18, 5, 6])
        self.send("cancel")
        self.db.commit()
        item = self.worker.gallery(0, "all")["items"][0]
        with self.assertRaises(ValueError):
            self.worker.review_image(item["id"], item["revision"], "approve")
        with self.assertRaises(ValueError):
            self.worker.gallery(0, "unknown")

    def test_deleted_member_invalidates_head(self):
        """A missing training member has the same rollback semantics as a revised label."""
        self.dataset()
        self.assertTrue(self.worker.candidate(self.db))
        self.assertTrue(self.worker.active[0])
        with self.db:
            self.db.execute("DELETE FROM visits WHERE id='3'")
        self.worker.monitor(self.db)
        self.assertIsNone(self.worker.active[0])

    def test_backup_recovery_export(self):
        from learning_archive import copy_archive, export

        self.send("open")
        self.camera(0)
        self.camera(3)
        self.send("confirm", [18, 5, 6])
        self.db.commit()
        folder = self.path.parent / "private"
        export(self.path, folder)
        copy_archive(folder / "gameplay.sqlite3", self.path.parent / "restored.db")
        self.assertEqual(json.loads((folder / "samples.jsonl").read_text())["original"], [18, 5, 6])
        self.assertEqual(len(list(folder.glob("*.jpg"))), 1)
        with self.assertRaises(FileExistsError):
            copy_archive(self.path, self.path)

    def test_resumes_committed_epoch(self):
        from unittest.mock import patch

        self.dataset()
        original = head.step
        calls = []

        def stop_later(*args):
            """Interrupt training after the first checkpoint."""
            original(*args)
            calls.append(1)
            if len(calls) == 6:
                self.worker.stop.set()

        with patch.object(head, "step", stop_later):
            self.assertFalse(self.worker.candidate(self.db))
        progress = json.loads(self.db.execute("SELECT state FROM progress").fetchone()[0])
        self.assertEqual(progress["epoch"], 1)
        restarted = Learning(self.path, self.vision)
        self.assertTrue(restarted.candidate(self.db))
        self.assertEqual(restarted.active[0], progress["id"])

    def test_new_validation_regression(self):
        self.dataset()
        self.worker.candidate(self.db)
        self.assertTrue(self.worker.active[0])
        self.db.execute(
            """INSERT INTO visits(id,game,turn,kind,reason,metadata,labels,split,vector,base,updated)
            SELECT 'new'||id,'next',id,kind,reason,metadata,'["20","20","5"]',split,vector,base,?
            FROM visits WHERE split='validation' AND kind='manual'""",
            (time.time(),),
        )
        self.db.commit()
        self.worker.monitor(self.db)
        self.assertIsNone(self.worker.active[0])

    def test_consecutive_visits(self):
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.send("confirm", [18, 5, 6])
        self.camera(0)
        self.event.update(turn="1-1-1-1", player="second")
        self.base[120:145, 100:110] = 100
        self.camera(3)
        self.send("dart")
        self.send("confirm", [20, 20, "T4"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM visits WHERE kind='manual'").fetchone()[0], 2)

    def test_limit_never_removes_previous_images(self):
        self.send("open")
        self.camera(0)
        self.camera(3)
        self.send("confirm", [18, 5, 6])
        self.archive.options = {**self.worker.options, "storageMB": 0}
        self.camera(0)
        self.assertTrue(self.archive.limit)
        self.assertEqual(self.db.execute("SELECT count(*) FROM images").fetchone()[0], 1)

    def test_head_trains_separately_and_rejects_ties(self):
        self.dataset()
        self.worker.candidate(self.db)
        active_id, before = self.worker.active
        self.db.execute("UPDATE visits SET trained=0")
        self.db.commit()
        self.worker.candidate(self.db)
        self.assertEqual(self.worker.status()["decision"], "rejected")
        self.assertEqual(self.worker.active[0], active_id)
        np.testing.assert_array_equal(self.worker.active[1], before)
        self.worker.rollback_request.set()
        self.worker.monitor(self.db)
        self.assertIsNone(self.worker.active[0])

    def test_observer_failure_is_isolated(self):
        from unittest.mock import patch

        with patch.object(self.worker, "enqueue_frame", side_effect=RuntimeError("test failure")):
            with self.assertLogs(level="ERROR"):
                self.worker.observe(b"", {}, time.time(), 0.0)
        self.assertEqual(self.worker.error, "test failure")
        self.assertTrue(self.vision.enabled)
