<?php
// Enable detailed error logging to a file
ini_set('log_errors', 1);
ini_set('error_log', __DIR__ . '/../logs/php-errors.log');

// Create the logs directory if it doesn't exist
if (!is_dir(__DIR__ . '/../logs')) {
    mkdir(__DIR__ . '/../logs', 0777, true);
}

// Custom error handler for critical errors
function criticalErrorHandler($message) {
    error_log("[CRITICAL] " . $message);
    header('Content-Type: application/json');
    echo json_encode(['error' => $message]);
    exit;
}

// Check for required files
if (!file_exists(__DIR__ . '/../vendor/autoload.php')) {
    criticalErrorHandler("Composer autoload.php not found. Please run 'composer install'");
}

// Include necessary files with full error checking
try {
    require_once __DIR__ . '/../vendor/autoload.php';
    
    // Check if log.php exists before requiring it
    if (file_exists(__DIR__ . '/log.php')) {
        require_once __DIR__ . '/log.php';
    } else {
        // Create a simple log function if log.php doesn't exist
        if (!function_exists('logMessage')) {
            function logMessage($title, $message) {
                $logFile = __DIR__ . '/../logs/app.log';
                $timestamp = date('Y-m-d H:i:s');
                $logMessage = "[$timestamp] $title: " . (is_string($message) ? $message : print_r($message, true)) . "\n";
                file_put_contents($logFile, $logMessage, FILE_APPEND);
            }
        }
    }
    
    // Check that config files exist
    if (!file_exists(__DIR__ . '/config.php')) {
        criticalErrorHandler("Config file not found at " . __DIR__ . "/config.php");
    }
    if (!file_exists(__DIR__ . '/config_smtp.php')) {
        criticalErrorHandler("SMTP config file not found at " . __DIR__ . "/config_smtp.php");
    }
} catch (Exception $e) {
    criticalErrorHandler("Error including required files: " . $e->getMessage());
}

use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;

// Start output buffering to ensure we can control all output
ob_start();

// Register shutdown function to catch fatal errors and convert them to JSON
register_shutdown_function(function() {
    // Get any output that PHP has generated
    $output = ob_get_clean();
    $error = error_get_last();
    
    // If we have a fatal error, return it as JSON
    if ($error && in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR])) {
        header('Content-Type: application/json');
        echo json_encode(['error' => 'Fatal error occurred: ' . $error['message']]);
        exit;
    }
    
    // If any output was generated but we haven't sent a proper response
    if (!empty($output) && !headers_sent()) {
        header('Content-Type: application/json');
        echo json_encode(['error' => 'Unexpected output: ' . substr($output, 0, 200) . '...']);
        exit;
    }
});

// Turn off error display and set content type at the very start
ini_set('display_errors', 0);
error_reporting(E_ALL);
header('Content-Type: application/json');

try {
    // Load SMTP configuration with error checking
    if (!file_exists(__DIR__ . '/config_smtp.php')) {
        throw new Exception("SMTP config file not found");
    }
    $smtpConfig = require __DIR__ . '/config_smtp.php';
    
    // Verify SMTP config has required fields
    $requiredSmtpFields = ['smtp_host', 'smtp_port', 'from_email', 'from_name', 'admin_email'];
    foreach ($requiredSmtpFields as $field) {
        if (empty($smtpConfig[$field])) {
            throw new Exception("Missing required SMTP config field: $field");
        }
    }
    logMessage("SMTP Config", "SMTP configuration loaded successfully");

    // Database connection with error checking
    if (!file_exists(__DIR__ . '/config.php')) {
        throw new Exception("Database config file not found");
    }
    $config = require __DIR__ . '/config.php';
    
    // Check required database config fields
    $requiredDbFields = ['host', 'username', 'password', 'database'];
    foreach ($requiredDbFields as $field) {
        if (!isset($config[$field])) {
            throw new Exception("Missing required database config field: $field");
        }
    }
    
    $conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);
    if ($conn->connect_error) {
        throw new Exception("Database connection failed: " . $conn->connect_error);
    }
    logMessage("Database", "Connected successfully to database");

    // Fetch player data
    $sql = "
        SELECT 
            p.name, 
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

    if (!$result) {
        logMessage("SQL Error", $conn->error);
        die("SQL Error: " . $conn->error);
    }

    $players = [];
    while ($row = $result->fetch_assoc()) {
        $players[] = $row;
    }

    // Generate tables
    $generalTable = generateTable(
        ['Name', 'Total Game Points', 'Highest Total', 'Average', 'Throws'],
        $players,
        ['name', 'allTimeTotalGamePoints', 'allTimeHighestTotal', 'allTimeAverage', 'allTimeThrows']
    );

    $checkoutTable = generateTable(
        ['Name', 'Checkout Opportunities', 'Checkout Quote', 'Successful Checkouts'],
        $players,
        ['name', 'allTimeCheckoutOpportunities', 'allTimeCheckoutQuote', 'allTimeSuccessfulCheckouts']
    );

    $gameTable = generateTable(
        ['Name', 'Legs Played', 'Sets Played', 'Games Played', 'Legs Lost', 'Sets Lost', 'Games Lost', 'Legs Won', 'Sets Won', 'Games Won'],
        $players,
        ['name', 'allTimeLegsPlayed', 'allTimeSetsPlayed', 'allTimeGamesPlayed', 'allTimeLegsLost', 'allTimeSetsLost', 'allTimeGamesLost', 'allTimeLegsWon', 'allTimeSetsWon', 'allTimeGamesWon']
    );

    $scoringTable = generateTable(
        ['Name', '180s', '140s', '100+', '60+'],
        $players,
        ['name', 'allTime180s', 'allTime140s', 'allTime100plus', 'allTime60plus']
    );

    // Get player IDs for chart - Add better error checking
    $playerIds = [];
    if (!empty($players)) {
        foreach ($players as $player) {
            if (isset($player['id'])) {
                $playerIds[] = $player['id'];
            }
        }
        logMessage("Player IDs for chart", $playerIds);
    } else {
        logMessage("Warning", "No players found for chart generation");
    }

    // Get the JSON input
    $inputJson = file_get_contents('php://input');
    if (empty($inputJson)) {
        throw new Exception("No input received");
    }
    
    $input = json_decode($inputJson, true);
    if (json_last_error() !== JSON_ERROR_NONE) {
        throw new Exception("Invalid JSON received: " . json_last_error_msg());
    }
    
    $gameId = isset($input['gameId']) ? $input['gameId'] : null;
    if (!$gameId) {
        throw new Exception("No game ID provided");
    }
    logMessage("Game ID", "Processing gameId: " . $gameId);

    // Create simplified HTML content
    $html = buildSimplifiedEmailHTML($gameId, $gameType, $generalTable, $checkoutTable, $gameTable, $scoringTable, $averageChartImage);
    if (empty($html)) {
        throw new Exception("Failed to generate email HTML content");
    }

    // Build the email subject
    $subject = "Dart Game ($gameType) Statistics - " . date('Y-m-d');
    
    // Create a new PHPMailer instance
    $mail = new PHPMailer(true); // true enables exceptions
    
    try {
        // Server settings
        $mail->SMTPDebug = 2; // Enable verbose debug output (0=off, 2=client and server messages)
        $mail->Debugoutput = function($str, $level) {
            logMessage("PHPMailer Debug ($level)", $str);
        };
        
        $mail->isSMTP();
        $mail->Host = $smtpConfig['smtp_host'];
        $mail->Port = $smtpConfig['smtp_port'];
        
        if (!empty($smtpConfig['smtp_secure'])) {
            $mail->SMTPSecure = $smtpConfig['smtp_secure']; // Enable TLS or SSL encryption
        }
        
        if (!empty($smtpConfig['smtp_username']) && !empty($smtpConfig['smtp_password'])) {
            $mail->SMTPAuth = true;
            $mail->Username = $smtpConfig['smtp_username'];
            $mail->Password = $smtpConfig['smtp_password'];
            logMessage("Auth required", "Using PHPMailer with authentication");
        } else {
            $mail->SMTPAuth = false;
            logMessage("Auth not required", "Using PHPMailer without authentication");
        }
        
        // Set who the message is from
        $mail->setFrom($smtpConfig['from_email'], $smtpConfig['from_name']);
        
        // Add admin as recipient
        $mail->addAddress($smtpConfig['admin_email']);
        logMessage("Recipient added", "Admin: " . $smtpConfig['admin_email']);
        
        // Add CC recipients (players)
        foreach ($playerEmails as $email) {
            $mail->addCC($email);
            logMessage("CC Recipient added", $email);
        }
        
        // Set email format to HTML
        $mail->isHTML(true);
        $mail->Subject = $subject;
        $mail->Body = $html;
        
        // Create a plain text version of the email
        $mail->AltBody = strip_tags(str_replace(['<br>', '<br/>', '<br />'], "\n", $html));
        
        // Send the email
        $mail->send();
        
        logMessage("Email sent successfully", "Game stats for game ID: " . $gameId . " to " . $smtpConfig['admin_email']);
        
        // At the end of processing, clear the buffer before sending our JSON response
        ob_clean();
        echo json_encode(['success' => 'Email sent successfully']);
        
    } catch (Exception $e) {
        logMessage("PHPMailer Error", $mail->ErrorInfo);
        throw new Exception("Failed to send email: " . $mail->ErrorInfo);
    }
    
} catch (Throwable $e) {
    // Catch all errors and exceptions
    ob_clean(); // Clear any buffered output
    logMessage("Critical Error", $e->getMessage() . " in " . $e->getFile() . " on line " . $e->getLine());
    header('Content-Type: application/json');
    echo json_encode(['error' => "Error: " . $e->getMessage()]);
    exit;
}

// Fetch player average history chart
function fetchPlayerAverageChart($playerIds) {
    try {
        // Use our static chart generator
        $url = 'http://localhost/php/generateStaticChart.php?players=' . implode(',', $playerIds);
        logMessage("Fetching chart from URL", $url);
        
        $response = file_get_contents($url);
        if ($response === false) {
            logMessage("Failed to get response from chart generator", error_get_last());
            return null;
        }
        
        $data = json_decode($response, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            logMessage("JSON decode error", json_last_error_msg());
            return null;
        }
        
        if (isset($data['image'])) {
            // Log the length/size of the base64 data to ensure we're getting something
            $imageLength = strlen($data['image']);
            logMessage("Received base64 image", "Length: " . $imageLength . " bytes");
            
            if ($imageLength < 100) {
                logMessage("Warning: Image data is suspiciously small", $data['image']);
                return null;
            }
            
            // Clean up the base64 string - remove any whitespace or newlines
            $cleanBase64 = trim($data['image']);
            return $cleanBase64;
        } else if (isset($data['error'])) {
            logMessage("Chart generator returned error", $data['error']);
            return null;
        } else {
            logMessage("Unexpected response from chart generator", $response);
            return null;
        }
    } catch (Exception $e) {
        logMessage("Exception in fetchPlayerAverageChart", $e->getMessage());
        return null;
    }
}

// Function to handle all errors
function jsonErrorHandler($errno, $errstr, $errfile, $errline) {
    ob_clean(); // Clear any buffered output
    header('Content-Type: application/json');
    echo json_encode(['error' => "PHP Error: $errstr in $errfile on line $errline"]);
    exit;
}

// Set custom error handler
set_error_handler('jsonErrorHandler');

function generateTable($headers, $players, $fields) {
    $html = '<table style="width:100%; border-collapse: collapse; margin-bottom: 20px; border: 1px solid #444;">';
    
    // Table headers
    $html .= '<thead><tr style="background-color: #343a40; color: white;">';
    foreach ($headers as $header) {
        $html .= '<th style="padding: 10px; border: 1px solid #444;">' . $header . '</th>';
    }
    $html .= '</tr></thead>';
    
    // Table rows
    $html .= '<tbody>';
    foreach ($players as $player) {
        $html .= '<tr style="background-color: #454d55; color: white;">';
        foreach ($fields as $field) {
            $html .= '<td style="padding: 10px; border: 1px solid #444;">' . $player[$field] . '</td>';
        }
        $html .= '</tr>';
    }
    $html .= '</tbody>';
    
    $html .= '</table>';
    return $html;
}

// Function to build simplified email HTML without relying on cURL
function buildSimplifiedEmailHTML($gameId, $gameType,$generalTable, $checkoutTable, $gameTable, $scoringTable, $averageChartImage = null) {
    global $config;
    
    // Create database connection
    $conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);
    
    // Prepare HTML output
    $html = '<!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <title>Dart Game Statistics</title>
        <style>
            body { font-family: Arial, sans-serif; color: #333; }
            .header { background-color:rgb(38, 73, 78); color: white; padding: 20px; text-align: center; margin-bottom: 20px; }
            .container { max-width: 800px; margin: 0 auto; padding: 20px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
            th, td { padding: 10px; border: 1px solid #ddd; text-align: left; }
            th { background-color:rgb(62, 130, 161); color: white; }
            .winner { background-color:rgb(45, 156, 71); color: white; font-weight: bold; }
            .looser { background-color: #454d55; color: white; }
            h2 { color: #2C3E50; margin-top: 30px; }
            h3 { color:rgb(255, 255, 255); margin-top: 20px; }
            .section { margin-bottom: 40px; }
            /* Player matchup styling */
.player-matchup {
    width: 100%;
    border-collapse: collapse;
    margin: 20px 0;
    text-align: center;

}
.player-matchup td {
    border: 0px solid #ddd;
    padding: 10px;
    font-size: 24px;
    font-weight: bold;
    background-color: #f8f9fa;
}
.player {
    text-align: center;
    padding: 10px;
    font-size: 32px;
    font-weight: bold;
    background-color: #f8f9fa;
    border: 1px solid #ddd;
}
.vs {
    padding: 10px;
    font-size: 24px;
    color: #dc3545;
    font-weight: bold;
    text-align: center;
}
.winner-badge {
    background-color: #28a745;
    color: white;
    border-radius: 4px;
    padding: 5px 10px;
    font-size: 14px;
    margin-top: 8px;
    display: inline-block;
}
.winner-player {
    color: #28a745;
    border: 1px solid #28a745;
    background-color: #d4edda;
}
.loser-player {
    color: #000;
    border: 1px solid #000;
    background-color: #f8d7da;
}

            .table-row { 
                 
                background-color: #343a40; 
                color: white;
            }
            .chart-container {
                text-align: center;
                margin-top: 20px;
                margin-bottom: 20px;
            }
            
            .chart-container img {
                max-width: 100%;
                height: auto;
                border: 1px solid #ddd;
                border-radius: 4px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>DartScorator Game Statistics</h1>
            <h3>&copy; Mike Schneider 2025 - dubmajor.de</h3>
            <p>Game ID: ' . $gameId . ' (' . $gameType . ')</p>
        </div>
        <div class="container">';
    
    // Get game info
    logMessage("Searching for Game ID", $gameId);
    $stmt = $conn->prepare("
        SELECT * FROM game_history WHERE game_id = ?
    ");
    $stmt->bind_param('s', $gameId);
    $stmt->execute();
    $gameResult = $stmt->get_result();
    $gameInfo = $gameResult->fetch_assoc();
    $stmt->close();
    
    // Get player stats
    $stmt = $conn->prepare("
        SELECT gps.*, p.name
        FROM game_player_stats gps
        JOIN players p ON gps.player_id = p.id
        WHERE gps.game_id = ?
    ");
    $stmt->bind_param('s', $gameId);
    $stmt->execute();
    $playerResult = $stmt->get_result();
    $players = [];
    
    logMessage("Player stats found", $playerResult->num_rows);
    while ($player = $playerResult->fetch_assoc()) {
        $players[] = $player;
        logMessage("Player stats found", $player);
    }
    $stmt->close();
    
   
    // Add player matchup section
    logMessage("1. Players found", $players);
    logMessage("2. gameInfo winner_id", $gameInfo['winner_id']);
    if (count($players) > 0 && isset($gameInfo['winner_id'])) {
        $html .= '<div class="section">
        <h2>Game Result</h2>
        <table class="player-matchup" style="margin: 0 auto;">
            <tbody>
            <tr>'; // Start a single row
    
        foreach ($players as $index => $player) {
            $isWinner = ($player['player_id'] == $gameInfo['winner_id']);
            $winnerClass = $isWinner ? 'winner-player' : 'loser-player';
            $winnerBadge = $isWinner ? '<div class="winner-badge">WINNER</div>' : '';
    
            $html .= '<td class="player ' . $winnerClass . '">
                <div>' . $player['name'] . '</div>
                ' . $winnerBadge . '
            </td>';
    
            // Add VS between players (but not after the last player)
            if ($index < count($players) - 1) {
                $html .= '<td class="vs">vs.</td>';
            }
        }
    
        $html .= '</tr> <!-- End the single row -->
            </tbody>
        </table>
    </div>';
    }
    
    if ($gameInfo) {
        // Format dates and durations
        $startDate = date('Y-m-d H:i:s', strtotime($gameInfo['game_start_datetime']));
        $endDate = date('Y-m-d H:i:s', strtotime($gameInfo['game_end_datetime']));
        $minutes = floor($gameInfo['game_duration'] / 60);
        $seconds = $gameInfo['game_duration'] % 60;
        $duration = "{$minutes}m {$seconds}s";
        
        $html .= '<div class="section">
            <h2>Game Information</h2>
            <table>
                <tr><td><strong>Game Type</strong></td><td>' . $gameInfo['game_type'] . '</td></tr>
                <tr><td><strong>Format</strong></td><td>' . $gameInfo['game_format'] . ' ' . $gameInfo['num_sets'] . ' sets, ' . $gameInfo['num_legs'] . ' legs</td></tr>
                <tr><td><strong>Rules</strong></td><td>Check-in: ' . $gameInfo['checkin_rule'] . ', Checkout: ' . $gameInfo['checkout_rule'] . '</td></tr>
                <tr><td><strong>Start Time</strong></td><td>' . $startDate . '</td></tr>
                <tr><td><strong>End Time</strong></td><td>' . $endDate . '</td></tr>
                <tr><td><strong>Duration</strong></td><td>' . $duration . '</td></tr>
            </table>
        </div>';
    }


    if (count($players) > 0) {
                // New section for Legs, Sets, and Games Won
                $html .= '<div class="section">
                <h2>Legs, Sets, and Games Won</h2>
                <table>
                    <tr><th>Player</th><th>Legs Won</th><th>Sets Won</th><th>Games Won</th></tr>';
            
            foreach ($players as $player) {
                $isWinner = ($player['player_id'] == $gameInfo['winner_id']) ? ' class="winner"' : ' class="looser"';
                $html .= '<tr' . $isWinner . '>
                    <td>' . $player['name'] . '</td>
                    <td>' . $player['legs_won'] . '</td>
                    <td>' . $player['sets_won'] . '</td>
                    <td>' . $player['game_won'] . '</td>
                </tr>';
            }
            $html .= '</table></div>';
        // Game Performance
        $html .= '<div class="section">
            <h2>Game Performance</h2>
            <table>
                <tr><th>Player</th><th>Game Average</th><th>Total Points</th><th>Highest Total</th><th>Throws</th></tr>';
        
        foreach ($players as $player) {
            $isWinner = ($player['player_id'] == $gameInfo['winner_id']) ? ' class="winner"' : ' class="looser"';
            $html .= '<tr' . $isWinner . '>
                <td>' . $player['name'] . '</td>
                <td>' . number_format($player['game_average'], 2) . '</td>
                <td>' . $player['total_game_points'] . '</td>
                <td>' . $player['highest_total'] . '</td>
                <td>' . $player['game_throws'] . '</td>
            </tr>';
        }
        $html .= '</table></div>';
        
        // Checkout Performance
        $html .= '<div class="section">
            <h2>Checkout Performance</h2>
            <table>
                <tr><th>Player</th><th>Checkouts</th><th>Opportunities</th><th>Success Rate</th></tr>';
        
        foreach ($players as $player) {
            $isWinner = ($player['player_id'] == $gameInfo['winner_id']) ? ' class="winner"' : ' class="looser"';
            $checkoutRate = $player['checkout_opportunities'] > 0 ? 
                (($player['successful_checkouts'] / $player['checkout_opportunities']) * 100) : 0;
            
            $html .= '<tr' . $isWinner . '>
                <td>' . $player['name'] . '</td>
                <td>' . $player['successful_checkouts'] . '</td>
                <td>' . $player['checkout_opportunities'] . '</td>
                <td>' . number_format($checkoutRate, 1) . '%</td>
            </tr>';
        }
        $html .= '</table></div>';
        
        // Scoring Performance
        $html .= '<div class="section">
            <h2>Scoring Performance</h2>
            <table>
                <tr><th>Player</th><th>180s</th><th>140+</th><th>100+</th><th>60+</th></tr>';
        
        foreach ($players as $player) {
            $isWinner = ($player['player_id'] == $gameInfo['winner_id']) ? ' class="winner"' : ' class="looser"';
            $html .= '<tr' . $isWinner . '>
                <td>' . $player['name'] . '</td>
                <td>' . $player['num_180s'] . '</td>
                <td>' . $player['num_140s'] . '</td>
                <td>' . $player['num_100plus'] . '</td>
                <td>' . $player['num_60plus'] . '</td>
            </tr>';
        }
        $html .= '</table></div>';
    }
    
    $html .= '
        <hr>
    <h1>All Time Player Statistics</h1>
    
    <h2>General Stats</h2>
    ' . $generalTable . '
    
    <h2>Checkout Stats</h2>
    ' . $checkoutTable . '
    
    <h2>Game Stats</h2>
    ' . $gameTable . '
    
    <h2>Scoring Stats</h2>
    ' . $scoringTable;
    
    // Add the chart if we have image data
    if ($averageChartImage) {
        logMessage("Adding chart to email", "Image data length: " . strlen($averageChartImage));
        
        // Ensure the base64 string is clean (no whitespace/newlines)
        $cleanBase64 = trim(str_replace(["\r", "\n", " "], "", $averageChartImage));
        
        $html .= '
        <h2>Average History</h2>
        <div class="chart-container">
            <img src="data:image/png;base64,' . $cleanBase64 . '" 
                 alt="Player Average History" 
                 style="max-width:100%; height:auto; border:1px solid #ddd;" />
        </div>';
    } else {
        $html .= '
        <h2>Average History</h2>
        <div class="chart-container" style="text-align:center; padding:20px; background:#495057;">
            <p style="color:#ffffff;">Player average history chart is not available.</p>
        </div>';
    }
    
    $html .= '
<div style="text-align: center;">
    <p>This email was automatically generated from Dartscorator application.</p>
    <p>&copy; Mike Schneider 2025 - dubmajor.de</p>
</div>
</div>
    </body>
    </html>';
    
    $conn->close();
    return $html;
}
?>