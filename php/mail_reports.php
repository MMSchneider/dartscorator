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

// Builds the content of the statistics e-mails from the numbers of stats_lib.php.
// Each builder returns ['subject', 'preheader', 'html', 'text', 'images' => [cid => png bytes]].

require_once __DIR__ . '/stats_lib.php';
require_once __DIR__ . '/mail_layout.php';
require_once __DIR__ . '/mail_charts.php';

function reportColor(int $index): string
{
    $c = CHART_PALETTE[$index % count(CHART_PALETTE)];
    return sprintf('#%02x%02x%02x', $c[0], $c[1], $c[2]);
}

function reportGameTitle(array $g): string
{
    $format = $g['num_sets'] > 1
        ? $g['game_format'] . ' ' . $g['num_sets'] . ' sets, ' . $g['num_legs'] . ' legs'
        : $g['game_format'] . ' ' . $g['num_legs'] . ' legs';
    return $g['game_type'] . ' · ' . $format;
}

// One row per metric, one column per player; the best value gets a green highlight
function reportCompareTable(array $players, array $metrics): string
{
    $columns = [['label' => 'Player', 'align' => 'left']];
    foreach ($players as $p) {
        $columns[] = ['label' => $p['name'], 'align' => 'right'];
    }
    $rows = [];
    foreach ($metrics as $m) {
        $values = [];
        foreach ($players as $p) {
            $values[] = $m['value']($p);
        }
        $numeric = array_filter($values, 'is_numeric');
        $best = null;
        if (count($players) > 1 && $numeric && $m['best'] !== null) {
            $best = $m['best'] === 'max' ? max($numeric) : min($numeric);
            if (count(array_unique($numeric)) < 2) {
                $best = null;
            }
        }
        $row = [$m['label']];
        foreach ($values as $i => $v) {
            $cell = isset($m['html']) ? $m['html']($players[$i], $v) : (is_numeric($v) ? $m['format']($v) : '-');
            $row[] = is_array($cell)
                ? $cell + ['best' => $best !== null && is_numeric($v) && $v == $best]
                : ['text' => $cell, 'best' => $best !== null && is_numeric($v) && $v == $best];
        }
        $rows[] = $row;
    }
    return mailTable($columns, $rows, count($players) > 4 ? 12 : 14);
}

// Ranked result rows of a game
function reportPodium(array $players, array $game): string
{
    $c = MAIL_COLORS;
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    foreach ($players as $p) {
        $win = $p['won'];
        $bg = $win ? $c['greenbg'] : $c['soft'];
        $border = $win ? '#9adbbd' : $c['line'];
        $score = $game['num_sets'] > 1 ? $p['sets_won'] : $p['legs_won'];
        $detail = $game['num_sets'] > 1
            ? $p['sets_won'] . ' sets · ' . $p['legs_won'] . ' legs'
            : $p['legs_won'] . ' legs';
        $meta = sprintf('Average %.1f', $p['average']) . ($p['n180'] > 0 ? ' · ' . $p['n180'] . ' x 180' : '');
        $html .= '<tr><td style="padding:0 0 8px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' . $bg . '" style="background-color:' . $bg . ';border:1px solid ' . $border . ';border-radius:10px;">
<tr>
<td width="54" align="center" style="padding:14px 0 14px 12px;font-size:13px;font-weight:800;color:' . ($win ? $c['green'] : $c['muted']) . ';font-family:' . MAIL_FONT . ';">' . ($win ? '&#127942;' : mailH(statsOrdinal($p['rank']))) . '</td>
<td style="padding:14px 10px;font-family:' . MAIL_FONT . ';">
<div style="font-size:20px;line-height:24px;font-weight:800;color:' . $c['ink'] . ';">' . mailH($p['name']) . ($win ? ' &nbsp;' . mailBadge('Winner', $c['green'], '#ffffff') : '') . '</div>
<div style="font-size:13px;line-height:19px;color:' . $c['muted'] . ';padding-top:2px;">' . mailH($meta) . '</div>
</td>
<td align="right" style="padding:12px 16px 12px 10px;font-family:' . MAIL_FONT . ';white-space:nowrap;">
<div style="font-size:34px;line-height:36px;font-weight:800;color:' . ($win ? $c['green'] : $c['ink']) . ';">' . (int) $score . '</div>
<div style="font-size:12px;line-height:16px;color:' . $c['muted'] . ';">' . mailH($detail) . '</div>
</td></tr></table></td></tr>';
    }
    return $html . '</table>';
}

function reportFormatDelta(float $delta): array
{
    $c = MAIL_COLORS;
    $color = $delta >= 0 ? $c['green'] : $c['red'];
    return ['html' => '<span style="color:' . $color . ';font-weight:700;">' . ($delta >= 0 ? '+' : '&minus;') . mailNumber(abs($delta), 1) . '</span>'];
}

function reportPct(float $value): string
{
    return mailNumber($value, $value >= 10 || $value == 0 ? 0 : 1) . '%';
}

// ---------------------------------------------------------------------------------------------------------------
// Game report
// ---------------------------------------------------------------------------------------------------------------
function buildAroundMail(array $report): array
{
    $game = $report['game'];
    $winner = current(array_filter($report['players'], fn($p) => $p['won']));
    $title = $winner ? $winner['name'] . ' wins Around the World' : 'Around the World game report';
    $subtitle = mailDate($game['end_ts']) . ' · ' . $game['direction'] . ' · ' . $game['finish'];
    $inner = mailHeader('Around the World', $title, $subtitle);
    $metrics = [];
    foreach (['hits' => 'Targets hit', 'darts' => 'Darts thrown', 'legs_won' => 'Legs won', 'sets_won' => 'Sets won'] as $key => $label) {
        $metrics[] = ['label' => $label, 'value' => fn($p) => $p[$key], 'format' => fn($v) => (string) $v, 'best' => null];
    }
    $inner .= mailSection('Player statistics', reportCompareTable($report['players'], $metrics));
    $inner .= mailFooter('Sent automatically by Dart Scorator after the game.');
    $text = $title . "\n" . $subtitle . "\n\n";
    foreach ($report['players'] as $p) {
        $text .= $p['name'] . ': ' . $p['hits'] . ' targets in ' . $p['darts'] . ' darts, ' . $p['legs_won'] . ' legs won, ' . $p['sets_won'] . " sets won\n";
    }
    return ['subject' => $title, 'preheader' => $subtitle, 'html' => mailDocument($title, $subtitle, $inner), 'text' => $text, 'images' => []];
}

function buildCricketMail(array $report): array
{
    $g = $report['game'];
    $winner = current(array_filter($report['players'], fn($p) => $p['won']));
    $title = $winner ? $winner['name'] . ' wins Cricket' : 'Cricket game report';
    $subtitle = mailDate($g['end_ts']) . ' · ' . $g['variant'];
    $inner = mailHeader('Cricket game report', $title, $subtitle);
    $inner .= mailSection('The game in numbers', mailKpis([
        ['value' => statsFormatDuration($g['duration']), 'label' => 'Duration'],
        ['value' => (string) $g['legs_total'], 'label' => 'Legs played'],
        ['value' => (string) $g['darts_total'], 'label' => 'Darts entered'],
    ]));
    $metrics = [
        ['label' => 'Marks per round', 'value' => fn($p) => $p['mpr'], 'format' => fn($v) => mailNumber($v, 2), 'best' => 'max'],
        ['label' => 'Marks', 'value' => fn($p) => $p['marks'], 'format' => fn($v) => (string) $v, 'best' => 'max'],
        ['label' => 'Points', 'value' => fn($p) => $p['points'], 'format' => fn($v) => (string) $v, 'best' => $g['variant'] === 'Cut-Throat' ? 'min' : 'max'],
        ['label' => 'Darts entered', 'value' => fn($p) => $p['darts'], 'format' => fn($v) => (string) $v, 'best' => null],
        ['label' => 'Legs won', 'value' => fn($p) => $p['legs_won'], 'format' => fn($v) => (string) $v, 'best' => 'max'],
    ];
    foreach ([20, 19, 18, 17, 16, 15, 25] as $number) {
        $metrics[] = ['label' => $number === 25 ? 'Bull hits' : $number . ' hits',
            'value' => fn($p) => $p['target_hits_available'] ? $p['target_hits'][(string) $number] : null, 'format' => fn($v) => (string) $v, 'best' => 'max'];
    }
    $inner .= mailSection('Player statistics', reportCompareTable($report['players'], $metrics), 'Target hits count singles, doubles and triples once each. Misses are omitted.');
    $inner .= mailFooter('Sent automatically by Dart Scorator after the game.');
    $text = $title . "\n" . $subtitle . "\n\n";
    foreach ($report['players'] as $p) {
        $text .= $p['name'] . ($p['won'] ? ' [WINNER]' : '') . ': ' . mailNumber($p['mpr'], 2) . ' MPR, ' . $p['marks'] . ' marks, ' . $p['points'] . ' points, ' . $p['darts'] . " darts\n";
        if ($p['target_hits_available']) foreach ($p['target_hits'] as $number => $hits) $text .= ($number === 25 ? 'Bull' : $number) . ': ' . $hits . ' hits; ';
        $text .= "\n";
    }
    return ['subject' => $title, 'preheader' => $subtitle, 'html' => mailDocument($title, $subtitle, $inner), 'text' => $text, 'images' => []];
}

function buildGameMail(array $report): array
{
    $g = $report['game'];
    $players = $report['players'];
    $winner = null;
    foreach ($players as $p) {
        if ($p['won']) {
            $winner = $p;
        }
    }
    $names = array_column($players, 'name');
    $when = mailDate($g['end_ts']);
    $title = $winner ? $winner['name'] . ' wins' : 'Game report';
    $subtitle = $when . ' · ' . reportGameTitle($g);

    $totalPoints = array_sum(array_column($players, 'points'));
    $gameAverage = statsRatio($totalPoints, $g['darts_total']) * 3;
    $highest = max(array_column($players, 'highest'));
    $highestName = '';
    foreach ($players as $p) {
        if ($p['highest'] === $highest && $highest > 0) {
            $highestName = $p['name'];
            break;
        }
    }

    $inner = mailHeader('Game report', $title, $subtitle);
    $inner .= mailSection('Result', reportPodium($players, $g));
    $inner .= mailSection('The game in numbers', mailKpis([
        ['value' => statsFormatDuration($g['duration']), 'label' => 'Duration', 'sub' => $report['avg_duration'] && $report['similar_games'] >= 3 ? 'avg ' . statsFormatDuration((int) round($report['avg_duration'])) : ''],
        ['value' => (string) $g['legs_total'], 'label' => 'Legs played'],
        ['value' => mailNumber($g['darts_total']), 'label' => 'Darts thrown'],
        ['value' => mailNumber($gameAverage, 1), 'label' => 'Group average', 'sub' => '3-dart average'],
        ['value' => (string) array_sum(array_column($players, 'n180')), 'label' => '180s'],
        ['value' => (string) $highest, 'label' => 'Highest round', 'sub' => $highestName],
    ]));
    $inner .= mailSection('Highlights', mailInsights($report['insights']));

    $metrics = [
        ['label' => '3-dart average', 'value' => function ($p) { return $p['darts'] >= STATS_MIN_DARTS ? $p['average'] : null; }, 'format' => function ($v) { return mailNumber($v, 1); }, 'best' => 'max'],
        ['label' => 'vs. previous average', 'value' => function ($p) { return null; }, 'best' => null,
            'html' => function ($p, $v) {
                $prev = $p['prev'];
                return $prev && $prev['games'] >= 3 && $prev['average'] > 0 && $p['darts'] >= STATS_MIN_DARTS ? reportFormatDelta($p['average'] - $prev['average']) : '-';
            }],
        ['label' => 'Points scored', 'value' => function ($p) { return $p['points']; }, 'format' => function ($v) { return mailNumber($v); }, 'best' => 'max'],
        ['label' => 'Darts thrown', 'value' => function ($p) { return $p['darts']; }, 'format' => function ($v) { return mailNumber($v); }, 'best' => null],
        ['label' => 'Highest round', 'value' => function ($p) { return $p['highest']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'],
        ['label' => '180s', 'value' => function ($p) { return $p['n180']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'],
        ['label' => 'Rounds of 100+', 'value' => function ($p) { return $p['n100']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'],
        ['label' => 'Rounds of 60+', 'value' => function ($p) { return $p['n60']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'],
        ['label' => '60+ share of rounds', 'value' => function ($p) { return $p['rounds'] > 0 ? $p['rate60'] : null; }, 'format' => function ($v) { return reportPct($v); }, 'best' => 'max'],
        ['label' => 'Checkout rate', 'value' => function ($p) { return $p['co_opps'] > 0 ? $p['co_rate'] : null; },
            'html' => function ($p, $v) { return $p['co_opps'] > 0 ? reportPct($p['co_rate']) . ' (' . $p['co_hits'] . '/' . $p['co_opps'] . ')' : '-'; }, 'best' => 'max'],
        ['label' => 'Legs won', 'value' => function ($p) { return $p['legs_won']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'],
    ];
    if ($g['num_sets'] > 1) {
        $metrics[] = ['label' => 'Sets won', 'value' => function ($p) { return $p['sets_won']; }, 'format' => function ($v) { return (string) $v; }, 'best' => 'max'];
    }
    $inner .= mailSection('Head to head', reportCompareTable($players, $metrics), 'Best value of each line highlighted');

    $bars = [];
    foreach ($players as $i => $p) {
        if ($p['darts'] >= STATS_MIN_DARTS) {
            $bars[] = ['label' => $p['name'], 'value' => $p['average'], 'display' => mailNumber($p['average'], 1), 'color' => reportColor($i)];
        }
    }
    if ($bars) {
        $inner .= mailSection('Average comparison', mailBars($bars), 'Points per three darts');
    }

    $images = [];
    $png = chartAverageTrend($report['series']);
    if ($png) {
        $images['trend'] = $png;
        $inner .= mailSection('Average over the last games', mailImage('trend', 'Average trend'), 'Every dot is one game; the last dot is this game');
    }

    $rows = [];
    foreach ($report['standings'] as $s) {
        $rows[] = [$s['name'], (string) $s['games'], (string) $s['wins'], reportPct($s['win_rate']),
            $s['darts'] > 0 ? mailNumber($s['average'], 1) : '-', $s['best_avg'] > 0 ? mailNumber($s['best_avg'], 1) : '-',
            ['html' => mailFormBoxes($s['form'])]];
    }
    $inner .= mailSection('Standing after this game', mailTable([
        ['label' => 'Player'], ['label' => 'Games', 'align' => 'right'], ['label' => 'Wins', 'align' => 'right'], ['label' => 'Win %', 'align' => 'right'],
        ['label' => 'Avg', 'align' => 'right'], ['label' => 'Best', 'align' => 'right', 'hide' => true], ['label' => 'Form'],
    ], $rows), 'All games of these players up to now; form = last five results, newest on the right');

    $details = [
        ['Game', reportGameTitle($g)],
        ['Rules', 'Check-in ' . $g['checkin'] . ', checkout ' . $g['checkout']],
        ['Started', mailDate($g['start_ts'], true)],
        ['Finished', mailDate($g['end_ts'], true)],
        ['Duration', statsFormatDuration($g['duration']) . ' (' . $g['legs_total'] . ' legs)'],
    ];
    $inner .= mailSection('Game details', mailTable([['label' => 'Detail'], ['label' => 'Value']], $details));
    $inner .= mailFooter('Sent automatically by Dart Scorator after the game.<br>Switch this e-mail off in the Game Settings on the start page.');

    $subject = $winner && count($players) === 2
        ? 'Dart game: ' . $winner['name'] . ' beats ' . $players[1]['name'] . ' (' . $g['game_type'] . ')'
        : 'Dart game report: ' . implode(', ', $names) . ' (' . $g['game_type'] . ')';
    $preheader = $winner ? sprintf('%s won. Average %.1f. %s min, %s.', $winner['name'], $winner['average'], statsFormatDuration($g['duration']), $when) : $when;

    $text = $title . "\n" . $subtitle . "\n\n";
    foreach ($players as $p) {
        $text .= sprintf("%s%s  %s  avg %.1f  highest %d  180s %d  checkout %s\n", $p['rank'] . '. ', $p['name'], $p['won'] ? '[WINNER]' : '', $p['average'], $p['highest'], $p['n180'],
            $p['co_opps'] > 0 ? $p['co_hits'] . '/' . $p['co_opps'] : '-');
    }
    $text .= "\nHighlights\n";
    foreach ($report['insights'] as $i) {
        $text .= '- ' . $i['text'] . "\n";
    }
    $text .= "\nDuration " . statsFormatDuration($g['duration']) . ', ' . $g['legs_total'] . " legs, " . $g['darts_total'] . " darts\n";

    return ['subject' => $subject, 'preheader' => $preheader, 'html' => mailDocument($subject, $preheader, $inner), 'text' => $text, 'images' => $images];
}

// ---------------------------------------------------------------------------------------------------------------
// Overall / player report
// ---------------------------------------------------------------------------------------------------------------
// $options: period (all|12m|30d), focus (player ids or null for everybody)
function buildOverallMail(mysqli $db, array $options): array
{
    $period = statsPeriod($options['period'] ?? 'all');
    $focus = !empty($options['focus']) ? array_map('intval', $options['focus']) : null;
    $allRows = statsLoadRows($db, statsPeriodSince($period));
    $rows = $focus ? array_values(array_filter($allRows, function ($r) use ($focus) { return in_array($r['player_id'], $focus, true); })) : $allRows;

    $players = statsAggregatePlayers($rows);
    $single = $focus && count($focus) === 1 && count($players) === 1 ? reset($players) : null;
    $periodLabel = STATS_PERIODS[$period];
    $generated = mailDate(time());

    $title = $single ? $single['name'] . ' - player statistics' : 'Overall statistics';
    $inner = '';
    $text = $title . "\n" . $periodLabel . ', ' . $generated . "\n\n";

    if (!$rows) {
        $inner .= mailHeader($single ? 'Player report' : 'Statistics report', $title, $periodLabel . ' · ' . $generated);
        $inner .= mailSection('No games yet', mailParagraph('There are no finished games in this period, so there is nothing to report yet. Play a game and try again.'));
        $inner .= mailFooter('Sent by Dart Scorator.');
        $subject = 'Dart statistics: ' . ($single ? $single['name'] : 'overall') . ' (' . $periodLabel . ')';
        return ['subject' => $subject, 'preheader' => 'No games in this period.', 'html' => mailDocument($subject, 'No games in this period.', $inner), 'text' => $text . "No games in this period.\n", 'images' => [], 'player_emails' => []];
    }

    $totals = statsTotals($rows);
    $records = statsRecords($rows, $allRows);
    $pairs = statsHeadToHead($allRows);
    $board = statsLeaderboard($players);
    $rangeText = mailDate($totals['first_ts']) . ' - ' . mailDate($totals['last_ts']);

    $inner .= mailHeader($single ? 'Player report' : 'Statistics report', $title, $periodLabel . ' · ' . $rangeText);

    // Figures
    $kpis = [
        ['value' => (string) $totals['games'], 'label' => 'Games played'],
        ['value' => $single ? mailNumber($single['wins']) . ' (' . reportPct($single['win_rate']) . ')' : (string) $totals['players'], 'label' => $single ? 'Wins' : 'Players'],
        ['value' => $totals['seconds'] >= 3600 ? mailNumber($totals['seconds'] / 3600, 1) . ' h' : statsFormatDuration($totals['seconds']), 'label' => 'Time at the board'],
        ['value' => mailNumber($totals['darts']), 'label' => 'Darts thrown', 'sub' => mailNumber($totals['points']) . ' points'],
        ['value' => mailNumber($totals['average'], 1), 'label' => $single ? '3-dart average' : 'Average of everybody'],
        ['value' => (string) $totals['n180'], 'label' => '180s', 'sub' => 'Highest round ' . $totals['highest']],
    ];
    $inner .= mailSection('At a glance', mailKpis($kpis));
    $text .= $totals['games'] . ' games, ' . $totals['players'] . ' players, ' . mailNumber($totals['darts']) . " darts, average " . mailNumber($totals['average'], 1) . "\n\n";

    // Leaderboard
    $rank = 0;
    $lbRows = [];
    foreach ($board as $p) {
        $rank++;
        $streak = $p['streak']['length'] >= 2 ? ' ' . ($p['streak']['type'] === 'W' ? '&#128293;' . $p['streak']['length'] : '') : '';
        $lbRows[] = [$rank . '. ' . $p['name'], (string) $p['games'], (string) $p['wins'], reportPct($p['win_rate']),
            $p['darts'] > 0 ? mailNumber($p['average'], 1) : '-', ['html' => mailFormBoxes($p['form']) . $streak]];
        $text .= sprintf("%d. %s  games %d  wins %d (%s)  avg %.1f\n", $rank, $p['name'], $p['games'], $p['wins'], reportPct($p['win_rate']), $p['average']);
    }
    $inner .= mailSection($single ? 'Results' : 'Leaderboard', mailTable([
        ['label' => 'Player'], ['label' => 'Games', 'align' => 'right', 'hide' => true], ['label' => 'Wins', 'align' => 'right'],
        ['label' => 'Win %', 'align' => 'right'], ['label' => 'Avg', 'align' => 'right'], ['label' => 'Form'],
    ], $lbRows), 'Ranked by wins, then win rate and average. Form: last five games, newest on the right.');

    // Trend chart
    $images = [];
    $chartPlayers = $board;
    usort($chartPlayers, function ($a, $b) { return $b['games'] <=> $a['games']; });
    $png = chartAverageTrend(statsChartSeries(array_slice($chartPlayers, 0, 6), 15));
    if ($png) {
        $images['trend'] = $png;
        $inner .= mailSection('Average over time', mailImage('trend', 'Average trend'), 'Game average of the last 15 games of each player' . (count($board) > 6 ? ' (six most active players)' : ''));
    }

    // Scoring & checkout
    $scoreRows = [];
    foreach ($board as $p) {
        $scoreRows[] = [$p['name'], $p['best_avg'] > 0 ? mailNumber($p['best_avg'], 1) : '-', (string) $p['highest'], (string) $p['n180'], (string) $p['n100'],
            reportPct($p['rate60']), $p['co_opps'] > 0 ? ['html' => reportPct($p['co_rate']) . ' <span style="color:' . MAIL_COLORS['muted'] . ';font-size:11px;white-space:nowrap;">(' . $p['co_hits'] . '/' . $p['co_opps'] . ')</span>'] : '-'];
    }
    $inner .= mailSection('Scoring and checkouts', mailTable([
        ['label' => 'Player'], ['label' => 'Best avg', 'align' => 'right'], ['label' => 'High', 'align' => 'right', 'hide' => true], ['label' => '180', 'align' => 'right'],
        ['label' => '100+', 'align' => 'right', 'hide' => true], ['label' => '60+ %', 'align' => 'right'], ['label' => 'Checkout', 'align' => 'right'],
    ], $scoreRows, 13), 'Best avg = best single game. 100+ and 60+ count rounds; 60+ % is the share of all rounds.');

    // Records
    $recRows = [];
    $addRecord = function (string $label, string $key, callable $format) use (&$recRows, $records, &$text) {
        if (!isset($records[$key])) {
            return;
        }
        $r = $records[$key];
        $who = isset($r['name']) ? $r['name'] . (!empty($r['opponents']) ? ' vs ' . implode(', ', $r['opponents']) : '') : implode(' vs ', $r['names']);
        $recRows[] = [$label, ['html' => '<b>' . mailH($format($r['value'])) . '</b>'], $who, mailDate($r['ts'])];
        $text .= $label . ': ' . $format($r['value']) . ' - ' . $who . ' (' . mailDate($r['ts']) . ")\n";
    };
    $text .= "\nRecords\n";
    $addRecord('Best game average', 'best_average', function ($v) { return mailNumber($v, 1); });
    $addRecord('Highest round', 'highest_round', function ($v) { return (string) (int) $v; });
    $addRecord('Most 180s in a game', 'most_180s', function ($v) { return (string) (int) $v; });
    $addRecord('Best checkout rate', 'best_checkout', function ($v) { return mailNumber($v, 0) . '%'; });
    $addRecord('Longest game', 'longest_game', function ($v) { return statsFormatDuration((int) $v); });
    $addRecord('Shortest game', 'shortest_game', function ($v) { return statsFormatDuration((int) $v); });
    $bestStreak = null;
    foreach ($players as $p) {
        if ($p['best_streak'] >= 2 && ($bestStreak === null || $p['best_streak'] > $bestStreak['best_streak'])) {
            $bestStreak = $p;
        }
    }
    if ($bestStreak) {
        $recRows[] = ['Longest winning streak', ['html' => '<b>' . $bestStreak['best_streak'] . ' games</b>'], $bestStreak['name'], ''];
    }
    if ($recRows) {
        $inner .= mailSection('Records', mailTable([['label' => 'Record'], ['label' => 'Value'], ['label' => 'Who'], ['label' => 'When']], $recRows, 13));
    }

    // Head to head
    $h2hPlayers = array_slice($chartPlayers, 0, 6);
    if ($single) {
        $oppRows = [];
        $opponents = statsAggregatePlayers($allRows);
        foreach ($opponents as $o) {
            if ($o['id'] === $single['id']) {
                continue;
            }
            $h = statsHeadToHeadFor($pairs, $single['id'], $o['id']);
            if ($h['games'] > 0) {
                $decided = $h['wins'] + $h['losses'];
                $oppRows[] = [$o['name'], (string) $h['games'], (string) $h['wins'], (string) $h['losses'], $decided > 0 ? reportPct($h['wins'] / $decided * 100) : '-'];
            }
        }
        if ($oppRows) {
            usort($oppRows, function ($a, $b) { return (int) $b[1] <=> (int) $a[1]; });
            $inner .= mailSection('Against the others', mailTable([
                ['label' => 'Opponent'], ['label' => 'Games', 'align' => 'right'], ['label' => 'Won', 'align' => 'right'], ['label' => 'Lost', 'align' => 'right'], ['label' => 'Win %', 'align' => 'right'],
            ], $oppRows), 'Games they played against each other (all time). Win % counts the games decided between the two.');
        }
    } elseif (count($h2hPlayers) >= 2) {
        $cols = [['label' => '']];
        foreach ($h2hPlayers as $o) {
            $cols[] = ['label' => mailShorten($o['name'], 9), 'align' => 'center'];
        }
        $matrix = [];
        $any = false;
        foreach ($h2hPlayers as $a) {
            $row = [$a['name']];
            foreach ($h2hPlayers as $b) {
                if ($a['id'] === $b['id']) {
                    $row[] = ['text' => '-'];
                    continue;
                }
                $h = statsHeadToHeadFor($pairs, $a['id'], $b['id']);
                $any = $any || $h['games'] > 0;
                $row[] = $h['games'] > 0
                    ? ['html' => '<span style="white-space:nowrap;">' . $h['wins'] . ' - ' . $h['losses'] . '</span>', 'best' => $h['wins'] > $h['losses']]
                    : ['text' => '.'];
            }
            $matrix[] = $row;
        }
        if ($any) {
            $inner .= mailSection('Head to head', mailTable($cols, $matrix, 13), 'Wins - losses of the player in the row against the player in the column (all time)');
        }
    }

    // Activity
    $monthly = statsMonthlyActivity($allRows, 6);
    if (array_sum(array_column($monthly, 'games')) > 0) {
        $bars = [];
        foreach ($monthly as $m) {
            $bars[] = ['label' => $m['label'] . ' ' . $m['year'], 'value' => $m['games'], 'display' => (string) $m['games'], 'color' => '#4c9aff'];
        }
        $inner .= mailSection('Activity', mailBars($bars), 'Games per month');
    }

    // Recent games
    // Recent games: whole games (all participants) in which one of the selected players took part
    $gamePool = statsGroupByGame($allRows);
    if ($focus) {
        $gamePool = array_filter($gamePool, function ($game) use ($focus) {
            foreach ($game['rows'] as $r) {
                if (in_array($r['player_id'], $focus, true)) {
                    return true;
                }
            }
            return false;
        });
    }
    $games = array_reverse($gamePool, true);
    $recent = [];
    foreach (array_slice($games, 0, 8, true) as $game) {
        $g = $game['game'];
        $w = '';
        foreach ($game['rows'] as $r) {
            if ($r['won']) {
                $w = $r['name'];
            }
        }
        $recent[] = [date('j M', $g['end_ts']), implode(' vs ', array_column($game['rows'], 'name')), ['html' => $w !== '' ? '<b>' . mailH($w) . '</b>' : '-'], $g['game_type'], statsFormatDuration($g['duration'])];
    }
    $inner .= mailSection('Recent games', mailTable([
        ['label' => 'Date'], ['label' => 'Players'], ['label' => 'Winner'], ['label' => 'Game'], ['label' => 'Time', 'align' => 'right'],
    ], $recent, 13));

    $inner .= mailFooter('Sent by Dart Scorator on ' . mailH($generated) . '.<br>Numbers are calculated from all finished games of the selected period.');

    $subject = $single ? 'Dart statistics: ' . $single['name'] . ' (' . $periodLabel . ')' : 'Dart statistics: overall (' . $periodLabel . ')';
    $leader = $board ? $board[0] : null;
    $preheader = $leader ? sprintf('%d games, %d players. %s leads with %d wins.', $totals['games'], $totals['players'], $leader['name'], $leader['wins']) : '';
    return ['subject' => $subject, 'preheader' => $preheader, 'html' => mailDocument($subject, $preheader, $inner), 'text' => $text, 'images' => $images,
        'player_emails' => array_column($players, 'email')];
}
