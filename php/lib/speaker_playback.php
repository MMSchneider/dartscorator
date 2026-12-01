<?php
/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */


function speakerStopPath(mixed $id): ?string
{
    return is_string($id) && preg_match('/^[a-f0-9]{32}$/D', $id)
        ? sys_get_temp_dir() . '/dartscorator-speaker-' . $id . '.stop'
        : null;
}

function stopSpeakerPlayback(string $path): bool
{
    // Keep the marker briefly so a stop that arrives before its play request still wins.
    foreach (glob(sys_get_temp_dir() . '/dartscorator-speaker-*.stop') ?: [] as $file) {
        $modified = @filemtime($file);
        if ($modified !== false && $modified < time() - 120) @unlink($file);
    }
    $marker = @fopen($path, 'x');
    if ($marker === false) return is_file($path) && !is_link($path);
    fclose($marker);
    return true;
}

function runSpeakerPlayback(array $command, ?string $stopPath, bool $windows): string
{
    if ($stopPath !== null && is_file($stopPath)) return 'cancelled';
    $null = $windows ? 'NUL' : '/dev/null';
    $process = proc_open($command, [
        0 => ['file', $null, 'r'],
        1 => ['file', $null, 'w'],
        2 => ['file', 'php://stderr', 'w'],
    ], $pipes);
    if (!is_resource($process)) return 'error';

    $deadline = hrtime(true) + 30_000_000_000;
    try {
        while (true) {
            $state = proc_get_status($process);
            if (!$state['running']) return $state['exitcode'] === 0 ? 'ok' : 'error';
            if ($stopPath !== null) clearstatcache(true, $stopPath);
            $cancelled = $stopPath !== null && is_file($stopPath);
            if ($cancelled || hrtime(true) >= $deadline) {
                proc_terminate($process);
                if (!$windows) {
                    usleep(50_000);
                    if (proc_get_status($process)['running']) proc_terminate($process, 9);
                }
                return $cancelled ? 'cancelled' : 'error';
            }
            usleep(25_000);
        }
    } finally {
        proc_close($process);
    }
}
