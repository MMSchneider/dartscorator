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

// Swiss system (part of the tournament engine, see tournament_engine.php).
//
// Everybody plays the same number of rounds. The first round pairs the upper half of the seeds with the lower half; every
// following round pairs players with the same (or the nearest) number of points, nobody plays the same opponent twice if it can be
// avoided. A round can only be paired when the round before is finished, so all matches of all rounds exist from the start:
// the matches of later rounds have no players yet (p1_ref / p2_ref "S" = still to be paired) and are filled by tournamentPairSwiss().
// With an odd number of players one player per round has a bye (counts as a win without legs); nobody gets a second one before
// everybody had one. Table: points, Buchholz (points of the opponents), leg difference, legs won, average, seed.

const TOURNAMENT_MIN_SWISS = 4;
const TOURNAMENT_MAX_SWISS = 32;
const TOURNAMENT_MAX_SWISS_ROUNDS = 9;

/** Rounds that make sense for the number of players (the last round is not needed to find a winner): ceil(log2(n)), at least 2 */
function tournamentDefaultSwissRounds(int $players): int
{
    return max(2, min(TOURNAMENT_MAX_SWISS_ROUNDS, $players - 1, (int) ceil(log(max($players, 2), 2))));
}

/** Is this number of rounds possible? Returns an error text or null. */
function tournamentSwissProblem(int $players, int $rounds): ?string
{
    if ($players < TOURNAMENT_MIN_SWISS || $players > TOURNAMENT_MAX_SWISS) {
        return 'Swiss needs ' . TOURNAMENT_MIN_SWISS . ' to ' . TOURNAMENT_MAX_SWISS . ' players';
    }
    $max = min(TOURNAMENT_MAX_SWISS_ROUNDS, $players - 1);
    if ($rounds < 2 || $rounds > $max) {
        return "Swiss rounds: 2 to $max for $players players";
    }
    return null;
}

/**
 * @param int[] $playerIds players in seed order
 */
function tournamentSwiss(array $playerIds, int $rounds): array
{
    $n = count($playerIds);
    $problem = tournamentSwissProblem($n, $rounds);
    if ($problem !== null) {
        throw new InvalidArgumentException($problem);
    }
    $pairs = intdiv($n, 2);
    $matches = [];
    $id = 0;
    for ($round = 1; $round <= $rounds; $round++) {
        for ($slot = 1; $slot <= $pairs; $slot++) {
            $m = tournamentNewMatch(++$id, 'S', $round, $slot);
            if ($round === 1) {
                $m['p1_id'] = $playerIds[$slot - 1];
                $m['p2_id'] = $playerIds[$slot - 1 + $pairs];
            } else {
                $m['p1_ref'] = $m['p2_ref'] = 'S';
            }
            $matches[] = $m;
        }
        if ($n % 2 === 1) {
            // the bye of the round: a match without an opponent
            $m = tournamentNewMatch(++$id, 'S', $round, $pairs + 1);
            if ($round === 1) {
                $m['p1_id'] = $playerIds[$n - 1];
            } else {
                $m['p1_ref'] = 'S';
            }
            $matches[] = $m;
        }
    }
    return tournamentNormalize($matches);
}

// A match that only has a bye: its opponent slot is empty for good
function tournamentIsByeSlot(array $m): bool
{
    return $m['stage'] === 'S' && $m['p2_id'] === null && $m['p2_ref'] === null && $m['p2_from'] === null;
}

/**
 * Table of the Swiss system. A bye counts as a played round and a win (without legs).
 * @param int[] $playerIds
 */
function tournamentSwissStandings(array $playerIds, array $matches, int $pointsWin = 2, array $averages = [], array $seeds = []): array
{
    $rows = [];
    foreach (array_values($playerIds) as $i => $id) {
        $rows[$id] = [
            'player_id' => $id, 'seed' => $seeds[$id] ?? $i + 1, 'played' => 0, 'wins' => 0, 'losses' => 0, 'points' => 0, 'byes' => 0,
            'legs_for' => 0, 'legs_against' => 0, 'leg_diff' => 0, 'buchholz' => 0, 'average' => (float) ($averages[$id] ?? 0), 'rank' => 0,
        ];
    }
    $opponents = [];
    foreach ($matches as $m) {
        if ($m['stage'] !== 'S' || $m['winner_id'] === null || !isset($rows[$m['winner_id']])) {
            continue;
        }
        if ($m['status'] === 'bye') {
            $rows[$m['winner_id']]['played']++;
            $rows[$m['winner_id']]['wins']++;
            $rows[$m['winner_id']]['byes']++;
            $rows[$m['winner_id']]['points'] += $pointsWin;
            continue;
        }
        if ($m['status'] !== 'finished' || $m['p1_id'] === null || $m['p2_id'] === null) {
            continue;
        }
        $loser = $m['winner_id'] === $m['p1_id'] ? $m['p2_id'] : $m['p1_id'];
        foreach ([[$m['p1_id'], (int) $m['p1_legs'], (int) $m['p2_legs'], $m['p2_id']], [$m['p2_id'], (int) $m['p2_legs'], (int) $m['p1_legs'], $m['p1_id']]] as [$id, $for, $against, $other]) {
            if (!isset($rows[$id])) {
                continue;
            }
            $rows[$id]['played']++;
            $rows[$id]['legs_for'] += $for;
            $rows[$id]['legs_against'] += $against;
            $opponents[$id][] = $other;
        }
        $rows[$m['winner_id']]['wins']++;
        $rows[$m['winner_id']]['points'] += $pointsWin;
        if (isset($rows[$loser])) {
            $rows[$loser]['losses']++;
        }
    }
    foreach ($rows as $id => $row) {
        $rows[$id]['leg_diff'] = $row['legs_for'] - $row['legs_against'];
        foreach ($opponents[$id] ?? [] as $other) {
            $rows[$id]['buchholz'] += $rows[$other]['points'] ?? 0;
        }
    }
    $list = array_values($rows);
    usort($list, fn($a, $b) => [$b['points'], $b['buchholz'], $b['leg_diff'], $b['legs_for'], $b['average'], $a['seed']]
        <=> [$a['points'], $a['buchholz'], $a['leg_diff'], $a['legs_for'], $a['average'], $b['seed']]);
    foreach ($list as $position => $row) {
        $list[$position]['rank'] = $position + 1;
    }
    return $list;
}

/**
 * Pairs the players of one round. $ranked = player ids, best first; $played = id => [opponent ids]; $hadBye = id => true.
 * Returns ['pairs' => [[a, b], ...] (the best pairs first), 'bye' => id|null]. Rematches are avoided as long as there is a way.
 */
function tournamentSwissPair(array $ranked, array $played, array $hadBye): array
{
    $met = [];
    foreach ($played as $a => $others) {
        foreach ($others as $b) {
            $met[$a][$b] = true;
        }
    }
    $steps = 0;
    $solve = function (array $list, bool $strict) use (&$solve, &$steps, $met): ?array {
        if (!$list) {
            return [];
        }
        if (++$steps > 40000) {
            return null;
        }
        $a = array_shift($list);
        foreach ($list as $i => $b) {
            if ($strict && isset($met[$a][$b])) {
                continue;
            }
            $rest = $list;
            unset($rest[$i]);
            $tail = $solve(array_values($rest), $strict);
            if ($tail !== null) {
                return array_merge([[$a, $b]], $tail);
            }
        }
        return null;
    };

    $candidates = [null];
    if (count($ranked) % 2 === 1) {
        // the bye goes to the lowest player that had none yet (everybody had one: the lowest)
        $candidates = array_reverse($ranked);
        usort($candidates, fn($a, $b) => isset($hadBye[$a]) <=> isset($hadBye[$b]));
    }
    foreach ([true, false] as $strict) {
        foreach ($candidates as $bye) {
            $steps = 0;
            $rest = array_values(array_filter($ranked, fn($id) => $id !== $bye));
            $pairs = $solve($rest, $strict);
            if ($pairs !== null) {
                return ['pairs' => $pairs, 'bye' => $bye];
            }
        }
    }
    throw new RuntimeException('The Swiss pairing failed');
}

/** Pairs every round whose predecessor is finished and that has no players yet. */
function tournamentPairSwiss(array $matches, array $options = []): array
{
    $rounds = [];
    foreach ($matches as $i => $m) {
        if ($m['stage'] === 'S') {
            $rounds[$m['round']][] = $i;
        }
    }
    ksort($rounds);
    foreach ($rounds as $round => $indexes) {
        if ($round < 2) {
            continue;
        }
        $unpaired = array_filter($indexes, fn($i) => $matches[$i]['p1_ref'] === 'S' && $matches[$i]['p1_id'] === null);
        if (!$unpaired) {
            continue;
        }
        $previous = $rounds[$round - 1];
        if (array_filter($previous, fn($i) => !in_array($matches[$i]['status'], ['finished', 'bye'], true))) {
            break; // the round before is not finished: the pairing has to wait
        }
        $ids = [];
        foreach ($rounds[1] as $i) {
            foreach (['p1_id', 'p2_id'] as $key) {
                if ($matches[$i][$key] !== null) {
                    $ids[] = $matches[$i][$key];
                }
            }
        }
        $before = [];
        $played = [];
        $hadBye = [];
        foreach ($rounds as $r => $list) {
            if ($r >= $round) {
                break;
            }
            foreach ($list as $i) {
                $m = $matches[$i];
                $before[] = $m;
                if ($m['status'] === 'bye' && $m['winner_id'] !== null) {
                    $hadBye[$m['winner_id']] = true;
                } elseif ($m['p1_id'] !== null && $m['p2_id'] !== null) {
                    $played[$m['p1_id']][] = $m['p2_id'];
                    $played[$m['p2_id']][] = $m['p1_id'];
                }
            }
        }
        $standings = tournamentSwissStandings($ids, $before, (int) ($options['points_win'] ?? 2), $options['averages'] ?? [], $options['seeds'] ?? []);
        $result = tournamentSwissPair(array_column($standings, 'player_id'), $played, $hadBye);

        usort($unpaired, fn($a, $b) => $matches[$a]['slot'] <=> $matches[$b]['slot']);
        $real = array_values(array_filter($unpaired, fn($i) => $matches[$i]['p2_ref'] === 'S'));
        foreach ($result['pairs'] as $k => [$a, $b]) {
            $matches[$real[$k]]['p1_id'] = $a;
            $matches[$real[$k]]['p2_id'] = $b;
        }
        foreach ($unpaired as $i) {
            if ($matches[$i]['p2_ref'] === null) {
                $matches[$i]['p1_id'] = $result['bye'];
            }
        }
    }
    return $matches;
}
