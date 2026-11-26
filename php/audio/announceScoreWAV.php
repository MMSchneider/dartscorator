<?php
header('Content-Type: application/json');
if (is_string($_POST['file'] ?? null)) {
    // Only files inside the audio folder may be played
    $audioRoot = realpath(__DIR__ . '/../../audio');
    $file = $_POST['file'];
    $realFile = realpath(str_starts_with($file, 'audio/') ? __DIR__ . '/../../' . $file : $file);
    if ($audioRoot === false || $realFile === false || !is_file($realFile)
        || !str_ends_with(strtolower($realFile), '.wav') || strpos($realFile, $audioRoot . DIRECTORY_SEPARATOR) !== 0) {
        echo json_encode(['error' => 'File not found']);
        exit;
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
        $playCommand = "timeout 30 play $audioFile$volumeEffect";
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
