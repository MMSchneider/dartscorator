<?php
// Statistics of one player (?playerId=ID) or of the players selected for the game, by e-mail (button on playerStats.html).
// To: administrator address (settings page, tab Mail). Blind copy: the players that have an e-mail address.
// The content is built in mail_reports.php (buildOverallMail), with the same layout as the overall statistics.

ini_set('display_errors', 0);
require_once __DIR__ . '/mail_send.php';
require_once __DIR__ . '/mail_reports.php';

try {
    $data = mailRequestData();
    $db = statsConnect();

    $playerId = (int) ($data['playerId'] ?? 0);
    $requested = $data['players'] ?? [];
    if (is_string($requested)) {
        $requested = explode(',', $requested);
    }
    $requested = array_values(array_unique(array_filter(array_map('intval', (array) $requested))));
    if ($requested) {
        $focus = $requested;
    } elseif ($playerId > 0) {
        $focus = [$playerId];
    } else {
        $focus = [];
        $result = $db->query('SELECT player_id FROM selected_players ORDER BY position');
        while ($result && ($row = $result->fetch_assoc())) {
            $focus[] = (int) $row['player_id'];
        }
    }
    if (!$focus) {
        mailJson(['error' => 'No players found'], 404);
    }

    $emails = [];
    $ids = implode(',', array_map('intval', $focus));
    $result = $db->query("SELECT email FROM players WHERE id IN ($ids)");
    while ($result && ($row = $result->fetch_assoc())) {
        $emails[] = $row['email'];
    }

    $mail = buildOverallMail($db, ['period' => statsPeriod($data['period'] ?? 'all'), 'focus' => $focus]);
    $config = loadSmtpConfig();
    $count = sendReportMail($mail, [$config['admin_email'] ?? ''], $emails);
    mailJson(['success' => true, 'message' => 'Email sent successfully', 'recipients' => $count]);
} catch (Throwable $e) {
    logMessage('Player statistics e-mail failed', $e->getMessage());
    mailJson(['error' => $e->getMessage()], 500);
}
