<?php
// Set error handling to prevent HTML output
ini_set('display_errors', 0);
error_reporting(E_ALL);
header('Content-Type: application/json');

// Use a try-catch block to catch all errors
try {
    $config = require '../php/config.php';

    function logMessage($message, $variable = null) {
        $logDir = __DIR__ . '/../logs';
        $logFile = $logDir . '/log.txt';

        // Create logs directory if it doesn't exist
        if (!is_dir($logDir)) {
            mkdir($logDir, 0777, true);
        }

        // Get the calling function's name and file
        $backtrace = debug_backtrace();
        $callingFunction = isset($backtrace[1]['function']) ? $backtrace[1]['function'] : 'global scope';
        $callingFile = isset($backtrace[1]['file']) ? basename($backtrace[1]['file']) : 'unknown file';
        $callingLine = isset($backtrace[1]['line']) ? $backtrace[1]['line'] : 'unknown line';

        // Format the log message
        $timestamp = date('Y-m-d H:i:s');
        $logEntry = "[$timestamp] [$callingFunction] [$callingFile:$callingLine] $message";
        if ($variable !== null) {
            $logEntry .= ' ' . print_r($variable, true);
        }
        $logEntry .= PHP_EOL;

        // Append the log message to the log file
        file_put_contents($logFile, $logEntry, FILE_APPEND);
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        throw new Exception("Only POST requests are allowed");
    }

    // Validate required fields
    $requiredFields = ['playerId', 'playerName', 'gameId', 'dateTime', 'gameAverage'];
    foreach ($requiredFields as $field) {
        if (!isset($_POST[$field]) || empty($_POST[$field])) {
            throw new Exception("Missing required field: $field");
        }
    }

    $playerId = $_POST['playerId'];
    $playerName = $_POST['playerName'];
    $gameId = $_POST['gameId'];
    $dateTime = $_POST['dateTime'];
    $gameAverage = $_POST['gameAverage'];

    // Log the received data
    logMessage("Received player stats", [
        'playerId' => $playerId,
        'playerName' => $playerName,
        'gameId' => $gameId,
        'dateTime' => $dateTime,
        'gameAverage' => $gameAverage
    ]);

    // Create connection
    $conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

    // Check connection
    if ($conn->connect_error) {
        logMessage("Connection failed", $conn->connect_error);
        throw new Exception("Database connection failed: " . $conn->connect_error);
    }

    // Create the table if it doesn't exist
    $createTableSql = "CREATE TABLE IF NOT EXISTS player_averages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        player_id INT NOT NULL,
        player_name VARCHAR(255) NOT NULL,
        game_id VARCHAR(100) NOT NULL,
        date_time VARCHAR(100) NOT NULL,
        game_average DECIMAL(10,2) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )";
    
    if (!$conn->query($createTableSql)) {
        logMessage("Error creating table", $conn->error);
        throw new Exception("Error creating table: " . $conn->error);
    }

    // Prepare and bind
    $stmt = $conn->prepare("INSERT INTO player_averages (player_id, player_name, game_id, date_time, game_average) VALUES (?, ?, ?, ?, ?)");
    if (!$stmt) {
        logMessage("Prepare failed", $conn->error);
        throw new Exception("Prepare statement failed: " . $conn->error);
    }

    $stmt->bind_param("isssd", $playerId, $playerName, $gameId, $dateTime, $gameAverage);

    // Execute the statement
    if ($stmt->execute()) {
        logMessage("New record created successfully", [
            'playerId' => $playerId,
            'gameId' => $gameId
        ]);
        echo json_encode(['success' => true, 'message' => 'Record created successfully']);
    } else {
        logMessage("Error inserting record", $stmt->error);
        throw new Exception("Error inserting record: " . $stmt->error);
    }

    $stmt->close();
    $conn->close();

} catch (Exception $e) {
    // Log the exception
    if (function_exists('logMessage')) {
        logMessage("Exception caught", $e->getMessage());
    }

    // Return a proper JSON error response
    echo json_encode([
        'success' => false, 
        'message' => 'Error: ' . $e->getMessage()
    ]);
}
?>