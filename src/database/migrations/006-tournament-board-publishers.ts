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

/** Keep the last board claimant available for the final display snapshot after scoring releases the match. */
export const tournamentBoardPublishers = `
CREATE TABLE tournament_board_publishers (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    board INTEGER NOT NULL,
    match_id INTEGER NOT NULL REFERENCES tournament_matches(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL,
    PRIMARY KEY (tournament_id, board)
) STRICT;

-- A newer claim wins if an expired match and its replacement still reference the same board.
INSERT OR IGNORE INTO tournament_board_publishers (tournament_id, board, match_id, client_id)
SELECT tm.tournament_id, tm.board, tm.id, tm.claimed_by
FROM tournament_matches AS tm
JOIN tournaments AS t ON t.id = tm.tournament_id
WHERE t.status = 'running' AND tm.status = 'running' AND tm.board IS NOT NULL AND tm.claimed_by IS NOT NULL
ORDER BY tm.claim_expires DESC, tm.id DESC;
`;
