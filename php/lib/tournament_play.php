<?php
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

// Playing the matches of a tournament with several devices (see docs/tournament.md, sections 4 and 8):
//
//   claim / heartbeat / release   a scoring device holds a match for 45 seconds and renews it every 15 seconds; a crashed
//                                 device loses it by itself, another device may take it over and resume the saved game
//   finish_match                  the finished game is stored (statistics!) and the winner advances, in ONE transaction
//   board_join / board_ping       devices register for a board (keypad pairing is bound to one board with a keypad token)
//
// The running game itself is saved by js/activeGameSync.js in the table active_games under the key t<tournament>-m<match>.

require_once __DIR__ . '/tournament_repo.php';
require_once __DIR__ . '/game_finish.php';

const TOURNAMENT_LEASE_SECONDS = 45;
const TOURNAMENT_PRESENCE_SECONDS = 25;
const TOURNAMENT_SCORER_FORGET_SECONDS = 600;
const TOURNAMENT_MAX_BOARDS = 4;

function tournamentCleanClientId($value): string
{
    $value = (string) $value;
    if (!preg_match('/^[A-Za-z0-9_-]{8,40}$/', $value)) {
        throw new TournamentException('Invalid client id');
    }
    return $value;
}

function tournamentCleanLabel($value): string
{
    $label = trim(preg_replace('/\s+/', ' ', (string) $value));
    return $label === '' ? 'Device' : mb_substr($label, 0, 40);
}

function tournamentGameId(int $tournamentId, int $matchId): string
{
    return "T{$tournamentId}M{$matchId}";
}

function tournamentMatchKey(int $tournamentId, int $matchId): string
{
    return "t{$tournamentId}-m{$matchId}";
}

function tournamentPlayRun(PDO $pdo, callable $work)
{
    $pdo->beginTransaction();
    try {
        $result = $work();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function tournamentLockMatch(PDO $pdo, int $tournamentId, int $matchId): array
{
    $stmt = $pdo->prepare(
        'SELECT *, (claim_expires IS NOT NULL AND claim_expires > NOW()) AS claim_active FROM tournament_matches
         WHERE id = ? AND tournament_id = ? FOR UPDATE'
    );
    $stmt->execute([$matchId, $tournamentId]);
    $row = $stmt->fetch();
    if (!$row) {
        throw new TournamentException('Match not found', 404);
    }
    return $row;
}

function tournamentRequireRunning(array $tournament): void
{
    if ($tournament['status'] !== 'running') {
        throw new TournamentException('The tournament is not running', 409);
    }
}

// ---------------------------------------------------------------- claims

/**
 * A scoring device takes a match (and with it a board). Answers 409 with {claimed_by, claim_label} when another device holds
 * it; an admin may force the take-over, everybody else waits until the lease of the other device is over.
 */
function tournamentClaim(PDO $pdo, int $tid, int $matchId, string $client, string $label, ?int $wantedBoard, bool $force): array
{
    return tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId, $client, $label, $wantedBoard, $force) {
        $tournament = tournamentLockRow($pdo, $tid);
        tournamentRequireRunning($tournament);
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if (!in_array($match['status'], ['ready', 'running'], true)) {
            throw new TournamentException('This match cannot be played now', 409);
        }
        $boards = (int) $tournament['boards'];

        if ($match['claimed_by'] !== null && $match['claimed_by'] !== $client && $match['claim_active'] && !$force) {
            throw new TournamentException(
                'This match is being scored on ' . ($match['claim_label'] ?: 'another device'), 409,
                ['claimed_by' => $match['claimed_by'], 'claim_label' => $match['claim_label']]
            );
        }

        $other = $pdo->prepare(
            'SELECT id FROM tournament_matches WHERE tournament_id = ? AND claimed_by = ? AND claim_expires > NOW() AND id <> ? LIMIT 1'
        );
        $other->execute([$tid, $client, $matchId]);
        if ($other->fetchColumn()) {
            throw new TournamentException('This device is already scoring another match', 409);
        }

        $board = $match['board'] === null ? null : (int) $match['board'];
        if ($wantedBoard !== null) {
            if ($wantedBoard < 1 || $wantedBoard > $boards) {
                throw new TournamentException('Unknown board');
            }
            if ($board !== null && $board !== $wantedBoard && !$force) {
                throw new TournamentException("This match belongs to board $board", 409);
            }
            $board = $wantedBoard;
        }
        $busy = $pdo->prepare(
            "SELECT board FROM tournament_matches WHERE tournament_id = ? AND id <> ? AND status = 'running'
             AND claim_expires > NOW() AND board IS NOT NULL"
        );
        $busy->execute([$tid, $matchId]);
        $busyBoards = array_map('intval', $busy->fetchAll(PDO::FETCH_COLUMN));
        if ($board === null) {
            for ($b = 1; $b <= $boards; $b++) {
                if (!in_array($b, $busyBoards, true)) {
                    $board = $b;
                    break;
                }
            }
            if ($board === null) {
                throw new TournamentException('All boards are in use', 409);
            }
        } elseif (in_array($board, $busyBoards, true)) {
            throw new TournamentException("Board $board is in use by another match", 409);
        }

        $pdo->prepare(
            "UPDATE tournament_matches SET claimed_by = ?, claim_label = ?, claim_expires = DATE_ADD(NOW(), INTERVAL " . TOURNAMENT_LEASE_SECONDS . " SECOND),
                    status = 'running', board = ?, started_at = COALESCE(started_at, NOW()) WHERE id = ? AND tournament_id = ?"
        )->execute([$client, $label, $board, $matchId, $tid]);
        tournamentBump($pdo, $tid);

        return ['board' => $board, 'taken_over' => $match['claimed_by'] !== null && $match['claimed_by'] !== $client];
    });
}

function tournamentHeartbeat(PDO $pdo, int $tid, int $matchId, string $client): array
{
    return tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId, $client) {
        $tournament = tournamentLockRow($pdo, $tid);
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if ($match['status'] === 'finished') {
            return ['finished' => true];
        }
        if ($tournament['status'] !== 'running' || $match['status'] !== 'running' || $match['claimed_by'] !== $client) {
            throw new TournamentException('This match is no longer held by this device', 409, ['claim_label' => $match['claim_label']]);
        }
        $pdo->prepare('UPDATE tournament_matches SET claim_expires = DATE_ADD(NOW(), INTERVAL ' . TOURNAMENT_LEASE_SECONDS . ' SECOND) WHERE id = ?')
            ->execute([$matchId]);
        return ['lease' => TOURNAMENT_LEASE_SECONDS];
    });
}

// The match stays "running" (its game is saved), another device can continue it
function tournamentRelease(PDO $pdo, int $tid, int $matchId, string $client): void
{
    tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId, $client) {
        tournamentLockRow($pdo, $tid);
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if ($match['claimed_by'] === $client) {
            $pdo->prepare('UPDATE tournament_matches SET claimed_by = NULL, claim_label = NULL, claim_expires = NULL WHERE id = ?')->execute([$matchId]);
            tournamentBump($pdo, $tid);
        }
    });
}

// Admin: discard a match in progress (the saved game is deleted, the match can be played again from scratch)
function tournamentResetMatch(PDO $pdo, int $tid, int $matchId): void
{
    tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId) {
        $tournament = tournamentLockRow($pdo, $tid);
        tournamentRequireRunning($tournament);
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if ($match['status'] !== 'running') {
            throw new TournamentException('Only a match in progress can be reset', 409);
        }
        $pdo->prepare(
            "UPDATE tournament_matches SET status = 'ready', claimed_by = NULL, claim_label = NULL, claim_expires = NULL,
                    board = NULL, started_at = NULL WHERE id = ?"
        )->execute([$matchId]);
        try {
            $pdo->prepare('DELETE FROM active_games WHERE game_key = ?')->execute([tournamentMatchKey($tid, $matchId)]);
        } catch (PDOException $e) {
            // no saved games on this installation
        }
        tournamentBump($pdo, $tid);
    });
}

// Admin: fix the board of a match that is not being played
function tournamentAssignBoard(PDO $pdo, int $tid, int $matchId, ?int $board): void
{
    tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId, $board) {
        $tournament = tournamentLockRow($pdo, $tid);
        tournamentRequireRunning($tournament);
        if ($board !== null && ($board < 1 || $board > (int) $tournament['boards'])) {
            throw new TournamentException('Unknown board');
        }
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if (!in_array($match['status'], ['pending', 'ready'], true)) {
            throw new TournamentException('The board of this match cannot be changed any more', 409);
        }
        $pdo->prepare('UPDATE tournament_matches SET board = ? WHERE id = ?')->execute([$board, $matchId]);
        tournamentBump($pdo, $tid);
    });
}

// ---------------------------------------------------------------- what the scoring page needs

// Players of a match in the shape of php/load_players.php, plus the settings of the match
function tournamentMatchPlay(PDO $pdo, int $tid, int $matchId): array
{
    $data = tournamentLoad($pdo, $tid);
    $match = null;
    foreach ($data['matches'] as $m) {
        if ($m['id'] === $matchId) {
            $match = $m;
        }
    }
    if (!$match) {
        throw new TournamentException('Match not found', 404);
    }
    $players = [];
    $stmt = $pdo->prepare('SELECT * FROM players WHERE id = ?');
    foreach ([1, 2] as $side) {
        $playerId = $match["p{$side}_id"];
        if ($playerId === null) {
            continue;
        }
        $stmt->execute([$playerId]);
        $row = $stmt->fetch();
        if ($row) {
            $players[] = ['position' => $side] + $row;
        }
    }
    $roundName = $match['round_name'];
    return [
        'tournament' => [
            'id' => $data['tournament']['id'], 'name' => $data['tournament']['name'], 'format' => $data['tournament']['format'],
            'status' => $data['tournament']['status'], 'boards' => $data['tournament']['boards'],
            'keypad_pairing' => $data['tournament']['keypad_pairing'],
        ],
        'match' => $match,
        'round_name' => $roundName,
        'settings' => tournamentMatchSettings($data['tournament']['settings'], $match),
        'players' => $players,
        'game_id' => tournamentGameId($tid, $matchId),
        'lease' => TOURNAMENT_LEASE_SECONDS,
    ];
}

// ---------------------------------------------------------------- finishing

/**
 * The finished game of a match: statistics, history and the advance of the winner in one transaction.
 * Sending it twice (lost answer, retry after a power cut) is harmless: the second call answers "duplicate".
 *
 * @param array $gameInfo as for php/finishGame.php; the settings and the game id are taken from the match, not from the client
 * @param array $players  [{id, name, playerStats}] of the two players of the match
 */
function tournamentFinishMatch(PDO $pdo, int $tid, int $matchId, string $client, array $gameInfo, array $players): array
{
    if (($gameInfo['gameType'] ?? '') === 'cricket') cricketEnsureStatsTable($pdo);
    return tournamentPlayRun($pdo, function () use ($pdo, $tid, $matchId, $client, $gameInfo, $players) {
        $tournament = tournamentLockRow($pdo, $tid);
        $match = tournamentLockMatch($pdo, $tid, $matchId);
        if ($match['status'] === 'finished') {
            return ['status' => 'duplicate', 'winner_id' => (int) $match['winner_id']];
        }
        tournamentRequireRunning($tournament);
        // a device that released the match (it left the page) may still deliver the game it finished; a device that lost it to another may not
        if ($match['status'] !== 'running' || ($match['claimed_by'] !== null && $match['claimed_by'] !== $client)) {
            throw new TournamentException('This match is held by another device', 409);
        }

        $p1 = (int) $match['p1_id'];
        $p2 = (int) $match['p2_id'];
        $winnerId = (int) ($gameInfo['winnerId'] ?? 0);
        if ($winnerId !== $p1 && $winnerId !== $p2) {
            throw new TournamentException('The winner is not a player of this match');
        }
        $sent = array_map(fn($p) => (int) ($p['id'] ?? 0), $players);
        sort($sent);
        $expected = [$p1, $p2];
        sort($expected);
        if ($sent !== $expected) {
            throw new TournamentException('The players do not belong to this match');
        }

        $settings = tournamentMatchSettings(json_decode($tournament['settings'], true) ?: [], tournamentMatchFromRow($match));
        $gameId = tournamentGameId($tid, $matchId);
        $info = array_merge($gameInfo, [
            'gameId' => $gameId, 'tournamentId' => $tid, 'tournamentMatchId' => $matchId, 'winnerId' => $winnerId,
            'gameType' => $settings['gameType'], 'gameFormat' => $settings['gameFormat'], 'numSets' => $settings['numSets'],
            'numLegs' => $settings['numLegs'], 'checkinRule' => $settings['checkinRule'], 'checkoutRule' => $settings['checkoutRule'],
        ]);
        try {
            $record = finishGameRecord($pdo, $info, $players);
        } catch (GameFinishException $e) {
            throw new TournamentException($e->getMessage());
        }

        $won = [];
        foreach ($players as $player) {
            $stats = $player['playerStats'] ?? [];
            $won[(int) $player['id']] = [
                'legs' => max(0, (int) ($stats['currentNumberOfLegsWon'] ?? 0)),
                'sets' => max(0, (int) ($stats['currentNumberOfSetsWon'] ?? 0)),
            ];
        }
        tournamentStoreResult(
            $pdo, $tournament, $matchId, $winnerId,
            $won[$p1]['legs'], $won[$p2]['legs'], $won[$p1]['sets'], $won[$p2]['sets'], $gameId
        );
        return ['status' => $record['status'], 'winner_id' => $winnerId, 'game_id' => $gameId];
    });
}

// ---------------------------------------------------------------- boards and keypads

function tournamentCleanBoard($value, int $boards): int
{
    $board = filter_var($value, FILTER_VALIDATE_INT);
    if ($board === false || $board < 1 || $board > min($boards, TOURNAMENT_MAX_BOARDS)) {
        throw new TournamentException('Unknown board');
    }
    return $board;
}

/**
 * A device announces itself for a board. role "scorer" only shows up on the tournament page; role "keypad" is a pairing:
 * the answer contains the keypad token that lets this device send keys to this board (and only this board).
 * A keypad that belongs to another board stays there unless the admin moves it (admin = true).
 */
function tournamentBoardJoin(PDO $pdo, int $tid, string $client, string $label, $boardInput, string $role, string $via, bool $admin): array
{
    if (!in_array($role, ['scorer', 'keypad'], true)) {
        throw new TournamentException('Unknown role');
    }
    return tournamentPlayRun($pdo, function () use ($pdo, $tid, $client, $label, $boardInput, $role, $via, $admin) {
        $tournament = tournamentLockRow($pdo, $tid);
        if (in_array($tournament['status'], ['finished', 'aborted'], true)) {
            throw new TournamentException('The tournament is over', 409);
        }
        $board = tournamentCleanBoard($boardInput, (int) $tournament['boards']);

        if ($role === 'keypad') {
            $pairing = $tournament['keypad_pairing'];
            if (!$admin && $pairing !== 'both' && $pairing !== $via) {
                throw new TournamentException(
                    $pairing === 'qr' ? 'Keypads of this tournament are paired with the QR code of the board' : 'Keypads of this tournament choose their board on the keypad itself',
                    403
                );
            }
            $paired = $pdo->prepare("SELECT board_no FROM tournament_board_clients WHERE tournament_id = ? AND role = 'keypad' AND client_id = ? AND board_no <> ?");
            $paired->execute([$tid, $client, $board]);
            $elsewhere = $paired->fetchColumn();
            if ($elsewhere !== false && !$admin) {
                throw new TournamentException("This keypad is already paired with board $elsewhere", 403, ['board' => (int) $elsewhere]);
            }
            $pdo->prepare("DELETE FROM tournament_board_clients WHERE tournament_id = ? AND role = 'keypad' AND client_id = ?")->execute([$tid, $client]);
        }
        $pdo->prepare(
            'INSERT INTO tournament_board_clients (tournament_id, board_no, role, client_id, label, last_seen) VALUES (?, ?, ?, ?, ?, NOW())
             ON DUPLICATE KEY UPDATE label = VALUES(label), last_seen = NOW()'
        )->execute([$tid, $board, $role, $client, $label]);
        tournamentBump($pdo, $tid);

        $answer = ['board' => $board, 'role' => $role];
        if ($role === 'keypad') {
            $answer['token'] = tournamentIssueKeypadToken($tid, $board, $client);
        }
        return $answer;
    });
}

// Presence; a keypad that was unpaired by the admin learns it here (403)
function tournamentBoardPing(PDO $pdo, int $tid, string $client, $boardInput, string $role): void
{
    $board = (int) $boardInput;
    $stmt = $pdo->prepare(
        'UPDATE tournament_board_clients SET last_seen = NOW() WHERE tournament_id = ? AND board_no = ? AND role = ? AND client_id = ?'
    );
    $stmt->execute([$tid, $board, $role, $client]);
    if ($stmt->rowCount() === 0) {
        $exists = $pdo->prepare('SELECT 1 FROM tournament_board_clients WHERE tournament_id = ? AND board_no = ? AND role = ? AND client_id = ?');
        $exists->execute([$tid, $board, $role, $client]);
        if (!$exists->fetchColumn()) {
            throw new TournamentException('This device is not registered for the board any more', 403);
        }
    }
}

function tournamentBoardLeave(PDO $pdo, int $tid, string $client, string $role): void
{
    $pdo->prepare('DELETE FROM tournament_board_clients WHERE tournament_id = ? AND client_id = ? AND role = ?')->execute([$tid, $client, $role]);
    tournamentBump($pdo, $tid);
}

// Admin: remove a device from the boards (a keypad has to be paired again)
function tournamentBoardRemove(PDO $pdo, int $tid, string $client, ?string $role = null): void
{
    $sql = 'DELETE FROM tournament_board_clients WHERE tournament_id = ? AND client_id = ?';
    $params = [$tid, $client];
    if ($role !== null) {
        $sql .= ' AND role = ?';
        $params[] = $role;
    }
    $pdo->prepare($sql)->execute($params);
    tournamentBump($pdo, $tid);
}

// Is this keypad token valid, and is the keypad still paired with the board? Used by php/remote_keys.php.
function tournamentKeypadAllowed(PDO $pdo, ?string $token, int $tid, int $board): bool
{
    $data = tournamentReadToken($token);
    if ($data === null || ($data['k'] ?? null) !== 'keypad' || ($data['t'] ?? null) !== $tid || ($data['b'] ?? null) !== $board) {
        return false;
    }
    $stmt = $pdo->prepare("SELECT 1 FROM tournament_board_clients WHERE tournament_id = ? AND board_no = ? AND role = 'keypad' AND client_id = ?");
    $stmt->execute([$tid, $board, (string) ($data['c'] ?? '')]);
    return (bool) $stmt->fetchColumn();
}

/**
 * Per board: the match that is played, the devices that are connected. The tournament page polls this.
 */
function tournamentBoards(PDO $pdo, int $tid): array
{
    $stmt = $pdo->prepare('SELECT boards, status FROM tournaments WHERE id = ?');
    $stmt->execute([$tid]);
    $tournament = $stmt->fetch();
    if (!$tournament) {
        throw new TournamentException('Tournament not found', 404);
    }
    $boards = [];
    for ($b = 1; $b <= (int) $tournament['boards']; $b++) {
        $boards[$b] = ['board' => $b, 'match_id' => null, 'scorer' => null, 'scorers' => [], 'keypads' => []];
    }

    $matches = $pdo->prepare(
        "SELECT id, board, claim_label, (claim_expires IS NOT NULL AND claim_expires > NOW()) AS active FROM tournament_matches
         WHERE tournament_id = ? AND status = 'running' AND board IS NOT NULL"
    );
    $matches->execute([$tid]);
    foreach ($matches->fetchAll() as $m) {
        if (isset($boards[(int) $m['board']])) {
            $boards[(int) $m['board']]['match_id'] = (int) $m['id'];
            $boards[(int) $m['board']]['scorer'] = $m['active'] ? $m['claim_label'] : null;
        }
    }

    $clients = $pdo->prepare(
        'SELECT board_no, role, client_id, label, TIMESTAMPDIFF(SECOND, last_seen, NOW()) AS seen_ago
         FROM tournament_board_clients WHERE tournament_id = ? ORDER BY label, client_id'
    );
    $clients->execute([$tid]);
    foreach ($clients->fetchAll() as $c) {
        $entry = [
            'client_id' => $c['client_id'], 'label' => $c['label'], 'online' => (int) $c['seen_ago'] <= TOURNAMENT_PRESENCE_SECONDS,
            'seen_ago' => (int) $c['seen_ago'],
        ];
        // a keypad stays paired while it is switched off; a scoring device that left is forgotten after a while
        if ($c['role'] !== 'keypad' && $entry['seen_ago'] > TOURNAMENT_SCORER_FORGET_SECONDS) {
            continue;
        }
        if (isset($boards[(int) $c['board_no']])) {
            $boards[(int) $c['board_no']][$c['role'] === 'keypad' ? 'keypads' : 'scorers'][] = $entry;
        }
    }
    return array_values($boards);
}
