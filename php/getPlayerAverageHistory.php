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

// Load database configuration
$config = require '../php/config.php';
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    die(json_encode(['error' => 'Connection failed: ' . $conn->connect_error]));
}

// Get player IDs from the request
$playerIds = isset($_GET['players']) ? $_GET['players'] : null;

// Validate input
if (!$playerIds) {
    die(json_encode(['error' => 'No player IDs provided']));
}

// Process player IDs (can be comma-separated list)
$playerIdArray = explode(',', $playerIds);

// Prepare placeholder for SQL IN clause
$placeholders = str_repeat('?,', count($playerIdArray) - 1) . '?';

// Prepare SQL query to get player averages
$sql = "SELECT player_id, player_name, game_id, date_time, game_average 
        FROM player_averages 
        WHERE player_id IN ($placeholders)
        ORDER BY date_time ASC";

// Prepare statement
$stmt = $conn->prepare($sql);
if (!$stmt) {
    die(json_encode(['error' => 'Prepare statement failed: ' . $conn->error]));
}

// Bind parameters dynamically
$types = str_repeat('i', count($playerIdArray)); // All parameters are integers
$stmt->bind_param($types, ...$playerIdArray);

// Execute statement
if (!$stmt->execute()) {
    die(json_encode(['error' => 'Execute statement failed: ' . $stmt->error]));
}

// Get results
$result = $stmt->get_result();
$data = [];

// Group data by player
while ($row = $result->fetch_assoc()) {
    $playerId = $row['player_id'];
    if (!isset($data[$playerId])) {
        $data[$playerId] = [
            'name' => $row['player_name'],
            'points' => []
        ];
    }
    
    $data[$playerId]['points'][] = [
        'x' => count($data[$playerId]['points']), // Use index as x-coordinate
        'y' => floatval($row['game_average']),
        'game_id' => $row['game_id'],
        'date' => $row['date_time']
    ];
}

// Convert to indexed array for JSON output
$response = [];
foreach ($data as $playerId => $playerData) {
    $response[] = [
        'player_id' => $playerId,
        'name' => $playerData['name'],
        'points' => $playerData['points']
    ];
}

$stmt->close();
$conn->close();

echo json_encode($response);
?>
