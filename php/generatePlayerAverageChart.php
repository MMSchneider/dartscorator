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

require 'config.php';
require 'vendor/autoload.php';

use Endroid\QrCode\QrCode;
use Endroid\QrCode\Writer\PngWriter;

header('Content-Type: application/json');

// Create database connection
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

// Generate chart using Chart.js and save as base64 image
$chartData = json_encode($response);
$chartScript = <<<EOD
const { createCanvas } = require('canvas');
const Chart = require('chart.js');

const canvas = createCanvas(800, 400);
const ctx = canvas.getContext('2d');

const data = $chartData;

const datasets = data.map((player, index) => {
    const colors = [
        'rgba(54, 162, 235, 0.7)',
        'rgba(255, 99, 132, 0.7)',
        'rgba(75, 192, 192, 0.7)',
        'rgba(255, 159, 64, 0.7)',
        'rgba(153, 102, 255, 0.7)',
        'rgba(255, 205, 86, 0.7)',
        'rgba(201, 203, 207, 0.7)'
    ];
    const colorIndex = index % colors.length;
    return {
        label: player.name,
        data: player.points,
        borderColor: colors[colorIndex],
        backgroundColor: colors[colorIndex].replace('0.7', '0.2'),
        fill: false,
        tension: 0.2
    };
});

const chart = new Chart(ctx, {
    type: 'line',
    data: {
        datasets: datasets
    },
    options: {
        responsive: false,
        scales: {
            x: {
                type: 'linear',
                title: {
                    display: true,
                    text: 'Games Played'
                }
            },
            y: {
                title: {
                    display: true,
                    text: 'Average'
                }
            }
        }
    }
});

const base64Image = canvas.toDataURL('image/png');
console.log(base64Image);
EOD;

// Execute the script using Node.js
$nodeOutput = shell_exec("node -e \"$chartScript\"");

// Check if nodeOutput is empty or contains an error
if (empty($nodeOutput)) {
    echo json_encode(['error' => 'Failed to generate chart image. Node.js output is empty.']);
} else {
    echo json_encode(['image' => $nodeOutput]);
}
?>
