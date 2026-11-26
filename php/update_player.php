<?php

require_once __DIR__ . '/lib/player_name_audio.php';

try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') jsonError(405, 'Use POST.');
    $data = json_decode(file_get_contents('php://input'), true);
    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($id === false) jsonError(400, 'Invalid player.');
    $name = pronunciationName($data['name'] ?? null);
    $voice = isset($data['voice']) ? configuredPlayerNameVoice($data['voice']) : null;
    $pdo = dartsPdo();
    ensurePlayerNameAudio($pdo);
    $pdo->beginTransaction();
    $before = playerNameRecord($pdo, $id, true);
    if (!$before) jsonError(404, 'Player not found.');
    $stmt = $pdo->prepare('UPDATE players SET name = ?, email = ? WHERE id = ?');
    $stmt->execute([$name, $data['email'] ?? '', $id]);
    $pdo->commit();

    $voiceChanged = ($data['update_voice'] ?? false) === true && $voice !== null
        && ($voice !== $before['voice'] || !playerHasNameAudio($before));
    $warning = $before['name'] === $name && !$voiceChanged ? null : generateSavedPlayerName(
        $pdo, $id, $name, $voice ?? $before['voice'] ?? configuredPlayerNameVoice(null), $before['revision'], $data['preview'] ?? null
    );
    jsonResponse(['success' => true, 'name_audio_warning' => $warning]);
} catch (InvalidArgumentException $error) {
    jsonError(400, $error->getMessage());
} catch (PDOException $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log($error->getMessage());
    jsonError(500, 'The player could not be saved.');
}
