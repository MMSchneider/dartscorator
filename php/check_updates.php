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

$config = require '../php/config.php';

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    echo json_encode(['error' => 'Connection failed: ' . $conn->connect_error]);
    exit;
}

$response = [
    'playersUpdated' => 0,
    'selected_playersUpdated' => 0,
    'game_settingsUpdated' => 0,
];

$tables = [
    'players' => 'created_at',
    'selected_players' => 'created_at',
    'game_settings' => 'created_at'
];

foreach ($tables as $table => $timestampColumn) {
    $sql = "SELECT MAX($timestampColumn) AS last_update FROM $table";
    $result = $conn->query($sql);
    if ($result->num_rows > 0) {
        $row = $result->fetch_assoc();
        // MAX() is NULL for an empty table (for example after the selected players were cleared): 0
        $response[$table . 'Updated'] = $row['last_update'] !== null ? (int) strtotime($row['last_update']) : 0;
    }
}

// A game that is saved on the server (resume on another device) changes this number
require_once __DIR__ . '/lib/active_game_store.php';
try {
    $response['active_gameUpdated'] = activeGameLastUpdate(dartsPdo());
} catch (Throwable $e) {
    $response['active_gameUpdated'] = 0;
}

echo json_encode($response);

$conn->close();
?>