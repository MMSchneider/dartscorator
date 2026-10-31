<?php
// Enable error reporting
ini_set('display_errors', 1);
ini_set('display_startup_errors', 1);
error_reporting(E_ALL);

$config = require 'config.php';

// Extract the configuration variables
$host = $config['host'];
$dbname = $config['database'];
$username = $config['username'];
$password = $config['password'];

try {
    // Create a new PDO instance
    $pdo = new PDO("mysql:host=$host;dbname=$dbname", $username, $password);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    // Prepare the SQL statement
// Prepare the SQL statement
$stmt = $pdo->prepare("
    SELECT sp.position, p.*
    FROM selected_players sp
    JOIN players p ON sp.player_id = p.id
    ORDER BY sp.position ASC
");

    // Execute the statement
    $stmt->execute();

    // Fetch all the results
    $players = $stmt->fetchAll(PDO::FETCH_ASSOC);

    // Return the results as JSON
    echo json_encode($players);
} catch (PDOException $e) {
    // Return an error message as JSON
    echo json_encode(['error' => $e->getMessage()]);
}
?>