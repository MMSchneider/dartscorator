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

// Include database configuration
$config = require '../php/config.php';

try {
    // Connect to the database
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    // Fetch selected players
    $stmt = $pdo->query("
        SELECT sp.position, p.id, p.name, p.average, p.legs_played, p.legs_against
        FROM selected_players sp
        JOIN players p ON sp.player_id = p.id
        ORDER BY sp.position ASC
    ");
    $selectedPlayers = $stmt->fetchAll(PDO::FETCH_ASSOC);

    if (!empty($selectedPlayers)) {
        echo json_encode($selectedPlayers);
    } else {
        echo json_encode([]); // No players selected
    }
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
?>