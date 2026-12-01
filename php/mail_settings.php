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

// Mail server settings of the settings page (Mail tab): the SMTP server the app uses to send statistics mails.
// The saved values are stored in data/mail_settings.json (see mail_config.php) and override the server default.
// The password is write-only: it is never sent back to the browser, only "password_set" tells that one exists.
//
//   GET  ?action=get                      current settings (without password) and where they come from
//   POST action=save                      host, port, secure, username, password, from_email, from_name, admin_email
//                                         an empty password keeps the existing one (as long as the user name is unchanged)
//   POST action=test  to + the same fields  sends a test mail with these values, nothing is saved
//   POST action=reset                     delete the saved settings, the server default is used again

header('Content-Type: application/json');
header('Cache-Control: no-store');

require_once __DIR__ . '/mail_config.php';

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function currentSettings(): array
{
    $config = loadSmtpConfig();
    $secure = (string) ($config['smtp_secure'] ?? 'tls');
    return [
        'host' => (string) ($config['smtp_host'] ?? ''),
        'port' => (int) ($config['smtp_port'] ?? 587),
        'secure' => in_array($secure, MAIL_SECURE_MODES, true) ? $secure : ($secure === '' ? 'none' : 'tls'),
        'username' => (string) ($config['smtp_username'] ?? ''),
        'from_email' => (string) ($config['from_email'] ?? ''),
        'from_name' => (string) ($config['from_name'] ?? 'Dart Scorator'),
        'admin_email' => (string) ($config['admin_email'] ?? ''),
        'password_set' => ((string) ($config['smtp_password'] ?? '')) !== '',
    ];
}

function post(string $key): string
{
    return trim((string) ($_POST[$key] ?? ''));
}

function validEmail(string $value, string $label, bool $required): string
{
    if ($value === '' && !$required) {
        return '';
    }
    if (strlen($value) > 254 || !filter_var($value, FILTER_VALIDATE_EMAIL)) {
        fail(400, "$label is not a valid e-mail address");
    }
    return $value;
}

// Validated SMTP configuration from the posted form, in the format of config_smtp.php
function configFromPost(): array
{
    $host = post('host');
    if (!preg_match('/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/', $host)) {
        fail(400, 'Enter the host name or IP address of the mail server');
    }
    $port = (int) post('port');
    if ($port < 1 || $port > 65535) {
        fail(400, 'The port must be between 1 and 65535');
    }
    $secure = post('secure');
    if (!in_array($secure, MAIL_SECURE_MODES, true)) {
        fail(400, 'Unknown encryption');
    }
    $username = (string) ($_POST['username'] ?? '');
    $password = (string) ($_POST['password'] ?? '');
    foreach ([$username, $password] as $value) {
        if (strlen($value) > 255 || preg_match('/[\r\n\0]/', $value)) {
            fail(400, 'The user name or password contains invalid characters');
        }
    }
    $fromName = post('from_name');
    if (strlen($fromName) > 100 || preg_match('/[\r\n\0]/', $fromName)) {
        fail(400, 'The sender name is too long or contains invalid characters');
    }

    // No password typed: keep the existing one, but only for the same user name
    $existing = loadSmtpConfig();
    if ($password === '' && $username !== '' && $username === (string) ($existing['smtp_username'] ?? '')) {
        $password = (string) ($existing['smtp_password'] ?? '');
    }
    if ($username === '') {
        $password = '';
    }

    return [
        'smtp_host' => $host,
        'smtp_port' => $port,
        'smtp_secure' => $secure,
        'smtp_username' => $username,
        'smtp_password' => $password,
        'from_email' => validEmail(post('from_email'), 'The sender address', true),
        'from_name' => $fromName !== '' ? $fromName : 'Dart Scorator',
        'admin_email' => validEmail(post('admin_email'), 'The administrator address', false),
    ];
}

function saveSettings(array $config): void
{
    $dir = dirname(MAIL_SETTINGS_FILE);
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        fail(500, 'Cannot create the data folder');
    }
    // The file holds the password: only the web server user may read it
    $tmp = MAIL_SETTINGS_FILE . '.tmp';
    $oldMask = umask(0077);
    $written = file_put_contents($tmp, json_encode($config, JSON_PRETTY_PRINT), LOCK_EX);
    umask($oldMask);
    if ($written === false || !rename($tmp, MAIL_SETTINGS_FILE)) {
        @unlink($tmp);
        fail(500, 'Cannot save the mail settings (no write permission for the data folder)');
    }
    @chmod(MAIL_SETTINGS_FILE, 0600);
}

function sendTestMail(array $config, string $to): void
{
    require_once __DIR__ . '/../vendor/autoload.php';
    $mail = new PHPMailer\PHPMailer\PHPMailer(true);
    try {
        $mail->isSMTP();
        $mail->Host = $config['smtp_host'];
        $mail->Port = $config['smtp_port'];
        $mail->Timeout = 20;
        if ($config['smtp_secure'] === 'tls') {
            $mail->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
        } elseif ($config['smtp_secure'] === 'ssl') {
            $mail->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS;
        } else {
            $mail->SMTPSecure = '';
            $mail->SMTPAutoTLS = false;
        }
        if ($config['smtp_username'] !== '') {
            $mail->SMTPAuth = true;
            $mail->Username = $config['smtp_username'];
            $mail->Password = $config['smtp_password'];
        }
        $mail->setFrom($config['from_email'], $config['from_name']);
        $mail->addAddress($to);
        $mail->Subject = 'Dart Scorator - test e-mail';
        $mail->isHTML(true);
        $mail->Body = '<p>This is a test e-mail from <b>Dart Scorator</b>.</p>'
            . '<p>If you can read this, the mail server settings are correct.</p>'
            . '<p style="color:#888">Sent ' . date('Y-m-d H:i:s') . '</p>';
        $mail->AltBody = "This is a test e-mail from Dart Scorator.\nIf you can read this, the mail server settings are correct.";
        $mail->send();
    } catch (Throwable $e) {
        fail(502, trim($mail->ErrorInfo !== '' ? $mail->ErrorInfo : $e->getMessage()));
    }
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'get';

if ($action === 'get') {
    echo json_encode([
        'settings' => currentSettings(),
        'source' => smtpConfigSource(),
        'saved' => is_file(MAIL_SETTINGS_FILE),
    ]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    fail(405, 'Use POST');
}

if ($action === 'save') {
    saveSettings(configFromPost());
    echo json_encode(['ok' => true, 'settings' => currentSettings(), 'source' => 'saved', 'saved' => true]);
    exit;
}

if ($action === 'test') {
    $to = validEmail(post('to'), 'The test recipient', true);
    sendTestMail(configFromPost(), $to);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'reset') {
    if (is_file(MAIL_SETTINGS_FILE) && !unlink(MAIL_SETTINGS_FILE)) {
        fail(500, 'Cannot delete the saved settings');
    }
    echo json_encode(['ok' => true, 'settings' => currentSettings(), 'source' => smtpConfigSource(), 'saved' => false]);
    exit;
}

fail(400, 'Unknown action');
