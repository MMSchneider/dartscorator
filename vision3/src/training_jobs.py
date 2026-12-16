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
import json
import shutil
import sqlite3
import subprocess
import threading
import time
from pathlib import Path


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
                CREATE TABLE IF NOT EXISTS model_decisions (
                    id INTEGER PRIMARY KEY, timestamp REAL, action TEXT, detail TEXT
                )
            """)
            vision.db.execute("""
                UPDATE training_jobs SET phase='Interrupted', updated=? WHERE phase='Running'
            """, (time.time(),))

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
                    runtime = folder / "candidate.keras"
                    progress = json.loads((folder / "progress.json").read_text())
                    digest = progress.get("artifactSha256")
                    if progress.get("phase") != "Approved" or not digest:
                        raise ValueError("Candidate approval evidence is unavailable.")
                    entry = {"checkpoint": str(folder / "candidate.weights.h5"),
                             "runtime": str(runtime), "version": "candidate.keras@" + digest[:12],
                             "sha256": digest}
            detector = self.load_model(entry)
            with self.vision.frame_lock, self.vision.lock:
                if boundary and self.vision.game is not None:
                    raise ValueError("The next game has already started.")
                if action == "activate":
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
        enabled = db.execute("SELECT value FROM settings WHERE key='retraining'").fetchone()
        eligible = db.execute("""
            SELECT
                (SELECT count(*) FROM samples WHERE json_extract(metadata, '$.split')='training') +
                (SELECT count(*) FROM confirmed_labels WHERE json_extract(metadata, '$.split')='training')
        """).fetchone()[0]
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
        return {"active": self.active["version"], "previous": self.previous["version"] if self.previous else None,
                "approved": approved, "decisions": decisions,
                "boundaryActivation": bool(automatic and json.loads(automatic[0])),
                "trainingPack": self.pack_status, "checking": self.checking, "enabled": bool(enabled and json.loads(enabled[0])), "missing": self.missing,
                "trigger": self.trigger, "eligible": eligible,
                "new": max(0, eligible - (rows[0][5] if rows else 0)), "history": history}

    def enable(self, enabled, setting="retraining"):
        with self.vision.db:
            self.vision.db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)",
                                   (setting, json.dumps(enabled)))

    def start(self):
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

    def run(self):
        if self.checking:
            self.probe()
        if self.missing:
            return
        idle_since = None
        with closing(sqlite3.connect(self.database)) as db:
            while not self.vision.stop.wait(2):
                with self.vision.lock:
                    status = self.status()
                    idle = self.vision.game is None and (
                        not self.vision.ready or self.vision.state == "Empty board"
                    )
                now = time.monotonic()
                idle_since = (idle_since or now) if idle else None
                if status["enabled"] and status["new"] >= self.trigger and idle_since and now - idle_since >= 60:
                    self.batch(db)
                    idle_since = None

    def batch(self, db):
        started = time.time()
        with self.vision.lock:
            checkpoint, base = self.checkpoint, self.vision.model
        with db:
            db.execute("BEGIN IMMEDIATE")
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
                                 len(negatives) + len(positives), "")).lastrowid
            db.executemany("INSERT INTO training_job_labels VALUES (?, ?)",
                           [(number, observation) for observation, _ in positives])
        folder = self.output / str(number)
        phase, detail = "Failed", ""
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
            with db:
                db.execute("UPDATE training_jobs SET phase=?, updated=?, detail=? WHERE id=? AND phase='Running'",
                           (phase, time.time(), detail, number))
