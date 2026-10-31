<?php
if (isset($_POST['text']) && isset($_POST['model'])) {
    $text = $_POST['text'];
    $audioFile = '/var/www/html/php/audio/round_score.wav';
    $modelPath = $_POST['model'];
    error_log("Text: $text");
    error_log("Model: $modelPath");
    // Generate speech audio using Piper
    
    $command = "echo '$text' | /usr/local/bin/piper --model $modelPath --output_file $audioFile";
    error_log("Executing command: $command");
    exec($command, $output, $return_var);
    error_log("Command output: " . implode("\n", $output));
    error_log("Command return value: $return_var");

    
    if ($return_var !== 0) {
        echo json_encode(['error' => 'Error generating speech']);
        exit;
    }

    // Play the audio file using aplay
    $playCommand = "play $audioFile";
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
    echo json_encode(['error' => 'No text or model provided']);
}
?>