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

// Local Docker override of php/config_smtp.php: mail goes to Mailpit (http://localhost:8025), never to the real SMTP server.
return [
    'smtp_host' => 'mailpit',
    'smtp_port' => 1025,
    'smtp_secure' => 'none',

    'smtp_username' => '',
    'smtp_password' => '',

    'from_email' => 'dartscorator@dartscorator.test',
    'from_name' => 'Dart Scorator (local)',
    'admin_email' => 'dev@dartscorator.test',
];
?>
