<?php

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/tournament_schema.php';

const PLAYER_NAME_VOICES = ['en_US-ryan-high', 'de_DE-thorsten-high'];
const MAX_NAME_WAV_BYTES = 1024 * 1024;

function ensurePlayerNameAudio(PDO $pdo): void
{
    tournamentEnsureGuestColumn($pdo);
    $pdo->exec("CREATE TABLE IF NOT EXISTS player_name_audio (
        player_id INT NOT NULL PRIMARY KEY,
        recorded_name VARCHAR(255) NOT NULL,
        voice VARCHAR(32) NOT NULL,
        revision CHAR(32) NOT NULL,
        wav MEDIUMBLOB NULL,
        FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci");
}

function playerNameVoice(mixed $voice): string
{
    if (!in_array($voice, PLAYER_NAME_VOICES, true)) {
        throw new InvalidArgumentException('Choose English (US) or German.');
    }
    return $voice;
}

function pronunciationName(mixed $name): string
{
    if (!is_string($name) || !preg_match('/^[^\p{C}]{1,255}$/uD', trim($name))) {
        throw new InvalidArgumentException('Enter a player name of up to 255 characters.');
    }
    return trim($name);
}

function playerNameRecord(PDO $pdo, int $id, bool $lock = false, bool $includeWav = false): ?array
{
    $stmt = $pdo->prepare('SELECT p.name, a.recorded_name, a.voice, a.revision, a.wav IS NOT NULL AS has_wav'
        . ($includeWav ? ', a.wav' : '')
        . ' FROM players p LEFT JOIN player_name_audio a ON a.player_id = p.id'
        . ' WHERE p.id = ? AND p.is_guest = 0' . ($lock ? ' FOR UPDATE' : ''));
    $stmt->execute([$id]);
    return $stmt->fetch() ?: null;
}

function playerHasNameAudio(array $record): bool
{
    return $record['name'] === $record['recorded_name'] && (bool) $record['has_wav'];
}

function playerNameWav(PDO $pdo, int $id): ?string
{
    ensurePlayerNameAudio($pdo);
    $record = playerNameRecord($pdo, $id, false, true);
    return $record && playerHasNameAudio($record) ? $record['wav'] : null;
}

function validPlayerNameWav(string $wav): bool
{
    $length = strlen($wav);
    if ($length < 44 || $length > MAX_NAME_WAV_BYTES || substr($wav, 0, 4) !== 'RIFF'
        || substr($wav, 8, 4) !== 'WAVE' || unpack('V', $wav, 4)[1] + 8 !== $length) {
        return false;
    }
    $pcm = false;
    for ($pos = 12; $pos + 8 <= $length;) {
        $size = unpack('V', $wav, $pos + 4)[1];
        $data = $pos + 8;
        if ($size > $length - $data) return false;
        $chunk = substr($wav, $pos, 4);
        if ($chunk === 'fmt ' && $size >= 16) {
            $fmt = unpack('vformat/vchannels/Vrate/Vbyte_rate/valignment/vbits', $wav, $data);
            $pcm = $fmt['format'] === 1 && $fmt['channels'] === 1 && $fmt['bits'] === 16
                && $fmt['rate'] >= 8000 && $fmt['rate'] <= 48000 && $fmt['alignment'] === 2;
        }
        if ($chunk === 'data') {
            return $pcm && $size >= 2 && $size % 2 === 0;
        }
        $pos = $data + $size + ($size % 2);
    }
    return false;
}

function synthesizePlayerName(string $name, string $voice): string
{
    $text = pronunciationName($name);
    $bin = getenv('PIPER_BIN') ?: '/opt/dartscorator/tts/piper';
    $model = (getenv('PIPER_MODEL_DIR') ?: '/opt/dartscorator/tts/models') . '/' . playerNameVoice($voice) . '.onnx';
    if (!is_executable($bin) || !is_readable($model) || !is_readable($model . '.json')) {
        throw new RuntimeException('This Piper voice is unavailable. Finish installing the models and try again.');
    }
    $tmp = tempnam(sys_get_temp_dir(), 'name-voice-');
    if ($tmp === false) throw new RuntimeException('Could not prepare name audio. Try again.');
    try {
        // Pass the name as UTF-8 on stdin. Arguments contain only trusted paths and fixed flags.
        $process = proc_open(['timeout', '-k', '2', '25', $bin, '-m', $model, '-f', $tmp],
            [['pipe', 'r'], ['file', '/dev/null', 'w'], ['file', '/dev/null', 'w']], $pipes);
        if (!is_resource($process)) throw new RuntimeException('Could not start Piper. Try again.');
        fwrite($pipes[0], $text . "\n");
        fclose($pipes[0]);
        $status = proc_close($process);
        $wav = $status === 0 ? file_get_contents($tmp, false, null, 0, MAX_NAME_WAV_BYTES + 1) : false;
        if (!is_string($wav) || !validPlayerNameWav($wav)) {
            throw new RuntimeException('Piper could not generate name audio. Try again.');
        }
        return $wav;
    } finally {
        unlink($tmp);
    }
}

function savePlayerPreview(string $name, string $voice, string $wav): string
{
    session_start(['use_strict_mode' => 1, 'cookie_httponly' => 1, 'cookie_samesite' => 'Strict']);
    $token = bin2hex(random_bytes(16));
    $previews = array_slice($_SESSION['name_previews'] ?? [], -3, null, true);
    $previews[$token] = ['name' => $name, 'voice' => $voice, 'wav' => $wav, 'expires' => time() + 900];
    $_SESSION['name_previews'] = $previews;
    session_write_close();
    return $token;
}

function playerPreview(mixed $token, string $name, string $voice): ?string
{
    if (!is_string($token) || !preg_match('/^[a-f0-9]{32}$/D', $token)) return null;
    session_start(['use_strict_mode' => 1, 'cookie_httponly' => 1, 'cookie_samesite' => 'Strict', 'read_and_close' => true]);
    $preview = $_SESSION['name_previews'][$token] ?? null;
    return $preview && $preview['expires'] >= time() && $preview['name'] === $name && $preview['voice'] === $voice
        ? $preview['wav'] : null;
}

function savePlayerNameAudio(PDO $pdo, int $id, string $name, string $voice, ?string $wav, ?string $expectedRevision): bool
{
    $pdo->beginTransaction();
    try {
        $current = playerNameRecord($pdo, $id, true);
        if (!$current || $current['name'] !== $name || $current['revision'] !== $expectedRevision) {
            $pdo->rollBack();
            return false;
        }
        $stmt = $pdo->prepare('INSERT INTO player_name_audio (player_id, recorded_name, voice, revision, wav)
            VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE recorded_name = VALUES(recorded_name),
            voice = VALUES(voice), revision = VALUES(revision), wav = VALUES(wav)');
        $stmt->bindValue(1, $id, PDO::PARAM_INT);
        $stmt->bindValue(2, $name);
        $stmt->bindValue(3, $voice);
        $stmt->bindValue(4, bin2hex(random_bytes(16)));
        $stmt->bindValue(5, $wav, $wav === null ? PDO::PARAM_NULL : PDO::PARAM_LOB);
        $stmt->execute();
        $pdo->commit();
        return true;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function generateSavedPlayerName(PDO $pdo, int $id, string $name, string $voice, ?string $expectedRevision, mixed $preview = null): ?string
{
    try {
        $wav = playerPreview($preview, $name, $voice) ?? synthesizePlayerName($name, $voice);
        if (savePlayerNameAudio($pdo, $id, $name, $voice, $wav, $expectedRevision)) return null;
    } catch (Throwable $error) {
        if (!$error instanceof RuntimeException) error_log($error->getMessage());
    }
    return 'Player saved. Retry name audio from Add / Edit Players.';
}
