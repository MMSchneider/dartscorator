<?php
header('Content-Type: application/json');

// Check if the request method is POST
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405); // Method Not Allowed
    echo json_encode(['error' => 'Invalid request method']);
    exit;
}

// Get the raw POST data
$input = file_get_contents('php://input');
$data = json_decode($input, true);

// Validate the input data
$requiredFields = ['gameType', 'checkinRule', 'checkoutRule', 'sets', 'legs', 'gameFormat', 'speechLanguage', 'speechType'];
$missingFields = [];

foreach ($requiredFields as $field) {
    if (!isset($data[$field])) {
        $missingFields[] = $field;
    }
}

if (!empty($missingFields)) {
    http_response_code(400); // Bad Request
    echo json_encode(['error' => 'Invalid input data', 'missing_fields' => $missingFields]);
    exit;
}

// Sanitize and assign the input data
$gameType = filter_var($data['gameType'], FILTER_SANITIZE_STRING);
$checkinRule = filter_var($data['checkinRule'], FILTER_SANITIZE_STRING);
$checkoutRule = filter_var($data['checkoutRule'], FILTER_SANITIZE_STRING);
$sets = filter_var($data['sets'], FILTER_VALIDATE_INT);
$legs = filter_var($data['legs'], FILTER_VALIDATE_INT);
$gameFormat = filter_var($data['gameFormat'], FILTER_SANITIZE_STRING);
$speechLanguage = filter_var($data['speechLanguage'], FILTER_SANITIZE_STRING);
$speechType = filter_var($data['speechType'], FILTER_SANITIZE_STRING);

// Include database config
$config = require '../php/config.php';

try {
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    require_once __DIR__ . '/game_settings_schema.php';
    $emailColumn = ensureEmailSummaryColumn($pdo);

    // The mail option is optional in the request (older cached pages do not send it): then keep the current value
    if (array_key_exists('emailSummary', $data)) {
        $emailSummary = filter_var($data['emailSummary'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
    } else {
        $emailSummary = $emailColumn
            ? (int) $pdo->query("SELECT email_summary FROM game_settings ORDER BY created_at DESC LIMIT 1")->fetchColumn()
            : 0;
    }

    // Truncate the game_settings table
    $pdo->exec("TRUNCATE TABLE game_settings");

    // Insert or update settings
    $columns = 'game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type';
    $values = ':game_type, :checkin_rule, :checkout_rule, :sets, :legs, :game_format, :speech_language, :speech_type';
    $params = [
        ':game_type' => $gameType,
        ':checkin_rule' => $checkinRule,
        ':checkout_rule' => $checkoutRule,
        ':sets' => $sets,
        ':legs' => $legs,
        ':game_format' => $gameFormat,
        ':speech_language' => $speechLanguage,
        ':speech_type' => $speechType,
    ];
    if ($emailColumn) {
        $columns .= ', email_summary';
        $values .= ', :email_summary';
        $params[':email_summary'] = $emailSummary;
    }
    $stmt = $pdo->prepare("INSERT INTO game_settings ($columns) VALUES ($values)");
    $stmt->execute($params);

    echo json_encode(['success' => true]);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
?>