<?php
// Shared database access for the PHP endpoints (PDO, exceptions on errors, real prepared statements).
// php/config.php returns host, username, password and database; tests pass their own config.

function dartsConfig(): array
{
    static $config = null;
    if ($config === null) {
        $config = require __DIR__ . '/../config.php';
    }
    return $config;
}

function dartsPdo(?array $config = null): PDO
{
    $config = $config ?? dartsConfig();
    $dsn = "mysql:host={$config['host']};dbname={$config['database']};charset=utf8mb4";
    return new PDO($dsn, $config['username'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
}

// JSON answer and end of the request
function jsonResponse($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
}

function jsonError(int $status, string $message): void
{
    jsonResponse(['error' => $message], $status);
}
