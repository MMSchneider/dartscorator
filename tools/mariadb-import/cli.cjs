/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

const { readFile } = require("node:fs/promises");
const { parseArgs } = require("node:util");

const usage = `DartScorator MariaDB migration

  node tools/mariadb-import/cli.cjs export --output FILE [source options]
  node tools/mariadb-import/cli.cjs import --source FILE (--destination FILE | --dry-run)
  node tools/mariadb-import/cli.cjs migrate --backup FILE (--destination FILE | --dry-run) [source options]

Source options:
  --application-time-zone ZONE  Required historic PHP time zone, such as Europe/Berlin
  --database-time-zone ZONE     Required historic database session time zone, such as UTC
  --host HOST                   Defaults to 127.0.0.1
  --port PORT                   Defaults to 3306
  --database NAME               Defaults to darts
  --tls-ca FILE                 Optional CA PEM for the database connection
  --allow-plaintext             Allow a non-loopback connection on a trusted isolated network

Set DARTSCORATOR_MIGRATION_USER and either DARTSCORATOR_MIGRATION_PASSWORD_FILE
or DARTSCORATOR_MIGRATION_PASSWORD. Use an account with SELECT access.
Import options: --ambiguous reject (default), earlier or later for repeated local times.
The tool prints a JSON report. All output files require a new path.`;

const sourceOptions = {
  "application-time-zone": { type: "string" },
  "database-time-zone": { type: "string" },
  host: { type: "string" },
  port: { type: "string" },
  database: { type: "string" },
  "tls-ca": { type: "string" },
  "allow-plaintext": { type: "boolean" },
};
const importOptions = {
  destination: { type: "string" },
  "dry-run": { type: "boolean" },
  ambiguous: { type: "string" },
};
const commands = {
  export: { ...sourceOptions, output: { type: "string" } },
  import: { ...importOptions, source: { type: "string" } },
  migrate: { ...sourceOptions, ...importOptions, backup: { type: "string" } },
};
const report = { reportVersion: 1, ok: false, promoted: false };

async function main([command, ...args]) {
  if ([undefined, "--help", "-h"].includes(command) || args.includes("--help")) {
    console.log(usage);
    return;
  }
  const { MigrationError, requireValid } = require("./model.cjs");
  const { exportSnapshot, importSnapshot } = require("./snapshot.cjs");
  requireValid(Object.hasOwn(commands, command), "Unknown command. Run with --help");
  report.command = command;
  let values;
  try {
    ({ values } = parseArgs({ args, options: commands[command] }));
  } catch {
    throw new MigrationError("Invalid command options. Run with --help");
  }
  const dryRun = Boolean(values["dry-run"]);
  const ambiguous = values.ambiguous ?? "reject";
  if (command !== "export") {
    requireValid(dryRun ? values.destination === undefined : Boolean(values.destination),
      "Supply either --dry-run or a new --destination FILE");
    requireValid(["reject", "earlier", "later"].includes(ambiguous), "Invalid --ambiguous policy");
    report.dryRun = dryRun;
  }
  const source = command === "import" ? values.source : command === "export" ? values.output : values.backup;
  requireValid(Boolean(source), "Specify --source, --output or --backup as shown in --help");
  if (command !== "import") {
    const user = process.env.DARTSCORATOR_MIGRATION_USER;
    const passwordFile = process.env.DARTSCORATOR_MIGRATION_PASSWORD_FILE;
    let password = process.env.DARTSCORATOR_MIGRATION_PASSWORD;
    requireValid(user && !(passwordFile && password !== undefined), "Set the source user and just one password input");
    if (passwordFile) password = (await readFile(passwordFile, "utf8")).replace(/\r?\n$/, "");
    requireValid(password !== undefined, "Set the source password or password file");
    const host = values.host ?? "127.0.0.1";
    const portText = values.port ?? "3306";
    const port = Number(portText);
    requireValid(/^\d+$/.test(portText) && port > 0 && port <= 65535, "Invalid source port");
    const local = ["127.0.0.1", "::1", "localhost"].includes(host);
    const ssl = values["tls-ca"] ? { ca: await readFile(values["tls-ca"], "utf8") }
      : !local && !values["allow-plaintext"];
    await exportSnapshot({
      output: source,
      applicationTimeZone: values["application-time-zone"],
      databaseTimeZone: values["database-time-zone"],
      connection: { host, port, user, password, ssl, allowPublicKeyRetrieval: !ssl, database: values.database ?? "darts" },
    }, report);
  }
  if (command !== "export") await importSnapshot({ source, destination: values.destination, dryRun, ambiguous }, report);
  report.ok = true;
  console.log(JSON.stringify(report, null, 2));
}

main(process.argv.slice(2)).catch(error => {
  // Driver messages may include credentials, SQL or values. Expose only controlled errors and codes.
  const code = error.code;
  const reason = error.constructor.name === "MigrationError" ? error.message
    : code === "EEXIST" || error.message === "The destination or one of its SQLite sidecars already exists"
      ? "The destination already exists"
      : typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? `Migration failed (${code})` : "Migration failed";
  console.log(JSON.stringify({ ...report, error: reason }, null, 2));
  process.exitCode = 1;
});
