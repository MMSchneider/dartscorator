<?php
// Local Docker override of php/config.php (bind-mounted by docker-compose.yml; the tracked file is untouched).
return [
    'host' => 'db',
    'username' => 'dart',
    'password' => 'dart',
    'database' => 'darts',
    'ssl' => false,
];
?>
