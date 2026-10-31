<?php
// Include database config
$config = require '../php/config.php';

try {
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        // Fetch all players
        $stmt = $pdo->query("SELECT * FROM players ORDER BY id ASC");
        $players = $stmt->fetchAll(PDO::FETCH_ASSOC);
        echo json_encode($players);
    } elseif ($_SERVER['REQUEST_METHOD'] === 'POST') {
        // Add new player
        $data = json_decode(file_get_contents('php://input'), true);

        $stmt = $pdo->prepare("INSERT INTO players (name, email) VALUES (:name, :email)");
        $stmt->execute([':name' => $data['name'], ':email' => $data['email']]);

        echo json_encode(['success' => true]);
    }
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
?>