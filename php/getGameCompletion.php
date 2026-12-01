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
logMessage("Get game completion called", "Starting processing");

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    logMessage("Connection failed", $conn->connect_error);
    die(json_encode(['error' => 'Connection failed: ' . $conn->connect_error]));
}

logMessage("Database connection", "Successful");

// Get specific game ID from query parameter if provided
$gameId = isset($_GET['gameId']) ? $_GET['gameId'] : null;

// If no game ID is provided, get the most recent game
if (!$gameId) {
    $stmt = $conn->prepare("SELECT game_id FROM game_history ORDER BY game_end_datetime DESC LIMIT 1");
    
    if (!$stmt) {
        logMessage("Prepare statement failed", $conn->error);
        die(json_encode(['error' => 'Failed to prepare statement: ' . $conn->error]));
    }
    
    $stmt->execute();
    $result = $stmt->get_result();
    
    if ($result->num_rows === 0) {
        logMessage("No games found", "No game history records available");
        die(json_encode(['error' => 'No game history records available']));
    }
    
    $row = $result->fetch_assoc();
    $gameId = $row['game_id'];
    $stmt->close();
    
    logMessage("Retrieved most recent game", "Game ID: " . $gameId);
}

// Get game information
$stmt = $conn->prepare("
    SELECT * FROM game_history WHERE game_id = ?
");

if (!$stmt) {
    logMessage("Prepare statement failed", $conn->error);
    die(json_encode(['error' => 'Failed to prepare statement: ' . $conn->error]));
}

$stmt->bind_param('s', $gameId);
$stmt->execute();
$gameResult = $stmt->get_result();

if ($gameResult->num_rows === 0) {
    logMessage("Game not found", "No game with ID: " . $gameId);
    die(json_encode(['error' => 'Game not found with ID: ' . $gameId]));
}

$gameInfo = $gameResult->fetch_assoc();
$stmt->close();

// Get player stats for this game
$stmt = $conn->prepare("
    SELECT gps.*, p.name 
    FROM game_player_stats gps
    JOIN players p ON gps.player_id = p.id
    WHERE gps.game_id = ?
");

if (!$stmt) {
    logMessage("Prepare statement failed", $conn->error);
    die(json_encode(['error' => 'Failed to prepare statement: ' . $conn->error]));
}

$stmt->bind_param('s', $gameId);
$stmt->execute();
$playerStatsResult = $stmt->get_result();
$playerStats = [];

while ($row = $playerStatsResult->fetch_assoc()) {
    $playerStats[] = $row;
}

$stmt->close();
$conn->close();

// Return the combined game data
echo json_encode([
    'gameInfo' => $gameInfo,
    'playerStats' => $playerStats
]);

logMessage("Game completion data retrieved successfully", "Game ID: " . $gameId);
?>
