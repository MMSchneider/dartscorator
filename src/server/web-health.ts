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

/** Probe the installed app through its public listener for Docker readiness. */

/** Require a working public proxy and core, then verify the active settings reader answers JSON. */
async function checkWeb(): Promise<void> {
  const origin = "http://127.0.0.1";
  const options = { signal: AbortSignal.timeout(3500), redirect: "error" as const };
  const core = await fetch(origin + "/api/health", options);
  if (!core.ok) throw new Error("The public core health route returned HTTP " + core.status);
  const health = await core.json() as { service?: unknown; status?: unknown } | null;
  if (health?.service !== "dartscorator-core" || health.status !== "ok") {
    throw new Error("The public core health response was unexpected");
  }

  // The settings route uses the selected database and is also a readiness check for legacy upgrades.
  const settings = await fetch(origin + "/php/load_settings.php", options);
  if (!settings.ok) throw new Error("The active settings route returned HTTP " + settings.status);
  const data = await settings.json() as { gameType?: unknown; game_type?: unknown } | null;
  if (typeof (data?.game_type ?? data?.gameType) !== "string") {
    throw new Error("The active settings reader was not ready");
  }
}

void checkWeb().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : "The web service was not ready") + "\n");
  process.exitCode = 1;
});
