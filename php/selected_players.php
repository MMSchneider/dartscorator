<?php
header('Content-Type: application/json');

$config = require '../php/config.php';

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    die("Connection failed: " . $conn->connect_error);
}

$sql = "
    SELECT 
        sp.player_id AS id, 
        p.name,
        p.email,
        p.updated_at, 
        p.allTimeTotalGamePoints, 
        p.allTimeHighestTotal, 
        p.allTimeCheckoutOpportunities, 
        p.allTimeCheckoutQuote, 
        p.allTimeSuccessfulCheckouts, 
        p.allTimeAverage, 
        p.allTimeThrows, 
        p.allTimeLegsPlayed, 
        p.allTimeSetsPlayed, 
        p.allTimeGamesPlayed, 
        p.allTimeLegsLost, 
        p.allTimeSetsLost, 
        p.allTimeGamesLost, 
        p.allTimeLegsWon, 
        p.allTimeSetsWon, 
        p.allTimeGamesWon, 
        p.allTime180s, 
        p.allTime140s, 
        p.allTime100plus, 
        p.allTime60plus
    FROM selected_players sp
    JOIN players p ON sp.player_id = p.id
    ORDER BY sp.position
";
$result = $conn->query($sql);

$selectedPlayers = [];

if ($result->num_rows > 0) {
    while($row = $result->fetch_assoc()) {
        $selectedPlayers[] = $row;
    }
}

echo json_encode($selectedPlayers);

$conn->close();
?>