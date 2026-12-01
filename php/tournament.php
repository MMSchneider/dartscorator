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

// Tournaments (JSON). See docs/tournament.md.
//
//   GET  ?action=list                       all tournaments with progress
//   GET  ?action=get&id=N[&since=V]         everything of one tournament; with since=V and nothing new: {unchanged: true, version}
//   POST {action: "preview", ...}           draw for the setup wizard, nothing is stored
//   POST {action: "create", pin, ...}       create (the creator knows the PIN: the answer contains an admin token)
//   POST {action: "unlock", id, pin}        admin token (30 minutes) for the correct PIN
//   POST {action: "update", id, new_pin?, ...}   change a tournament that is not started (same fields as "create"), admin only
//   POST {action: "start" | "set_result" | "abort" | "delete" | "reset_match" | "assign_board" | "board_remove", id, ...}   admin only (header X-Admin-Token)
//
// Playing a match needs no PIN; changing the tournament does:
//   GET  ?action=match&id=N&match_id=M      players and settings of a match (for the scoring page)
//   GET  ?action=boards&id=N                devices and running match per board
//   GET  ?action=stats&id=N                 statistics of a tournament (players, highlights, paths)
//   GET  ?action=hall                       finished tournaments (podium) and the table of titles per player
//   POST {action: "email_result", id}       e-mail the result of a finished tournament (admin)
//   POST {action: "claim" | "heartbeat" | "release", id, match_id, client_id, label?, board?, force?}
//   POST {action: "finish_match", id, match_id, client_id, gameInfo, players}
//   POST {action: "board_join", id, board, role: scorer|keypad, via: qr|chooser, client_id, label}   keypad: answer has a keypad token
//   POST {action: "board_ping" | "board_leave", id, board, role, client_id}

require_once __DIR__ . '/lib/tournament_repo.php';
require_once __DIR__ . '/lib/tournament_play.php';

function tournamentRequireAdmin(int $id): void
{
    $token = $_SERVER['HTTP_X_ADMIN_TOKEN'] ?? null;
    if (!tournamentTokenValid($token, $id)) {
        throw new TournamentException('Enter the admin PIN first', 401);
    }
}

function tournamentAnswer(PDO $pdo, int $id, array $extra = []): void
{
    jsonResponse(tournamentLoad($pdo, $id) + $extra);
}

try {
    $pdo = dartsPdo();
    tournamentEnsureSchema($pdo);

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        header('Cache-Control: no-store');
        $action = (string) ($_GET['action'] ?? 'list');
        if ($action === 'list') {
            jsonResponse(['tournaments' => tournamentList($pdo)]);
        }
        if ($action === 'get') {
            $id = (int) ($_GET['id'] ?? 0);
            if (isset($_GET['since'])) {
                $version = tournamentVersion($pdo, $id);
                if ($version !== null && $version === (int) $_GET['since']) {
                    jsonResponse(['unchanged' => true, 'version' => $version]);
                }
            }
            tournamentAnswer($pdo, $id);
        }
        if ($action === 'match') {
            jsonResponse(tournamentMatchPlay($pdo, (int) ($_GET['id'] ?? 0), (int) ($_GET['match_id'] ?? 0)));
        }
        if ($action === 'stats') {
            require_once __DIR__ . '/lib/tournament_stats.php';
            jsonResponse(tournamentStats($pdo, (int) ($_GET['id'] ?? 0)));
        }
        if ($action === 'hall') {
            require_once __DIR__ . '/lib/tournament_stats.php';
            jsonResponse(tournamentHallOfFame($pdo));
        }
        if ($action === 'boards') {
            jsonResponse(['boards' => tournamentBoards($pdo, (int) ($_GET['id'] ?? 0))]);
        }
        throw new TournamentException('Unknown action');
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        throw new TournamentException('Use GET or POST', 405);
    }
    $in = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($in)) {
        throw new TournamentException('Invalid JSON');
    }
    $action = (string) ($in['action'] ?? '');
    $id = (int) ($in['id'] ?? 0);

    switch ($action) {
        case 'preview':
            jsonResponse(tournamentPreview($pdo, $in));

        case 'create':
            $id = tournamentCreate($pdo, $in, (string) ($in['pin'] ?? ''));
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'unlock':
            $token = tournamentUnlock($pdo, $id, (string) ($in['pin'] ?? ''));
            jsonResponse(['token' => $token, 'expires_in' => TOURNAMENT_TOKEN_SECONDS]);

        case 'update':
            tournamentRequireAdmin($id);
            tournamentUpdate($pdo, $id, $in, isset($in['new_pin']) ? (string) $in['new_pin'] : null);
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'start':
            tournamentRequireAdmin($id);
            tournamentStart($pdo, $id);
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'set_result':
            tournamentRequireAdmin($id);
            $legs = fn($key) => isset($in[$key]) && $in[$key] !== '' ? max(0, (int) $in[$key]) : null;
            tournamentSetResult($pdo, $id, (int) ($in['match_id'] ?? 0), (int) ($in['winner_id'] ?? 0), $legs('p1_legs'), $legs('p2_legs'));
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'email_result':
            tournamentRequireAdmin($id);
            require_once __DIR__ . '/lib/tournament_mail.php';
            require_once __DIR__ . '/mail_send.php';
            $stats = tournamentStats($pdo, $id);
            if ($stats['tournament']['status'] !== 'finished') {
                throw new TournamentException('The tournament is not finished yet', 409);
            }
            try {
                $config = loadSmtpConfig();
                $count = sendReportMail(buildTournamentMail($stats), [$config['admin_email'] ?? ''], tournamentMailRecipients($pdo, $id));
            } catch (RuntimeException $e) {
                throw new TournamentException($e->getMessage(), 422);
            }
            jsonResponse(['success' => true, 'recipients' => $count, 'token' => tournamentIssueToken($id)]);

        case 'abort':
            tournamentRequireAdmin($id);
            tournamentSetStatus($pdo, $id, 'aborted');
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'delete':
            tournamentRequireAdmin($id);
            tournamentDelete($pdo, $id);
            jsonResponse(['deleted' => true]);

        case 'claim':
            $force = !empty($in['force']);
            if ($force) {
                tournamentRequireAdmin($id);
            }
            $board = isset($in['board']) && $in['board'] !== '' ? (int) $in['board'] : null;
            $claim = tournamentClaim($pdo, $id, (int) ($in['match_id'] ?? 0), tournamentCleanClientId($in['client_id'] ?? ''), tournamentCleanLabel($in['label'] ?? ''), $board, $force);
            jsonResponse($claim + tournamentMatchPlay($pdo, $id, (int) $in['match_id']));

        case 'heartbeat':
            jsonResponse(tournamentHeartbeat($pdo, $id, (int) ($in['match_id'] ?? 0), tournamentCleanClientId($in['client_id'] ?? '')));

        case 'release':
            tournamentRelease($pdo, $id, (int) ($in['match_id'] ?? 0), tournamentCleanClientId($in['client_id'] ?? ''));
            jsonResponse(['released' => true]);

        case 'finish_match':
            if (!is_array($in['gameInfo'] ?? null) || !is_array($in['players'] ?? null)) {
                throw new TournamentException('gameInfo and players are required');
            }
            jsonResponse(['success' => true] + tournamentFinishMatch(
                $pdo, $id, (int) ($in['match_id'] ?? 0), tournamentCleanClientId($in['client_id'] ?? ''), $in['gameInfo'], $in['players']
            ));

        case 'board_join':
            $admin = tournamentTokenValid($_SERVER['HTTP_X_ADMIN_TOKEN'] ?? null, $id);
            jsonResponse(tournamentBoardJoin(
                $pdo, $id, tournamentCleanClientId($in['client_id'] ?? ''), tournamentCleanLabel($in['label'] ?? ''), $in['board'] ?? null,
                (string) ($in['role'] ?? ''), (string) ($in['via'] ?? ''), $admin
            ));

        case 'board_ping':
            tournamentBoardPing($pdo, $id, tournamentCleanClientId($in['client_id'] ?? ''), $in['board'] ?? 0, (string) ($in['role'] ?? 'scorer'));
            jsonResponse(['ok' => true]);

        case 'board_leave':
            tournamentBoardLeave($pdo, $id, tournamentCleanClientId($in['client_id'] ?? ''), (string) ($in['role'] ?? 'scorer'));
            jsonResponse(['ok' => true]);

        case 'reset_match':
            tournamentRequireAdmin($id);
            tournamentResetMatch($pdo, $id, (int) ($in['match_id'] ?? 0));
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'assign_board':
            tournamentRequireAdmin($id);
            tournamentAssignBoard($pdo, $id, (int) ($in['match_id'] ?? 0), isset($in['board']) && $in['board'] !== '' ? (int) $in['board'] : null);
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'board_remove':
            tournamentRequireAdmin($id);
            tournamentBoardRemove($pdo, $id, tournamentCleanClientId($in['client_id'] ?? ''), isset($in['role']) ? (string) $in['role'] : null);
            jsonResponse(['boards' => tournamentBoards($pdo, $id), 'token' => tournamentIssueToken($id)]);

        default:
            throw new TournamentException('Unknown action');
    }
} catch (TournamentException $e) {
    http_response_code($e->status);
    header('Content-Type: application/json');
    echo json_encode(['error' => $e->getMessage()] + $e->data);
    exit;
} catch (Throwable $e) {
    error_log('tournament.php: ' . $e->getMessage());
    jsonError(500, 'The tournament request failed');
}
