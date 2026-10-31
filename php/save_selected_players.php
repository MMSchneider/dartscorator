<?php
header('Content-Type: application/json');

$config = require '../php/config.php';

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    echo json_encode(['error' => 'Connection failed: ' . $conn->connect_error]);
    exit;
}

$selectedPlayers = json_decode(file_get_contents('php://input'), true);

// Clear the current selected players
$conn->query("TRUNCATE TABLE selected_players");

// Insert the new selected players with their positions
$stmt = $conn->prepare("INSERT INTO selected_players (game_id, player_id, position) VALUES (?, ?, ?)");
$game_id = 1; // Assuming a single game setting for now
foreach ($selectedPlayers as $position => $player) {
    $stmt->bind_param("iii", $game_id, $player['id'], $position);
    $stmt->execute();
}

$stmt->close();
$conn->close();

echo json_encode(['success' => true]);
?>