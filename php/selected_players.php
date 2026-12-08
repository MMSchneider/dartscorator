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