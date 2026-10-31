<?php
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