<?php
header('Content-Type: application/json');
require '../vendor/autoload.php';
require 'log.php';

use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;

// Load SMTP configuration (settings page, Mail tab, or the server default)
require_once __DIR__ . '/mail_config.php';
$smtpConfig = loadSmtpConfig();

// Enhanced logging for debugging
logMessage("Email request received", "Method: " . $_SERVER['REQUEST_METHOD'] . ", Query: " . $_SERVER['QUERY_STRING']);

// Check if a specific player is requested - improved logging
$specificPlayerId = isset($_GET['playerId']) ? intval($_GET['playerId']) : null;
logMessage("Player ID parameter", $specificPlayerId ? "Found: $specificPlayerId" : "Not provided");

// Database connection
$config = require '../php/config.php';
$conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

if ($conn->connect_error) {
    logMessage("Connection failed", $conn->connect_error);
    die("Connection failed: " . $conn->connect_error);
}

// Clear any previous recipients
$playerEmails = [];

try {
    // Fetch player data - either for a specific player or all selected players
    if ($specificPlayerId) {
        // Query for a specific player
        $sql = "SELECT p.* FROM players p WHERE p.id = ?";
        
        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            logMessage("SQL Prepare Error", $conn->error);
            throw new Exception("Failed to prepare statement: " . $conn->error);
        }
        
        $stmt->bind_param("i", $specificPlayerId);
        if (!$stmt->execute()) {
            logMessage("SQL Execute Error", $stmt->error);
            throw new Exception("Failed to execute statement: " . $stmt->error);
        }
        
        $result = $stmt->get_result();
        
        logMessage("Fetching stats for specific player", "Player ID: $specificPlayerId, Found rows: " . $result->num_rows);
    } else {
        // Original query for all selected players
        $sql = "SELECT p.* FROM selected_players sp JOIN players p ON sp.player_id = p.id ORDER BY sp.position";
        $result = $conn->query($sql);
        
        if (!$result) {
            logMessage("SQL Query Error", $conn->error);
            throw new Exception("Failed to execute query: " . $conn->error);
        }
        
        logMessage("Fetching stats for all selected players", "Found rows: " . $result->num_rows);
    }

    // Process result
    $players = [];
    while ($row = $result->fetch_assoc()) {
        $players[] = $row;
        if (!empty($row['email'])) {
            $playerEmails[$row['id']] = $row['email']; // Store emails by player ID
            logMessage("Found player", "ID: {$row['id']}, Name: {$row['name']}, Email: {$row['email']}");
        } else {
            logMessage("Found player without email", "ID: {$row['id']}, Name: {$row['name']}");
        }
    }

    if (empty($players)) {
        logMessage("No players found", "Query returned no results");
        echo json_encode(['error' => true, 'message' => 'No players found']);
        exit;
    }

    // Generate HTML content for tables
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

    // Split the game table into three separate tables
    $gamesPlayedTable = generateTable(
        ['Name', 'Legs Played', 'Sets Played', 'Games Played'],
        $players,
        ['name', 'allTimeLegsPlayed', 'allTimeSetsPlayed', 'allTimeGamesPlayed']
    );

    $gamesLostTable = generateTable(
        ['Name', 'Legs Lost', 'Sets Lost', 'Games Lost'],
        $players,
        ['name', 'allTimeLegsLost', 'allTimeSetsLost', 'allTimeGamesLost']
    );

    $gamesWonTable = generateTable(
        ['Name', 'Legs Won', 'Sets Won', 'Games Won'],
        $players,
        ['name', 'allTimeLegsWon', 'allTimeSetsWon', 'allTimeGamesWon']
    );

    $scoringTable = generateTable(
        ['Name', '180s', '140s', '100+', '60+'],
        $players,
        ['name', 'allTime180s', 'allTime140s', 'allTime100plus', 'allTime60plus']
    );

    // Construct email body
    $emailBody = '
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Player Statistics</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                line-height: 1.6;
                color: #333;
                max-width: 900px;
                margin: 0 auto;
                padding: 20px;
            }
            h1 {
                color: #2c3e50;
                text-align: center;
                margin-bottom: 30px;
            }
            h2 {
                color: #f39c12;
                margin-top: 30px;
                margin-bottom: 15px;
            }
            h3 {
                color: #2c3e50;
                margin-top: 25px;
                margin-bottom: 10px;
            }
            .subheader-blue {
                color: #17a2b8;
            }
            .subheader-red {
                color: #dc3545;
            }
            .subheader-green {
                color: #28a745;
            }
            table {
                width: 100%;
                border-collapse: collapse;
                margin-bottom: 20px;
            }
            th, td {
                text-align: left;
                padding: 10px;
                border: 1px solid #444;
            }
            th {
                background-color: #343a40;
                color: white;
            }
            tr {
                background-color: #454d55;
                color: white;
            }
        </style>
    </head>
    <body>
        <h1>Player Statistics</h1>
        
        <h2>General Stats</h2>
        ' . $generalTable . '
        
        <h2>Checkout Stats</h2>
        ' . $checkoutTable . '
        
        <h2>Game Stats</h2>
        
        <h3 class="subheader-blue">Games Played</h3>
        ' . $gamesPlayedTable . '
        
        <h3 class="subheader-red">Games Lost</h3>
        ' . $gamesLostTable . '
        
        <h3 class="subheader-green">Games Won</h3>
        ' . $gamesWonTable . '
        
        <h2>Scoring Stats</h2>
        ' . $scoringTable . '
    </body>
    </html>
    ';

    // Create a new PHPMailer instance
    $mail = new PHPMailer(true);
    
    // Server settings from config
    $mail->isSMTP();
    $mail->Host = $smtpConfig['smtp_host'];
    $mail->SMTPAuth = !empty($smtpConfig['smtp_username']);
    $mail->Username = $smtpConfig['smtp_username'] ?? '';
    $mail->Password = $smtpConfig['smtp_password'] ?? '';
    $mail->SMTPSecure = ($smtpConfig['smtp_secure'] ?? '') === 'none' ? '' : ($smtpConfig['smtp_secure'] ?? '');
    $mail->Port = $smtpConfig['smtp_port'];

    // Set sender
    $mail->setFrom($smtpConfig['from_email'], $smtpConfig['from_name']);
    
    // Always add admin as recipient
    //$mail->addAddress($smtpConfig['admin_email']);
    //logMessage("Adding admin recipient", $smtpConfig['admin_email']);
    
    // Add only the relevant player email(s)
    $recipientCount = 0;
    
    // If we're looking at a specific player, only send to that player
    if ($specificPlayerId && isset($playerEmails[$specificPlayerId])) {
        $playerEmail = $playerEmails[$specificPlayerId];
        $mail->addAddress($playerEmail);
        logMessage("Adding specific player as recipient", "ID: $specificPlayerId, Email: $playerEmail");
        $recipientCount++;
    } 
    // Otherwise, send to all players in the result set
    else if (!$specificPlayerId) {
        foreach ($players as $player) {
            if (!empty($player['email'])) {
                $mail->addAddress($player['email']);
                logMessage("Adding selected player as recipient", "ID: {$player['id']}, Name: {$player['name']}, Email: {$player['email']}");
                $recipientCount++;
            }
        }
    }
    
    logMessage("Email recipients summary", "Total player recipients: $recipientCount");
    
    // Content
    $mail->isHTML(true);
    $mail->Subject = count($players) > 1 
        ? 'DartScorator - Player Statistics' 
        : 'DartScorator - ' . $players[0]['name'] . ' Statistics';
    $mail->Body = $emailBody;
    
    // Send the email
    $mail->send();
    logMessage("Email sent successfully", "To admin and $recipientCount player(s)");
    
    echo json_encode([
        'success' => true, 
        'message' => 'Email sent successfully',
        'recipients' => $recipientCount //+ 1 // +1 for admin
    ]);

} catch (Exception $e) {
    logMessage("Failed to send email", $e->getMessage());
    echo json_encode(['error' => true, 'message' => $e->getMessage()]);
} finally {
    $conn->close();
}
?>