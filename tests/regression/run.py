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

"""Run browser, HTTP and database contracts on a disposable legacy or migrated Compose stack."""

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
NODE_PREVIEW_FILES = (
    "docker-compose.node.yml", "docker/node", "src",
    "package.json", "package-lock.json", "tsconfig.json", "js/finishes.d.ts",
)
NODE_WEB_FILES = (
    ".dockerignore", "docker/Dockerfile", "docker/run-web.sh", "docker/seed-sounds.sh", "docker/node/web.conf", "docker/node/sqlite-web.conf",
    "docker-compose.yml", "docker-compose.sqlite.yml", "src", "package.json", "package-lock.json", "tsconfig.json", "commentary", "js", "css",
    "board.html", "commentary.html", "display.html", "game.html", "gameCompletionStats.html",
    "gameStats.html", "index.html", "keypad.html", "playerStats.html", "settings.html", "tournament.html",
    "php/audio/announceScoreWAV.php",
)
OVERRIDE = """\
services:
  web:
    image: ${REGRESSION_IMAGE}
    ports: !override ["127.0.0.1::80"]
    environment:
      KEYSERVER_PORT: "1"
      DARTS_KEYSERVER_ENDPOINT: keyserver:8080
      VISION_PROXY_PATH: /vision-api/
      PIPER_BIN: ${REGRESSION_PIPER_BIN:-}
      PIPER_MODEL_DIR: ${REGRESSION_PIPER_MODEL_DIR:-}
      KOKORO_TTS_DIR: ${REGRESSION_KOKORO_TTS_DIR:-}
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
    """Run the isolated project, keeping the Compose volume and service identities during a cutover."""

    def __init__(self, path, node_preview):
        project = self.project = "dartscorator-regression-" + secrets.token_hex(5)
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
            KEYSERVER_PORT="1",
            KEYSERVER_PROXY_PATH="",
            VISION_PROXY_PATH="/vision-api/",
            DARTSCORATOR_DESKTOP_PLATFORM="",
        )
        self.path = path
        self.prefix = [
            "docker", "compose", "-p", project, "-f", "docker-compose.yml",
        ]
        if node_preview:
            self.prefix.extend(("-f", "docker-compose.node.yml"))
        self.prefix.extend(("-f", override.name))

    def build_node_listener(self):
        """Switch the fixture's image definition through the same override used by operators."""
        self.env["DARTSCORATOR_SQLITE_WEB_IMAGE"] = self.env["REGRESSION_IMAGE"] + "-sqlite"
        self.prefix.extend(("-f", "docker-compose.sqlite.yml"))
        self.compose("build", "web")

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
def legacy_stack(ref, with_tts, node_preview=False, node_web=False):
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
        if node_preview or node_web:
            for name in NODE_WEB_FILES if node_web else NODE_PREVIEW_FILES:
                source = ROOT / name
                target = path / name
                target.parent.mkdir(parents=True, exist_ok=True)
                if source.is_dir():
                    shutil.copytree(source, target, dirs_exist_ok=True)
                else:
                    shutil.copyfile(source, target)
        if node_web:
            # Ensure the installed worker can start and generate audio without the old CLI.
            (path / "scripts" / "commentary-tts.php").unlink(missing_ok=True)
        shutil.copyfile(path / "sql/schema.sql", path / "sql/darts-dump.sql")
        print(f"Testing source {revision}", flush=True)
        stack = Stack(path, node_preview)
        try:
            services = ["web", "db", "vision", "mailpit", "keyserver"]
            if node_preview:
                services.append("node-core")
            stack.compose(
                "--profile", "keypad", "up", "-d", "--build", "--wait", "--wait-timeout", "90",
                *services,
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
    deployment = parser.add_mutually_exclusive_group()
    deployment.add_argument("--node-preview", action="store_true", help="Compare the standalone Node core behind Apache")
    deployment.add_argument("--node-web", action="store_true", help="Compare the Node core bundled into the web image")
    parser.add_argument("--mariadb-import", action="store_true", help="Run the migration CLI on scored games and historical SQL")
    options = parser.parse_args()
    from integrations import verify_integrations, verify_tournament
    from mariadb_import import verify_mariadb_import
    from node_preview import verify_node_preview, verify_sqlite_preview
    from node_web import verify_bundled_mail_settings, verify_imported_history, verify_node_web, verify_sqlite_workflows
    from scoring import verify_scoring
    from sqlite_cutover import display_records_reference, verify_sqlite_cutover
    from support import php

    with legacy_stack(options.ref, options.with_tts, options.node_preview, options.node_web) as stack, sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            # Only pass a URL returned by the disposable Compose project.
            origin = stack.origin
            api = playwright.request.new_context(base_url=origin)
            if options.node_preview or options.node_web:
                verify_node_preview(browser, origin, api, stack)
            if options.node_web:
                verify_node_web(browser, origin, api, stack)
            verify_scoring(browser, origin, api, stack, frontend=options.node_web)
            verify_tournament(browser, origin, api, stack)
            verify_integrations(browser, origin, api, stack, options.with_tts)
            if options.node_preview:
                verify_sqlite_preview(api, stack)
            if options.node_web:
                verify_bundled_mail_settings(browser, origin, api, stack)
                # The finish comparison writes its replay to MariaDB. Import after it so the deletion
                # comparison starts from the same history on both backends.
                verify_sqlite_workflows(browser, origin, api, stack)
            if options.mariadb_import:
                verify_mariadb_import(stack, ROOT)
            if options.node_web and options.mariadb_import:
                records_reference = display_records_reference(api)
                verify_imported_history(browser, origin, api, stack, php(api, "gameHistory"), options.with_tts)
                verify_sqlite_cutover(browser, playwright.request, stack, records_reference)
        finally:
            browser.close()
    print("DartScorator regression baseline passed.")


if __name__ == "__main__":
    main()
