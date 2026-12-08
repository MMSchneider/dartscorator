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

// Sending of the statistics e-mails with the SMTP settings of the settings page (see mail_config.php),
// plus the small helpers shared by the e-mail endpoints (emailGameStats.php, emailOverallStats.php, emailPlayerStats.php).

require_once __DIR__ . '/mail_config.php';
require_once __DIR__ . '/log.php';

function mailJson(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
}

// Request values from the query string, a form post or a JSON body (the JSON body wins)
function mailRequestData(): array
{
    $data = $_GET + $_POST;
    $raw = file_get_contents('php://input');
    if ($raw !== false && $raw !== '') {
        $json = json_decode($raw, true);
        if (is_array($json)) {
            $data = $json + $data;
        }
    }
    return $data;
}

function mailValidAddresses(array $addresses): array
{
    $clean = [];
    foreach ($addresses as $address) {
        $address = trim((string) $address);
        if ($address !== '' && filter_var($address, FILTER_VALIDATE_EMAIL)) {
            $clean[strtolower($address)] = $address;
        }
    }
    return array_values($clean);
}

// Sends one report ($mail from the builders in mail_reports.php). Players go in blind copy so that nobody sees the
// e-mail addresses of the others. Returns the number of recipients; throws RuntimeException with a readable reason.
function sendReportMail(array $mail, array $to, array $bcc = []): int
{
    require_once __DIR__ . '/../vendor/autoload.php';
    $config = loadSmtpConfig();
    foreach (['smtp_host', 'smtp_port', 'from_email'] as $field) {
        if (empty($config[$field])) {
            throw new RuntimeException('Mail is not set up yet. Enter the mail server on the settings page, tab Mail.');
        }
    }
    $to = mailValidAddresses($to);
    $bcc = array_values(array_udiff(mailValidAddresses($bcc), $to, 'strcasecmp'));
    if (!$to) {
        $to = [$config['from_email']]; // visible "To" for mails that only go to blind copy recipients
    }
    if (!$bcc && $to === [$config['from_email']]) {
        throw new RuntimeException('There is nobody to send the e-mail to: enter an administrator address on the settings page (Mail) or add e-mail addresses to the players.');
    }

    $mailer = new PHPMailer\PHPMailer\PHPMailer(true);
    try {
        $mailer->CharSet = 'UTF-8';
        $mailer->isSMTP();
        $mailer->Host = $config['smtp_host'];
        $mailer->Port = (int) $config['smtp_port'];
        $mailer->Timeout = 30;
        $secure = (string) ($config['smtp_secure'] ?? 'tls');
        if ($secure === 'ssl') {
            $mailer->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS;
        } elseif ($secure === 'none' || $secure === '') {
            $mailer->SMTPSecure = '';
            $mailer->SMTPAutoTLS = false;
        } else {
            $mailer->SMTPSecure = PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
        }
        if (!empty($config['smtp_username'])) {
            $mailer->SMTPAuth = true;
            $mailer->Username = $config['smtp_username'];
            $mailer->Password = (string) ($config['smtp_password'] ?? '');
        }
        $mailer->setFrom($config['from_email'], (string) ($config['from_name'] ?? 'Dart Scorator'));
        foreach ($to as $address) {
            $mailer->addAddress($address);
        }
        foreach ($bcc as $address) {
            $mailer->addBCC($address);
        }
        $mailer->Subject = $mail['subject'];
        $mailer->isHTML(true);
        $mailer->Body = $mail['html'];
        $mailer->AltBody = $mail['text'];
        foreach ($mail['images'] as $cid => $png) {
            $mailer->addStringEmbeddedImage($png, $cid, $cid . '.png', PHPMailer\PHPMailer\PHPMailer::ENCODING_BASE64, 'image/png');
        }
        $mailer->send();
    } catch (Throwable $e) {
        $reason = trim($mailer->ErrorInfo !== '' ? $mailer->ErrorInfo : $e->getMessage());
        logMessage('Statistics e-mail failed', $reason);
        throw new RuntimeException($reason);
    }
    logMessage('Statistics e-mail sent', $mail['subject'] . ' to ' . count($to) . ' + ' . count($bcc) . ' (bcc) recipient(s)');
    return count($to) + count($bcc);
}
