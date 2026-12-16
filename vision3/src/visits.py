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

"""Associate one stable board cycle with one confirmed X01 visit, off the camera thread."""

import hashlib
import json
import logging
import time
import uuid

import cv2
import numpy as np

from src.board import score_from_keypoints, warp_points
from src.score_head import features, normalize
from src.vision import Vision


def log(event, **fields):
    """Emit machine-readable diagnostics without image data or player names."""
    logging.getLogger("vision3.learning").info(json.dumps(dict(at=time.time(), event=event, **fields)))


def validate_event(body):
    """Reject malformed input before it enters the ordered event queue."""
    if not isinstance(body, dict) or body.get("action") not in ("open", "dart", "confirm", "cancel"):
        raise ValueError("Invalid visit event")
    for field in ("game", "turn", "player"):
        if not isinstance(body.get(field), str) or not 0 < len(body[field]) <= 128:
            raise ValueError("Invalid visit identity")
    if body["action"] == "confirm":
        scores = body.get("scores")
        if not isinstance(scores, list) or len(scores) != 3:
            raise ValueError("Confirm exactly three scores")
        for value in scores:
            normalize(value)
    return {k: body[k] for k in ("game", "turn", "player", "action", "scores") if k in body}


def initialize(db):
    """Version the local archive separately from gameplay and the detector's training tables."""
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version > 1:
        raise ValueError("This archive needs a newer Vision 3 worker")
    db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS images(hash TEXT PRIMARY KEY, jpeg BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS visits(
            id TEXT PRIMARY KEY, game TEXT, turn TEXT, player TEXT, kind TEXT, captured REAL,
            image TEXT REFERENCES images(hash), metadata TEXT, original TEXT, labels TEXT,
            reason TEXT, split TEXT, vector BLOB, base BLOB, fingerprint BLOB,
            revision INTEGER DEFAULT 1, trained INTEGER DEFAULT 0, updated REAL,
            UNIQUE(game,turn,kind));
        CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, at REAL, event TEXT, details TEXT);
        CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS models(id TEXT PRIMARY KEY, parent TEXT, created REAL,
            base TEXT, weights BLOB, metrics TEXT, decision TEXT);
        CREATE TABLE IF NOT EXISTS members(model TEXT, sample TEXT, revision INTEGER, split TEXT,
            PRIMARY KEY(model,sample));
        CREATE TABLE IF NOT EXISTS progress(base TEXT PRIMARY KEY, state TEXT, weights BLOB);
        CREATE INDEX IF NOT EXISTS visit_state ON visits(reason,split,updated);
        CREATE INDEX IF NOT EXISTS audit_game ON audit(json_extract(details,'$.game'), seq);
        PRAGMA user_version=1;
    """)


def audit(db, event, **info):
    """Persist label changes and model decisions in the same transaction as the update."""
    db.execute("INSERT INTO audit(at,event,details) VALUES(?,?,?)", (time.time(), event, json.dumps(info)))
    log(event, **info)


def proposed_tip(mask, frame):
    """Match one confident full-frame detection to an end of an elongated change.

    Geometry and detector coordinates are normalized to the original JPEG. Only
    the endpoint comparison uses the 256-pixel cropped or rectified mask.
    These experimental proposals never enter the detector training tables.
    """
    points = cv2.findNonZero(mask)
    if points is None or len(points) < 40:
        return None
    center, axes, variance = cv2.PCACompute2(points.reshape(-1, 2).astype(np.float32), mean=None)
    if variance[0, 0] < 4 * variance[1, 0]:
        return None
    distances = (points.reshape(-1, 2) - center) @ axes[0]
    ends = center + np.array([distances.min(), distances.max()])[:, None] * axes[0]
    metadata = frame["metadata"]
    region = metadata.get("crop")
    width, height = metadata["dimensions"]
    matches = []
    for x, y, confidence in frame["tips"]:
        if confidence < .8 or not (0 <= x <= 1 and 0 <= y <= 1):
            continue
        if isinstance(region, dict):
            view = warp_points(np.array([[x, y]]), np.asarray(region["matrix"]))[0]
        else:
            left, top, w, h = Vision.bounds(width, height, region)
            view = np.array([(x * width - left) / w, (y * height - top) / h])
        if np.min(np.linalg.norm(ends - view * 256, axis=1)) <= 9:
            matches.append([x, y, confidence])
    if len(matches) != 1:
        return None
    x, y, confidence = matches[0]
    _, fields = score_from_keypoints(np.asarray(metadata["anchors"]), np.array([[x, y]]))
    if not fields:
        return None
    return dict(x=x, y=y, confidence=confidence, field=normalize(fields[0][1]))


class Archive:
    """Single writer for stable frames, undos and confirmations in arrival order."""

    def __init__(self, db, options):
        self.db = db
        self.options = options
        self.game = None
        self.visit = self.removal = self.pending = None
        self.limit = False
        self.reset()

    def reset(self):
        """Invalidate all image evidence after loss of calibration, camera or game."""
        self.previous = self.baseline = self.anchor = self.candidate = None
        self.removal = self.pending = None
        self.stable = 0
        self.last = self.cleared = -100
        self.cleared_frame = None
        self.sequence = []
        self.source = None
        self.blocked = False
        self.stage = "Waiting for board"

    def expire(self, now):
        """Report a missed confirmation even when the camera stops returning frames."""
        if self.pending and now - self.pending[0] > 2:
            event = self.pending[1]
            audit(self.db, "quarantined", game=event["game"], turn=event["turn"],
                  reason="unsettled", detail=self.stage)
            self.pending = None

    def event(self, event, now):
        """Correct existing metadata in place. Never bind a correction to a later board."""
        game, turn, action = (event[k] for k in ("game", "turn", "action"))
        if self.game != game:
            self.reset()
            self.visit = None
            self.game = game
        if action in ("open", "dart"):
            if self.visit and self.visit["turn"] != turn and self.candidate and not self.pending:
                self.candidate = None
                self.blocked = True
            self.visit = event
            return
        self.pending = None
        prior = self.db.execute(
            """SELECT id,original,reason FROM visits
            WHERE game=? AND turn=? AND kind='manual'""",
            (game, turn),
        ).fetchone()
        if prior:
            sid, original, reason = prior
            if action == "cancel":
                if reason != "cancelled":
                    self.db.execute(
                        "UPDATE visits SET reason='cancelled', revision=revision+1, updated=? WHERE id=?",
                        (now, sid),
                    )
                    audit(self.db, "cancelled", game=game, turn=turn, sample=sid, previous=original)
            elif reason == "cancelled":
                labels = [normalize(v) for v in event["scores"]]
                self.db.execute(
                    """UPDATE visits SET original=?,labels=?,reason=json_extract(metadata,'$.quality'),
                    revision=revision+1,updated=? WHERE id=?""",
                    (json.dumps(event["scores"]), json.dumps(labels), now, sid),
                )
                audit(self.db, "corrected", game=game, turn=turn, sample=sid, previous=original, labels=labels)
            elif json.loads(original) != event["scores"]:
                self.db.execute(
                    "UPDATE visits SET reason='conflict',revision=revision+1,updated=? WHERE id=?", (now, sid)
                )
                audit(self.db, "quarantined", game=game, turn=turn, sample=sid, reason="conflict")
            return
        if action == "cancel":
            self.candidate = None
            self.blocked = True
            return
        if not self.visit or event["turn"] != self.visit["turn"] or event["player"] != self.visit["player"]:
            audit(self.db, "quarantined", game=game, turn=turn, reason="unmatched turn")
            return
        # A previous settled image may show only the first throw. Wait for any
        # motion already seen by the camera to settle before attaching labels.
        if (self.candidate and self.stable >= 2 and not self.blocked
                and 0 <= now - self.candidate["at"] <= 12 and now - self.last <= 2):
            self.confirm(event, self.candidate)
        elif not self.blocked and now - self.last < 2:
            self.pending = (now, event)
        else:
            audit(self.db, "quarantined", game=game, turn=turn, reason="no reliable frame")

    def confirm(self, event, frame):
        """Consume this board once, even if a different player immediately submits scores."""
        self.visit = None
        self.save(event, frame, "manual")
        if self.cleared <= frame["at"]:
            self.sequence = []
        self.removal = event if not frame["quality"] else None
        self.pending = self.candidate = None
        self.blocked = True
        if self.cleared > frame["at"]:
            if self.removal and self.cleared_frame and not self.cleared_frame["quality"]:
                self.save(event, self.cleared_frame, "empty")
            self.blocked = False
            self.removal = None

    def frame(self, encoded, result, at, context):
        """Track a stable calibrated empty → occupied → removed cycle with a bounded delay."""
        if not self.game:
            return
        source = (context["camera"], context["model"], str(context.get("crop")), context.get("reference"), context.get("epoch"))
        if source != self.source or at - self.last > 3:
            self.reset()
            self.source = source
        self.last = at
        self.expire(at)
        if not encoded:
            self.reset()
            return
        if not result.get("board"):
            self.stage = "Board not detected"
            self.stable = 0
            if self.candidate and at - self.candidate["at"] > 2:
                self.candidate = None
            return
        image = cv2.imdecode(np.frombuffer(encoded, np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            self.reset()
            return
        # Compare the detector crop but retain the original full-resolution JPEG.
        view, _, _ = Vision.framed(image, context.get("crop"))
        gray = Vision.gray(view)
        anchors = np.asarray(result["board"]["anchors"])
        if self.anchor is not None and np.max(np.linalg.norm(anchors - self.anchor, axis=1)) > 0.04:
            self.reset()
            return
        stable = self.previous is not None and Vision.difference(gray, self.previous).mean() < 0.001
        self.stable = self.stable + 1 if stable else 0
        self.previous = gray
        darts = result["darts"]
        # Tip count, positions and confidence can fluctuate on a stationary board.
        # They are detector features, never evidence that a manual visit is complete.
        if self.stable < 2:
            self.stage = "Waiting for stable image"
            return
        if self.anchor is None:
            self.anchor = anchors
        # A provisional reference is never itself a training label. Confirm removal
        # only after a complete manual visit and a return to the same board.
        if self.baseline is None:
            self.stage = "Waiting for empty board"
            if not darts or context["verifiedEmpty"]:
                self.baseline = gray
                if self.options.get("sequence"):
                    self.sequence = [dict(gray=gray, jpeg=encoded, at=at, shape=image.shape)]
            return
        mask = Vision.difference(gray, self.baseline)
        change = float(mask.mean())
        # A verified empty board or unchanged baseline cannot be a new manual
        # sample, even if the detector hallucinates tips. Keep the last occupied
        # image for delayed score entry until the next visible board change.
        clear = context["verifiedEmpty"] or not mask.any()
        if not clear:
            self.candidate = None
        vector = features(result, gray)
        if vector is None:
            self.stage = "Detector features unavailable"
            return
        quality = ""
        if (
            cv2.Laplacian(cv2.resize(cv2.cvtColor(view, cv2.COLOR_BGR2GRAY), (512, 512)), cv2.CV_32F).var()
            < 12
        ):
            quality = "blur"
        elif not 20 < gray.mean() < 235 or change > 0.12:
            quality = "obscured"
        frame = dict(
            at=at,
            jpeg=encoded,
            gray=gray,
            vector=vector,
            quality=quality,
            metadata=dict(
                context,
                dimensions=list(image.shape[1::-1]),
                anchors=anchors.tolist(),
                brightness=float(gray.mean()),
                change=change,
                scores=[d["label"] for d in darts],
                confidence=[d["confidence"] for d in darts],
            ),
        )
        if clear:
            self.stage = "Board clear"
            if self.options.get("sequence") and not quality:
                self.sequence = [dict(gray=gray, jpeg=encoded, at=at, shape=image.shape)]
            else:
                self.sequence = []
            self.cleared = at
            self.cleared_frame = frame
            if self.pending and self.candidate and 0 <= at - self.candidate["at"] <= 12:
                self.confirm(self.pending[1], self.candidate)
                return
            if self.removal:
                if not quality:
                    self.save(self.removal, frame, "empty")
                self.removal = None
            self.blocked = False
            return
        if self.blocked:
            self.stage = "Remove darts"
            return
        # The newest stable occupied frame supersedes earlier throws. Only
        # validate_event's three-score confirmation can turn it into a label.
        self.stage = frame["quality"] or "Ready for scores"
        if self.sequence and self.options.get("sequence"):
            frame["shape"] = image.shape
            frame["tips"] = [(float(d["x"]), float(d["y"]), float(d["confidence"])) for d in darts]
            previous = self.sequence[-1]
            delta = Vision.difference(gray, previous["gray"])
            if quality or image.shape != previous["shape"]:
                self.sequence = []
            elif delta.mean() >= .001:
                # Reject removal, extra changes and large obstructions. Never
                # truncate to three and silently shift the score order.
                lost = (Vision.difference(previous["gray"], self.baseline) > 0) & (mask == 0)
                if len(self.sequence) >= 4 or delta.mean() > .04 or lost.mean() >= .001:
                    self.sequence = []
                else:
                    self.sequence.append(frame)
            if len(self.sequence) == 4:
                # Preserve the sequence during delayed entry after removal.
                frame["preceding"] = self.sequence[:3]
        self.candidate = frame
        if self.pending and at >= self.pending[0]:
            self.confirm(self.pending[1], frame)

    def save_sequence(self, frame, remaining):
        """Store the three preceding JPEGs only if all fit. The visit owns the final JPEG."""
        steps, missing = [], {}
        frames = [*frame["preceding"], frame]
        for item in frames:
            digest = hashlib.sha256(item["jpeg"]).hexdigest()
            if not self.db.execute("SELECT 1 FROM images WHERE hash=?", (digest,)).fetchone():
                missing[digest] = item["jpeg"]
            steps.append(dict(image=digest, at=item["at"]))
        if sum(map(len, missing.values())) > remaining:
            return None
        # Score the actual saved JPEGs, including the latest settled final frame.
        for step, before, after in zip(steps[1:], frames, frames[1:]):
            delta = Vision.difference(after["gray"], before["gray"])
            step.update(tip=proposed_tip(delta, after), anchors=after["metadata"]["anchors"])
        self.db.executemany("INSERT INTO images VALUES(?,?)", missing.items())
        return steps

    def save(self, event, frame, kind):
        """Content-address original JPEGs. Quarantine similar images without deleting history."""
        raw = frame["jpeg"]
        digest = hashlib.sha256(raw).hexdigest()
        at = frame["at"]
        game, turn = event["game"], event["turn"]
        if self.db.execute(
            "SELECT 1 FROM visits WHERE game=? AND turn=? AND kind=?", (game, turn, kind)
        ).fetchone():
            return
        if self.db.execute("SELECT 1 FROM visits WHERE image=?", (digest,)).fetchone():
            audit(self.db, "quarantined", game=game, turn=turn, kind=kind, reason="duplicate")
            return
        used = self.db.execute("SELECT coalesce(sum(length(jpeg)),0) FROM images").fetchone()[0]
        extra = 0 if self.db.execute("SELECT 1 FROM images WHERE hash=?", (digest,)).fetchone() else len(raw)
        remaining = self.options["storageMB"] * 1048576 - used - extra
        if remaining < 0:
            self.limit = True
            audit(self.db, "storage limit", game=game, turn=turn, kind=kind)
            return
        self.limit = False
        original = event["scores"] if kind == "manual" else ["EMPTY_BOARD"]
        labels = [normalize(v) for v in original] if kind == "manual" else original
        reason = frame["quality"]
        fingerprint = cv2.resize(frame["gray"], (64, 64), interpolation=cv2.INTER_AREA).ravel()
        for prior, prior_labels in self.db.execute(
            "SELECT fingerprint,labels FROM visits WHERE kind=? AND reason='' ORDER BY updated DESC LIMIT 100",
            (kind,),
        ):
            if sorted(json.loads(prior_labels)) != sorted(labels):
                continue
            if cv2.absdiff(fingerprint, np.frombuffer(prior, np.uint8)).mean() < 1.0:
                reason = "near duplicate"
                break
        if reason and self.options["retention"] == "accepted":
            audit(self.db, "quarantined", game=game, turn=turn, kind=kind, reason=reason)
            return
        # Apply optional review after quality retention, so good frames can wait
        # for approval even when the user discards automatic quality rejects.
        if self.options.get("review") and not reason:
            reason = "awaiting review"
        sid = uuid.uuid4().hex
        # Split by game to keep adjacent views of the same game together.
        split = "validation" if int(hashlib.sha256(game.encode()).hexdigest(), 16) % 5 == 0 else "train"
        x, base = frame["vector"]
        metadata = dict(
            frame["metadata"],
            quality=reason,
            schema=1,
            source="manual" if kind == "manual" else "verified-removal",
        )
        self.db.execute("INSERT OR IGNORE INTO images VALUES(?,?)", (digest, raw))
        if kind == "manual" and self.options.get("sequence") and frame.get("preceding"):
            steps = self.save_sequence(frame, remaining)
            if steps:
                metadata["sequence"] = steps
        self.db.execute(
            """INSERT INTO visits(id,game,turn,player,kind,captured,image,metadata,original,labels,
            reason,split,vector,base,fingerprint,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                sid,
                game,
                turn,
                event["player"],
                kind,
                at,
                digest,
                json.dumps(metadata),
                json.dumps(original),
                json.dumps(labels),
                reason,
                split,
                x.tobytes(),
                base.tobytes(),
                fingerprint.tobytes(),
                time.time(),
            ),
        )
        log("captured", sample=sid, image=digest)
        audit(
            self.db,
            "quarantined" if reason else "accepted",
            sample=sid,
            kind=kind,
            game=game,
            turn=turn,
            labels=labels,
            reason=reason,
            captured=at,
            image=digest,
        )
