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

// Include database config
$config = require '../php/config.php';

try {
    if (!isset($_GET['id'])) {
        throw new Exception("No player ID provided");
    }
    
    $playerId = $_GET['id'];
    
    // Debug info - output to error log
    error_log("Fetching player stats for ID: " . $playerId);
    error_log("Database config: " . print_r($config, true));
    
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    
    // First verify database connection by checking the table structure
    $tableQuery = $pdo->query("SHOW COLUMNS FROM players");
    $columns = $tableQuery->fetchAll(PDO::FETCH_COLUMN);
    error_log("Table columns: " . print_r($columns, true));
    
    // Fetch player data directly with explicit column selection
    $stmt = $pdo->prepare("
        SELECT 
            id, name, email, 
            allTimeTotalGamePoints, allTimeHighestTotal, 
            allTimeCheckoutOpportunities, allTimeCheckoutQuote, 
            allTimeSuccessfulCheckouts, allTimeAverage, allTimeThrows, 
            allTimeLegsPlayed, allTimeSetsPlayed, allTimeGamesPlayed, 
            allTimeLegsLost, allTimeSetsLost, allTimeGamesLost, 
            allTimeLegsWon, allTimeSetsWon, allTimeGamesWon, 
            allTime180s, allTime140s, allTime100plus, allTime60plus, 
            created_at, updated_at 
        FROM players 
        WHERE id = :id
    ");
    $stmt->execute([':id' => $playerId]);
    $player = $stmt->fetch(PDO::FETCH_ASSOC);
    
    if (!$player) {
        throw new Exception("Player not found");
    }
    
    error_log("Player data fetched: " . print_r($player, true));
    
    // Double check a specific value to verify we're getting the right data
    // The SQL dump showed player 9 should have allTimeTotalGamePoints = 915
    if ($player['id'] == 9) {
        error_log("Expected allTimeTotalGamePoints for player 9: 915");
        error_log("Actual allTimeTotalGamePoints: " . $player['allTimeTotalGamePoints']);
    }
    
    // Check for some common issues that might cause zeros
    if ($player['allTimeTotalGamePoints'] == 0 && $player['id'] == 9) {
        // Try a direct query to check the value
        $directQuery = $pdo->query("SELECT allTimeTotalGamePoints FROM players WHERE id = 9");
        $result = $directQuery->fetchColumn();
        error_log("Direct query result for allTimeTotalGamePoints: " . $result);
        
        // Check for proper case sensitivity (MySQL can be case-insensitive depending on collation)
        $checkCase = $pdo->query("SHOW COLUMNS FROM players LIKE 'allTimeTotalGamePoints'");
        $caseResult = $checkCase->fetch(PDO::FETCH_ASSOC);
        error_log("Column name check: " . print_r($caseResult, true));
    }
    
    // The stats fields match the frontend naming, so no mapping needed
    // Just return the player object as is
    echo json_encode($player);
    
} catch (Exception $e) {
    error_log("Error in player_stats.php: " . $e->getMessage());
    error_log("Stack trace: " . $e->getTraceAsString());
    http_response_code(400);
    echo json_encode(['error' => $e->getMessage()]);
}
?>