<?php

// Finds and controls the first usable ALSA playback mixer. Sound cards expose
// different names, so prefer the common controls and fall back to any control
// that reports a Playback percentage.

function alsaMixerCommand(string $arguments, ?int &$status = null): string
{
    $lines = [];
    $exitCode = 0;
    exec('amixer -M ' . $arguments . ' 2>&1', $lines, $exitCode);
    $status = $exitCode;
    return implode("\n", $lines);
}

function alsaMixerControls(string $output): array
{
    preg_match_all("/Simple mixer control '([^']+)',[0-9]+/", $output, $matches);
    $controls = array_values(array_unique($matches[1] ?? []));
    $preferred = ['Master', 'PCM', 'Speaker', 'Headphone', 'Digital'];

    usort($controls, function (string $a, string $b) use ($preferred): int {
        $aIndex = array_search($a, $preferred, true);
        $bIndex = array_search($b, $preferred, true);
        $aRank = $aIndex === false ? count($preferred) : $aIndex;
        $bRank = $bIndex === false ? count($preferred) : $bIndex;
        return $aRank <=> $bRank;
    });

    return $controls;
}

function alsaMixerPercentage(string $output): ?int
{
    if (!preg_match('/Playback[^\n]*\[([0-9]{1,3})%\]/', $output, $match)) {
        return null;
    }
    return max(0, min(100, (int) $match[1]));
}

function alsaMixerState(): array
{
    // Address cards directly. ALSA's "default" alias depends on /proc/asound,
    // which is not normally mounted inside a container even when /dev/snd is.
    for ($card = 0; $card < 8; $card++) {
        $status = 0;
        $list = alsaMixerCommand('-c ' . $card . ' scontrols', $status);
        if ($status !== 0) {
            continue;
        }

        foreach (alsaMixerControls($list) as $control) {
            $output = alsaMixerCommand('-c ' . $card . ' get ' . escapeshellarg($control), $status);
            $volume = $status === 0 ? alsaMixerPercentage($output) : null;
            if ($volume !== null) {
                return [
                    'available' => true,
                    'card' => $card,
                    'control' => $control,
                    'volume' => $volume,
                ];
            }
        }
    }

    return ['available' => false, 'reason' => 'The sound card has no playback volume control'];
}

function alsaMixerSet(int $volume): array
{
    $state = alsaMixerState();
    if (!$state['available']) {
        return $state;
    }

    $status = 0;
    $arguments = '-c ' . $state['card'] . ' set ' . escapeshellarg($state['control']) . ' ' . $volume . '% unmute';
    $output = alsaMixerCommand($arguments, $status);
    if ($status !== 0) {
        return ['available' => false, 'reason' => 'The web server cannot change the ALSA mixer'];
    }

    $actual = alsaMixerPercentage($output);
    return [
        'available' => true,
        'card' => $state['card'],
        'control' => $state['control'],
        'volume' => $actual ?? $volume,
    ];
}
