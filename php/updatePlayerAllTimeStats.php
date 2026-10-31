<?php
header('Content-Type: application/json');

require 'log.php'; // Include the log function

$config = require '../php/config.php';

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    logMessage("Connection failed", $conn->connect_error);
    die("Connection failed: " . $conn->connect_error);
}

// Get the JSON input
$input = file_get_contents('php://input');
$players = json_decode($input, true);

if (!is_array($players)) {
    logMessage("Invalid input", $input);
    echo json_encode(['error' => 'Invalid input']);
    exit;
}

foreach ($players as $player) {
    if (!isset($player['id'])) {
        logMessage("Missing player ID", $player);
        echo json_encode(['error' => 'Missing player ID']);
        exit;
    }

    $stmt = $conn->prepare("
        UPDATE players SET
            allTimeTotalGamePoints = ?,
            allTimeHighestTotal = ?,
            allTimeCheckoutOpportunities = ?,
            allTimeCheckoutQuote = ?,
            allTimeSuccessfulCheckouts = ?,
            allTimeAverage = ?,
            allTimeThrows = ?,
            allTimeLegsPlayed = ?,
            allTimeSetsPlayed = ?,
            allTimeGamesPlayed = ?,
            allTimeLegsLost = ?,
            allTimeSetsLost = ?,
            allTimeGamesLost = ?,
            allTimeLegsWon = ?,
            allTimeSetsWon = ?,
            allTimeGamesWon = ?,
            allTime180s = ?,
            allTime140s = ?,
            allTime100plus = ?,
            allTime60plus = ?
        WHERE id = ?
    ");

    $stmt->bind_param(
        'iiiiiiiiiiiiiiiiiiiii',
        $player['allTimeTotalGamePoints'],
        $player['allTimeHighestTotal'],
        $player['allTimeCheckoutOpportunities'],
        $player['allTimeCheckoutQuote'],
        $player['allTimeSuccessfulCheckouts'],
        $player['allTimeAverage'],
        $player['allTimeThrows'],
        $player['allTimeLegsPlayed'],
        $player['allTimeSetsPlayed'],
        $player['allTimeGamesPlayed'],
        $player['allTimeLegsLost'],
        $player['allTimeSetsLost'],
        $player['allTimeGamesLost'],
        $player['allTimeLegsWon'],
        $player['allTimeSetsWon'],
        $player['allTimeGamesWon'],
        $player['allTime180s'],
        $player['allTime140s'],
        $player['allTime100plus'],
        $player['allTime60plus'],
        $player['id']
    );

    // Log the SQL statement and parameters
    $sql = "
        UPDATE players SET
            allTimeTotalGamePoints = {$player['allTimeTotalGamePoints']},
            allTimeHighestTotal = {$player['allTimeHighestTotal']},
            allTimeCheckoutOpportunities = {$player['allTimeCheckoutOpportunities']},
            allTimeCheckoutQuote = {$player['allTimeCheckoutQuote']},
            allTimeSuccessfulCheckouts = {$player['allTimeSuccessfulCheckouts']},
            allTimeAverage = {$player['allTimeAverage']},
            allTimeThrows = {$player['allTimeThrows']},
            allTimeLegsPlayed = {$player['allTimeLegsPlayed']},
            allTimeSetsPlayed = {$player['allTimeSetsPlayed']},
            allTimeGamesPlayed = {$player['allTimeGamesPlayed']},
            allTimeLegsLost = {$player['allTimeLegsLost']},
            allTimeSetsLost = {$player['allTimeSetsLost']},
            allTimeGamesLost = {$player['allTimeGamesLost']},
            allTimeLegsWon = {$player['allTimeLegsWon']},
            allTimeSetsWon = {$player['allTimeSetsWon']},
            allTimeGamesWon = {$player['allTimeGamesWon']},
            allTime180s = {$player['allTime180s']},
            allTime140s = {$player['allTime140s']},
            allTime100plus = {$player['allTime100plus']},
            allTime60plus = {$player['allTime60plus']}
        WHERE id = {$player['id']}
    ";
    logMessage("Executing SQL", $sql);

    if (!$stmt->execute()) {
        logMessage("Failed to update player stats for player ID " . $player['id'], $stmt->error);
        echo json_encode(['error' => 'Failed to update player stats for player ID ' . $player['id'] . ': ' . $stmt->error]);
        exit;
    }
}

logMessage("Player stats updated successfully");
echo json_encode(['success' => 'Player stats updated successfully']);

$conn->close();
?>