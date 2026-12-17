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

"""Background job supervision for the standalone D2 Keras workflow."""

from contextlib import closing
import hashlib
import http.client
import json
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from src.remote import (BASE, Delivery, atomic, computer_name, digest, encode, profiles, redeem,
                        tip_consent, tip_examples, tip_image)


class TrainingJobs:
    """Check optional detector training resources and supervise isolated D2 jobs."""

    def __init__(self, database, vision, root, interpreter, checkpoint, cfg, threshold, trigger, reduction, real_validation=None):
        """Resolve the live model and installed pack without launching training at startup."""
        self.database = database
        self.vision = vision
        self.root = root
        # Resolving the venv symlink would launch the base interpreter without packages.
        self.interpreter = Path(interpreter).absolute() if interpreter else None
        status_file = root / "training.status"
        self.pack_status = status_file.read_text().strip() if status_file.is_file() else "absent"
        self.checkpoint = checkpoint.resolve()
        self.original = {"checkpoint": str(self.checkpoint), "runtime": str(self.checkpoint),
                         "version": vision.model}
        self.active = self.original
        self.previous = None
        self.switch_lock = threading.Lock()
        self.cfg = cfg.resolve()
        self.threshold = threshold
        self.trigger = trigger
        self.reduction = reduction
        self.real_validation = real_validation
        self.output = database.resolve().parent / "vision-jobs"
        self.worker = None
        self.thread = None
        self.remote = None
        self.registry = dict(selected="local", computers={})
        self.paired = False
        self.setup_lock = threading.Lock()
        try:
            self.registry = profiles(self.output.parent)
            self.paired = self.registry["selected"] != "local"
            if self.paired:
                self.remote = Delivery(self.output.parent, self.registry["computers"][self.registry["selected"]])
        except (OSError, ValueError, TypeError, KeyError):
            # A broken pairing file must not start local retraining or interrupt scoring.
            self.paired = True
        self.missing = []
        self.checking = False
        if not self.interpreter or not self.interpreter.is_file():
            self.missing.append("Training Python environment (--training-python)")
        if self.checkpoint != root / "runs/deepdarts_d2/best.weights.h5" or not self.checkpoint.is_file():
            self.missing.append("Active D2 trainable checkpoint runs/deepdarts_d2/best.weights.h5")
        if self.cfg != root / "configs/deepdarts_d2.yaml":
            self.missing.append("D2 configuration configs/deepdarts_d2.yaml")
        if self.real_validation and not (self.real_validation / "visits.json").is_file():
            self.missing.append(str(self.real_validation / "visits.json"))
        for path in ("training/labels/labels.pkl", "training/d2 images",
                     "training/empty-board/calibration-draft.json",
                     "training/holdout-dartmac-empty/20261212-181004"):
            if not (root / path).exists():
                self.missing.append(path)
        with vision.db:
            vision.db.execute("""
                CREATE TABLE IF NOT EXISTS training_jobs (
                    id INTEGER PRIMARY KEY, phase TEXT, base TEXT, started REAL, updated REAL,
                    eligible INTEGER, detail TEXT
                )
            """)
            vision.db.execute("""
                CREATE TABLE IF NOT EXISTS training_job_labels (
                    job INTEGER, observation INTEGER, PRIMARY KEY(job, observation)
                )
            """)
            vision.db.execute("""
                CREATE TABLE IF NOT EXISTS training_job_tips (
                    job INTEGER, destination TEXT, evidence TEXT, PRIMARY KEY(job)
                )
            """)
            vision.db.execute("""
                CREATE TABLE IF NOT EXISTS model_decisions (
                    id INTEGER PRIMARY KEY, timestamp REAL, action TEXT, detail TEXT
                )
            """)
            vision.db.execute("""
                UPDATE training_jobs SET phase='Interrupted', updated=? WHERE phase='Running'
            """, (time.time(),))

    @staticmethod
    def tips_current(db, destination, model, expected):
        """Compare a candidate's frozen annotation hashes to the live, eligible training split."""
        if not expected:
            return True
        live = tip_examples(db, destination, model)
        return all(key in live and digest(live[key][0].encode()) == sha for key, sha in expected.items())

    def check_tip_jobs(self, db):
        """Withdraw staged approvals when a reviewer revokes evidence or upload consent."""
        rows = db.execute("""SELECT job,destination,base,evidence FROM training_job_tips
                            JOIN training_jobs ON job=id WHERE phase='Approved'""").fetchall()
        for job, target, base, raw in rows:
            if not self.tips_current(db, target, base, json.loads(raw)):
                with db:
                    db.execute("UPDATE training_jobs SET phase='Evidence invalidated' WHERE id=?", (job,))

    def configure_computer(self, payload):
        """Select, name, forget or pair a trainer. Serialize changes without blocking camera I/O."""
        with self.setup_lock:
            action = payload.get("action")
            selected = self.registry["selected"]
            machines = self.registry["computers"].copy()
            key = payload.get("id")
            if action == "pair":
                entry = redeem(payload.get("host", ""), payload.get("code"), payload.get("name"))
                selected = entry["pin"]
                machines[selected] = entry
            elif action == "select" and (key == "local" or key in machines):
                if selected == key:
                    return
                selected = key
            elif action == "rename" and key in machines:
                machines[key] = dict(machines[key], name=computer_name(payload.get("name")))
            elif action == "forget" and key in machines:
                del machines[key]
                if key == selected:
                    selected = "local"
            else:
                raise ValueError("Choose a saved computer.")
            changed = selected != self.registry["selected"] or action == "pair"
            remote = self.remote
            if changed:
                remote = Delivery(self.output.parent, machines[selected]) if selected != "local" else None
            registry = dict(selected=selected, computers=machines)
            with self.vision.lock:
                # A switch always stops uploads. Never inherit consent from another destination.
                if changed:
                    with self.vision.db:
                        for setting in {"retraining", *(r.setting for r in (remote, self.remote) if r)}:
                            self.vision.db.executemany("INSERT OR REPLACE INTO settings VALUES (?, 'false')",
                                                       [(setting,), ("x01:" + setting,)])
                atomic(self.output.parent / "trainer.json", encode(registry))
                self.registry, self.paired, self.remote = registry, selected != "local", remote

    def selections(self):
        value = self.vision.db.execute("SELECT value FROM settings WHERE key='model_selection'").fetchone()
        return json.loads(value[0]) if value else {}

    def record_decision(self, action, detail):
        self.vision.db.execute("INSERT INTO model_decisions VALUES (NULL, ?, ?, ?)",
                               (time.time(), action, detail))

    def load_model(self, entry):
        from src.config import load_config
        from src.live import LiveDetector

        runtime = Path(entry["runtime"])
        if entry.get("sha256"):
            with runtime.open("rb") as model_file:
                if hashlib.file_digest(model_file, "sha256").hexdigest() != entry["sha256"]:
                    raise ValueError("The candidate artifact differs from the evaluated export.")
        return LiveDetector(runtime, load_config(self.cfg), self.threshold)

    def restore(self):
        selection = self.selections()
        if not selection or selection.get("original") != self.original["version"]:
            return
        try:
            self.vision.detector = self.load_model(selection["active"])
        except Exception as error:
            with self.vision.db:
                self.record_decision("Restore failed", str(error))
            return
        self.active, self.previous = selection["active"], selection["previous"]
        self.checkpoint = Path(self.active["checkpoint"])
        self.vision.model = self.active["version"]

    def switch(self, action, run=None, boundary=False):
        with self.switch_lock:
            with self.vision.lock:
                if action == "rollback":
                    if not self.previous:
                        raise ValueError("No previous model is available.")
                    entry = self.previous
                else:
                    approved = self.vision.db.execute("""
                        SELECT id FROM training_jobs WHERE phase='Approved' AND base=?
                        AND (? IS NULL OR id=?) ORDER BY id DESC LIMIT 1
                    """, (self.vision.model, run, run)).fetchone()
                    if not approved:
                        raise ValueError("No approved candidate matches the active base model.")
                    run = approved[0]
                    folder = self.output / str(run)
                    progress = json.loads((folder / "progress.json").read_text())
                    runtime = folder / ("candidate.onnx" if progress.get("remoteJob") else "candidate.keras")
                    digest = progress.get("artifactSha256")
                    if progress.get("phase") != "Approved" or not digest:
                        raise ValueError("Candidate approval evidence is unavailable.")
                    entry = {"checkpoint": str(folder / "candidate.weights.h5"),
                             "runtime": str(runtime), "version": runtime.name + "@" + digest[:12],
                             "sha256": digest}
            detector = self.load_model(entry)
            with self.vision.frame_lock, self.vision.lock:
                if boundary and self.vision.game is not None:
                    raise ValueError("The next game has already started.")
                if action == "activate":
                    self.check_tip_jobs(self.vision.db)
                    current = self.vision.db.execute("SELECT phase FROM training_jobs WHERE id=?",
                                                     (run,)).fetchone()
                    if not current or current[0] != "Approved":
                        raise ValueError("Candidate evidence changed while loading the model.")
                selection = {"active": entry, "previous": self.active,
                             "original": self.original["version"]}
                with self.vision.db:
                    self.vision.db.execute("INSERT OR REPLACE INTO settings VALUES ('model_selection', ?)",
                                           (json.dumps(selection),))
                    self.record_decision(action, entry["version"] + (" at game boundary" if boundary else ""))
                self.previous, self.active = self.active, entry
                self.checkpoint = Path(entry["checkpoint"])
                self.vision.detector = detector
                self.vision.model = entry["version"]
                self.vision.reset_tracking()
                return {"active": self.active["version"], "previous": self.previous["version"]}

    def auto_activate(self):
        with self.vision.lock:
            row = self.vision.db.execute("SELECT value FROM settings WHERE key='boundary_activation'").fetchone()
            if not row or not json.loads(row[0]):
                return
        try:
            self.switch("activate", boundary=True)
        except Exception as error:
            with self.vision.lock, self.vision.db:
                self.record_decision("Boundary activation skipped", str(error))

    def status(self):
        """Report detector readiness, private pack provisioning and validation history."""
        db = self.vision.db
        self.check_tip_jobs(db)
        target = self.remote.setting if self.remote else "retraining"
        include_tips = tip_consent(db, target)
        tips = len(tip_examples(db, target, self.vision.model))
        enabled = db.execute("SELECT value FROM settings WHERE key='retraining'").fetchone()
        eligible = db.execute("""
            SELECT
                (SELECT count(*) FROM samples WHERE json_extract(metadata, '$.split')='training') +
                (SELECT count(*) FROM confirmed_labels WHERE json_extract(metadata, '$.split')='training')
        """).fetchone()[0]
        eligible += tips
        rows = db.execute("""
            SELECT id, phase, base, started, updated, eligible, detail
            FROM training_jobs ORDER BY id DESC LIMIT 20
        """).fetchall()
        history = []
        for number, phase, base, started, updated, count, detail in rows:
            folder = self.output / str(number)
            run = {"id": number, "phase": phase, "base": base, "started": started,
                   "updated": updated, "eligible": count, "detail": detail}
            if phase == "Running":
                run["elapsed"] = time.time() - started
            try:
                progress = folder / "progress.json"
                run["progress"] = json.loads(progress.read_text())
                run["updated"] = max(updated, progress.stat().st_mtime)
            except (OSError, ValueError):
                pass
            history.append(run)
        automatic = db.execute("SELECT value FROM settings WHERE key='boundary_activation'").fetchone()
        approved = next((item["id"] for item in history
                         if item["phase"] == "Approved" and item["base"] == self.vision.model), None)
        decisions = db.execute(
            "SELECT timestamp, action, detail FROM model_decisions ORDER BY id DESC LIMIT 20"
        ).fetchall()
        remote = None
        if self.paired:
            remote = {"state": self.remote.status if self.remote else "Pairing file invalid",
                      "ready": bool(self.remote and self.remote.ready),
                      "progress": self.remote.progress if self.remote else None,
                      "result": self.remote.job.get("result") if self.remote else None}
            enabled = db.execute("SELECT value FROM settings WHERE key=?", (self.remote.setting,)).fetchone() if self.remote else None
            eligible = self.remote_count(db) + tips
        used = self.remote.job.get("count", 0) if self.remote else (rows[0][5] if rows else 0)
        # No tokens or one-time codes leave the worker. Pins are public TLS identities.
        computers = [dict(id=key, name=entry["name"], host=entry["host"])
                     for key, entry in self.registry["computers"].items()]
        return {"includeTips": include_tips, "tipCount": tips, "computers": computers, "selectedComputer": self.registry["selected"], "remote": remote, "active": self.active["version"], "previous": self.previous["version"] if self.previous else None,
                "approved": approved, "decisions": decisions,
                "boundaryActivation": bool(automatic and json.loads(automatic[0])),
                "trainingPack": self.pack_status, "checking": self.checking, "enabled": bool(enabled and json.loads(enabled[0])), "missing": self.missing,
                "trigger": self.trigger, "eligible": eligible,
                "new": max(0, eligible - used), "history": history}

    def enable(self, enabled, setting="retraining"):
        """Require separate opt-in for private uploads, even if local training was enabled."""
        if self.paired and setting == "retraining":
            if not self.remote:
                raise ValueError("Trainer pairing is invalid.")
            setting = self.remote.setting
        with self.vision.db:
            self.vision.db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)",
                                   (setting, json.dumps(enabled)))

    def start(self):
        """Start the background scheduler without blocking startup on network availability."""
        self.checking = not self.missing
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def probe(self):
        command = (
            "import importlib.util,json;"
            "print(json.dumps([name for name in ('tensorflow','keras','numpy','pandas','cv2','yaml',"
            "'h5py','tqdm') if importlib.util.find_spec(name) is None]))"
        )
        try:
            result = subprocess.run([str(self.interpreter), "-B", "-c", command], check=True,
                                    capture_output=True, text=True, timeout=10)
            missing = [f"Training Python package {name}" for name in json.loads(result.stdout)]
            self.output.mkdir(parents=True, exist_ok=True)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            missing = [f"Training environment readiness check failed: {error}"]
        with self.vision.lock:
            self.missing.extend(missing)
            self.checking = False

    @staticmethod
    def remote_count(db):
        """Count compatible detector examples without reading any image blobs."""
        return db.execute("""SELECT count(*) FROM (
            SELECT metadata FROM samples UNION ALL SELECT metadata FROM confirmed_labels
        ) WHERE json_extract(metadata,'$.split')='training'
          AND json_extract(metadata,'$.modelVersion')=?""", (BASE,)).fetchone()[0]

    def stage_remote(self, db, remote, progress):
        """Check approval, hashes and current labels before exposing a remote model for activation."""
        job = remote.job
        metrics = progress["evaluation"]
        real = metrics.get("realThrows")
        if (progress["phase"] != "Approved" or not metrics.get("d2", {}).get("passed")
                or not real or not real["throws"] or not metrics["emptyFrames"]
                or not metrics["acceptedPhantoms"] or metrics["acceptedPhantoms"][1]
                or any(real["candidate"][k] > real["active"][k] for k in ("wrong", "missed", "extra"))
                or (metrics["activeRawPhantoms"] - metrics["candidateRawPhantoms"])
                / metrics["emptyFrames"] < self.reduction):
            raise ValueError("Remote approval lacks independent validation")
        identity = "Remote D2 " + job["id"]
        if db.execute("SELECT 1 FROM training_jobs WHERE detail=?", (identity,)).fetchone():
            return  # The host may have restarted after committing but before acknowledging.
        self.output.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=self.output) as work:
            folder = Path(work)
            expected = {"candidate.onnx": progress["onnx"]["sha256"],
                        "candidate.weights.h5": progress["weightsSha256"]}
            for name, checksum in expected.items():
                data = remote.client.request("GET", "jobs/" + job["id"] + "/artifacts/" + name)
                if digest(data) != checksum:
                    raise ValueError("Trainer download checksum mismatch")
                (folder / name).write_bytes(data)
            # LiveDetector runs one OpenCV inference in its constructor, outside the DB lock.
            self.load_model(dict(runtime=str(folder / "candidate.onnx")))
            report = dict(progress, remoteJob=job["id"], artifactSha256=expected["candidate.onnx"])
            (folder / "progress.json").write_bytes(encode(report))
            with db:
                db.execute("BEGIN IMMEDIATE")
                if self.vision.model != BASE:
                    raise ValueError("Detector changed during training")
                for observation, checksum in job["labels"].items():
                    row = db.execute("SELECT metadata FROM confirmed_labels WHERE observation=?",
                                     (observation,)).fetchone()
                    if not row or digest(row[0].encode()) != checksum:
                        raise ValueError("Detector evidence changed during training")
                tips = job.get("tips", {})
                if not self.tips_current(db, remote.setting, BASE, tips):
                    raise ValueError("First-dart evidence changed during training")
                now = time.time()
                number = db.execute("INSERT INTO training_jobs VALUES(NULL,'Approved',?,?,?,?,?)",
                                    (BASE, now, now, job["count"], identity)).lastrowid
                db.executemany("INSERT INTO training_job_labels VALUES(?,?)",
                               [(number, int(key)) for key in job["labels"]])
                if tips:
                    db.execute("INSERT INTO training_job_tips VALUES(?,?,?)", (number, remote.setting, json.dumps(tips)))
                target = self.output / str(number)
                target.mkdir()
                for path in folder.iterdir():
                    path.replace(target / path.name)

    def run_remote(self, db, remote):
        """Reconnect automatically. Wait for 60 idle seconds before new image transfers."""
        idle_since = None
        delay = 0

        def paused():
            """Observe consent and game state between uploads without holding the camera lock."""
            row = db.execute("SELECT value FROM settings WHERE key=?", (remote.setting,)).fetchone()
            return (self.remote is not remote or self.vision.stop.is_set() or not row or not json.loads(row[0])
                    or self.vision.model != BASE or self.vision.game is not None
                    or (self.vision.ready and self.vision.state != "Empty board"))

        while self.remote is remote and not self.vision.stop.is_set():
            try:
                # Re-read the consent gate while waiting, including during network backoff.
                row = db.execute("SELECT value FROM settings WHERE key=?", (remote.setting,)).fetchone()
                if not row or not json.loads(row[0]):
                    remote.status = "Remote training is off"
                    remote.ready = False
                    idle_since = None
                    delay = 0
                    self.vision.stop.wait(1)
                    continue
                if delay > 0:
                    delay -= 1
                    self.vision.stop.wait(1)
                    continue
                delay = 5
                if not remote.check():
                    continue
                if self.vision.model != BASE:
                    remote.status = "Requires the bundled D2 detector"
                elif remote.job.get("started") and not self.tips_current(db, remote.setting, BASE, remote.job.get("tips")):
                    remote.job = dict(done=True, count=0, result=dict(phase="Evidence invalidated"))
                    remote.save()
                elif remote.job.get("started"):
                    # Query a submitted run during play without transferring new images.
                    remote.advance(db, paused, self.threshold, self.reduction, self.trigger, self.stage_remote)
                    idle_since = None
                elif (not remote.job or remote.job.get("done")) and (
                        self.remote_count(db) + len(tip_examples(db, remote.setting, BASE)) - remote.job.get("count", 0) < self.trigger):
                    remote.status = "Connected · waiting for more examples"
                    idle_since = None
                elif paused():
                    remote.status = "Connected · waiting for an idle board"
                    idle_since = None
                else:
                    idle_since = idle_since or time.monotonic()
                    if time.monotonic() - idle_since < 60:
                        remote.status = "Connected · waiting for an idle board"
                    elif (remote.job and not remote.job.get("done")) or (
                            self.remote_count(db) + len(tip_examples(db, remote.setting, BASE)) - remote.job.get("count", 0) >= self.trigger):
                        remote.advance(db, paused, self.threshold, self.reduction, self.trigger, self.stage_remote)
                    else:
                        remote.status = "Connected · waiting for more examples"
            except PermissionError:
                remote.ready = False
                remote.status = "Pairing revoked · pair again"
                delay = 30
            except (OSError, http.client.HTTPException):
                remote.ready = False
                remote.status = "Trainer offline · reconnecting automatically"
                idle_since = None
                delay = 15
            except (ValueError, KeyError, TypeError, sqlite3.Error):
                remote.ready = False
                remote.status = "Check trainer configuration and job data"
                delay = 30

    def run(self):
        """Use a paired trainer exclusively, otherwise preserve standalone scheduling."""
        if self.checking:
            self.probe()
        idle_since = None
        with closing(sqlite3.connect(self.database)) as db:
            while not self.vision.stop.wait(1):
                remote = self.remote
                if remote:
                    self.run_remote(db, remote)
                    idle_since = None
                    continue
                if self.missing or self.paired:
                    continue
                with self.vision.lock:
                    if self.paired:
                        continue
                    status = self.status()
                    idle = self.vision.game is None and (
                        not self.vision.ready or self.vision.state == "Empty board"
                    )
                now = time.monotonic()
                idle_since = (idle_since or now) if idle else None
                if not self.paired and status["enabled"] and status["new"] >= self.trigger and idle_since and now - idle_since >= 60:
                    self.batch(db)
                    idle_since = None

    def batch(self, db):
        """Freeze local training inputs and recheck any reviewed first darts before approval."""
        started = time.time()
        with self.vision.lock:
            checkpoint, base = self.checkpoint, self.vision.model
        with db:
            db.execute("BEGIN IMMEDIATE")
            tips = tip_examples(db, "retraining", base)
            negatives = db.execute("""
                SELECT id, metadata FROM samples WHERE json_extract(metadata, '$.split')='training'
                ORDER BY rowid
            """).fetchall()
            positives = db.execute("""
                SELECT observation, metadata FROM confirmed_labels
                WHERE json_extract(metadata, '$.split')='training' ORDER BY observation
            """).fetchall()
            number = db.execute("INSERT INTO training_jobs VALUES (NULL, ?, ?, ?, ?, ?, ?)",
                                ("Running", base, started, started,
                                 len(negatives) + len(positives) + len(tips), "")).lastrowid
            evidence = {key: digest(raw.encode()) for key, (raw, _) in tips.items()}
            if tips:
                db.execute("INSERT INTO training_job_tips VALUES(?,?,?)", (number, "retraining", json.dumps(evidence)))
            db.executemany("INSERT INTO training_job_labels VALUES (?, ?)",
                           [(number, observation) for observation, _ in positives])
        folder = self.output / str(number)
        phase, detail = "Failed", ""
        temporary_photos = []
        try:
            folder.mkdir(parents=True)
            shutil.copyfile(checkpoint, folder / "base.weights.h5")
            shutil.copyfile(self.cfg, folder / "config.yaml")
            corpus = folder / "corpus"
            corpus.mkdir()
            shutil.copyfile(self.root / "training/labels/labels.pkl", corpus / "labels.pkl")
            shutil.copytree(self.root / "training/d2 images", corpus / "d2 images")
            shutil.copytree(self.root / "training/empty-board", corpus / "empty-board")
            shutil.copytree(self.root / "training/holdout-dartmac-empty/20261212-181004",
                            corpus / "holdout")
            if self.real_validation:
                shutil.copytree(self.real_validation, folder / "real-validation")
            samples = []
            for sid, (raw, _) in tips.items():
                image = tip_image(db, "retraining", base, sid, raw)
                if image is None:
                    raise ValueError("First-dart evidence changed during export")
                key = "tip-" + digest(image)
                temporary_photos.extend([folder / f"{key}.jpg", folder / f"{key}-input.png"])
                samples.append({"id": key, **json.loads(raw)})
                (folder / f"{key}.jpg").write_bytes(image)
            for key, metadata in negatives:
                samples.append({"id": key, **json.loads(metadata)})
                image = db.execute("SELECT image FROM samples WHERE id=?", (key,)).fetchone()[0]
                (folder / f"{key}.jpg").write_bytes(image)
            for observation, metadata in positives:
                key = f"throw-{observation}"
                samples.append({"id": key, **json.loads(metadata)})
                image = db.execute("SELECT after_image FROM throws WHERE observation=?",
                                   (observation,)).fetchone()[0]
                (folder / f"{key}.jpg").write_bytes(image)
            (folder / "manifest.json").write_text(json.dumps({
                "scoreThreshold": self.threshold, "epochs": 4, "samples": samples,
                "minimumReduction": self.reduction,
            }))
            with (folder / "worker.log").open("wb") as log:
                self.worker = subprocess.Popen(
                    [str(self.interpreter), "-B", str(self.root / "training/vision_worker.py"),
                     str(folder)], cwd=self.root, stdout=log, stderr=subprocess.STDOUT,
                )
                while self.worker.poll() is None:
                    if self.vision.stop.wait(1):
                        self.worker.terminate()
                        self.worker.wait()
                        phase = "Interrupted"
                        break
                else:
                    if self.worker.returncode == 0:
                        phase = json.loads((folder / "progress.json").read_text())["phase"]
                    else:
                        detail = f"Worker exited with status {self.worker.returncode}."
        except (OSError, ValueError, sqlite3.Error) as error:
            detail = str(error)
        finally:
            self.worker = None
            # Keep source images in the gameplay archive only after local training.
            for photo in temporary_photos:
                try:
                    photo.unlink(missing_ok=True)
                except OSError as error:
                    phase, detail = "Failed", f"Could not remove temporary photo: {error}"
            if phase == "Approved" and not self.tips_current(db, "retraining", base, evidence):
                phase = "Evidence invalidated"
            with db:
                db.execute("UPDATE training_jobs SET phase=?, updated=?, detail=? WHERE id=? AND phase='Running'",
                           (phase, time.time(), detail, number))
