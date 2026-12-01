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

// Tournament engine: pure functions, no database and no HTTP, so everything can be tested on its own.
//
// A match is an array:
//   id            number that identifies the match (temporary 1..n when generated, the database id later)
//   stage         W (knock-out / winners bracket), L (losers bracket), F (grand final, round 2 = bracket reset), 3 (third place),
//                 RR (round robin), G1..G8 (groups of a groups + knock-out tournament), S (Swiss system)
//   round, slot   position in the draw
//   p1_id, p2_id  player ids, null while unknown (or a bye)
//   p1_from, p2_from, p1_kind, p2_kind   match whose winner (W) / loser (L) feeds this slot; A / B = the first / second player of
//                 that match (the bracket reset has the same two players as the grand final)
//   p1_ref, p2_ref   "G2:1" = the first of group 2 (knock-out stage of groups + knock-out), filled when the group is finished;
//                 "S" = to be paired when the round before is finished (Swiss system)
//   status        pending (a player is missing) | ready | running | finished | bye
//   winner_id, p1_legs, p2_legs, p1_sets, p2_sets
//
// Formats: single elimination ("single_elim"), round robin ("round_robin"), double elimination ("double_elim"),
// groups + knock-out ("groups_ko"), Swiss system ("swiss").

const TOURNAMENT_MAX_KNOCKOUT = 32;
const TOURNAMENT_MIN_DOUBLE_ELIM = 4;
const TOURNAMENT_MIN_ROUND_ROBIN = 3;
const TOURNAMENT_MAX_ROUND_ROBIN = 12;
const TOURNAMENT_MIN_GROUP_SIZE = 3;
const TOURNAMENT_MAX_GROUP_SIZE = 5;
const TOURNAMENT_MAX_GROUPS = 8;

require_once __DIR__ . '/tournament_swiss.php';

function tournamentIsPowerOfTwo(int $n): bool
{
    return $n > 0 && ($n & ($n - 1)) === 0;
}

function tournamentNextPowerOfTwo(int $n): int
{
    $size = 2;
    while ($size < $n) {
        $size *= 2;
    }
    return $size;
}

// Seeds in the order of the first round slots: [1, 8, 4, 5, 2, 7, 3, 6] for 8 -> 1 v 8, 4 v 5, 2 v 7, 3 v 6.
// The best seeds meet as late as possible.
function tournamentSeedOrder(int $size): array
{
    $order = [1];
    while (count($order) < $size) {
        $n = count($order) * 2;
        $next = [];
        foreach ($order as $seed) {
            $next[] = $seed;
            $next[] = $n + 1 - $seed;
        }
        $order = $next;
    }
    return $order;
}

function tournamentRoundName(int $round, int $rounds): string
{
    $fromEnd = $rounds - $round;
    if ($fromEnd === 0) {
        return 'Final';
    }
    if ($fromEnd === 1) {
        return 'Semi finals';
    }
    if ($fromEnd === 2) {
        return 'Quarter finals';
    }
    return 'Round of ' . (2 ** ($rounds - $round + 1));
}

function tournamentNewMatch(int $id, string $stage, int $round, int $slot): array
{
    return [
        'id' => $id, 'stage' => $stage, 'round' => $round, 'slot' => $slot,
        'p1_id' => null, 'p2_id' => null,
        'p1_from' => null, 'p2_from' => null, 'p1_kind' => null, 'p2_kind' => null, 'p1_ref' => null, 'p2_ref' => null,
        'status' => 'pending', 'winner_id' => null,
        'p1_legs' => null, 'p2_legs' => null, 'p1_sets' => null, 'p2_sets' => null,
    ];
}

/**
 * Single elimination.
 * @param int[] $playerIds players in seed order (index 0 = seed 1)
 */
function tournamentSingleElimination(array $playerIds, bool $thirdPlace = false): array
{
    $n = count($playerIds);
    if ($n < 2 || $n > TOURNAMENT_MAX_KNOCKOUT) {
        throw new InvalidArgumentException('Single elimination needs 2 to ' . TOURNAMENT_MAX_KNOCKOUT . ' players');
    }
    $size = tournamentNextPowerOfTwo($n);
    $rounds = (int) log($size, 2);
    $seedOrder = tournamentSeedOrder($size);

    $matches = [];
    $byRound = [];
    $id = 0;
    for ($round = 1; $round <= $rounds; $round++) {
        $count = $size / (2 ** $round);
        for ($slot = 1; $slot <= $count; $slot++) {
            $m = tournamentNewMatch(++$id, 'W', $round, $slot);
            if ($round === 1) {
                $a = $seedOrder[($slot - 1) * 2];
                $b = $seedOrder[($slot - 1) * 2 + 1];
                $m['p1_id'] = $a <= $n ? $playerIds[$a - 1] : null;
                $m['p2_id'] = $b <= $n ? $playerIds[$b - 1] : null;
            } else {
                $left = $byRound[$round - 1][$slot * 2 - 1];
                $right = $byRound[$round - 1][$slot * 2];
                $m['p1_from'] = $left;
                $m['p2_from'] = $right;
                $m['p1_kind'] = $m['p2_kind'] = 'W';
            }
            $byRound[$round][$slot] = $m['id'];
            $matches[] = $m;
        }
    }

    if ($thirdPlace && $n >= 4) {
        $m = tournamentNewMatch(++$id, '3', $rounds, 1);
        $m['p1_from'] = $byRound[$rounds - 1][1];
        $m['p2_from'] = $byRound[$rounds - 1][2];
        $m['p1_kind'] = $m['p2_kind'] = 'L';
        $matches[] = $m;
    }
    return tournamentNormalize($matches);
}

/**
 * Round robin (circle method): everybody plays everybody once (twice with $doubleRound), nobody plays twice in a round.
 * @param int[] $playerIds
 */
function tournamentRoundRobin(array $playerIds, bool $doubleRound = false): array
{
    $n = count($playerIds);
    if ($n < TOURNAMENT_MIN_ROUND_ROBIN || $n > TOURNAMENT_MAX_ROUND_ROBIN) {
        throw new InvalidArgumentException('Round robin needs ' . TOURNAMENT_MIN_ROUND_ROBIN . ' to ' . TOURNAMENT_MAX_ROUND_ROBIN . ' players');
    }
    $list = array_values($playerIds);
    if ($n % 2 === 1) {
        $list[] = null; // a free round for one player
    }
    $size = count($list);
    $rounds = $size - 1;

    $matches = [];
    $id = 0;
    for ($pass = 0; $pass < ($doubleRound ? 2 : 1); $pass++) {
        $rotation = $list;
        for ($r = 0; $r < $rounds; $r++) {
            $slot = 0;
            for ($i = 0; $i < $size / 2; $i++) {
                $a = $rotation[$i];
                $b = $rotation[$size - 1 - $i];
                if ($a === null || $b === null) {
                    continue;
                }
                // alternate the side of the player that stays in place, and swap everything in the second pass
                if (($i === 0 && $r % 2 === 1) xor $pass === 1) {
                    [$a, $b] = [$b, $a];
                }
                $m = tournamentNewMatch(++$id, 'RR', $pass * $rounds + $r + 1, ++$slot);
                $m['p1_id'] = $a;
                $m['p2_id'] = $b;
                $matches[] = $m;
            }
            // keep the first one in place, move the others one step
            $last = array_pop($rotation);
            array_splice($rotation, 1, 0, [$last]);
        }
    }
    return tournamentNormalize($matches);
}

// What a slot gets from the match that feeds it: ['known', player id] | ['dead'] (nobody will ever come) | ['wait']
function tournamentFeed(array $source, ?string $kind): array
{
    if (!in_array($source['status'], ['finished', 'bye'], true)) {
        return ['wait'];
    }
    if ($kind === 'A' || $kind === 'B') {
        $id = $source[$kind === 'A' ? 'p1_id' : 'p2_id'];
        return $id === null ? ['dead'] : ['known', $id];
    }
    if ($source['winner_id'] === null) {
        return ['dead']; // a match without players
    }
    if ($kind === 'W') {
        return ['known', $source['winner_id']];
    }
    $loser = $source['winner_id'] === $source['p1_id'] ? $source['p2_id'] : $source['p1_id'];
    return $loser === null ? ['dead'] : ['known', $loser]; // the loser of a bye does not exist
}

/**
 * Byes, feeding of winners/losers into the next matches and the statuses. Safe to call again after every change; it repeats
 * until nothing changes, so the order of the matches does not matter (a bye can empty a whole line of the losers bracket).
 * A slot is "known" (a player), "waiting" (a match or a group that is not finished) or "dead" (nobody will come).
 */
function tournamentNormalize(array $matches): array
{
    $index = [];
    foreach ($matches as $i => $m) {
        $index[$m['id']] = $i;
    }

    for ($pass = 0; $pass <= count($matches) + 1; $pass++) {
        $before = $matches;
        foreach ($matches as $i => $m) {
            $locked = in_array($m['status'], ['running', 'finished'], true);
            $state = [];
            foreach ([1, 2] as $side) {
                $id = $m["p{$side}_id"];
                $from = $m["p{$side}_from"];
                if ($from !== null) {
                    $feed = tournamentFeed($matches[$index[$from]], $m["p{$side}_kind"]);
                    if ($feed[0] === 'known' && (!$locked || $id === null)) {
                        $id = $feed[1];
                    }
                    $state[$side] = $id !== null ? 'known' : ($feed[0] === 'dead' ? 'dead' : 'wait');
                    if ($feed[0] === 'wait' && !$locked) {
                        $id = null;
                    }
                } elseif ($id !== null) {
                    $state[$side] = 'known';
                } else {
                    $state[$side] = $m["p{$side}_ref"] !== null ? 'wait' : 'dead';
                }
                $matches[$i]["p{$side}_id"] = $id;
            }
            if ($locked) {
                continue;
            }
            $known = array_keys(array_filter($state, fn($s) => $s === 'known'));
            $dead = array_keys(array_filter($state, fn($s) => $s === 'dead'));
            if (count($known) === 2) {
                $matches[$i]['status'] = 'ready';
                $matches[$i]['winner_id'] = null;
                // the bracket reset is only played when the player from the losers bracket won the grand final
                if ($m['stage'] === 'F' && $m['round'] === 2) {
                    $final = $matches[$index[$m['p1_from']]];
                    if ($final['status'] === 'finished' && $final['winner_id'] === $final['p1_id']) {
                        $matches[$i]['status'] = 'bye';
                        $matches[$i]['winner_id'] = $final['p1_id'];
                    }
                }
            } elseif (count($known) === 1 && count($dead) === 1) {
                $matches[$i]['status'] = 'bye';
                $matches[$i]['winner_id'] = $matches[$i]['p' . $known[0] . '_id'];
            } elseif (count($dead) === 2) {
                $matches[$i]['status'] = 'bye';
                $matches[$i]['winner_id'] = null;
            } else {
                $matches[$i]['status'] = 'pending';
                $matches[$i]['winner_id'] = null;
            }
        }
        if ($matches === $before) {
            break;
        }
    }
    return $matches;
}

// The first player of every group that is finished moves into the knock-out stage ("G2:1" = first of group 2)
function tournamentResolveGroups(array $matches, array $options = []): array
{
    $groups = [];
    foreach ($matches as $m) {
        if (preg_match('/^G\d+$/', $m['stage'])) {
            $groups[$m['stage']][] = $m;
        }
    }
    $seeds = $options['seeds'] ?? [];
    foreach ($groups as $stage => $list) {
        if (count(array_filter($list, fn($m) => $m['status'] !== 'finished')) > 0) {
            continue;
        }
        $ids = [];
        foreach ($list as $m) {
            $ids[$m['p1_id']] = true;
            $ids[$m['p2_id']] = true;
        }
        $ids = array_keys($ids);
        usort($ids, fn($a, $b) => ($seeds[$a] ?? $a) <=> ($seeds[$b] ?? $b));
        $standings = tournamentStandings($ids, $list, (int) ($options['points_win'] ?? 2), 0, $options['averages'] ?? [], $stage);
        foreach ($standings as $row) {
            $ref = $stage . ':' . $row['rank'];
            foreach ($matches as $i => $m) {
                foreach ([1, 2] as $side) {
                    if ($m["p{$side}_ref"] === $ref && $matches[$i]["p{$side}_id"] === null) {
                        $matches[$i]["p{$side}_id"] = $row['player_id'];
                    }
                }
            }
        }
    }
    return $matches;
}

// Normalize, move finished groups into the knock-out stage and pair finished Swiss rounds, until nothing changes
function tournamentSettle(array $matches, array $options = []): array
{
    for ($pass = 0; $pass < 4; $pass++) {
        $before = $matches;
        $matches = tournamentPairSwiss(tournamentResolveGroups(tournamentNormalize($matches), $options), $options);
        if ($matches === $before) {
            break;
        }
    }
    return tournamentNormalize($matches);
}
/**
 * Enter the result of a match and feed the winner (and the loser) forward.
 * @throws InvalidArgumentException when the result is not possible
 */
function tournamentApplyResult(array $matches, int $matchId, int $winnerId, ?int $p1Legs = null, ?int $p2Legs = null, ?int $p1Sets = null, ?int $p2Sets = null, array $options = []): array
{
    foreach ($matches as $i => $m) {
        if ($m['id'] !== $matchId) {
            continue;
        }
        if (!in_array($m['status'], ['ready', 'running'], true)) {
            throw new InvalidArgumentException('This match cannot get a result (status ' . $m['status'] . ')');
        }
        if ($winnerId !== $m['p1_id'] && $winnerId !== $m['p2_id']) {
            throw new InvalidArgumentException('The winner has to be one of the two players');
        }
        $matches[$i]['status'] = 'finished';
        $matches[$i]['winner_id'] = $winnerId;
        $matches[$i]['p1_legs'] = $p1Legs;
        $matches[$i]['p2_legs'] = $p2Legs;
        $matches[$i]['p1_sets'] = $p1Sets;
        $matches[$i]['p2_sets'] = $p2Sets;
        return tournamentSettle($matches, $options);
    }
    throw new InvalidArgumentException('Unknown match');
}

// Ids of the matches whose data differs between two versions of the same draw
function tournamentChangedMatches(array $before, array $after): array
{
    $old = [];
    foreach ($before as $m) {
        $old[$m['id']] = $m;
    }
    $changed = [];
    foreach ($after as $m) {
        if (($old[$m['id']] ?? null) != $m) {
            $changed[] = $m['id'];
        }
    }
    return $changed;
}

function tournamentIsFinished(array $matches): bool
{
    foreach ($matches as $m) {
        if (!in_array($m['status'], ['finished', 'bye'], true)) {
            return false;
        }
    }
    return count($matches) > 0;
}

/**
 * Round robin table. Order: points, leg difference, legs won, then head-to-head among the players that are still equal,
 * then average ($averages: player id => average), then seed.
 * @param int[] $playerIds in seed order
 */
function tournamentStandings(array $playerIds, array $matches, int $pointsWin = 2, int $pointsLoss = 0, array $averages = [], string $stage = 'RR'): array
{
    $rows = [];
    foreach ($playerIds as $seed => $id) {
        $rows[$id] = [
            'player_id' => $id, 'seed' => $seed + 1, 'played' => 0, 'wins' => 0, 'losses' => 0, 'points' => 0,
            'legs_for' => 0, 'legs_against' => 0, 'leg_diff' => 0, 'average' => (float) ($averages[$id] ?? 0), 'rank' => 0,
        ];
    }
    $finished = [];
    foreach ($matches as $m) {
        if ($m['stage'] !== $stage || $m['status'] !== 'finished' || $m['winner_id'] === null) {
            continue;
        }
        $finished[] = $m;
        $loser = $m['winner_id'] === $m['p1_id'] ? $m['p2_id'] : $m['p1_id'];
        foreach ([[$m['p1_id'], (int) $m['p1_legs'], (int) $m['p2_legs']], [$m['p2_id'], (int) $m['p2_legs'], (int) $m['p1_legs']]] as [$id, $for, $against]) {
            if (!isset($rows[$id])) {
                continue;
            }
            $rows[$id]['played']++;
            $rows[$id]['legs_for'] += $for;
            $rows[$id]['legs_against'] += $against;
        }
        $rows[$m['winner_id']]['wins']++;
        $rows[$m['winner_id']]['points'] += $pointsWin;
        if (isset($rows[$loser])) {
            $rows[$loser]['losses']++;
            $rows[$loser]['points'] += $pointsLoss;
        }
    }
    foreach ($rows as $id => $row) {
        $rows[$id]['leg_diff'] = $row['legs_for'] - $row['legs_against'];
    }

    $primary = fn(array $a, array $b) => [$b['points'], $b['leg_diff'], $b['legs_for']] <=> [$a['points'], $a['leg_diff'], $a['legs_for']];
    $list = array_values($rows);
    usort($list, fn($a, $b) => $primary($a, $b) ?: $a['seed'] <=> $b['seed']);

    // groups that are equal in points, leg difference and legs won are decided by their games against each other
    $result = [];
    for ($i = 0; $i < count($list);) {
        $j = $i + 1;
        while ($j < count($list) && $primary($list[$i], $list[$j]) === 0) {
            $j++;
        }
        $group = array_slice($list, $i, $j - $i);
        if (count($group) > 1) {
            $ids = array_column($group, 'player_id');
            $headToHead = array_fill_keys($ids, 0);
            foreach ($finished as $m) {
                if (in_array($m['p1_id'], $ids, true) && in_array($m['p2_id'], $ids, true)) {
                    $headToHead[$m['winner_id']]++;
                }
            }
            usort($group, function ($a, $b) use ($headToHead) {
                return $headToHead[$b['player_id']] <=> $headToHead[$a['player_id']]
                    ?: $b['average'] <=> $a['average']
                    ?: $a['seed'] <=> $b['seed'];
            });
        }
        foreach ($group as $row) {
            $result[] = $row;
        }
        $i = $j;
    }
    foreach ($result as $position => $row) {
        $result[$position]['rank'] = $position + 1;
    }
    return $result;
}

/**
 * Final placing of every player once the tournament is finished (player id => rank). Players that are out in the same
 * round share a rank (two semi final losers without a third place match are both 3rd).
 * $options (groups + knock-out): points_win, averages, seeds - for the players that did not reach the knock-out stage.
 */
function tournamentFinalRanks(string $format, array $playerIds, array $matches, array $standings = [], array $options = []): array
{
    if ($format === 'round_robin') {
        $ranks = [];
        foreach ($standings as $row) {
            $ranks[$row['player_id']] = $row['rank'];
        }
        return $ranks;
    }
    if ($format === 'double_elim') {
        return tournamentDoubleEliminationRanks($matches);
    }
    if ($format === 'swiss') {
        $ranks = [];
        foreach (tournamentSwissStandings($playerIds, $matches, (int) ($options['points_win'] ?? 2), $options['averages'] ?? [], $options['seeds'] ?? []) as $row) {
            $ranks[$row['player_id']] = $row['rank'];
        }
        return $ranks;
    }

    $rounds = 0;
    foreach ($matches as $m) {
        if ($m['stage'] === 'W') {
            $rounds = max($rounds, $m['round']);
        }
    }
    $ranks = [];
    foreach ($matches as $m) {
        if ($m['winner_id'] === null || !in_array($m['status'], ['finished', 'bye'], true)) {
            continue;
        }
        $loser = $m['winner_id'] === $m['p1_id'] ? $m['p2_id'] : $m['p1_id'];
        if ($m['stage'] === 'W' && $m['status'] === 'finished' && $loser !== null) {
            if ($m['round'] === $rounds) {
                $ranks[$m['winner_id']] = 1;
                $ranks[$loser] = 2;
            } else {
                $ranks[$loser] = (2 ** ($rounds - $m['round'])) + 1;
            }
        } elseif ($m['stage'] === '3' && $m['status'] === 'finished') {
            $ranks[$m['winner_id']] = 3;
            $ranks[$loser] = 4;
        }
    }
    if ($format === 'groups_ko') {
        $ranks = tournamentAddGroupLosers($ranks, $playerIds, $matches, $options);
    }
    return $ranks;
}

// Players that did not reach the knock-out stage follow the others, ordered by their place in the group
function tournamentAddGroupLosers(array $ranks, array $playerIds, array $matches, array $options): array
{
    $rows = [];
    foreach (tournamentGroupStandings($matches, $options) as $group) {
        foreach ($group['standings'] as $row) {
            if (!isset($ranks[$row['player_id']])) {
                $rows[] = $row;
            }
        }
    }
    $seed = fn(array $row) => ($options['seeds'] ?? [])[$row['player_id']] ?? $row['seed'];
    usort($rows, fn($a, $b) => [$a['rank'], -$a['points'], -$a['leg_diff'], -$a['legs_for'], -$a['average'], $seed($a)] <=> [$b['rank'], -$b['points'], -$b['leg_diff'], -$b['legs_for'], -$b['average'], $seed($b)]);
    $next = count($ranks) + 1;
    foreach ($rows as $row) {
        $ranks[$row['player_id']] = $next++;
    }
    return $ranks;
}

// Double elimination: the grand final decides 1 and 2, then the players are placed by the round of the losers bracket they left in
function tournamentDoubleEliminationRanks(array $matches): array
{
    $ranks = [];
    $final = null;
    foreach ($matches as $m) {
        if ($m['stage'] !== 'F') {
            continue;
        }
        // the reset match counts when it was played, otherwise the first grand final
        if ($m['round'] === 1 && $final === null) {
            $final = $m;
        } elseif ($m['round'] === 2 && $m['status'] === 'finished') {
            $final = $m;
        }
    }
    if ($final === null || $final['status'] !== 'finished' || $final['p1_id'] === null || $final['p2_id'] === null) {
        return $ranks;
    }
    $ranks[$final['winner_id']] = 1;
    $ranks[$final['winner_id'] === $final['p1_id'] ? $final['p2_id'] : $final['p1_id']] = 2;

    $byRound = [];
    foreach ($matches as $m) {
        if ($m['stage'] === 'L' && $m['status'] === 'finished' && $m['winner_id'] !== null) {
            $loser = $m['winner_id'] === $m['p1_id'] ? $m['p2_id'] : $m['p1_id'];
            if ($loser !== null) {
                $byRound[$m['round']][] = $loser;
            }
        }
    }
    krsort($byRound);
    $place = 3;
    foreach ($byRound as $losers) {
        foreach ($losers as $loser) {
            $ranks[$loser] = $place;
        }
        $place += count($losers);
    }
    return $ranks;
}
// ---------------------------------------------------------------- double elimination

/**
 * Double elimination: winners bracket (single elimination), losers bracket, grand final, optional bracket reset (the player from the
 * losers bracket has to win twice against the one that has not lost yet). Whoever loses twice is out.
 * Losers bracket: round 1 pairs the losers of winners round 1; every second round the winners of the previous losers round meet the
 * losers that drop out of the winners bracket (in reversed order, so the same players do not meet again at once), the rounds in
 * between pair the winners among each other.
 * @param int[] $playerIds players in seed order
 */
function tournamentDoubleElimination(array $playerIds, bool $reset = true): array
{
    $n = count($playerIds);
    if ($n < TOURNAMENT_MIN_DOUBLE_ELIM || $n > TOURNAMENT_MAX_KNOCKOUT) {
        throw new InvalidArgumentException('Double elimination needs ' . TOURNAMENT_MIN_DOUBLE_ELIM . ' to ' . TOURNAMENT_MAX_KNOCKOUT . ' players');
    }
    $matches = tournamentSingleElimination($playerIds, false);
    $size = tournamentNextPowerOfTwo($n);
    $rounds = (int) log($size, 2);
    $id = count($matches);
    $winners = [];
    foreach ($matches as $m) {
        $winners[$m['round']][$m['slot']] = $m['id'];
    }

    $losers = [];
    $add = function (int $round, int $slot, int $p1, string $k1, int $p2, string $k2) use (&$matches, &$losers, &$id) {
        $m = tournamentNewMatch(++$id, 'L', $round, $slot);
        $m['p1_from'] = $p1;
        $m['p1_kind'] = $k1;
        $m['p2_from'] = $p2;
        $m['p2_kind'] = $k2;
        $matches[] = $m;
        $losers[$round][$slot] = $m['id'];
    };
    for ($j = 1; $j <= $size / 4; $j++) {
        $add(1, $j, $winners[1][2 * $j - 1], 'L', $winners[1][2 * $j], 'L');
    }
    for ($k = 1; $k <= $rounds - 1; $k++) {
        $count = $size / (2 ** ($k + 1));
        for ($j = 1; $j <= $count; $j++) {
            $add(2 * $k, $j, $losers[2 * $k - 1][$j], 'W', $winners[$k + 1][$count - $j + 1], 'L');
        }
        if ($k <= $rounds - 2) {
            for ($j = 1; $j <= $count / 2; $j++) {
                $add(2 * $k + 1, $j, $losers[2 * $k][2 * $j - 1], 'W', $losers[2 * $k][2 * $j], 'W');
            }
        }
    }

    $final = tournamentNewMatch(++$id, 'F', 1, 1);
    $final['p1_from'] = $winners[$rounds][1];
    $final['p2_from'] = $losers[2 * ($rounds - 1)][1];
    $final['p1_kind'] = $final['p2_kind'] = 'W';
    $matches[] = $final;
    if ($reset) {
        $again = tournamentNewMatch(++$id, 'F', 2, 1);
        $again['p1_from'] = $again['p2_from'] = $final['id'];
        $again['p1_kind'] = 'A';
        $again['p2_kind'] = 'B';
        $matches[] = $again;
    }
    return tournamentNormalize($matches);
}

// ---------------------------------------------------------------- groups + knock-out

// Group of every player (index 0..groups-1): the best seeds go to different groups, "snake" order (A B C C B A A B C ...)
function tournamentGroupAssignment(array $playerIds, int $groups): array
{
    $members = array_fill(0, $groups, []);
    foreach (array_values($playerIds) as $i => $id) {
        $pos = $i % $groups;
        $members[intdiv($i, $groups) % 2 === 0 ? $pos : $groups - 1 - $pos][] = $id;
    }
    return $members;
}

function tournamentGroupName(string $stage): string
{
    return 'Group ' . chr(64 + (int) substr($stage, 1));
}

/** Is this combination possible? Returns an error text or null. */
function tournamentGroupsProblem(int $players, int $groups, int $advance): ?string
{
    if ($groups < 2 || $groups > TOURNAMENT_MAX_GROUPS) {
        return 'Groups: 2 to ' . TOURNAMENT_MAX_GROUPS;
    }
    if ($players < $groups * TOURNAMENT_MIN_GROUP_SIZE || $players > $groups * TOURNAMENT_MAX_GROUP_SIZE) {
        return "$players players do not fit into $groups groups of " . TOURNAMENT_MIN_GROUP_SIZE . ' to ' . TOURNAMENT_MAX_GROUP_SIZE;
    }
    if (!in_array($advance, [1, 2], true)) {
        return 'Advancing from every group: 1 or 2';
    }
    return null;
}

/** A sensible number of groups: about four players each. */
function tournamentDefaultGroups(int $players): int
{
    return max(2, min(TOURNAMENT_MAX_GROUPS, (int) round($players / 4)));
}

/**
 * Groups + knock-out: round robin in every group, then a knock-out round with the best players of the groups. The knock-out stage is
 * drawn at once with placeholders ("G1:1" = first of group 1) and filled when a group is finished.
 * @param int[] $playerIds players in seed order
 */
function tournamentGroupsKnockout(array $playerIds, int $groups, int $advance, bool $thirdPlace = false): array
{
    $n = count($playerIds);
    $problem = tournamentGroupsProblem($n, $groups, $advance);
    if ($problem !== null) {
        throw new InvalidArgumentException($problem);
    }
    $matches = [];
    $id = 0;
    foreach (tournamentGroupAssignment($playerIds, $groups) as $g => $members) {
        foreach (tournamentRoundRobin($members, false) as $m) {
            $m['id'] = ++$id;
            $m['stage'] = 'G' . ($g + 1);
            $matches[] = $m;
        }
    }

    // seeds of the knock-out stage: all first places, then all second places (in the order that avoids a repeat of a group game)
    $firsts = [];
    $seconds = [];
    for ($g = 1; $g <= $groups; $g++) {
        $firsts[] = "G$g:1";
        $seconds[] = "G$g:2";
    }
    $knockout = $groups * $advance;
    $size = tournamentNextPowerOfTwo(max($knockout, 2));
    $rounds = (int) log($size, 2);
    $seedOrder = tournamentSeedOrder($size);
    $clashes = function (array $refs) use ($seedOrder, $knockout): int {
        $count = 0;
        for ($slot = 0; $slot < count($seedOrder) / 2; $slot++) {
            $a = $seedOrder[$slot * 2];
            $b = $seedOrder[$slot * 2 + 1];
            if ($a <= $knockout && $b <= $knockout && strtok($refs[$a - 1], ':') === strtok($refs[$b - 1], ':')) {
                $count++;
            }
        }
        return $count;
    };
    $refs = array_merge($firsts, $advance === 2 ? $seconds : []);
    if ($advance === 2) {
        $reversed = array_merge($firsts, array_reverse($seconds));
        if ($clashes($reversed) < $clashes($refs)) {
            $refs = $reversed;
        }
    }

    $byRound = [];
    for ($round = 1; $round <= $rounds; $round++) {
        $count = $size / (2 ** $round);
        for ($slot = 1; $slot <= $count; $slot++) {
            $m = tournamentNewMatch(++$id, 'W', $round, $slot);
            if ($round === 1) {
                $a = $seedOrder[($slot - 1) * 2];
                $b = $seedOrder[($slot - 1) * 2 + 1];
                $m['p1_ref'] = $a <= $knockout ? $refs[$a - 1] : null;
                $m['p2_ref'] = $b <= $knockout ? $refs[$b - 1] : null;
            } else {
                $m['p1_from'] = $byRound[$round - 1][$slot * 2 - 1];
                $m['p2_from'] = $byRound[$round - 1][$slot * 2];
                $m['p1_kind'] = $m['p2_kind'] = 'W';
            }
            $byRound[$round][$slot] = $m['id'];
            $matches[] = $m;
        }
    }
    if ($thirdPlace && $knockout >= 4) {
        $m = tournamentNewMatch(++$id, '3', $rounds, 1);
        $m['p1_from'] = $byRound[$rounds - 1][1];
        $m['p2_from'] = $byRound[$rounds - 1][2];
        $m['p1_kind'] = $m['p2_kind'] = 'L';
        $matches[] = $m;
    }
    return tournamentNormalize($matches);
}

/**
 * The tables of the groups: [stage => {stage, name, player_ids, standings}]. A group only counts when it has matches.
 * $options: points_win, averages (player id => average), seeds (player id => seed)
 */
function tournamentGroupStandings(array $matches, array $options = []): array
{
    $groups = [];
    foreach ($matches as $m) {
        if (preg_match('/^G\d+$/', $m['stage'])) {
            $groups[$m['stage']][] = $m;
        }
    }
    ksort($groups, SORT_NATURAL);
    $seeds = $options['seeds'] ?? [];
    $result = [];
    foreach ($groups as $stage => $list) {
        $ids = [];
        foreach ($list as $m) {
            $ids[$m['p1_id']] = true;
            $ids[$m['p2_id']] = true;
        }
        $ids = array_keys($ids);
        usort($ids, fn($a, $b) => ($seeds[$a] ?? $a) <=> ($seeds[$b] ?? $b));
        $result[$stage] = [
            'stage' => $stage, 'name' => tournamentGroupName($stage), 'player_ids' => $ids,
            'standings' => tournamentStandings($ids, $list, (int) ($options['points_win'] ?? 2), 0, $options['averages'] ?? [], $stage),
        ];
    }
    return $result;
}

// ---------------------------------------------------------------- rounds

// Rounds of a draw for display: [{round, name, stage}] (the third place match belongs to the last round of the knock-out stage)
function tournamentRounds(string $format, array $matches): array
{
    $rounds = [];
    $total = ['W' => 0, 'L' => 0];
    foreach ($matches as $m) {
        if (isset($total[$m['stage']])) {
            $total[$m['stage']] = max($total[$m['stage']], $m['round']);
        }
    }
    if ($format === 'round_robin') {
        foreach ($matches as $m) {
            $rounds[$m['round']] = ['round' => $m['round'], 'name' => 'Round ' . $m['round'], 'stage' => 'RR'];
        }
        ksort($rounds);
        return array_values($rounds);
    }
    if ($format === 'swiss') {
        foreach ($matches as $m) {
            $rounds[$m['round']] = ['round' => $m['round'], 'name' => 'Round ' . $m['round'], 'stage' => 'S'];
        }
        ksort($rounds);
        return array_values($rounds);
    }
    if ($format === 'groups_ko') {
        $names = [];
        foreach ($matches as $m) {
            if (preg_match('/^G\d+$/', $m['stage'])) {
                $names[$m['stage']][$m['round']] = ['round' => $m['round'], 'name' => tournamentGroupName($m['stage']) . ' · Round ' . $m['round'], 'stage' => $m['stage']];
            }
        }
        ksort($names, SORT_NATURAL);
        foreach ($names as $list) {
            ksort($list);
            foreach ($list as $r) {
                $rounds[] = $r;
            }
        }
    }
    for ($r = 1; $r <= $total['W']; $r++) {
        $name = tournamentRoundName($r, $total['W']);
        if ($format === 'double_elim' && $r === $total['W']) {
            $name = 'Winners final';
        } elseif ($format === 'double_elim') {
            $name = 'Winners · ' . $name;
        }
        $rounds[] = ['round' => $r, 'name' => $name, 'stage' => 'W'];
    }
    for ($r = 1; $r <= $total['L']; $r++) {
        $rounds[] = ['round' => $r, 'name' => $r === $total['L'] ? 'Losers final' : 'Losers round ' . $r, 'stage' => 'L'];
    }
    foreach ($matches as $m) {
        if ($m['stage'] === 'F') {
            $rounds[] = ['round' => $m['round'], 'name' => $m['round'] === 1 ? 'Grand final' : 'Grand final (reset)', 'stage' => 'F'];
        }
    }
    return $rounds;
}

// The name of the round of one match: "Semi finals", "Group B · Round 2", "Third place" ...
function tournamentMatchRoundName(array $rounds, array $match): string
{
    if ($match['stage'] === '3') {
        return 'Third place';
    }
    foreach ($rounds as $r) {
        if ($r['stage'] === $match['stage'] && $r['round'] === $match['round']) {
            return $r['name'];
        }
    }
    return 'Round ' . $match['round'];
}

// The blocks of match settings the setup offers: [{key, name}]. Single elimination keeps the round number as key.
function tournamentSettingRounds(string $format, array $matches): array
{
    $result = [];
    $groupBlock = false;
    foreach (tournamentRounds($format, $matches) as $r) {
        if ($format === 'single_elim') {
            $result[] = ['key' => (string) $r['round'], 'name' => $r['name']];
        } elseif ($format === 'swiss') {
            $result[] = ['key' => 'S' . $r['round'], 'name' => $r['name']];
        } elseif ($format === 'double_elim') {
            if ($r['stage'] !== 'F' || $r['round'] === 1) {
                $result[] = ['key' => $r['stage'] . $r['round'], 'name' => $r['name']];
            }
        } elseif ($format === 'groups_ko') {
            if ($r['stage'] === 'W') {
                $result[] = ['key' => 'W' . $r['round'], 'name' => $r['name']];
            } elseif (!$groupBlock) {
                $groupBlock = true;
                $result[] = ['key' => 'G', 'name' => 'Group stage'];
            }
        }
    }
    return $result;
}
// Key of the match settings of a match (see tournamentSettingRounds)
function tournamentSettingsKey(?string $format, array $match): string
{
    if ($format === 'double_elim') {
        return $match['stage'] === 'F' ? 'F1' : $match['stage'] . $match['round'];
    }
    if ($format === 'groups_ko') {
        return preg_match('/^G\d+$/', $match['stage']) ? 'G' : 'W' . $match['round'];
    }
    if ($format === 'swiss') {
        return 'S' . $match['round'];
    }
    return (string) $match['round'];
}