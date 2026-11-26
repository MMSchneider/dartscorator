<?php
header('Content-Type: application/json');
if (is_string($_POST['file'] ?? null)) {
    $file = $_POST['file'];
    $format = '';
    if (preg_match('/^php\/player_name_audio\.php\?id=([1-9][0-9]{0,9})&wav=1$/D', $file, $match)) {
        require_once __DIR__ . '/../lib/player_name_audio.php';
        try {
            $wav = playerNameWav(dartsPdo(), (int) $match[1]);
            if ($wav === null) jsonError(404, 'Name audio is not available.');
            $realFile = tempnam(sys_get_temp_dir(), 'played-name-');
            if ($realFile === false) jsonError(500, 'Error playing audio');
            register_shutdown_function(static fn() => @unlink($realFile));
            if (file_put_contents($realFile, $wav) !== strlen($wav)) jsonError(500, 'Error playing audio');
            $format = '-t wav ';
        } catch (PDOException $error) {
            error_log($error->getMessage());
            jsonError(500, 'Name audio is not available.');
        }
    } elseif (preg_match('/^php\/audio\/announceScoreAI\.php\?clip=([a-f0-9]{32})$/D', $file, $match)) {
        require_once __DIR__ . '/../lib/score_tts_clip.php';
        $realFile = scoreTtsClipPath($match[1]);
        if ($realFile === null) {
            http_response_code(404);
            echo json_encode(['error' => 'Generated audio is no longer available.']);
            exit;
        }
    } else {
        // Only recordings inside the audio folder may be played.
        $audioRoot = realpath(__DIR__ . '/../../audio');
        $realFile = realpath(str_starts_with($file, 'audio/') ? __DIR__ . '/../../' . $file : $file);
        if ($audioRoot === false || $realFile === false || !is_file($realFile)
            || !str_ends_with(strtolower($realFile), '.wav') || strpos($realFile, $audioRoot . DIRECTORY_SEPARATOR) !== 0) {
            echo json_encode(['error' => 'File not found']);
            exit;
        }
    }
    $audioFile = escapeshellarg($realFile); // Sanitize input

    // Determine the OS and set the play command accordingly
    if (strtoupper(substr(PHP_OS, 0, 3)) === 'WIN') {
        // Windows
        $source = str_replace("'", "''", $realFile);
        $script = "(New-Object System.Media.SoundPlayer '$source').PlaySync()";
        $playCommand = 'powershell -NoProfile -NonInteractive -EncodedCommand '
            . base64_encode(iconv('UTF-8', 'UTF-16LE', $script));
    } else {
        // Unix-like (Linux, macOS)
        // The volume of the settings page is applied by SoX (a gain on the sound itself), so it works the same
        // for every sound card and sound server; the system volume (alsamixer) stays the maximum loudness.
        // timeout: a stuck audio device must not block the web server process forever
        $settings = json_decode((string) @file_get_contents(__DIR__ . '/../../data/sound_settings.json'), true);
        $volume = is_array($settings) && is_numeric($settings['_volume'] ?? null)
            ? max(0, min(100, (int) $settings['_volume']))
            : 100;
        $volumeEffect = $volume < 100 ? ' vol ' . number_format(($volume / 100) ** 2, 4, '.', '') : '';
        $playCommand = "timeout 30 play $format$audioFile$volumeEffect";
    }

    error_log("Executing play command: $playCommand");
    exec($playCommand, $playOutput, $playReturnVar);
    error_log("Play command output: " . implode("\n", $playOutput));
    error_log("Play command return value: $playReturnVar");

    if ($playReturnVar !== 0) {
        echo json_encode(['error' => 'Error playing audio']);
        exit;
    }

    echo json_encode(['success' => 'Audio played successfully']);
} else {
    echo json_encode(['error' => 'No file provided']);
}

// if (isset($_POST['file'])) {
//     $audioFile = escapeshellarg($_POST['file']); // Sanitize input


//     // Play the audio file using aplay
//     $playCommand = "play $audioFile";
//     error_log("Executing play command: $playCommand");
//     exec($playCommand, $playOutput, $playReturnVar);
//     error_log("Play command output: " . implode("\n", $playOutput));
//     error_log("Play command return value: $playReturnVar");

//     if ($playReturnVar !== 0) {
//         echo json_encode(['error' => 'Error playing audio']);
//         exit;
//     }

//     echo json_encode(['success' => 'Audio played successfully']);
// } else {
//     echo json_encode(['error' => 'No text or model provided']);
// }
?>
