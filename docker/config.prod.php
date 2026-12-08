<?php
/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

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
