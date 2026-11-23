<?php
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
