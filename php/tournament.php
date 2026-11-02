<?php
// Tournaments (JSON). See docs/tournament.md.
//
//   GET  ?action=list                       all tournaments with progress
//   GET  ?action=get&id=N[&since=V]         everything of one tournament; with since=V and nothing new: {unchanged: true, version}
//   POST {action: "preview", ...}           draw for the setup wizard, nothing is stored
//   POST {action: "create", pin, ...}       create (the creator knows the PIN: the answer contains an admin token)
//   POST {action: "unlock", id, pin}        admin token (30 minutes) for the correct PIN
//   POST {action: "start" | "set_result" | "abort" | "delete", id, ...}   admin only (header X-Admin-Token)
//
// Playing a match needs no PIN; changing the tournament does.

require_once __DIR__ . '/lib/tournament_repo.php';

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

        case 'start':
            tournamentRequireAdmin($id);
            tournamentStart($pdo, $id);
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'set_result':
            tournamentRequireAdmin($id);
            $legs = fn($key) => isset($in[$key]) && $in[$key] !== '' ? max(0, (int) $in[$key]) : null;
            tournamentSetResult($pdo, $id, (int) ($in['match_id'] ?? 0), (int) ($in['winner_id'] ?? 0), $legs('p1_legs'), $legs('p2_legs'));
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'abort':
            tournamentRequireAdmin($id);
            tournamentSetStatus($pdo, $id, 'aborted');
            tournamentAnswer($pdo, $id, ['token' => tournamentIssueToken($id)]);

        case 'delete':
            tournamentRequireAdmin($id);
            tournamentDelete($pdo, $id);
            jsonResponse(['deleted' => true]);

        default:
            throw new TournamentException('Unknown action');
    }
} catch (TournamentException $e) {
    jsonError($e->status, $e->getMessage());
} catch (Throwable $e) {
    error_log('tournament.php: ' . $e->getMessage());
    jsonError(500, 'The tournament request failed');
}
