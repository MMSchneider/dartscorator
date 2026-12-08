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

// Sends the report of one finished game by e-mail: POST {"gameId": "..."}.
// To: administrator address (settings page, tab Mail). Blind copy: the players of the game that have an e-mail address.
// The content is built in mail_reports.php (buildGameMail).

ini_set('display_errors', 0);
require_once __DIR__ . '/mail_send.php';
require_once __DIR__ . '/mail_reports.php';
require_once __DIR__ . '/cricket_report.php';

try {
    $data = mailRequestData();
    $gameId = trim((string) ($data['gameId'] ?? ''));
    if ($gameId === '') {
        mailJson(['error' => 'No game ID provided'], 400);
    }

    $db = statsConnect();
    $around = statsAroundReport($db, $gameId);
    $cricket = $around === null ? cricketReport($db, $gameId) : null;
    $report = $around ?? $cricket ?? statsGameReport($db, $gameId);
    if ($report === null) {
        mailJson(['error' => 'Game not found: ' . $gameId], 404);
    }

    $config = loadSmtpConfig();
    $playerEmails = array_column($report['players'], 'email');
    $message = $around ? buildAroundMail($report) : ($cricket ? buildCricketMail($report) : buildGameMail($report));
    $count = sendReportMail($message, [$config['admin_email'] ?? ''], $playerEmails);
    mailJson(['success' => true, 'message' => 'Email sent successfully', 'recipients' => $count]);
} catch (Throwable $e) {
    logMessage('Game report e-mail failed', $e->getMessage());
    mailJson(['error' => $e->getMessage()], 500);
}
