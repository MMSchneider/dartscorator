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

"""Private single-host D2 trainer. Run as python -m training.trainer inside the container."""

import argparse
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import threading
import time
import zipfile

from src.remote import BASE, DISCOVERY, MAX_IMAGE, MAX_SAMPLES, PORT, atomic, digest, encode

ROOT = Path(__file__).resolve().parents[1]
PACK = "e4030ff614ca26441a9adf070552b68fab4fcdcb071076f2842e656fd03d9079"


def prepare(folder, archive):
    """Verify the exact trusted pack before unpacking any photos or pickle files."""
    import hashlib
    target = folder / PACK
    if not target.exists():
        with archive.open("rb") as stream:
            checksum = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                checksum.update(chunk)
        if checksum.hexdigest() != PACK:
            raise ValueError("Training pack checksum mismatch")
        stage = folder / "unpacking"
        if stage.exists():
            shutil.rmtree(stage)
        with zipfile.ZipFile(archive) as source:
            source.extractall(stage)
        stage.rename(target)
    return target


def certificate(folder):
    """Persist a local TLS identity and return the pin shared via the trainer console."""
    cert, key = folder / "cert.pem", folder / "key.pem"
    if not cert.exists():
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650",
                        "-subj", "/CN=vision3-trainer", "-keyout", str(key), "-out", str(cert)],
                       check=True, stderr=subprocess.PIPE)
    return digest(ssl.PEM_cert_to_DER_cert(cert.read_text()))


def validate(manifest):
    """Restrict the submitted data to D2 points, crops and numeric evaluation parameters."""
    if not isinstance(manifest, dict) or manifest.get("base") != BASE:
        raise ValueError("Invalid base")
    for key in ("scoreThreshold", "minimumReduction"):
        value = manifest[key]
        if type(value) not in (int, float) or not 0 <= value <= 1:
            raise ValueError("Invalid threshold")
    samples = manifest["samples"]
    if not isinstance(samples, list) or not 1 <= len(samples) <= MAX_SAMPLES:
        raise ValueError("Invalid sample count")
    for item in samples:
        if not re.fullmatch("[a-f0-9]{64}", item["sha"]):
            raise ValueError("Invalid digest")
        xy, crop = item["xy"], item["crop"]
        if not isinstance(xy, list) or len(xy) not in (4, 5) or any(
            not isinstance(pt, list) or len(pt) != 2 or any(
                type(n) not in (float, int) or not 0 <= n <= 1 for n in pt) for pt in xy
        ):
            raise ValueError("Invalid coordinates")
        if crop != "full camera frame" and not (isinstance(crop, list) and len(crop) in (3, 4)
                and all(type(n) in (int, float) and 0 <= n <= 1 for n in crop)):
            raise ValueError("Invalid crop")


class Queue:
    """Atomic per-job files keep uploads and queued jobs resumable after a restart."""

    def __init__(self, folder, pack):
        """Initialize the queue and recover interrupted training from its frozen inputs."""
        self.folder, self.pack = folder, pack
        self.lock = threading.Lock()
        self.ready = False
        for path in folder.glob("job-*/phase"):
            if path.read_text() == "Running":
                atomic(path, b"Queued")

    def access(self, method, path, token, body):
        """Redeem an expiring pairing code once or authorize the paired scoring host."""
        if method == "POST" and path == "pair":
            secret = self.folder / "pair"
            if not secret.exists() or time.time() - secret.stat().st_mtime > 600 or not hmac.compare_digest(
                    secret.read_text(), token):
                raise PermissionError
            secret.unlink()
            credential = secrets.token_hex(32)
            atomic(self.folder / "credential", digest(credential.encode()).encode())
            return dict(token=credential)
        key = self.folder / "credential"
        if not key.exists() or not hmac.compare_digest(key.read_text(), digest(token.encode())):
            raise PermissionError
        if method == "GET" and path == "health":
            return dict(ready=self.ready, base=BASE)
        artifact = re.fullmatch(r"jobs/([0-9a-f]{64})/artifacts/(candidate\.onnx|candidate\.weights\.h5)", path)
        if method == "GET" and artifact:
            identifier, name = artifact.groups()
            folder = self.folder / ("job-" + identifier)
            if ((folder / "phase").read_text() != "Complete" or
                    json.loads((folder / "progress.json").read_bytes())["phase"] != "Approved"):
                raise PermissionError
            return (folder / name).read_bytes()
        match = re.fullmatch(r"jobs/([0-9a-f]{64})(?:/(start|[0-9a-f]{64}))?", path)
        if not match or not self.ready:
            raise ValueError
        identifier, part = match.groups()
        with self.lock:
            return self.job(method, identifier, part, body)

    def job(self, method, identifier, part, body):
        """Register or resume a job. Only server-generated names reach the filesystem."""
        folder = self.folder / ("job-" + identifier)
        spec, state = folder / "input.json", folder / "phase"
        if method == "PUT" and not part:
            if digest(body) != identifier:
                raise ValueError
            manifest = json.loads(body)
            validate(manifest)
            if not state.exists():
                folder.mkdir(exist_ok=True)
                atomic(spec, body)
                atomic(state, b"Receiving")
        phase = state.read_text()
        if phase == "Receiving":
            if method == "DELETE" and not part:
                shutil.rmtree(folder)
                return dict(phase="Cancelled")
            expected = {item["sha"] for item in json.loads(spec.read_bytes())["samples"]}
            if part and method == "PUT":
                if part not in expected or digest(body) != part or not body.startswith(b"\xff\xd8"):
                    raise ValueError
                atomic(folder / (part + ".jpg"), body)
                return dict(received=True)
            missing = sorted(sha for sha in expected if not (folder / (sha + ".jpg")).exists())
            if part == "start" and method == "POST" and not missing:
                atomic(state, b"Queued")
                return dict(phase="Queued")
            return dict(phase=phase, missing=missing)
        progress = folder / "progress.json"
        report = json.loads(progress.read_bytes()) if progress.exists() and phase in ("Running", "Complete") else {}
        # Completed jobs can also have a later independent replay of their ONNX exports.
        replay = folder / "onnx-validation.json"
        if phase == "Complete" and replay.exists() and "evaluation" in report:
            report["evaluation"].setdefault("d2", json.loads(replay.read_bytes()))
        return dict(phase=phase, progress=report)

    def train(self, folder):
        """Assemble local trusted inputs and invoke the existing isolated Keras worker."""
        spec = json.loads((folder / "input.json").read_bytes())
        corpus = folder / "corpus"
        corpus.mkdir(exist_ok=True)
        for link, source in (("labels.pkl", "labels/labels.pkl"), ("d2 images", "d2 images"),
                             ("empty-board", "empty-board"), ("holdout", "holdout-dartmac-empty/20261212-181004")):
            if not (corpus / link).exists():
                (corpus / link).symlink_to(self.pack / "training" / source)
        shutil.copyfile(self.pack / "runs/deepdarts_d2/best.weights.h5", folder / "base.weights.h5")
        shutil.copyfile(ROOT / "configs/deepdarts_d2.yaml", folder / "config.yaml")
        samples = [dict(id=item["sha"], xy=item["xy"], geometry=dict(crop=item["crop"]))
                   for item in spec["samples"]]
        atomic(folder / "manifest.json", encode(dict(samples=samples, epochs=4,
               scoreThreshold=spec["scoreThreshold"], minimumReduction=spec["minimumReduction"])))
        # Only the trainer administrator can supply independent real-throw recordings.
        replay = self.folder / "real-validation"
        if (replay / "visits.json").is_file() and not (folder / "real-validation").exists():
            shutil.copytree(replay, folder / "real-validation")
        with (folder / "worker.log").open("wb") as log:
            subprocess.run([sys.executable, "-B", str(ROOT / "training/vision_worker.py"), str(folder)],
                           check=True, stdout=log, stderr=subprocess.STDOUT)

    def process(self):
        """Take one job at a time, retaining results and removing private input images."""
        while True:
            pending = None
            with self.lock:
                for state in sorted(self.folder.glob("job-*/phase"), key=lambda p: p.stat().st_mtime):
                    if state.read_text() == "Queued":
                        pending = state.parent
                        atomic(state, b"Running")
                        break
                    if state.read_text() == "Receiving" and time.time() - state.stat().st_mtime > 7 * 86400:
                        shutil.rmtree(state.parent)
            if pending is None:
                time.sleep(1)
                continue
            try:
                self.train(pending)
                phase = b"Complete"
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                print("Training failed", pending.name, error, flush=True)
                phase = b"Failed"
            with self.lock:
                atomic(pending / "phase", phase)
                if (pending / "real-validation").is_dir():
                    shutil.rmtree(pending / "real-validation")
                for pattern in ("*.jpg", "*-input.png", "base.weights.h5", "input.json", "manifest.json"):
                    for path in pending.glob(pattern):
                        path.unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    """Serve only small JSON requests and one bounded JPEG per authenticated upload."""

    def dispatch(self):
        """Read an authenticated protocol operation and return a bounded JSON result."""
        status, result = 200, {}
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not self.path.startswith("/v1/") or not 0 <= length <= MAX_IMAGE:
                raise ValueError
            token = self.headers.get("Authorization", "").removeprefix("Bearer ")
            result = self.server.queue.access(self.command, self.path[4:], token, self.rfile.read(length))
        except PermissionError:
            status = 403
        except (ValueError, KeyError, TypeError, FileNotFoundError):
            status = 400
        binary = isinstance(result, bytes)
        payload = result if binary else encode(result)
        self.send_response(status)
        self.send_header("Content-Type", "application/octet-stream" if binary else "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_PUT = do_POST = do_DELETE = dispatch


class Server(HTTPServer):
    """Serve a single host over TLS with bounded handshake and request times."""

    def __init__(self, address, queue):
        """Load the persistent certificate before accepting connections."""
        self.queue = queue
        self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.load_cert_chain(queue.folder / "cert.pem", queue.folder / "key.pem")
        super().__init__(address, Handler)

    def get_request(self):
        """Apply the timeout before a peer starts its TLS handshake."""
        client, address = super().get_request()
        client.settimeout(8)
        return self.context.wrap_socket(client, server_side=True), address


def announce(pin):
    """Answer UDP discovery probes with the public certificate fingerprint only."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as service:
        service.bind(("", PORT))
        while True:
            packet, address = service.recvfrom(128)
            if packet == DISCOVERY:
                service.sendto(DISCOVERY + b" " + pin.encode(), address)


def main():
    """Run the trainer or issue a ten-minute pairing code on the local console."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("serve", "pair", "revoke", "wait"))
    args = parser.parse_args()
    folder = Path("/state")
    os.umask(0o077)
    ready = Path("/tmp/vision3-ready")
    if args.action == "wait":
        # The launcher must not issue a pairing file until TensorFlow and ONNX both work.
        for _ in range(300):
            if ready.exists() and ready.stat().st_mtime >= Path("/proc/1").stat().st_ctime:
                return
            time.sleep(1)
        raise SystemExit("Training startup timed out. Check the trainer logs.")
    if args.action == "serve":
        ready.unlink(missing_ok=True)
    pin = certificate(folder)
    if args.action == "pair":
        secret = secrets.token_hex(32)
        atomic(folder / "pair", secret.encode())
        print(pin + ":" + secret)
        return
    if args.action == "revoke":
        for name in ("credential", "pair"):
            (folder / name).unlink(missing_ok=True)
        return
    queue = Queue(folder, prepare(folder, Path("/pack.zip")))
    threading.Thread(target=announce, args=(pin,), daemon=True).start()
    with Server(("", PORT), queue) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        # Check an actual gradient step and reload the Keras export before accepting photos.
        subprocess.run([sys.executable, str(ROOT / "training/smoke_training.py"),
                        "--pack", str(queue.pack)], check=True)
        print("Vision 3 trainer ready", flush=True)
        queue.ready = True
        ready.touch()
        queue.process()


if __name__ == "__main__":
    main()
