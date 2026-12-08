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

// Sends the overall statistics by e-mail (button "E-mail statistics" in the All Players section of the start page).
//   POST (JSON or form)  period = all | 12m | 30d      time span of the statistics (default all)
//                        players = list of player ids  only these players (default: everybody)
//                        to_players = true | false     also send it to the players with an e-mail address (default false)
// To: administrator address (settings page, tab Mail). Blind copy: the players, when to_players is set.

ini_set('display_errors', 0);
require_once __DIR__ . '/mail_send.php';
require_once __DIR__ . '/mail_reports.php';

try {
    $data = mailRequestData();
    $players = $data['players'] ?? [];
    if (is_string($players)) {
        $players = array_filter(explode(',', $players), 'strlen');
    }
    $options = [
        'period' => statsPeriod($data['period'] ?? 'all'),
        'focus' => array_values(array_filter(array_map('intval', (array) $players))),
    ];

    $db = statsConnect();
    $mail = buildOverallMail($db, $options);

    $config = loadSmtpConfig();
    $toPlayers = filter_var($data['to_players'] ?? false, FILTER_VALIDATE_BOOLEAN);
    $count = sendReportMail($mail, [$config['admin_email'] ?? ''], $toPlayers ? $mail['player_emails'] : []);
    mailJson(['success' => true, 'message' => 'Email sent successfully', 'recipients' => $count]);
} catch (Throwable $e) {
    logMessage('Overall statistics e-mail failed', $e->getMessage());
    mailJson(['error' => $e->getMessage()], 500);
}
