<?php
// Small, non-secret runtime settings needed by browser JavaScript.
header('Content-Type: application/javascript; charset=utf-8');
header('Cache-Control: no-store');

$keyserverPort = filter_var(getenv('KEYSERVER_PORT') ?: 8080, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 65535],
]);
if ($keyserverPort === false) {
    $keyserverPort = 8080;
}

echo 'window.DartScoratorConfig = Object.freeze(';
echo json_encode(['keyserverPort' => $keyserverPort], JSON_UNESCAPED_SLASHES);
echo ');';
