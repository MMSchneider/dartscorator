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

/** Persist accepted phone keypad press IDs across server restarts during the retry window. */

/** Store receipts separately so removing an old event from the delivery queue cannot make a retry a new press. */
export const remoteKeyReceipts = `
CREATE TABLE remote_key_receipts (
    channel TEXT NOT NULL REFERENCES remote_key_queues(channel) ON DELETE CASCADE,
    press_id TEXT NOT NULL,
    key TEXT NOT NULL,
    event_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (channel, press_id)
) STRICT;

CREATE INDEX idx_remote_key_receipt_expiry ON remote_key_receipts (expires_at);
`;
