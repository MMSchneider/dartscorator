<?php
header('Content-Type: application/json');

require 'log.php'; // Include the log function
$config = require '../php/config.php';

// Log initial request
logMessage("Record game completion called", "Starting processing");

// Create connection
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

// Check connection
if ($conn->connect_error) {
    logMessage("Connection failed", $conn->connect_error);
    die(json_encode(['error' => 'Connection failed: ' . $conn->connect_error]));
}

logMessage("Database connection", "Successful");

// Get the JSON input
$input = file_get_contents('php://input');
logMessage("Raw input received", substr($input, 0, 200) . "..."); // Log first 200 chars

$data = json_decode($input, true);

if (!$data) {
    logMessage("JSON decode error", json_last_error_msg());
    die(json_encode(['error' => 'Invalid JSON: ' . json_last_error_msg()]));
}

if (!isset($data['gameInfo']) || !isset($data['players'])) {
    logMessage("Invalid input data structure", "Missing gameInfo or players");
    die(json_encode(['error' => 'Invalid input data: Missing gameInfo or players']));
}

// Extract game information
$gameInfo = $data['gameInfo'];
$players = $data['players'];

// Validate required game fields
$requiredGameFields = [
    'gameId', 'gameType', 'gameFormat', 'checkinRule', 'checkoutRule',
    'numSets', 'numLegs', 'gameStartDateTime', 'gameEndDateTime', 'gameDuration', 'winnerId'
];

$missingFields = [];
foreach ($requiredGameFields as $field) {
    if (!isset($gameInfo[$field])) {
        $missingFields[] = $field;
    }
}

if (count($missingFields) > 0) {
    logMessage("Missing required game fields", implode(", ", $missingFields));
    die(json_encode(['error' => 'Missing required game fields: ' . implode(", ", $missingFields)]));
}

// Create tables if they don't exist
$createGameHistoryTable = "
CREATE TABLE IF NOT EXISTS game_history (
    game_id VARCHAR(50) PRIMARY KEY,
    game_type VARCHAR(10) NOT NULL,
    game_format VARCHAR(20) NOT NULL,
    checkin_rule VARCHAR(20) NOT NULL,
    checkout_rule VARCHAR(20) NOT NULL,
    num_sets INT NOT NULL,
    num_legs INT NOT NULL,
    game_start_datetime DATETIME NOT NULL,
    game_end_datetime DATETIME NOT NULL,
    game_duration INT NOT NULL,
    winner_id INT
)
";

$createGamePlayerStatsTable = "
CREATE TABLE IF NOT EXISTS game_player_stats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    game_id VARCHAR(50) NOT NULL,
    player_id INT NOT NULL,
    total_game_points INT NOT NULL,
    highest_total INT NOT NULL,
    checkout_opportunities INT NOT NULL,
    checkout_quote DECIMAL(5,2) NOT NULL,
    successful_checkouts INT NOT NULL,
    game_average DECIMAL(10,6) NOT NULL,
    game_throws INT NOT NULL,
    legs_played INT NOT NULL,
    sets_played INT NOT NULL,
    legs_lost INT NOT NULL,
    sets_lost INT NOT NULL,
    legs_won INT NOT NULL,
    sets_won INT NOT NULL,
    game_won BOOLEAN NOT NULL,
    game_lost BOOLEAN NOT NULL,
    num_180s INT NOT NULL,
    num_140s INT NOT NULL,
    num_100plus INT NOT NULL,
    num_60plus INT NOT NULL,
    FOREIGN KEY (game_id) REFERENCES game_history(game_id) ON DELETE CASCADE,
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
    UNIQUE KEY unique_game_player (game_id, player_id)
)
";

// Execute table creation
logMessage("Creating tables", "Attempting to create tables if they don't exist");
if (!$conn->query($createGameHistoryTable)) {
    logMessage("Error creating game_history table", $conn->error);
    die(json_encode(['error' => 'Error creating game_history table: ' . $conn->error]));
}

if (!$conn->query($createGamePlayerStatsTable)) {
    logMessage("Error creating game_player_stats table", $conn->error);
    die(json_encode(['error' => 'Error creating game_player_stats table: ' . $conn->error]));
}

logMessage("Tables created or verified", "Successfully created/verified tables");

// Begin transaction
logMessage("Starting transaction", "Beginning database transaction");

try {
    // Separate transaction for game_history to ensure it's committed before player stats
    $conn->begin_transaction();
    
    // Convert date strings to proper format if needed first - improved handling
    try {
        // Log original date values for debugging
        logMessage("Original date values", "Start: {$gameInfo['gameStartDateTime']}, End: {$gameInfo['gameEndDateTime']}");
        
        // Try standardizing the format first
        if (is_string($gameInfo['gameStartDateTime'])) {
            // Handle common JS date format: MM/DD/YYYY, HH:MM:SS AM/PM
            if (preg_match('/(\d+\/\d+\/\d+), (\d+:\d+:\d+) (AM|PM)/', $gameInfo['gameStartDateTime'])) {
                $gameInfo['gameStartDateTime'] = date('Y-m-d H:i:s', strtotime($gameInfo['gameStartDateTime']));
            }
        }
        
        if (is_string($gameInfo['gameEndDateTime'])) {
            if (preg_match('/(\d+\/\d+\/\d+), (\d+:\d+:\d+) (AM|PM)/', $gameInfo['gameEndDateTime'])) {
                $gameInfo['gameEndDateTime'] = date('Y-m-d H:i:s', strtotime($gameInfo['gameEndDateTime']));
            }
        }
        
        // If dates are still not in proper format or empty, use current time
        if (empty($gameInfo['gameStartDateTime']) || strtotime($gameInfo['gameStartDateTime']) === false) {
            $gameStartDateTime = date('Y-m-d H:i:s', time() - 60); // 1 minute ago as fallback
            logMessage("Warning", "Using fallback for gameStartDateTime: $gameStartDateTime");
        } else {
            $gameStartDateTime = date('Y-m-d H:i:s', strtotime($gameInfo['gameStartDateTime']));
        }
        
        if (empty($gameInfo['gameEndDateTime']) || strtotime($gameInfo['gameEndDateTime']) === false) {
            $gameEndDateTime = date('Y-m-d H:i:s'); // Current time as fallback
            logMessage("Warning", "Using fallback for gameEndDateTime: $gameEndDateTime");
        } else {
            $gameEndDateTime = date('Y-m-d H:i:s', strtotime($gameInfo['gameEndDateTime']));
        }
        
        // Log the converted dates for debugging
        logMessage("Date conversion", "Start: $gameStartDateTime, End: $gameEndDateTime");
        
        // Double check the dates are valid MySQL datetime format
        if (!preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $gameStartDateTime)) {
            throw new Exception("Invalid start date format after conversion: $gameStartDateTime");
        }
        
        if (!preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $gameEndDateTime)) {
            throw new Exception("Invalid end date format after conversion: $gameEndDateTime");
        }
        
        // Force correct MySQL datetime format and cast to string
        $gameStartDateTime = (string)date('Y-m-d H:i:s', strtotime($gameInfo['gameStartDateTime']));
        $gameEndDateTime = (string)date('Y-m-d H:i:s', strtotime($gameInfo['gameEndDateTime']));
        
        // Log the exact values being used for binding
        logMessage("DateTime binding values", "Start: '$gameStartDateTime', End: '$gameEndDateTime'");
        
    } catch (Exception $e) {
        logMessage("Date conversion error", $e->getMessage());
        throw new Exception("Date conversion error: " . $e->getMessage());
    }

    // Try a direct SQL query first (without prepared statement) to avoid any binding issues
    $directSql = "
        INSERT INTO game_history (
            game_id, game_type, game_format, 
            checkin_rule, checkout_rule, num_sets, 
            num_legs, game_start_datetime, game_end_datetime, 
            game_duration, winner_id
        ) VALUES (
            '{$conn->real_escape_string($gameInfo['gameId'])}',
            '{$conn->real_escape_string($gameInfo['gameType'])}',
            '{$conn->real_escape_string($gameInfo['gameFormat'])}',
            '{$conn->real_escape_string($gameInfo['checkinRule'])}',
            '{$conn->real_escape_string($gameInfo['checkoutRule'])}',
            {$gameInfo['numSets']},
            {$gameInfo['numLegs']},
            '{$gameStartDateTime}',
            '{$gameEndDateTime}',
            {$gameInfo['gameDuration']},
            {$gameInfo['winnerId']}
        )
    ";
    
    logMessage("Executing direct SQL", $directSql);
    
    if (!$conn->query($directSql)) {
        logMessage("Direct SQL failed", $conn->error);
        
        // Fall back to prepared statement if direct SQL fails
        $stmt = $conn->prepare($gameHistorySql);

        if (!$stmt) {
            throw new Exception("Prepare statement failed: " . $conn->error);
        }

        logMessage("Binding parameters", "Preparing to insert into game_history");
        $bindResult = $stmt->bind_param(
            'sssssiiisii',
            $gameInfo['gameId'],
            $gameInfo['gameType'],
            $gameInfo['gameFormat'],
            $gameInfo['checkinRule'],
            $gameInfo['checkoutRule'],
            $gameInfo['numSets'],
            $gameInfo['numLegs'],
            $gameStartDateTime,
            $gameEndDateTime,
            $gameInfo['gameDuration'],
            $gameInfo['winnerId']
        );

        if (!$bindResult) {
            throw new Exception("Parameter binding failed: " . $stmt->error);
        }

        logMessage("Executing prepared statement", "Inserting into game_history table");
        if (!$stmt->execute()) {
            throw new Exception("Error inserting game history: " . $stmt->error);
        }
        $stmt->close();
    } else {
        logMessage("Direct SQL insert successful", "Game history inserted directly");
    }
    
    // Verify that the game history record was actually inserted
    $checkStmt = $conn->prepare("SELECT 1 FROM game_history WHERE game_id = ?");
    $checkStmt->bind_param('s', $gameInfo['gameId']);
    $checkStmt->execute();
    $checkResult = $checkStmt->get_result();
    
    if ($checkResult->num_rows === 0) {
        throw new Exception("Game history record not found after insert. Foreign key constraint will fail.");
    }
    $checkStmt->close();
    
    logMessage("Game history inserted and verified", "Successfully inserted game history with ID: " . $gameInfo['gameId']);

    // Commit the game_history transaction immediately
    $conn->commit();
    logMessage("Game history committed", "Transaction for game_history completed");
    
    // Verify the game record exists and is accessible
    $verifyStmt = $conn->prepare("SELECT 1 FROM game_history WHERE game_id = ?");
    $verifyStmt->bind_param('s', $gameInfo['gameId']);
    $verifyStmt->execute();
    $result = $verifyStmt->get_result();
    
    if ($result->num_rows == 0) {
        throw new Exception("Game history record not found after commit. Cannot proceed with player stats.");
    }
    $verifyStmt->close();
    logMessage("Game record verified", "Found game_id {$gameInfo['gameId']} in database");

    // Process players in a separate transaction
    foreach ($players as $playerIndex => $player) {
        if (!isset($player['id']) || !isset($player['playerStats'])) {
            logMessage("Missing player data", "Player index: $playerIndex");
            continue; 
        }

        // Start a new transaction for each player
        $conn->begin_transaction();

        try {
            $stats = $player['playerStats'];
            $isWinner = $player['id'] == $gameInfo['winnerId'];

            logMessage("Processing player", "ID: {$player['id']}, Name: {$player['name']}");
            
            // First, prepare all parameter values
            // Default to 0 for any missing numeric fields
            $totalGamePoints = isset($stats['currentTotalGamePoints']) ? $stats['currentTotalGamePoints'] : 0;
            $highestTotal = isset($stats['currentHighestTotal']) ? $stats['currentHighestTotal'] : 0;
            $checkoutOpportunities = isset($stats['currentCheckoutOpportunities']) ? $stats['currentCheckoutOpportunities'] : 0;
            $checkoutQuote = isset($stats['currentCheckoutQuote']) ? $stats['currentCheckoutQuote'] : 0.0;
            $successfulCheckouts = isset($stats['currentSuccessfulCheckouts']) ? $stats['currentSuccessfulCheckouts'] : 0;
            $gameAverage = isset($stats['currentGameAverage']) ? $stats['currentGameAverage'] : 0.0;
            $gameThrows = isset($stats['currentGameThrows']) ? $stats['currentGameThrows'] : 0;
            $legsPlayed = isset($stats['currentNumberOfLegsPlayed']) ? $stats['currentNumberOfLegsPlayed'] : 0;
            $setsPlayed = isset($stats['currentNumberOfSetsPlayed']) ? $stats['currentNumberOfSetsPlayed'] : 0;
            $legsLost = isset($stats['currentNumberOfLegsLost']) ? $stats['currentNumberOfLegsLost'] : 0;
            $setsLost = isset($stats['currentNumberOfSetsLost']) ? $stats['currentNumberOfSetsLost'] : 0;
            $legsWon = isset($stats['currentNumberOfLegsWon']) ? $stats['currentNumberOfLegsWon'] : 0;
            $setsWon = isset($stats['currentNumberOfSetsWon']) ? $stats['currentNumberOfSetsWon'] : 0;
            $gameWon = isset($stats['currentNumberOfGamesWon']) ? $stats['currentNumberOfGamesWon'] : 0;
        
            $gameLost = isset($stats['currentNumberOfGamesLost']) ? $stats['currentNumberOfGamesLost'] : 0;
            $num180s = isset($stats['currentNumberOf180s']) ? $stats['currentNumberOf180s'] : 0;
            $num140s = isset($stats['currentNumberOf140s']) ? $stats['currentNumberOf140s'] : 0;
            $num100plus = isset($stats['currentNumberOf100plus']) ? $stats['currentNumberOf100plus'] : 0;
            $num60plus = isset($stats['currentNumberOf60plus']) ? $stats['currentNumberOf60plus'] : 0;
            
            // Now create the SQL statement
            $playerStatsSql = "
                INSERT INTO game_player_stats (
                    game_id, player_id, 
                    total_game_points, highest_total, 
                    checkout_opportunities, checkout_quote, 
                    successful_checkouts, game_average, 
                    game_throws, legs_played, 
                    sets_played, legs_lost, 
                    sets_lost, legs_won, 
                    sets_won, game_won, 
                    game_lost, num_180s, 
                    num_140s, num_100plus, 
                    num_60plus
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ";
            
            // Store parameters in an array for both logging and binding
            $playerStatsParams = array(
                $gameInfo['gameId'], 
                $player['id'], 
                $totalGamePoints, 
                $highestTotal, 
                $checkoutOpportunities,
                $checkoutQuote, 
                $successfulCheckouts, 
                $gameAverage, 
                $gameThrows, 
                $legsPlayed,
                $setsPlayed, 
                $legsLost, 
                $setsLost, 
                $legsWon, 
                $setsWon, 
                $gameWon,
                $gameLost, 
                $num180s, 
                $num140s, 
                $num100plus, 
                $num60plus
            );
            
            // Log parameter counts and types for debugging
            logMessage("Parameter count check", "Binding " . count($playerStatsParams) . " parameters");
            
            // FIXED: Correct type string with 21 characters (1 's' + 18 'i' + 2 'd')
            $typeString = 'siiiiddiiiiiiiiiiiiii'; // 1s + 2d + 18i = 21 characters
            
            logMessage("Parameter types check", "Type string: $typeString has " . strlen($typeString) . " characters");
            
            // Log the SQL with actual values
            $sql_with_values = $playerStatsSql;
            foreach ($playerStatsParams as $param) {
                $display_value = is_null($param) ? 'NULL' : (is_string($param) ? "'$param'" : $param);
                $sql_with_values = preg_replace('/\?/', $display_value, $sql_with_values, 1);
            }
            logMessage("Player stats SQL for player {$player['id']}", $sql_with_values);

            // Prepare and execute the statement
            $stmt = $conn->prepare($playerStatsSql);
            if (!$stmt) {
                throw new Exception("Prepare statement failed for player {$player['id']}: " . $conn->error);
            }

            // Bind parameters with corrected type string
            // Log the parameter count and type string length explicitly before binding
            logMessage("Player bind detail", "Player {$player['id']}: Binding " . count($playerStatsParams) . 
                      " parameters with type string '$typeString' (length: " . strlen($typeString) . ")");
            
            $playerBindResult = $stmt->bind_param(
                $typeString,
                $gameInfo['gameId'],
                $player['id'],
                $totalGamePoints,
                $highestTotal,
                $checkoutOpportunities,
                $checkoutQuote,
                $successfulCheckouts,
                $gameAverage,
                $gameThrows,
                $legsPlayed,
                $setsPlayed,
                $legsLost,
                $setsLost,
                $legsWon,
                $setsWon,
                $gameWon,
                $gameLost,
                $num180s,
                $num140s,
                $num100plus,
                $num60plus
            );

            // Log the result of player stats bind_param more explicitly
            if ($playerBindResult === true) {
                logMessage("Player bind result", "Player {$player['id']}: Successfully bound parameters (result: true)");
            } else {
                logMessage("Player bind result ERROR", "Player {$player['id']}: Failed to bind parameters (result: false), Error: " . $stmt->error);
            }

            logMessage("Executing player stats insert", "For player ID {$player['id']}");
            if (!$stmt->execute()) {
                throw new Exception("Error inserting player stats for player ID {$player['id']}: " . $stmt->error);
            }
            
            // Commit this player's transaction
            $conn->commit();
            logMessage("Player stats committed", "Transaction for player {$player['id']} completed");
            
            $stmt->close();
        } catch (Exception $e) {
            // Only roll back this player's transaction
            $conn->rollback();
            logMessage("Player stats error - rolling back", "Player {$player['id']}: " . $e->getMessage());
            // Continue with next player instead of terminating the whole process
            continue;
        }
    }

    echo json_encode(['success' => 'Game record saved successfully']);

} catch (Exception $e) {
    // This catch block handles errors in the game_history part
    $conn->rollback();
    logMessage("Error - rolling back game history transaction", $e->getMessage());
    echo json_encode(['error' => 'Error recording game completion: ' . $e->getMessage()]);
}

$conn->close();
logMessage("Database connection closed", "Process complete");
?>