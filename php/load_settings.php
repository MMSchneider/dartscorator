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

header('Content-Type: application/json');

// Include database configuration
$config = require '../php/config.php';

try {
    // Connect to the database
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    // Fetch the latest entry from the game_settings table
    require_once __DIR__ . '/game_settings_schema.php';
    $emailColumn = ensureEmailSummaryColumn($pdo) ? ', email_summary' : '';
    $connectColumn = ensureConnectConfigColumn($pdo) ? ', connect_config' : '';
    $cricketColumn = ensureCricketConfigColumn($pdo) ? ', cricket_config' : '';
    $aroundColumn = ensureAroundConfigColumn($pdo) ? ', around_config' : '';
    $stmt = $pdo->query("SELECT game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type$emailColumn$connectColumn$cricketColumn$aroundColumn FROM game_settings ORDER BY created_at DESC LIMIT 1");
    $latestSettings = $stmt->fetch(PDO::FETCH_ASSOC);

    if ($latestSettings) {
        $latestSettings['email_summary'] = (int) ($latestSettings['email_summary'] ?? 0);
        $latestSettings['connect_config'] = connectConfigClean($latestSettings['connect_config'] ?? null);
        $latestSettings['cricket_config'] = cricketConfigClean($latestSettings['cricket_config'] ?? null);
        $latestSettings['around_config'] = aroundConfigClean($latestSettings['around_config'] ?? null);
        // Return the settings as JSON
        echo json_encode($latestSettings);
    } else {
        // Return default settings if no entry is found
        echo json_encode([
            'gameType' => '501',
            'checkinRule' => 'Straight',
            'checkoutRule' => 'Straight',
            'sets' => 1,
            'legs' => 1,
            'gameFormat' => 'First To',
            'speechLanguage' => 'English',
            'speechType' => 'WAV',
            'email_summary' => 0,
            'connect_config' => CONNECT_DEFAULT_CONFIG,
            'cricket_config' => CRICKET_DEFAULT_CONFIG,
            'around_config' => AROUND_DEFAULT_CONFIG
        ]);
    }
} catch (PDOException $e) {
    // Handle errors
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
?>
