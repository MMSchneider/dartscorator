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

"""Bounded Vision 3 ingestion and a cooperative, low-priority residual training worker."""

from collections import Counter
from contextlib import closing
import hashlib
import json
import logging
import os
from pathlib import Path
import queue
import sqlite3
import threading
import time
import uuid

import cv2
import numpy as np
import psutil

from src import score_head as head
from src.vision import Vision
from src.visits import (
    Archive, MIN_VALIDATION_EMPTY, MIN_VALIDATION_VISITS, VALIDATION_LIMIT,
    audit, detector_example, initialize, log, needs_validation, review_position, revisit_sequence,
    sample_counts, tip_view, validate_event,
)

DEFAULTS = dict(
    collection=True,
    sequence=False,
    training=True,
    minimum=24,
    batch=8,
    interval=60,
    cpu=60,
    storageMB=2048,
    retention="all",
    review=False,
    minGain=0.01,
    rollback=0.1,
    maxHeadMs=4,
    gpu=False,
)
LIMITS = dict(
    minimum=(1, 10000),
    batch=(1, 32),
    interval=(5, 86400),
    cpu=(1, 100),
    storageMB=(1, 1000000),
    minGain=(0.001, 1),
    rollback=(0.01, 1),
    maxHeadMs=(0.1, 100),
)


def validate_settings(changes):
    """Allow only documented units and ranges. GPU training is unavailable on this backend."""
    if not isinstance(changes, dict):
        raise ValueError("Expected settings")
    for key, value in changes.items():
        if key in LIMITS:
            lo, hi = LIMITS[key]
            if (
                type(value) not in (int, float)
                or not lo <= value <= hi
                or (type(DEFAULTS[key]) is int and type(value) is not int)
            ):
                raise ValueError("Invalid " + key)
        elif key == "retention" and value in ("all", "accepted"):
            continue
        elif (
            key not in ("collection", "training", "gpu", "review", "sequence")
            or type(value) is not bool
            or (key == "gpu" and value)
        ):
            raise ValueError("Unsupported option: " + key)
    return changes


def setting(db, key, fallback=None):
    """Read one JSON setting without deserializing executable model objects."""
    row = db.execute("SELECT value FROM config WHERE key=?", (key,)).fetchone()
    return json.loads(row[0]) if row else fallback


def store(db, key, value):
    """Persist a setting in the caller's transaction."""
    db.execute("INSERT OR REPLACE INTO config VALUES(?,?)", (key, json.dumps(value)))


def examples(db, base, split, limit=1024, after=0, resume=None):
    """Replay bounded, class-balanced history. Keep validation order independent of predictions."""
    # Prioritize new revisions and rotate replay history on subsequent runs.
    order = "updated, id" if split == "validation" else "(revision>trained) DESC, trained, random()"
    if after:
        order = "updated DESC"
    columns = "id,revision,labels,vector,base,metadata"
    if resume:
        # Resume the exact previous members even when new games have since arrived.
        rows = db.execute(
            f"""SELECT {columns} FROM visits
              WHERE reason='' AND split=? AND json_extract(metadata,'$.model')=?
              AND id IN (SELECT json_extract(value,'$[0]') FROM json_each(?))""",
            (split, base, json.dumps(resume)),
        )
    else:
        rows = db.execute(
            f"""SELECT {columns} FROM visits
            WHERE reason='' AND split=? AND updated>=? AND json_extract(metadata,'$.model')=?
            ORDER BY {order} LIMIT ?""",
            (split, after, base, limit),
        )
    data = []
    for sid, revision, labels, vector, logits, metadata in rows:
        scores = json.loads(labels)
        y = head.target([] if scores == ["EMPTY_BOARD"] else scores)
        x = np.frombuffer(vector, np.float32)
        b = np.frombuffer(logits, np.float32)
        if x.size != head.INPUTS or b.size != head.OUTPUTS or not np.isfinite(x).all():
            continue
        data.append((sid, revision, (x, b, y), scores, int(json.loads(metadata)["brightness"] // 32)))
    return data


def balanced(rows, seed):
    """Weight rare fields, combinations and illumination bins while bounding repetition."""
    counts = Counter(k for row in rows for k in row[3])
    combinations = Counter(tuple(sorted(row[3])) for row in rows)
    lighting = Counter(row[4] for row in rows)
    rng = np.random.default_rng(seed)
    weights = np.array(
        [
            (min(counts[k] for k in row[3]) * combinations[tuple(sorted(row[3]))] * lighting[row[4]])
            ** (-0.25)
            for row in rows
        ]
    )
    return rng.choice(len(rows), len(rows), p=weights / weights.sum())


class Learning:
    """Share immutable heads with inference and serialize archive edits through SQLite."""

    def __init__(self, path, vision):
        self.path = Path(path)
        self.vision = vision
        self.base = vision.model
        self.rollback_request = threading.Event()
        # A reset fences both background writers while leaving camera inference independent.
        self.resetting = threading.Event()
        self.ingest_lock = threading.Lock()
        self.training_lock = threading.Lock()
        self.reset_at = 0.0
        self.stop = threading.Event()
        self.events = queue.Queue(128)
        self.frames = queue.Queue(2)
        self.status_text = "idle"
        self.error = ""
        self.busy_until = self.last_frame = self.slow_until = 0.0
        self.camera_ms = self.score_ms = self.cpu = self.memory = self.rate = 0.0
        self.last_game = 0.0
        self.auto_camera = False
        self.camera_epoch = 0
        self.last_browser = -100.0
        self.last_monitor = self.last_cpu = 0.0
        self.last_evaluation = 0.0
        self.active = (None, head.weights())
        self.prediction = None
        self.archive = None
        self.options = DEFAULTS.copy()
        self.threads = []
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not self.path.exists():
            self.path.touch(mode=0o600, exist_ok=False)
        db = self.connect()
        initialize(db)
        self.options.update(validate_settings(setting(db, "options", {})))
        self.reload(db)
        db.close()

    def connect(self):
        """Use a separate WAL connection per caller."""
        return sqlite3.connect(self.path, timeout=3)

    def reload(self, db):
        """Load only validated heads for this exact detector revision."""
        mid = setting(db, "active:" + self.base)
        row = db.execute(
            "SELECT weights FROM models WHERE id=? AND base=? AND decision='active'", (mid, self.base)
        ).fetchone()
        self.active = (mid, head.weights(row[0])) if row else (None, head.weights())
        self.prediction = None

    def start(self):
        """Separate image decoding from the training scheduler and the HTTP server."""
        for task in (self.ingest, self.train):
            thread = threading.Thread(target=task, daemon=True, name="vision3-" + task.__name__)
            self.threads.append(thread)
            thread.start()

    def close(self):
        """Drain ordered scoring events and leave the last committed checkpoint resumable."""
        self.stop.set()
        for thread in self.threads:
            thread.join(5)

    def configure(self, changes):
        """Persist switches independently and leave prior samples untouched."""
        validate_settings(changes)
        db = self.connect()
        try:
            with db:
                updated = {**self.options, **changes}
                store(db, "options", updated)
                audit(db, "settings", changes=changes)
            self.options = updated
            self.last_evaluation = 0.0
            if not updated["collection"]:
                self.last_game = 0
            if self.archive:
                self.archive.options = updated
                self.archive.limit = False
        finally:
            db.close()

    def submit(self, body):
        """Queue validated manual events without waiting for image I/O or training."""
        event = validate_event(body)
        if event["action"] == "confirm":
            latency = body.get("scoreMs")
            if type(latency) in (float, int) and 0 <= latency < 60000:
                self.score_ms = latency
        if event["action"] != "open":
            self.busy_until = time.monotonic() + 4
        if not self.vision.enabled or not self.options["collection"]:
            # Allow corrections to invalidate old labels even after capture stops.
            if event["action"] != "cancel":
                return False
        else:
            self.last_game = time.monotonic()
        try:
            self.events.put_nowait((event, time.time()))
        except queue.Full:
            self.error = "Scoring queue full. Check camera and storage."
            log("queue limit", game=event["game"], turn=event["turn"])
            raise
        return True

    def disconnect(self):
        """Fence off camera frames that precede a device failure or power change."""
        self.camera_epoch += 1
        self.prediction = None

    def observe(self, encoded, result, timestamp, elapsed, browser=False):
        """Keep optional collection failures out of both camera and browser inference."""
        try:
            self.enqueue_frame(encoded, result, timestamp, elapsed, browser)
        except Exception as error:
            self.failure(error)

    def enqueue_frame(self, encoded, result, timestamp, elapsed, browser=False):
        """Publish the auxiliary estimate and sample up to five JPEGs/s without retaining raw frames."""
        now = time.monotonic()
        self.camera_ms = elapsed * 1000
        if elapsed > 0.4:
            self.slow_until = now + 2
        if browser:
            self.last_browser = now
        if self.vision.model != self.base or now - self.last_frame < 0.2:
            return
        self.last_frame = now
        if not self.active[0] and (not self.options["collection"] or now - self.last_game > 35):
            return
        context = dict(
            model=self.base,
            activeHead=self.active[0],
            epoch=self.camera_epoch,
            camera="browser" if browser else str(self.vision.camera),
            crop=None if browser else result.get("_correction") or self.vision.region,
            verifiedEmpty=not browser and self.vision.state == "Empty board",
            reference=None if browser else result.get("referenceRevision"),
        )
        try:
            self.frames.put_nowait((encoded, result, timestamp, context))
        except queue.Full:
            pass  # Dropping camera frames never drops a queued score correction.

    def failure(self, error):
        """Keep gameplay and the original network available after worker errors."""
        self.error = str(error)[:250]
        self.status_text = "error"
        logging.exception("Vision 3 learning worker failure")
        log("failure", message=self.error)

    def ingest(self):
        """Bind visits to recent frames and release the automatic camera after game heartbeats stop."""

        db = self.connect()
        archive = self.archive = Archive(db, self.options)
        while not self.stop.is_set() or not self.events.empty():
            try:
                now = time.monotonic()
                collecting = (
                    self.options["collection"]
                    and self.vision.enabled
                    and self.last_game > 0
                    and now - self.last_game < 35
                )
                if collecting and self.vision.camera is None and now - self.last_browser > 5:
                    self.vision.game_camera(True)
                    self.auto_camera = True
                if self.resetting.is_set():
                    self.stop.wait(.025)
                    continue
                with self.ingest_lock:
                    if archive.source and archive.source[-1] != self.camera_epoch:
                        archive.reset()
                    if not collecting:
                        if self.auto_camera:
                            self.vision.game_camera(False)
                            self.auto_camera = False
                        archive.reset()
                        archive.game = None
                    while not self.events.empty():
                        event, at = self.events.get_nowait()
                        if at >= self.reset_at:
                            with db:
                                archive.event(event, at)
                    try:
                        image, result, at, context = self.frames.get(timeout=0.1)
                    except queue.Empty:
                        with db:
                            archive.expire(time.time())
                        continue
                    if context["epoch"] != self.camera_epoch or at < self.reset_at:
                        continue
                    if collecting and time.time() - at < 2:
                        with db:
                            archive.frame(image, result, at, context)
                    mid, matrix = self.active
                    self.prediction = None
                    if mid and result.get("board"):
                        raw = cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)
                        view, _, _ = Vision.framed(raw, context.get("crop"))
                        vector = head.features(result, Vision.gray(view))
                        if vector:
                            self.prediction = dict(
                                head.decode(head.probabilities(*vector, matrix)), version=mid, at=at
                            )
            except Exception as error:
                self.failure(error)
                archive.reset()
                self.stop.wait(0.5)
        db.close()

    def current_estimate(self):
        """Never present a previous camera session or inactive model as a current estimate."""
        estimate = self.prediction
        if (
            estimate
            and estimate["version"] == self.active[0]
            and time.time() - estimate["at"] < 2
            and self.vision.enabled
        ):
            return estimate
        return None

    def feedback(self, game):
        """Read committed manual visits only. Empty images, queue receipts and rejects never earn a check."""
        db = self.connect()
        try:
            db.execute("BEGIN")
            count = db.execute(
                "SELECT count(*) FROM visits WHERE game=? AND kind='manual' AND reason=''", (game,)
            ).fetchone()[0]
            row = db.execute("""
                SELECT a.seq, a.event, a.details, v.reason, a.at FROM audit a
                LEFT JOIN visits v ON v.id=json_extract(a.details,'$.sample')
                WHERE json_extract(a.details,'$.game')=?
                  AND coalesce(v.kind,json_extract(a.details,'$.kind'),'manual')='manual'
                ORDER BY a.seq DESC LIMIT 1""", (game,)).fetchone()
        finally:
            db.close()
        outcome = None
        if row:
            seq, event, details, reason, at = row
            info = json.loads(details)
            saved = event in ("accepted", "corrected") and reason == ""
            outcome = dict(seq=seq, saved=saved, age=max(0, time.time()-at),
                           reason=reason or info.get("detail") or info.get("reason") or event)
        archive = self.archive
        active = bool(archive and archive.game == game and self.vision.enabled
                      and self.options["collection"] and time.monotonic() - self.last_game < 35)
        return dict(count=count, outcome=outcome, active=active,
                    pending=bool(active and archive.pending), stage=archive.stage if active else "",
                    camera=self.vision.ready, mode=self.vision.mode, collection=self.options["collection"],
                    training=self.options["training"], worker=self.status_text,
                    limit=bool(archive and archive.limit), error=bool(self.error))

    def camera_accuracy(self):
        """Compare frozen detector field sets with keypad labels on eligible visits only.

        These are observational results from different visits, never an activation gate.
        Include missing and extra tips as mismatches. Keep raw labels and photos private.
        """
        counts = {}
        with closing(self.connect()) as db:
            rows = db.execute("""SELECT json_extract(metadata,'$.camera'),
                json_type(metadata,'$.crop.matrix'), json_extract(metadata,'$.scores'),labels
                FROM visits WHERE kind='manual' AND reason='' AND json_extract(metadata,'$.model')=?
                AND json_type(metadata,'$.scores')='array'""", (self.base,))
            for camera, matrix, scores, labels in rows:
                if not camera or camera == "browser":
                    continue
                key = (camera, matrix == "array")
                metric = counts.setdefault(key, dict(camera=camera, corrected=key[1], matches=0,
                                                     total=0, fields=0, entered=0))
                truth = json.loads(labels)
                metric["entered"] += len(truth)
                metric["total"] += 1
                try:
                    predicted = sorted(head.normalize(value) for value in json.loads(scores))
                except ValueError:
                    continue
                # Each prediction can satisfy only one entry, including repeated singles.
                metric["fields"] += sum((Counter(predicted) & Counter(truth)).values())
                if predicted == sorted(truth):
                    metric["matches"] += 1
        return [counts[key] for key in sorted(counts)]

    def gallery(self, page, group):
        """List twelve gameplay captures per page, without exposing player IDs, blobs or paths."""
        conditions = {"all": "1", "tips": "json_array_length(metadata, '$.sequence')=4",
                      "review": "reason!=''", "train": "reason='' AND split='train'",
                      "validation": "reason='' AND split='validation'"}
        if group not in conditions or not 0 <= page <= 1000000:
            raise ValueError("Invalid image filter or page.")
        where = conditions[group] + " AND image IS NOT NULL"
        with closing(self.connect()) as db:
            db.execute("BEGIN")
            snapshot = self.archive_snapshot(db)
            count = db.execute("SELECT count(*) FROM visits WHERE " + where).fetchone()[0]
            page = min(page, max(0, (count - 1) // 12))
            rows = db.execute(f"""SELECT id, captured, labels, reason, split, revision, trained,
                json_extract(metadata,'$.model'), json_type(metadata,'$.crop') IN ('array','object'),
                metadata FROM visits WHERE {where}
                ORDER BY captured DESC, id DESC LIMIT 12 OFFSET ?""", (page * 12,))
            items = []
            for sid, at, labels, reason, split, rev, trained, model, framed, raw in rows:
                metadata = json.loads(raw)
                items.append(dict(id=sid, captured=at, labels=json.loads(labels), reason=reason,
                                  split=split, revision=rev, trained=trained >= rev, compatible=model == self.base,
                                  framed=bool(framed), **self.tip_details(metadata, json.loads(labels), reason),
                                  sequence=self.sequence_status(metadata.get("sequence"), labels, reason)))
        return dict(items=items, page=page, total=count, review=self.options["review"], archive=snapshot)

    @staticmethod
    def tip_diagnostics(metadata):
        """Expose only proposed tip diagnostics, without player information or image hashes."""
        tips = []
        for step in metadata.get("sequence", [])[1:]:
            tip = step.get("tip")
            tips.append(dict(field=tip["field"], confidence=tip["confidence"], source=tip.get("source", "detector"),
                             original=[tip["x"], tip["y"]],
                             framed=tip_view(tip["x"], tip["y"], metadata).tolist()) if tip else None)
        return tips

    @staticmethod
    def sequence_status(steps, labels, reason):
        """Compare proposals with current ordered labels so corrections never leave stale matches."""
        if not steps:
            return []
        return [bool(not reason and step.get("review") != "reject" and step["tip"] and step["tip"]["field"] == label and label != "0")
                for step, label in zip(steps[1:], json.loads(labels))]

    def photo(self, sid, thumbnail, framed=False, step=3):
        """Return the original JPEG or render the detector view saved with this visit.

        Decode at native resolution before applying the historical crop so that even
        small off-center views match inference. Never use the current camera settings.
        """
        if step not in range(4):
            raise ValueError("Invalid throw number.")
        with closing(self.connect()) as db:
            row = db.execute("""SELECT jpeg, json_extract(metadata,'$.crop')
                FROM visits JOIN images ON hash=CASE WHEN ?=3 THEN image
                ELSE json_extract(metadata,?) END WHERE id=?""",
                (step, f"$.sequence[{step}].image", sid)).fetchone()
        if not row:
            raise LookupError("Image no longer exists.")
        region = json.loads(row[1]) if framed and row[1] else None
        if not thumbnail and not region:
            return row[0]
        mode = cv2.IMREAD_REDUCED_COLOR_2 if thumbnail and not region else cv2.IMREAD_COLOR
        image = cv2.imdecode(np.frombuffer(row[0], np.uint8), mode)
        if image is None:
            raise ValueError("Unreadable image.")
        image, _, _ = Vision.framed(image, region)
        if thumbnail and max(image.shape[:2]) > 420:
            scale = 420 / max(image.shape[:2])
            image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        quality = 82 if thumbnail else 95
        return cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()

    @staticmethod
    def archive_snapshot(db):
        """Bind confirmation to all visits and revisions, independent of filters or pagination."""
        digest = hashlib.sha256()
        count = 0
        for sid, revision, tip_rev in db.execute(
                "SELECT id, revision, json_extract(metadata,'$.tipRevision') FROM visits ORDER BY id"):
            digest.update(json.dumps([sid, revision, tip_rev]).encode())
            count += 1
        return dict(count=count, revision=digest.hexdigest())

    def reset_archive(self, revision):
        """Remove the entire X01 training set and derived heads, retaining settings and calibration."""
        self.resetting.set()
        try:
            with self.training_lock, self.ingest_lock, closing(self.connect()) as db:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    snapshot = self.archive_snapshot(db)
                    if revision != snapshot["revision"]:
                        raise LookupError("Captures changed. Check the new total and confirm again.")
                    for table in ("members", "progress", "models", "visits", "game_splits", "images", "audit"):
                        db.execute("DELETE FROM " + table)
                    db.execute("DELETE FROM config WHERE key LIKE 'active:%'")
                    audit(db, "archive reset", count=snapshot["count"])
                self.reset_at = time.time()
                self.disconnect()
                if self.archive:
                    self.archive.reset()
                    self.archive.game = self.archive.visit = None
                    self.archive.limit = False
                self.rollback_request.clear()
                self.reload(db)
                self.error = ""
                self.rate = self.last_evaluation = self.last_monitor = 0.0
                self.status_text = "idle"
                return snapshot["count"]
        finally:
            self.resetting.clear()

    def review_tip(self, payload):
        """Confirm, move or reject one archived tip without changing X01 score-model revisions."""
        sid, index, decision = payload.get("id"), payload.get("step"), payload.get("decision")
        if (not isinstance(sid, str) or type(index) is not int or index not in (1, 2, 3)
                or decision not in ("confirm", "reject") or type(payload.get("revision")) is not int
                or type(payload.get("tipRevision")) is not int):
            raise ValueError("Invalid tip review.")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT metadata,labels,revision,reason FROM visits WHERE id=?", (sid,)).fetchone()
            if not row or row[2] != payload["revision"]:
                raise LookupError("Capture changed. Reopen it before reviewing.")
            metadata, labels = json.loads(row[0]), json.loads(row[1])
            if metadata.get("tipRevision", 0) != payload["tipRevision"]:
                raise LookupError("Another review was saved. Reopen this capture.")
            if (len(metadata.get("sequence", [])) != 4 or row[3] in ("cancelled", "conflict")
                    or metadata["model"] != self.base):
                raise ValueError("This capture cannot be reviewed.")
            step = metadata["sequence"][index]
            tip = step.get("tip")
            if decision == "confirm":
                if payload.get("point") is not None:
                    tip = review_position(payload["point"], payload.get("framed"), metadata, step["anchors"])
                if not tip or tip["field"] == "0" or tip["field"] != labels[index - 1]:
                    raise ValueError("The point must match the entered field. Check the tip or reject it.")
                if index == 1 and payload.get("singleDart") is not True:
                    raise ValueError("Verify that exactly one dart is visible.")
                step.setdefault("proposal", step.get("tip"))
                step["tip"] = tip
            step["review"] = decision
            metadata["tipRevision"] = payload["tipRevision"] + 1
            detector_example(metadata)
            db.execute("UPDATE visits SET metadata=? WHERE id=?", (json.dumps(metadata), sid))
            audit(db, "tip review", sample=sid, step=index, decision=decision)
            return self.tip_details(metadata, labels, row[3])

    @staticmethod
    def tip_details(metadata, labels, reason):
        """Describe independent detector review and current score agreement to the gallery."""
        example = metadata.get("detectorExample")
        return dict(tips=Learning.tip_diagnostics(metadata), tipRevision=metadata.get("tipRevision", 0),
                    reviews=[step.get("review") for step in metadata.get("sequence", [])[1:]],
                    detectorMethod=example["method"] if example and example["field"] == labels[0] and not reason else None)

    def review_image(self, sid, revision, action):
        """Change eligibility or delete a gameplay image, retaining its original game split.

        Revision checks protect against concurrent undo, correction and review. A missing
        member invalidates dependent heads, just like a correction to an existing label.
        """
        if (not isinstance(sid, str) or type(revision) is not int or
                action not in ("approve", "exclude", "delete")):
            raise ValueError("Invalid review request.")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""SELECT image, reason, revision, kind, game, turn, metadata
                                FROM visits WHERE id=? AND image IS NOT NULL""", (sid,)).fetchone()
            if not row or row[2] != revision:
                raise LookupError("This capture has changed. Refresh the gallery.")
            digest, reason, _, kind, game, turn, raw = row
            if action == "delete":
                db.execute("DELETE FROM visits WHERE id=?", (sid,))
                # Empty boards and earlier throws may also belong to other visits.
                hashes = {digest, *(step["image"] for step in json.loads(raw).get("sequence", []))}
                db.executemany("""DELETE FROM images WHERE hash=?
                    AND NOT EXISTS (SELECT 1 FROM visits WHERE image=images.hash)
                    AND NOT EXISTS (SELECT 1 FROM visits, json_each(metadata,'$.sequence') AS step
                                    WHERE json_extract(step.value,'$.image')=images.hash)""",
                    [(key,) for key in hashes])
                event, reason = "deleted", "deleted"
            else:
                metadata = json.loads(raw)
                if reason in ("cancelled", "conflict") or metadata.get("model") != self.base:
                    raise ValueError("This capture cannot be used with the current labels or detector.")
                if (action == "approve") != bool(reason):
                    raise ValueError("The capture already has that review status.")
                metadata.setdefault("originalQuality", metadata.get("quality", ""))
                reason = "" if action == "approve" else "excluded"
                # A subsequent score correction must respect the reviewer's decision.
                metadata["quality"] = reason
                db.execute("""UPDATE visits SET reason=?, metadata=?, revision=revision+1, updated=?
                              WHERE id=?""", (reason, json.dumps(metadata), time.time(), sid))
                event = "accepted" if not reason else "excluded"
            audit(db, event, sample=sid, kind=kind, game=game, turn=turn, reason=reason, review=True)
        if action == "delete" and self.archive:
            self.archive.limit = False
        self.last_evaluation = 0

    def readiness(self, db):
        """Count eligible examples for this detector and the trainer’s bounded validation set."""
        counts = sample_counts(db, self.base)
        game = self.archive.game if self.archive and time.monotonic() - self.last_game < 35 else None
        row = db.execute("SELECT split FROM game_splits WHERE game=?", (game,)).fetchone() if game else None
        return dict(**counts, currentSplit=row[0] if row else None,
                    prioritizeValidation=needs_validation(counts, self.options["minimum"]),
                    compatible=self.vision.model == self.base,
                    resuming=bool(db.execute("SELECT 1 FROM progress WHERE base=?", (self.base,)).fetchone()))

    def status(self):
        """Return counts and measurements only. Images and individual labels remain private."""
        db = self.connect()
        try:
            db.execute("BEGIN")
            total, manual, empty, waiting, used, quarantine = db.execute("""SELECT count(*),
                count(*) FILTER(WHERE kind='manual'),count(*) FILTER(WHERE kind='empty'),
                count(*) FILTER(WHERE reason='' AND split='train' AND revision>trained),
                count(*) FILTER(WHERE trained>0),count(*) FILTER(WHERE reason!='') FROM visits""").fetchone()
            last = db.execute(
                "SELECT id,created,metrics,decision FROM models ORDER BY created DESC LIMIT 1"
            ).fetchone()
            image_bytes = db.execute("SELECT coalesce(sum(length(jpeg)),0) FROM images").fetchone()[0]
            return dict(
                settings=self.options,
                readiness=self.readiness(db),
                storageMiB=image_bytes / 1048576,
                total=total,
                manual=manual,
                empty=empty,
                waiting=waiting,
                used=used,
                quarantine=quarantine,
                limit=bool(self.archive and self.archive.limit),
                base=self.vision.model,
                active=self.active[0],
                candidate=last[0] if last else None,
                last=last[1] if last else None,
                validation=json.loads(last[2]) if last else None,
                decision=last[3] if last else None,
                worker=self.status_text,
                error=self.error,
                cpu=self.cpu,
                memoryMB=self.memory,
                rate=self.rate,
                cameraMs=self.camera_ms,
                scoreMs=self.score_ms,
                estimate=self.current_estimate(),
                captureStage=self.archive.stage if (
                    self.archive and self.archive.game and self.vision.ready
                    and self.vision.enabled and self.options["collection"]
                    and time.monotonic() - self.last_game < 35
                ) else None,
                cameraReady=self.vision.ready,
                enabled=self.vision.enabled,
            )
        finally:
            db.close()

    def paused(self, monitoring=False):
        """Check scoring activity, inference pressure and whole-host CPU before each batch."""
        now = time.monotonic()
        if now - self.last_cpu >= 0.5 and threading.current_thread().name == "vision3-train":
            self.cpu = psutil.cpu_percent()
            self.last_cpu = now
        return (
            self.resetting.is_set()
            or (not monitoring and not self.options["training"])
            or now < max(self.busy_until, self.slow_until)
            or self.cpu > self.options["cpu"]
            or self.vision.model != self.base
        )

    def train(self):
        """Run interruptible single-thread NumPy batches, with low OS priority where supported."""
        if hasattr(os, "setpriority") and os.sys.platform.startswith("linux"):
            try:
                os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), 15)
            except OSError:
                pass
        db = self.connect()
        process = psutil.Process()
        historical = True
        while not self.stop.wait(0.5):
            try:
                self.memory = process.memory_info().rss / 1048576
                with self.training_lock:
                    self.monitor(db)
                    if self.paused():
                        if self.status_text != "paused":
                            log("paused")
                        self.status_text = "paused"
                        continue
                    if self.status_text == "paused":
                        log("resumed")
                        self.status_text = "idle"
                    if historical and self.options["sequence"]:
                        # A damaged legacy image must never block normal score learning.
                        try:
                            historical = revisit_sequence(db)
                        except (cv2.error, ValueError, TypeError, KeyError, IndexError):
                            historical = False
                            log("sequence replay skipped", reason="invalid archive data")
                    if time.monotonic() >= self.last_evaluation:
                        finished = self.candidate(db)
                        self.last_evaluation = time.monotonic() + (self.options["interval"] if finished else 0)
            except Exception as error:
                db.rollback()
                self.failure(error)
                self.stop.wait(5)
        db.close()

    def candidate(self, db):
        """Checkpoint each epoch and discard stale checkpoints when labels change."""
        options = self.options
        prior = db.execute("SELECT state,weights FROM progress WHERE base=?", (self.base,)).fetchone()
        waiting = db.execute(
            """SELECT count(*) FROM visits WHERE reason='' AND split='train'
            AND revision>trained AND json_extract(metadata,'$.model')=?""",
            (self.base,),
        ).fetchone()[0]
        if not prior and waiting < options["minimum"]:
            self.status_text = "waiting for samples"
            return True
        state = json.loads(prior[0]) if prior else {}
        resume = state.get("rows")
        train = examples(db, self.base, "train", resume=resume)
        validation = examples(db, self.base, "validation", VALIDATION_LIMIT, resume=resume)
        if resume:
            records = {(r[0], r[1]): r for r in train + validation}
            if set(map(tuple, resume)) != set(records) or state["parent"] != self.active[0]:
                with db:
                    db.execute("DELETE FROM progress WHERE base=?", (self.base,))
                return False
            ordered = [records[tuple(k)] for k in resume]
            train, validation = ordered[: len(train)], ordered[len(train) :]
        if (
            not train
            or not any(r[3] == ["EMPTY_BOARD"] for r in train)
            or not any(r[3] != ["EMPTY_BOARD"] for r in train)
            or sum(r[3] == ["EMPTY_BOARD"] for r in validation) < MIN_VALIDATION_EMPTY
            or sum(r[3] != ["EMPTY_BOARD"] for r in validation) < MIN_VALIDATION_VISITS
        ):
            self.status_text = "waiting for replay and validation"
            return True
        mid, active = self.active
        identity = [[r[0], r[1]] for r in train + validation]
        if state.get("rows") == identity and state.get("parent") == mid:
            matrix = head.weights(prior[1]).copy()
        else:
            state = dict(rows=identity, parent=mid, epoch=0, id=uuid.uuid4().hex)
            matrix = active.copy()
            log("started", model=state["id"], samples=len(train))
        self.status_text = "training"
        start = time.monotonic()
        seen = 0
        for epoch in range(state["epoch"], 16):
            # Cover every recorded training member once before oversampling rare examples.
            indices = np.random.default_rng(0).permutation(len(train)) if epoch == 0 else balanced(train, epoch)
            for i in range(0, len(indices), options["batch"]):
                if self.stop.is_set() or self.paused() or self.options is not options:
                    return False
                tick = time.thread_time()
                batch = [train[j][2] for j in indices[i : i + options["batch"]]]
                head.step(matrix, *(np.stack(column) for column in zip(*batch)))
                seen += len(batch)
                self.rate = seen / max(0.001, time.monotonic() - start)
                self.stop.wait(max(0.005, (time.thread_time() - tick) * (100 / options["cpu"] - 1)))
            state["epoch"] = epoch + 1
            with db:
                db.execute(
                    "INSERT OR REPLACE INTO progress VALUES(?,?,?)",
                    (self.base, json.dumps(state), matrix.tobytes()),
                )
        if self.paused() or self.stop.is_set():
            return False
        holdout = [r[2] for r in validation]
        old = head.evaluate(holdout, active)
        if self.paused() or self.stop.is_set():
            return False
        new = head.evaluate(holdout, matrix)
        if self.paused() or self.stop.is_set():
            return False
        decision = "active" if head.acceptable(old, new, options) else "rejected"
        candidate = state["id"]
        with db:
            db.execute("DELETE FROM progress WHERE base=?", (self.base,))
            if (
                self.rollback_request.is_set()
                or self.paused()
                or self.options is not options
                or self.active[0] != mid
                or any(
                    db.execute("SELECT revision FROM visits WHERE id=?", (sid,)).fetchone() != (rev,)
                    for sid, rev in identity
                )
            ):
                return False
            log("validated", model=candidate, old=old, new=new)
            db.execute(
                "INSERT INTO models VALUES(?,?,?,?,?,?,?)",
                (
                    candidate,
                    mid,
                    time.time(),
                    self.base,
                    matrix.tobytes(),
                    json.dumps(dict(previous=old, candidate=new)),
                    decision,
                ),
            )
            db.executemany(
                "INSERT INTO members SELECT ?,id,revision,split FROM visits WHERE id=?",
                [(candidate, sid) for sid, rev in identity],
            )
            audit(db, "replayed", model=candidate, training=len(train), validation=len(validation))
            db.executemany(
                "UPDATE visits SET trained=? WHERE id=?", [(rev, sid) for sid, rev in identity[: len(train)]]
            )
            if decision == "active":
                store(db, "active:" + self.base, candidate)
            audit(db, decision, model=candidate, previous=old, candidate=new)
        log("completed", model=candidate, decision=decision)
        self.reload(db)
        self.status_text = "idle"
        self.error = ""
        return True

    def monitor(self, db):
        """Undo an activation on corrected evidence or regression on fresh manual observations."""
        mid, active = self.active
        if not mid:
            return
        parent, created = db.execute("SELECT parent,created FROM models WHERE id=?", (mid,)).fetchone()
        invalid = db.execute(
            """WITH RECURSIVE lineage(id) AS (
                            SELECT ? UNION ALL SELECT parent FROM models JOIN lineage USING(id) WHERE parent IS NOT NULL)
                            SELECT 1 FROM members m LEFT JOIN visits v ON m.sample=v.id
                            WHERE m.model IN (SELECT id FROM lineage) AND (v.id IS NULL OR m.revision!=v.revision) LIMIT 1""",
            (mid,),
        ).fetchone()
        if self.rollback_request.is_set():
            self.rollback_request.clear()
            invalid = True
        if not invalid:
            if self.paused(monitoring=True) or time.monotonic() - self.last_monitor < 30:
                return
            self.last_monitor = time.monotonic()
            fresh = examples(db, self.base, "validation", 64, created)
            if len(fresh) < 12:
                return
            prior = head.weights(
                db.execute("SELECT weights FROM models WHERE id=?", (parent,)).fetchone()[0]
                if parent
                else None
            )
            rows = [r[2] for r in fresh]
            before, after = head.evaluate(rows, prior), head.evaluate(rows, active)
            changes = [before["exact"] - after["exact"], after["falseEmpty"] - before["falseEmpty"]]
            if before["boards"] >= 3:
                changes.append(before["emptyRecall"] - after["emptyRecall"])
            if before["visits"] < 5 or max(changes) < self.options["rollback"]:
                return
        with db:
            db.execute("UPDATE models SET decision='rolled back' WHERE id=?", (mid,))
            store(db, "active:" + self.base, parent)
            audit(db, "rolled back", model=mid, restored=parent)
        self.reload(db)
