<?php
// Local Docker override of php/config.php (bind-mounted by docker-compose.yml; the tracked file is untouched).
return [
    'host' => 'db',
    'username' => 'dart',
    'password' => getenv('DB_PASSWORD') ?: '',
    'database' => 'darts',
    'ssl' => false,
];
?>
