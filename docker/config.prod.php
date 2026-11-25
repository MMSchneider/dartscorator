<?php
// Prebuilt releases use a generated secret file. Source installers supply DB_PASSWORD.
$passwordFile = getenv('DB_PASSWORD_FILE');
$password = getenv('DB_PASSWORD') ?: '';
if ($passwordFile !== false && $passwordFile !== '') {
    $password = @file_get_contents($passwordFile);
    if ($password === false || rtrim($password, "\r\n") === '') {
        throw new RuntimeException('Database password file is missing or empty.');
    }
    $password = rtrim($password, "\r\n");
}
return [
    'host' => getenv('DB_HOST') ?: 'db',
    'username' => getenv('DB_USER') ?: 'dart',
    'password' => $password,
    'database' => getenv('DB_NAME') ?: 'darts',
    // The bundled database uses the private Docker network without TLS.
    'ssl' => (getenv('DB_HOST') ?: 'db') === 'db' ? false : null,
];
?>
