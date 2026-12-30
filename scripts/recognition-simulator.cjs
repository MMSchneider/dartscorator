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

/** Standalone synthetic provider. One corrected visit per game lease, no network beyond loopback. */
const fs = require("node:fs"),
  { setTimeout: wait } = require("node:timers/promises");
const { token, port, providerId, boardId } = JSON.parse(fs.readFileSync(process.env.PROVIDER_PAIR, "utf8"));
const base = { protocolVersion: 1, providerId, boardId },
  instance = crypto.randomUUID();
/** Never follow redirects with a board credential. */
async function send(extra) {
  const r = await fetch("http://127.0.0.1:" + Number(port) + "/api/recognition", {
    method: "POST",
    redirect: "error",
    headers: { authorization: "Bearer " + token, "Content-Type": "application/json", "X-Recognition": "1" },
    body: JSON.stringify({ ...base, instance, action: "provider", ...extra }),
  });
  if (!r.ok) throw Error();
  return r.json();
}
/** Follow fresh visit scopes, ignoring stale fixture identities. */
async function play() {
  const events = require("../docs/recognition/visit.json");
  let last = "",
    i = 0;
  await send({
    register: {
      name: "Simulator",
      version: "1.0",
      simulation: true,
      capabilities: ["segments", "corrections", "takeout", "position"],
    },
  });
  while (true) {
    const { enabled, visitId, sessionId } = await send({});
    if (last !== visitId) {
      last = visitId;
      i = 0;
    }
    if (enabled && events[i])
      await send({ event: { ...events[i++], ...base, visitId, sessionId, observedAt: new Date().toISOString() } });
    await wait(600);
  }
}
play().catch(() => {
  console.error("Check pairing and restart the simulator.");
  process.exitCode = 1;
});
