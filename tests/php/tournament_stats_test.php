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

// Tests of the tournament statistics, hall of fame and e-mail - included by run.php

require_once __DIR__ . '/../../php/lib/tournament_stats.php';
require_once __DIR__ . '/../../php/lib/tournament_mail.php';

// Plays a whole single elimination tournament of four through finish_match; the better seed (lower id) always wins
function playedTournament(PDO $pdo, string $name): int
{
    $id = tournamentCreate($pdo, tournamentTestInput(['name' => $name]), '1357');
    tournamentStart($pdo, $id);
    for ($guard = 0; $guard < 10; $guard++) {
        $ready = array_values(array_filter(tournamentLoad($pdo, $id)['matches'], fn($m) => $m['status'] === 'ready'));
        if (!$ready) {
            break;
        }
        $m = $ready[0];
        $client = 'stats-device-' . $guard;
        $winner = min($m['p1_id'], $m['p2_id']);
        tournamentClaim($pdo, $id, $m['id'], $client, 'Test', null, false);
        tournamentFinishMatch($pdo, $id, $m['id'], $client, gameInfo('x', $winner), matchPlayers($m, $winner));
    }
    return $id;
}

test('statistics of a played tournament', function () use ($pdo, $tPlayers) {
    $id = playedTournament($pdo, 'Stats Cup');
    $s = tournamentStats($pdo, $id);
    checkEquals('finished', $s['tournament']['status'], 'finished');
    checkEquals(4, count($s['players']), 'four players');
    checkEquals(4, $s['games_recorded'], '4 games (2 semi finals, final, third place)');

    $champion = $s['players'][0];
    checkEquals($tPlayers[0], $champion['id'], 'the table starts with the champion');
    checkEquals(1, $champion['final_rank'], 'rank 1');
    checkEquals(2, $champion['matches'], 'two matches');
    checkEquals(2, $champion['wins'], 'two wins');
    checkEquals(4, $champion['legs_won'], 'legs won (2 per match)');
    checkEquals(2, $champion['legs_lost'], 'legs lost (1 per match)');
    checkEquals(round(1002 * 2 / 150 * 3, 2), $champion['average'], 'weighted average over both games');
    checkEquals(2, $champion['n180'], '180s are added up');
    checkEquals(40.5, $champion['best_avg'], 'best game average');
    checkEquals(75, $champion['fastest_win'], 'fewest darts in a won game');
    checkEquals(25.0, $champion['co_rate'], 'checkout rate: 2 hits in 8 chances');

    $titles = array_column($s['highlights'], 'title');
    check(in_array('Best average', $titles, true) && in_array('Most 180s', $titles, true), 'highlights: best average, most 180s');
    check(!in_array('Biggest upset', $titles, true), 'no upset when the better seeds always win');
    $path = ((array) $s['path'])[$champion['id']];
    checkEquals(['W', 'W'], array_column($path, 'result'), 'path of the champion');
    checkEquals(['Semi finals', 'Final'], array_column($path, 'round_name'), 'round names');
    $matchWithStats = array_values((array) $s['match_stats'])[0];
    checkEquals(2, count($matchWithStats), 'both players have numbers per match');
});

test('an upset is found when a low seed wins', function () use ($pdo, $tPlayers) {
    $id = tournamentCreate($pdo, tournamentTestInput(['name' => 'Upset Cup']), '1357');
    tournamentStart($pdo, $id);
    $m = array_values(array_filter(tournamentLoad($pdo, $id)['matches'], fn($x) => $x['status'] === 'ready'))[0];
    $winner = max($m['p1_id'], $m['p2_id']);
    tournamentSetResult($pdo, $id, $m['id'], $winner, 2, 0);
    $s = tournamentStats($pdo, $id);
    $upset = array_values(array_filter($s['highlights'], fn($h) => $h['title'] === 'Biggest upset'));
    checkEquals(1, count($upset), 'upset reported');
    checkEquals($winner, $upset[0]['player_id'], 'for the winner');
    $row = array_values(array_filter($s['players'], fn($p) => $p['id'] === $winner))[0];
    checkEquals(1, $row['wins'], 'results entered by hand count for the record');
    checkEquals(0, $row['games'], 'but there is no game with numbers');
    check($row['average'] === null, 'and no average');
});

test('hall of fame and records of players', function () use ($pdo, $tPlayers) {
    $hall = tournamentHallOfFame($pdo);
    $cup = array_values(array_filter($hall['tournaments'], fn($t) => $t['name'] === 'Stats Cup'))[0];
    checkEquals($tPlayers[0], $cup['podium'][0]['id'], 'winner of the cup');
    checkEquals(3, count(array_filter($cup['podium'], fn($p) => $p['rank'] <= 3)), 'podium has three places');
    $mine = array_values(array_filter($hall['players'], fn($p) => $p['id'] === $tPlayers[0]))[0];
    check($mine['titles'] >= 1 && $mine['finals'] >= $mine['titles'] && $mine['played'] >= $mine['finals'], 'record is consistent');
    checkEquals(1, $mine['best_rank'], 'best place');
    check($hall['players'][0]['titles'] >= $hall['players'][count($hall['players']) - 1]['titles'], 'sorted by titles');

    $records = tournamentPlayerRecords($pdo, [$tPlayers[0], $tPlayers[3]]);
    checkEquals($mine['titles'], $records[$tPlayers[0]]['titles'], 'same titles on the player page');
    check($records[$tPlayers[0]]['wins'] >= 2, 'match wins');
    check(count($records[$tPlayers[0]]['recent']) >= 1 && $records[$tPlayers[0]]['recent'][0]['rank'] !== null, 'recent tournaments with place');
    checkEquals([], tournamentPlayerRecords($pdo, []), 'nobody asked, nothing returned');
});

test('the result e-mail is built from the statistics', function () use ($pdo, $tPlayers) {
    $id = (int) $pdo->query("SELECT id FROM tournaments WHERE name = 'Stats Cup'")->fetchColumn();
    $mail = buildTournamentMail(tournamentStats($pdo, $id));
    check(str_contains($mail['subject'], 'Stats Cup') && str_contains($mail['subject'], 'Anna'), 'subject names tournament and winner');
    check(str_contains($mail['html'], 'Final ranking') && str_contains($mail['html'], 'Highlights') && str_contains($mail['html'], 'Anna'), 'sections');
    check(str_contains($mail['text'], '1. Anna'), 'plain text version');
    $pdo->prepare("UPDATE players SET email = 'anna@example.org' WHERE id = ?")->execute([$tPlayers[0]]);
    checkEquals(['anna@example.org'], tournamentMailRecipients($pdo, $id), 'only players with an address get the mail');
});
