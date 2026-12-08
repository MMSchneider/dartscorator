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
