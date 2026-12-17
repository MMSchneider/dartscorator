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


# Keep the setup guide, sampling window and training gates in sync.
VALIDATION_LIMIT = 256
MIN_VALIDATION_VISITS = 5
MIN_VALIDATION_EMPTY = 3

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
        CREATE TABLE IF NOT EXISTS game_splits(
            game TEXT PRIMARY KEY, split TEXT NOT NULL CHECK(split IN ('train','validation')));
        INSERT OR IGNORE INTO game_splits(game,split)
            SELECT DISTINCT game,split FROM visits WHERE game IS NOT NULL;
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


def sample_counts(db, base):
    """Count eligible examples using the same model and validation window as training."""
    waiting, visits, empty, held = db.execute("""
        SELECT count(*) FILTER(WHERE split='train' AND reason='' AND revision>trained),
               count(*) FILTER(WHERE split='train' AND reason='' AND kind='manual'),
               count(*) FILTER(WHERE split='train' AND reason='' AND kind='empty'),
               count(*) FILTER(WHERE reason='awaiting review')
        FROM visits WHERE json_extract(metadata,'$.model')=?""", (base,)).fetchone()
    checks, clears = db.execute("""
        SELECT count(*) FILTER(WHERE kind='manual'), count(*) FILTER(WHERE kind='empty')
        FROM (SELECT kind FROM visits WHERE split='validation' AND reason=''
              AND json_extract(metadata,'$.model')=? ORDER BY updated,id LIMIT ?)""",
        (base, VALIDATION_LIMIT)).fetchone()
    return dict(waiting=waiting, visits=visits, empty=empty, review=held,
                validationVisits=checks, validationEmpty=clears,
                requiredVisits=MIN_VALIDATION_VISITS, requiredEmpty=MIN_VALIDATION_EMPTY)


def needs_validation(counts, minimum):
    """Prioritize held-out games only when both kinds of training evidence are ready."""
    return (counts["waiting"] >= minimum and counts["visits"] > 0 and counts["empty"] > 0
            and (counts["validationVisits"] < counts["requiredVisits"]
                 or counts["validationEmpty"] < counts["requiredEmpty"]))


def audit(db, event, **info):
    """Persist label changes and model decisions in the same transaction as the update."""
    db.execute("INSERT INTO audit(at,event,details) VALUES(?,?,?)", (time.time(), event, json.dumps(info)))
    log(event, **info)


def tip_view(x, y, metadata):
    """Project a normalized camera point into the visit's historical detector view."""
    region = metadata.get("crop")
    if isinstance(region, dict):
        return warp_points(np.array([[x, y]]), np.asarray(region["matrix"]))[0]
    width, height = metadata["dimensions"]
    left, top, w, h = Vision.bounds(width, height, region)
    return np.array([(x * width - left) / w, (y * height - top) / h])


def shaft_tip(points, axis, distances, metadata):
    """Estimate the point beyond a tapered shaft in 256-pixel comparison space.

    The flight occupies more pixels than the point. Infer direction from the
    two outer thirds, independently of camera rotation and entered scores.
    """
    span = float(np.ptp(distances))
    if not 22 <= span <= 100:
        return None
    along = (distances - distances.min()) / span
    if np.count_nonzero(along < .3) < np.count_nonzero(along > .7):
        along = 1 - along
        axis = -axis
    flight, shaft = points[along < .3], points[along > .7]
    if len(shaft) < 12 or len(flight) < 1.6 * len(shaft):
        return None
    # Ignore broken reflections on the barrel, but reject distant specks,
    # wide shadows and changes with two similarly broad ends.
    across = np.array([-axis[1], axis[0]])
    width = np.std(shaft @ across)
    if (width > 3 or np.std(flight @ across) < max(2.5, 1.5 * width)
            or np.diff(np.sort(along)).max() > .35):
        return None
    # Opening the mask erases the thin metal point. Extend the visible
    # barrel by roughly one diameter, bounded to avoid long extrapolations.
    end = points[along >= .93].mean(axis=0)
    view = (end + axis * np.clip(3 * width, 2, 6) + .5) / 256
    if not np.all((view > 0) & (view < 1)):
        return None
    region = metadata.get("crop")
    if isinstance(region, dict):
        try:
            inverse = np.linalg.inv(np.asarray(region["matrix"]))
        except np.linalg.LinAlgError:
            return None
        x, y = warp_points(view[None, :], inverse)[0]
    else:
        w, h = metadata["dimensions"]
        left, top, cw, ch = Vision.bounds(w, h, region)
        x, y = (left + view[0] * cw) / w, (top + view[1] * ch) / h
    if 0 < x < 1 and 0 < y < 1:
        return float(x), float(y), None
    return None


def proposed_tip(mask, frame):
    """Prefer one confident endpoint detection, otherwise try a tapered change.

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
    matches = []
    for x, y, confidence in frame["tips"]:
        if confidence < .8 or not (0 <= x <= 1 and 0 <= y <= 1):
            continue
        view = tip_view(x, y, metadata)
        if np.min(np.linalg.norm(ends - view * 256, axis=1)) <= 9:
            matches.append([x, y, confidence])
    if len(matches) > 1:
        return None
    candidate = matches[0] if matches else shaft_tip(points.reshape(-1, 2), axes[0], distances, metadata)
    if candidate is None:
        return None
    x, y, confidence = candidate
    _, fields = score_from_keypoints(np.asarray(metadata["anchors"]), np.array([[x, y]]))
    if not fields:
        return None
    return dict(x=x, y=y, confidence=confidence, field=normalize(fields[0][1]),
                source="detector" if matches else "shaft")


def revisit_sequence(db):
    """Reprocess one historical sequence while idle, preserving labels and detector evidence.

    Compare the original metadata on write so concurrent edits and deletions win.
    Read only archived photos, never a later calibration or current game labels.
    """
    row = db.execute("""SELECT id,metadata FROM visits WHERE json_array_length(metadata,'$.sequence')=4
                        AND json_extract(metadata,'$.tipVersion') IS NULL LIMIT 1""").fetchone()
    if not row:
        return False
    sid, raw = row
    metadata = json.loads(raw)
    previous = None
    for step in metadata["sequence"]:
        photo = db.execute("SELECT jpeg FROM images WHERE hash=?", (step["image"],)).fetchone()
        image = cv2.imdecode(np.frombuffer(photo[0], np.uint8), 1) if photo and photo[0] else None
        if image is None or list(image.shape[1::-1]) != metadata["dimensions"]:
            break
        gray = Vision.gray(Vision.framed(image, metadata.get("crop"))[0])
        if previous is not None and not step.get("tip") and step.get("anchors"):
            frame = dict(tips=[], metadata=dict(metadata, anchors=step["anchors"]))
            step["tip"] = proposed_tip(Vision.difference(gray, previous), frame)
        previous = gray
    metadata["tipVersion"] = 1
    with db:
        db.execute("UPDATE visits SET metadata=? WHERE id=? AND metadata=?", (json.dumps(metadata), sid, raw))
    return True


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

    def game_split(self, game, model):
        """Assign once with the first saved frame. Preserve the split across deletions and restarts."""
        row = self.db.execute("SELECT split FROM game_splits WHERE game=?", (game,)).fetchone()
        if row:
            return row[0]
        # Never move existing evidence between training and independent evaluation.
        # Keep the usual one-in-five assignment once validation has enough examples.
        reserve = needs_validation(sample_counts(self.db, model), self.options["minimum"])
        sampled = int(hashlib.sha256(game.encode()).hexdigest(), 16) % 5 == 0
        split = "validation" if reserve or sampled else "train"
        self.db.execute("INSERT INTO game_splits VALUES (?,?)", (game, split))
        return split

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
        split = self.game_split(game, frame["metadata"]["model"])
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
                metadata["tipVersion"] = 1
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
