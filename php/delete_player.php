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

$id = (int) ($_GET['id'] ?? 0);

// A player of a tournament that is not over cannot be deleted (the draw would break)
try {
    $check = $conn->prepare("SELECT t.name FROM tournament_players tp JOIN tournaments t ON t.id = tp.tournament_id
                             WHERE tp.player_id = ? AND t.status IN ('setup', 'running') LIMIT 1");
    $check->bind_param("i", $id);
    $check->execute();
    $inTournament = $check->get_result()->fetch_assoc();
    $check->close();
    if ($inTournament) {
        echo json_encode(['error' => 'This player takes part in the tournament "' . $inTournament['name'] . '"']);
        exit;
    }
} catch (mysqli_sql_exception $e) {
    // no tournament tables yet: nothing to protect
}

$sql = "DELETE FROM players WHERE id = ?";
$stmt = $conn->prepare($sql);
$stmt->bind_param("i", $id);

if ($stmt->execute()) {
    echo json_encode(['success' => true]);
} else {
    echo json_encode(['error' => 'Failed to delete player.']);
}

$stmt->close();
$conn->close();
?>
