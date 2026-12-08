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

// SMTP configuration for all mails of the app. Used by emailGameStats.php, emailPlayerStats.php and mail_settings.php.
//
// Order of precedence:
//   1. data/mail_settings.json   saved on the settings page (Mail tab); only the keys that exist in the file win
//   2. config_smtp.php           server default (read from environment variables in the Docker image)
//
// The saved file contains the SMTP password. It is written with mode 0600 and must never be served by the web
// server (blocked in docker/Dockerfile and data/.htaccess).

const MAIL_SETTINGS_FILE = __DIR__ . '/../data/mail_settings.json';
const MAIL_SECURE_MODES = ['none', 'tls', 'ssl'];

// Settings stored by the settings page: smtp_host, smtp_port, smtp_secure, smtp_username, smtp_password,
// from_email, from_name, admin_email. Empty array when nothing was saved.
function loadSavedMailSettings(): array
{
    if (!is_file(MAIL_SETTINGS_FILE)) {
        return [];
    }
    $data = json_decode((string) file_get_contents(MAIL_SETTINGS_FILE), true);
    return is_array($data) ? $data : [];
}

function loadDefaultSmtpConfig(): array
{
    $file = __DIR__ . '/config_smtp.php';
    $config = is_file($file) ? require $file : [];
    return is_array($config) ? $config : [];
}

function loadSmtpConfig(): array
{
    return array_merge(loadDefaultSmtpConfig(), loadSavedMailSettings());
}

// Where the effective configuration comes from: "saved", "default" (config file / environment) or "none"
function smtpConfigSource(): string
{
    if (loadSavedMailSettings()) {
        return 'saved';
    }
    return !empty(loadDefaultSmtpConfig()['smtp_host']) ? 'default' : 'none';
}
