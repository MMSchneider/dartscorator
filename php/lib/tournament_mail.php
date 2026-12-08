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

// E-mail with the result of a tournament (button on tournament.html). Same look as the game report (mail_layout.php);
// the numbers come from php/lib/tournament_stats.php.

require_once __DIR__ . '/../mail_reports.php';
require_once __DIR__ . '/tournament_stats.php';

/**
 * @param array $stats result of tournamentStats()
 * @return array ['subject', 'preheader', 'html', 'text', 'images']
 */
function buildTournamentMail(array $stats): array
{
    $c = MAIL_COLORS;
    $t = $stats['tournament'];
    $players = $stats['players'];
    $winner = null;
    foreach ($players as $p) {
        if ($p['final_rank'] === 1) {
            $winner = $p;
        }
    }
    $when = $t['finished_at'] ? mailDate(strtotime($t['finished_at'])) : mailDate(time());
    $format = TOURNAMENT_FORMAT_NAMES[$t['format']] ?? $t['format'];
    $subtitle = $when . ' · ' . $format . ' · ' . count($players) . ' players';
    $title = $winner ? $winner['name'] . ' wins' : $t['name'];

    $inner = mailHeader('Tournament', $title, $t['name'] . ' · ' . $subtitle);

    // final ranking
    $medal = [1 => '&#129351;', 2 => '&#129352;', 3 => '&#129353;'];
    $ranking = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    foreach ($players as $p) {
        if ($p['final_rank'] === null || $p['final_rank'] > 3) {
            continue;
        }
        $first = $p['final_rank'] === 1;
        $bg = $first ? $c['greenbg'] : $c['soft'];
        $border = $first ? '#9adbbd' : $c['line'];
        $meta = $p['matches'] . ' matches · ' . $p['wins'] . ' won'
            . ($p['average'] !== null ? ' · average ' . mailNumber($p['average'], 1) : '');
        $ranking .= '<tr><td style="padding:0 0 8px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' . $bg . '" style="background-color:' . $bg . ';border:1px solid ' . $border . ';border-radius:10px;"><tr>'
            . '<td width="54" align="center" style="padding:14px 0 14px 12px;font-size:26px;font-family:' . MAIL_FONT . ';">' . $medal[$p['final_rank']] . '</td>'
            . '<td style="padding:14px 10px;font-family:' . MAIL_FONT . ';"><div style="font-size:20px;line-height:24px;font-weight:800;color:' . $c['ink'] . ';">' . mailH($p['name']) . '</div>'
            . '<div style="font-size:13px;line-height:19px;color:' . $c['muted'] . ';padding-top:2px;">' . mailH($meta) . '</div></td></tr></table></td></tr>';
    }
    $ranking .= '</table>';
    $inner .= mailSection('Final ranking', $ranking);

    $inner .= mailSection('Highlights', mailInsights($stats['highlights']));

    $rows = [];
    foreach ($players as $p) {
        $rows[] = [
            $p['final_rank'] !== null ? $p['final_rank'] . '. ' . $p['name'] : $p['name'],
            (string) $p['wins'] . '-' . $p['losses'],
            $p['legs_won'] . '-' . $p['legs_lost'],
            $p['average'] !== null ? mailNumber($p['average'], 1) : '-',
            (string) $p['n180'],
            $p['highest'] > 0 ? (string) $p['highest'] : '-',
            $p['co_rate'] !== null ? mailNumber($p['co_rate'], 0) . '%' : '-',
        ];
    }
    $inner .= mailSection('Players', mailTable([
        ['label' => 'Player'], ['label' => 'W-L', 'align' => 'right'], ['label' => 'Legs', 'align' => 'right'], ['label' => 'Avg', 'align' => 'right'],
        ['label' => '180s', 'align' => 'right', 'hide' => true], ['label' => 'High', 'align' => 'right', 'hide' => true], ['label' => 'CO', 'align' => 'right', 'hide' => true],
    ], $rows, count($rows) > 8 ? 12 : 14), 'Average = points per three darts over all games of the tournament');

    $bars = [];
    foreach ($players as $i => $p) {
        if ($p['average'] !== null) {
            $bars[] = ['label' => $p['name'], 'value' => $p['average'], 'display' => mailNumber($p['average'], 1), 'color' => reportColor($i)];
        }
    }
    if ($bars) {
        usort($bars, fn($a, $b) => $b['value'] <=> $a['value']);
        $inner .= mailSection('Tournament average', mailBars($bars), 'Points per three darts');
    }

    $inner .= mailFooter('Sent by Dart Scorator after the tournament.');

    $subject = 'Tournament ' . $t['name'] . ($winner ? ': ' . $winner['name'] . ' wins' : '');
    $preheader = $winner ? $winner['name'] . ' won ' . $t['name'] . '. ' . $when : $when;
    $text = $title . "\n" . $t['name'] . ' - ' . $subtitle . "\n\n";
    foreach ($players as $p) {
        $text .= sprintf("%s%s  %d-%d  avg %s\n", $p['final_rank'] !== null ? $p['final_rank'] . '. ' : '', $p['name'], $p['wins'], $p['losses'], $p['average'] !== null ? number_format($p['average'], 1) : '-');
    }
    $text .= "\nHighlights\n";
    foreach ($stats['highlights'] as $h) {
        $text .= '- ' . $h['text'] . "\n";
    }
    return ['subject' => $subject, 'preheader' => $preheader, 'html' => mailDocument($subject, $preheader, $inner), 'text' => $text, 'images' => []];
}

// E-mail addresses of the players of the tournament (blind copy); guests count when an address was entered
function tournamentMailRecipients(PDO $pdo, int $id): array
{
    $stmt = $pdo->prepare(
        "SELECT p.email FROM tournament_players tp JOIN players p ON p.id = tp.player_id
         WHERE tp.tournament_id = ? AND p.email <> ''"
    );
    $stmt->execute([$id]);
    return $stmt->fetchAll(PDO::FETCH_COLUMN);
}
