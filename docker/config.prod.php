<?php
// Production (Raspberry Pi) database config, baked into the image. Values come from the container environment (.env).
return [
    'host' => getenv('DB_HOST') ?: 'db',
    'username' => getenv('DB_USER') ?: 'dart',
    'password' => getenv('DB_PASSWORD') ?: '',
    'database' => getenv('DB_NAME') ?: 'darts',
    // The bundled database uses the private Docker network without TLS.
    'ssl' => (getenv('DB_HOST') ?: 'db') === 'db' ? false : null,
];
?>
