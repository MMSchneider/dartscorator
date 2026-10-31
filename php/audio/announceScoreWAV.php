<?php
if (isset($_POST['file'])) {
    // Only files inside the audio folder may be played
    $audioRoot = realpath(__DIR__ . '/../../audio');
    $realFile = realpath($_POST['file']);
    if ($audioRoot === false || $realFile === false || strpos($realFile, $audioRoot . DIRECTORY_SEPARATOR) !== 0) {
        echo json_encode(['error' => 'File not found']);
        exit;
    }
    $audioFile = escapeshellarg($realFile); // Sanitize input
    // Extract the filename from the posted file
    $audioFileName = basename($realFile);

    $audioWebPath = "http://localhost/audio/en/$audioFileName";

    // Determine the OS and set the play command accordingly
    if (strtoupper(substr(PHP_OS, 0, 3)) === 'WIN') {
        // Windows
        $playCommand = "powershell -c (New-Object Media.SoundPlayer $audioWebPath).PlaySync();";
    } else {
        // Unix-like (Linux, macOS)
        // timeout: a stuck audio device must not block the web server process forever
        $playCommand = "timeout 30 play $audioFile";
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