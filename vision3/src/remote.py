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

"""Pair a private Vision 3 trainer and deliver confirmed detector samples over pinned HTTPS."""

import argparse
from contextlib import closing
import getpass
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import ssl
import time

PORT = 18443
DISCOVERY = b"dartscorator-vision3-trainer-v1"
BASE = "deepdarts_d2.onnx@2fe7b09b07ed"
MAX_IMAGE = 16 * 1024 * 1024
MAX_SAMPLES = 4096
MAX_MODEL = 64 * 1024 * 1024


def digest(data):
    """Return a content address for a certificate, JPEG or immutable job."""
    return hashlib.sha256(data).hexdigest()


def encode(value):
    """Use deterministic UTF-8 bytes so the same snapshot always produces the same job."""
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()


def atomic(path, data):
    """Publish a complete file privately, including pairing credentials and queue state."""
    temporary = path.with_suffix(".tmp")
    with os.fdopen(os.open(temporary, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "wb") as stream:
        stream.write(data)
    temporary.replace(path)


def discover(pin, port=PORT):
    """Find a matching LAN announcement. Only the subsequent TLS check establishes trust."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        probe.sendto(DISCOVERY, ("255.255.255.255", port))
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            probe.settimeout(max(.01, deadline - time.monotonic()))
            reply, address = probe.recvfrom(128)
            if reply == DISCOVERY + b" " + pin.encode():
                return address[0]
    raise TimeoutError("Trainer not found")


class Trainer:
    """One trusted computer. Authenticate the exact certificate before sending any secret."""

    def __init__(self, host, pin, token, port=PORT):
        """Use a fixed hostname or discover the paired certificate on the local subnet."""
        self.host = host
        self.pin = pin
        self.token = token
        self.port = port
        self.address = None

    def request(self, method, path, body=b""):
        """Send a bounded request without redirects, proxies, or credentials in URLs."""
        if not self.address:
            self.address = self.host or discover(self.pin, self.port)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        # The self-signed certificate is verified by its out-of-band SHA-256 pin.
        context.verify_mode = ssl.CERT_NONE
        connection = http.client.HTTPSConnection(self.address, self.port, timeout=6, context=context)
        try:
            connection.connect()
            if not hmac.compare_digest(digest(connection.sock.getpeercert(binary_form=True)), self.pin):
                raise ssl.SSLError("Trainer certificate changed")
            connection.request(method, "/v1/" + path, body, {"Authorization": "Bearer " + self.token})
            response = connection.getresponse()
            if response.status == 403:
                raise PermissionError("Pairing revoked")
            if response.status != 200:
                raise ValueError(f"Trainer rejected request ({response.status})")
            if path.endswith(("/candidate.onnx", "/candidate.weights.h5")):
                data = response.read(MAX_MODEL + 1)
                if not 0 < len(data) <= MAX_MODEL:
                    raise ValueError("Invalid candidate size")
                return data
            return json.loads(response.read(2 * 1024 * 1024))
        except OSError:
            self.address = None
            raise
        finally:
            connection.close()


def profiles(folder):
    """Read the private registry, including the original single-computer format."""
    path = folder / "trainer.json"
    if not path.exists():
        return dict(selected="local", computers={})
    data = json.loads(path.read_bytes())
    if not isinstance(data, dict):
        raise ValueError("Invalid trainer configuration")
    if "pin" in data:
        key = data["pin"]
        return dict(selected=key, computers={key: dict(data, name=data.get("name") or data.get("host") or "Training computer")})
    if not isinstance(data.get("computers"), dict) or (
            data.get("selected") != "local" and data.get("selected") not in data["computers"]):
        raise ValueError("Invalid trainer configuration")
    for key, entry in data["computers"].items():
        if (not isinstance(entry, dict) or key != entry.get("pin") or
                not all(isinstance(entry.get(field), str) for field in ("host", "name", "token"))):
            raise ValueError("Invalid trainer configuration")
    return data


def computer_name(value):
    """Keep display names short and single-line for the computer picker."""
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 48 or not value.isprintable():
        raise ValueError("Choose a computer name of up to 48 characters.")
    return value.strip()


def redeem(host, code, name, port=PORT):
    """Verify the certificate before sending a one-time code to a specific LAN computer."""
    if not isinstance(code, str) or not re.fullmatch(r"[a-f0-9]{64}:[a-f0-9]{64}", code):
        raise ValueError("Choose the Connect Vision 3 file created by the launcher.")
    if not isinstance(host, str) or len(host) > 253 or not re.fullmatch(r"[a-zA-Z0-9.-]*", host):
        raise ValueError("Enter a computer name or IPv4 address without a port.")
    name = computer_name(name)
    pin, secret = code.split(":")
    token = Trainer(host, pin, secret, port).request("POST", "pair")["token"]
    return dict(name=name, host=host, pin=pin, token=token, port=port)


def pair(folder, host, code, port=PORT, name=None):
    """Add and select a computer from the console, retaining all other credentials."""
    registry = profiles(folder)
    entry = redeem(host, code, name or host or "Training computer", port)
    registry["computers"][entry["pin"]] = entry
    registry["selected"] = entry["pin"]
    atomic(folder / "trainer.json", encode(registry))


def tip_consent(db, destination):
    """Require independent permission for first-dart photos per paired credential or local worker."""
    return db.execute("SELECT 1 FROM settings WHERE key=? AND value='true'",
                      ("x01:" + destination,)).fetchone() is not None


def tip_examples(db, destination, model, key=None):
    """Read live eligible metadata, optionally with one JPEG. Never copy the gameplay archive.

    Cancellation, exclusion, a changed score and held-out games remove eligibility
    directly in this query. The immutable image hash identifies the exact review.
    """
    if not destination or not tip_consent(db, destination):
        return {}
    database = db.execute("PRAGMA database_list").fetchone()[2]
    path = Path(database).with_name("gameplay.sqlite3") if database else None
    if not path or not path.is_file():
        return {}
    image = "(SELECT jpeg FROM images WHERE hash=json_extract(v.metadata,'$.detectorExample.image'))" if key else "NULL"
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=.25)) as archive:
        rows = archive.execute(f"""SELECT id,json_extract(metadata,'$.detectorExample'),{image}
            FROM visits v WHERE kind='manual' AND reason='' AND split='train'
            AND json_extract(metadata,'$.model')=? AND json_extract(metadata,'$.detectorExample.field')
                =json_extract(labels,'$[0]') AND json_extract(labels,'$[0]')!='0'
            AND json_extract(metadata,'$.detectorExample') IS NOT NULL
            {"AND id=?" if key else ""} ORDER BY id""", (model, key) if key else (model,))
        return {sid: (raw, jpeg) for sid, raw, jpeg in rows}


def tip_image(db, destination, model, key, raw):
    """Revalidate the score, permission and image identity immediately before use."""
    current, jpeg = tip_examples(db, destination, model, key).get(key, (None, None))
    if current == raw and jpeg and digest(jpeg) == json.loads(raw)["image"]:
        return jpeg
    return None


class Delivery:
    """Persist one resumable job per host without duplicating private JPEGs on disk."""

    def __init__(self, folder, entry=None):
        """Isolate delivery state by pairing, including after switching computers."""
        self.folder = folder
        if entry is None:
            registry = profiles(folder)
            entry = registry["computers"][registry["selected"]]
        self.client = Trainer(entry["host"], entry["pin"], entry["token"], entry.get("port", PORT))
        # Pairing a different machine (or renewing a credential) needs fresh consent.
        identity = digest(self.client.token.encode())[:24]
        self.setting = "remote_retraining:" + identity
        self.queue = folder / ("trainer-job-" + identity + ".json")
        self.progress = None
        self.job = json.loads(self.queue.read_bytes()) if self.queue.exists() else {}
        self.status = "Checking trainer"
        self.ready = False

    def check(self):
        """Check model compatibility independently of local TensorFlow availability."""
        result = self.client.request("GET", "health")
        self.ready = result.get("base") == BASE and result.get("ready") is True
        self.status = "Connected" if self.ready else "Waiting for trainer setup"
        return self.ready

    @staticmethod
    def snapshot(db, threshold, reduction, destination=None):
        """Select only training-split detector evidence. Only opted-in single-dart photos leave X01."""
        samples, sources = [], {}
        for kind, key, raw in db.execute("""
            SELECT * FROM (
                SELECT 'empty' AS kind, id, metadata FROM samples UNION ALL
                SELECT 'throw', observation, metadata FROM confirmed_labels
            ) WHERE json_extract(metadata,'$.split')='training'
            AND json_extract(metadata,'$.modelVersion')=? ORDER BY 1,2 LIMIT ?
        """, (BASE, MAX_SAMPLES + 1)).fetchall():
            meta = json.loads(raw)
            image = Delivery.image(db, kind, key, raw)
            if not image or len(image) > MAX_IMAGE:
                raise ValueError("Invalid detector image")
            sha = digest(image)
            sources[sha] = [kind, key, raw]
            samples.append(dict(sha=sha, xy=meta["xy"], crop=meta["geometry"]["crop"]))
        for key, (raw, _) in tip_examples(db, destination, BASE).items():
            meta = json.loads(raw)
            sha = meta["image"]
            if sha not in sources:
                sources[sha] = ["tip", key, raw]
                samples.append(dict(sha=sha, xy=meta["xy"], crop=meta["geometry"]["crop"]))
        if len(samples) > MAX_SAMPLES:
            raise ValueError("Detector archive exceeds trainer limit")
        return dict(base=BASE, scoreThreshold=threshold, minimumReduction=reduction,
                    samples=samples), sources

    @staticmethod
    def image(db, kind, key, raw, destination=None):
        """Recheck the original label before transferring a queued JPEG."""
        if kind == "tip":
            return tip_image(db, destination, BASE, key, raw)
        if kind == "empty":
            row = db.execute("SELECT image FROM samples WHERE id=? AND metadata=?", (key, raw)).fetchone()
        else:
            row = db.execute("""SELECT after_image FROM throws JOIN confirmed_labels USING(observation)
                WHERE observation=? AND confirmed_labels.metadata=?""", (key, raw)).fetchone()
        return row[0] if row else None

    def save(self):
        """Record a restart-safe state transition."""
        atomic(self.queue, encode(self.job))

    def advance(self, db, stop, threshold, reduction, trigger, stage=None):
        """Register an immutable job, resume by hash and start once. Poll existing runs by ID."""
        if not self.job or self.job.get("done"):
            manifest, sources = self.snapshot(db, threshold, reduction, self.setting)
            count = len(manifest["samples"])
            if count - self.job.get("count", 0) < trigger:
                self.status = f"Waiting for examples · {max(0, count - self.job.get('count', 0))} of {trigger}"
                return
            self.job = dict(id=digest(encode(manifest)), manifest=manifest, sources=sources, count=count)
            self.save()
        job = self.job
        path = "jobs/" + job["id"]
        if job.get("started"):
            result = self.client.request("GET", path)
        else:
            result = self.client.request("PUT", path, encode(job["manifest"]))
        if result["phase"] == "Receiving":
            missing = set(result["missing"])
            for index, (sha, source) in enumerate(job["sources"].items()):
                if stop():
                    return
                image = self.image(db, *source, destination=self.setting)
                if image is None or digest(image) != sha:
                    self.client.request("DELETE", path)
                    self.job = {}
                    self.save()
                    return
                if sha in missing:
                    self.status = f"Sending image {index + 1} of {len(job['sources'])}"
                    self.client.request("PUT", path + "/" + sha, image)
            if stop():
                return
            result = self.client.request("POST", path + "/start")
        if not job.get("started"):
            labels = {str(key): digest(raw.encode()) for kind, key, raw in job["sources"].values()
                      if kind == "throw"}
            tips = {key: digest(raw.encode()) for kind, key, raw in job["sources"].values() if kind == "tip"}
            self.job = dict(id=job["id"], count=job["count"], started=True, labels=labels, tips=tips)
            self.save()
        self.progress = result.get("progress")
        self.status = (self.progress or {}).get("phase") or result["phase"]
        if result["phase"] == "Complete" and self.status == "Approved":
            if stop() or not stage:
                self.status = "Approved · waiting to verify on the scoring host"
                return
            stage(db, self, self.progress)
        if result["phase"] in ("Complete", "Failed"):
            self.job = dict(id=job["id"], done=True, count=job["count"], result=result)
            self.save()


def main():
    """Pair from the local console so shared browsers cannot redirect private captures."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path, help="Private Vision 3 data directory")
    parser.add_argument("--host", default="", help="Trainer IP or hostname if broadcast discovery is unavailable")
    parser.add_argument("--name", help="Display name in Detector training")
    args = parser.parse_args()
    if not (args.data / "vision.sqlite3").is_file():
        parser.error("Choose the directory containing vision.sqlite3")
    pair(args.data, args.host, getpass.getpass("Trainer pairing code: ").strip(), name=args.name)
    print("Paired. Restart Vision 3 and enable automatic training in Detector training.")


if __name__ == "__main__":
    main()
