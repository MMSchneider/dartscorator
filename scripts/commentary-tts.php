<?php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../php/lib/player_name_audio.php';

try {
    if (($argv[1] ?? '') === '--voices') {
        $voices = [];
        foreach (PLAYER_NAME_TTS as $engine => $profile) {
            foreach ($profile['voices'] as $voice => $label) {
                $available = true;
                $revision = [];
                try {
                    $command = playerNameSynthesisCommand($voice, '/dev/null');
                    foreach ($command as $part) {
                        if ($part !== '/dev/null' && is_file($part)) {
                            $revision[] = basename($part) . ':' . filemtime($part) . ':' . filesize($part);
                        }
                    }
                } catch (RuntimeException $error) {
                    $available = false;
                }
                $voices[] = ['id' => $voice, 'label' => $label, 'provider' => $engine,
                    'language' => str_starts_with($voice, 'de_') ? 'de' : 'en',
                    'model' => $engine === 'kokoro' ? 'kokoro-v1.0.int8' : $voice,
                    'revision' => implode('|', $revision), 'available' => $available];
            }
        }
        echo json_encode($voices, JSON_THROW_ON_ERROR);
        exit;
    }
    $input = json_decode(stream_get_contents(STDIN, 4096), true, 8, JSON_THROW_ON_ERROR);
    $text = $input['text'] ?? null;
    $voice = $input['voice'] ?? null;
    if (!is_string($text) || !preg_match('/^[^\p{C}]{1,512}$/uD', trim($text)) || playerNameVoiceEngine($voice) === null) {
        throw new InvalidArgumentException('Invalid commentary synthesis request.');
    }
    echo synthesizeLocalSpeech(trim($text), $voice, 160);
} catch (Throwable $error) {
    fwrite(STDERR, $error->getMessage() . PHP_EOL);
    exit(1);
}
