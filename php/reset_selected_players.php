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

// Truncate the selected_players table
if ($conn->query("TRUNCATE TABLE selected_players") === TRUE) {
    echo json_encode(['success' => true]);
} else {
    echo json_encode(['error' => 'Failed to reset selected players.']);
}

$conn->close();
?>
