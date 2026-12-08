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

require 'log.php'; // Include the log function
$config = require '../php/config.php';

// Log initial request
logMessage("Get all games called", "Starting processing");

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    logMessage("Connection failed", $conn->connect_error);
    die(json_encode(['error' => 'Connection failed: ' . $conn->connect_error]));
}

// First, get all games ordered by date (most recent first)
$sql = "
    SELECT * FROM game_history 
    ORDER BY game_end_datetime DESC
";

$result = $conn->query($sql);

if (!$result) {
    logMessage("Query failed", $conn->error);
    die(json_encode(['error' => 'Failed to retrieve games: ' . $conn->error]));
}

$games = [];

while ($row = $result->fetch_assoc()) {
    // Add game to array
    $games[] = $row;
}

// Now get player names for each game
foreach ($games as $key => $game) {
    $stmt = $conn->prepare("
        SELECT gps.player_id, p.name, gps.game_won
        FROM game_player_stats gps
        JOIN players p ON gps.player_id = p.id
        WHERE gps.game_id = ?
    ");
    
    $stmt->bind_param('s', $game['game_id']);
    $stmt->execute();
    $playerResult = $stmt->get_result();
    $players = [];
    
    while ($player = $playerResult->fetch_assoc()) {
        $players[] = $player;
    }
    
    $games[$key]['players'] = $players;
    $stmt->close();
}

logMessage("Retrieved games", "Found " . count($games) . " games");
echo json_encode($games);

$conn->close();
?>
