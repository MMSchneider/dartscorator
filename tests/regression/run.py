"""Run the browser and HTTP contracts on a disposable PHP/MariaDB stack."""

import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]
BASELINE = "dartscorator-migration-baseline-v2.0.1"
OVERRIDE = """\
services:
  web:
    image: ${REGRESSION_IMAGE}
    ports: !override ["127.0.0.1::80"]
    environment:
      KEYSERVER_PORT: "1"
      VISION_PROXY_PATH: /vision-api/
    depends_on: !override
      db:
        condition: service_healthy
  tts-init:
    image: ${REGRESSION_IMAGE}
  db:
    ports: !reset []
  vision:
    ports: !reset []
    healthcheck:
      interval: 2s
    environment:
      VISION_SIMULATION: "true"
  mailpit:
    ports: !reset []
  keyserver:
    ports: !override ["127.0.0.1::8080"]
    devices: !reset []
"""


class Stack:
    def __init__(self, path):
        project = "dartscorator-regression-" + secrets.token_hex(5)
        override = path / "regression.override.yml"
        override.write_text(OVERRIDE, encoding="utf-8")
        # Compose resolves shell values before the local .env file.
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("COMPOSE_")}
        self.env.update(
            DB_PASSWORD=secrets.token_hex(16),
            DB_ROOT_PASSWORD=secrets.token_hex(16),
            REGRESSION_IMAGE=project + "-web",
            VISION_AI_RUNTIME="false",
            VISION_RELOAD="false",
        )
        self.path = path
        self.prefix = [
            "docker", "compose", "-p", project, "-f", "docker-compose.yml",
            "-f", override.name,
        ]

    def compose(self, *args, **kwargs):
        return subprocess.run(
            [*self.prefix, *args], cwd=self.path, env=self.env, check=True,
            text=True, encoding="utf-8", **kwargs,
        )

    def sql(self, query):
        # The credentials and schema live only in this test project's containers.
        command = 'MYSQL_PWD="$MARIADB_PASSWORD" exec mariadb -N -B -udart darts'
        output = self.compose(
            "exec", "-T", "db", "sh", "-ec", command,
            input=query + "\n", stdout=subprocess.PIPE,
        ).stdout
        return [tuple(line.split("\t")) for line in output.splitlines()]

    def binding(self, service, port):
        binding = self.compose("port", service, port, stdout=subprocess.PIPE).stdout.strip()
        if not re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}", binding):
            raise RuntimeError(f"Unexpected {service} binding {binding!r}")
        return binding

    @property
    def origin(self):
        return "http://" + self.binding("web", "80")

    @property
    def keyserver_url(self):
        return "ws://" + self.binding("keyserver", "8080")


@contextmanager
def legacy_stack(ref, with_tts):
    revision = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"], cwd=ROOT, text=True,
    ).strip()
    with TemporaryDirectory(prefix="dartscorator-regression-") as directory:
        path = Path(directory)
        archive = path / "source.tar"
        subprocess.run(["git", "archive", "-o", archive, revision], cwd=ROOT, check=True)
        with tarfile.open(archive) as source:
            source.extractall(path, filter="data")
        archive.unlink()
        shutil.copyfile(path / "sql/schema.sql", path / "sql/darts-dump.sql")
        print(f"Testing source {revision}", flush=True)
        stack = Stack(path)
        try:
            stack.compose(
                "--profile", "keypad", "up", "-d", "--build", "--wait", "--wait-timeout", "90",
                "web", "db", "vision", "mailpit", "keyserver",
            )
            if with_tts:
                stack.compose("run", "--rm", "-T", "--no-deps", "tts-init")
            yield stack
        finally:
            stack.compose("--profile", "keypad", "down", "--volumes", "--rmi", "local")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default=BASELINE, help="Local Git revision for the app under test")
    parser.add_argument("--with-tts", action="store_true", help="Install and exercise local speech providers")
    options = parser.parse_args()
    from integrations import verify_integrations, verify_tournament
    from scoring import verify_scoring

    with legacy_stack(options.ref, options.with_tts) as stack, sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            # Only pass a URL returned by the disposable Compose project.
            origin = stack.origin
            api = playwright.request.new_context(base_url=origin)
            verify_scoring(browser, origin, api, stack)
            verify_tournament(browser, origin, api, stack)
            verify_integrations(browser, origin, api, stack, options.with_tts)
        finally:
            browser.close()
    print("DartScorator regression baseline passed.")


if __name__ == "__main__":
    main()
