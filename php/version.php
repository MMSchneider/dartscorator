<?php
header('Content-Type: application/json');
header('Cache-Control: no-store');

$file = __DIR__ . '/../VERSION';
$version = is_file($file) ? trim((string) file_get_contents($file)) : 'unknown';
if (!preg_match('/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/', $version)) {
    $version = 'unknown';
}
echo json_encode(['version' => $version]);
