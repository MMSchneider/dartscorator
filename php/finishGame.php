<?php
// Finishes a game in one step (see php/lib/game_finish.php). Replaces the three separate calls
// updatePlayerAllTimeStats.php, recordGameCompletion.php and storePlayerAverage.php that the browser used before.
//
//   POST (JSON body)   {gameInfo: {...}, players: [{id, name, playerStats}]}
//   answer             {success: true, status: "recorded" | "duplicate", players: n}
//
// Safe to repeat: the same game id is recorded only once.

require_once __DIR__ . '/lib/game_finish.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonError(405, 'Use POST');
}

$data = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($data) || !is_array($data['gameInfo'] ?? null) || !is_array($data['players'] ?? null)) {
    jsonError(400, 'Invalid input: gameInfo and players are required');
}

// matches of a tournament are only finished through php/tournament.php
unset($data['gameInfo']['tournamentId'], $data['gameInfo']['tournamentMatchId']);

try {
    $result = finishGameRecord(dartsPdo(), $data['gameInfo'], $data['players']);
    jsonResponse(['success' => true] + $result);
} catch (GameFinishException $e) {
    jsonError(400, $e->getMessage());
} catch (Throwable $e) {
    error_log('finishGame.php: ' . $e->getMessage());
    jsonError(500, 'The game could not be saved');
}
