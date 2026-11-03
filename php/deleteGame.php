<?php
// Deletes a game or a tournament from the history and takes it out of the statistics (see php/lib/game_delete.php).
//
//   POST (JSON body)   {game_id: "..."}          a game; a game of a tournament deletes the whole tournament
//                      {tournament_id: 12}       a tournament with all its games
//   answer             {success: true, games: n, tournament_id: id | null}

require_once __DIR__ . '/lib/game_delete.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonError(405, 'Use POST');
}

$data = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($data)) {
    jsonError(400, 'Invalid JSON');
}

try {
    $pdo = dartsPdo();
    if (isset($data['tournament_id'])) {
        $result = deleteTournamentWithGames($pdo, (int) $data['tournament_id']);
    } elseif (isset($data['game_id']) && is_string($data['game_id']) && $data['game_id'] !== '') {
        $result = deleteGame($pdo, $data['game_id']);
    } else {
        jsonError(400, 'game_id or tournament_id is required');
    }
    jsonResponse(['success' => true] + $result);
} catch (TournamentException $e) {
    jsonError($e->status, $e->getMessage());
} catch (Throwable $e) {
    error_log('deleteGame.php: ' . $e->getMessage());
    jsonError(500, 'The game could not be deleted');
}
