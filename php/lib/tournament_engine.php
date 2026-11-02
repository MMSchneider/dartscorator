<?php
// Tournament engine: pure functions, no database and no HTTP, so everything can be tested on its own.
//
// A match is an array:
//   id            number that identifies the match (temporary 1..n when generated, the database id later)
//   stage         W (knock-out), 3 (third place), RR (round robin)
//   round, slot   position in the draw
//   p1_id, p2_id  player ids, null while unknown (or a bye)
//   p1_from, p2_from, p1_kind, p2_kind   match whose winner (W) / loser (L) feeds this slot
//   status        pending (a player is missing) | ready | running | finished | bye
//   winner_id, p1_legs, p2_legs, p1_sets, p2_sets
//
// Formats of the first release: single elimination ("single_elim") and round robin ("round_robin").

const TOURNAMENT_MAX_KNOCKOUT = 32;
const TOURNAMENT_MIN_ROUND_ROBIN = 3;
const TOURNAMENT_MAX_ROUND_ROBIN = 12;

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
        'p1_from' => null, 'p2_from' => null, 'p1_kind' => null, 'p2_kind' => null,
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

// Byes, feeding of winners/losers into the next matches and the statuses. Safe to call again after every change.
function tournamentNormalize(array $matches): array
{
    $index = [];
    foreach ($matches as $i => $m) {
        $index[$m['id']] = $i;
    }

    // Round 1 of a knock-out with a missing opponent: the other player advances (a bye)
    foreach ($matches as $i => $m) {
        if ($m['stage'] === 'W' && $m['p1_from'] === null && $m['status'] !== 'finished') {
            $players = array_values(array_filter([$m['p1_id'], $m['p2_id']], fn($p) => $p !== null));
            if (count($players) === 1) {
                $matches[$i]['status'] = 'bye';
                $matches[$i]['winner_id'] = $players[0];
            }
        }
    }

    // Matches are ordered by round, so one pass feeds everything
    foreach ($matches as $i => $m) {
        foreach ([1, 2] as $side) {
            $from = $m["p{$side}_from"];
            if ($from === null) {
                continue;
            }
            $source = $matches[$index[$from]];
            $player = null;
            if (in_array($source['status'], ['finished', 'bye'], true) && $source['winner_id'] !== null) {
                if ($m["p{$side}_kind"] === 'W') {
                    $player = $source['winner_id'];
                } else {
                    $player = $source['winner_id'] === $source['p1_id'] ? $source['p2_id'] : $source['p1_id'];
                }
            }
            if (!in_array($m['status'], ['running', 'finished'], true) || $matches[$i]["p{$side}_id"] === null) {
                $matches[$i]["p{$side}_id"] = $player;
            }
        }
        $m = $matches[$i];
        if (!in_array($m['status'], ['running', 'finished', 'bye'], true)) {
            $matches[$i]['status'] = ($m['p1_id'] !== null && $m['p2_id'] !== null) ? 'ready' : 'pending';
        }
    }
    return $matches;
}

/**
 * Enter the result of a match and feed the winner (and the loser) forward.
 * @throws InvalidArgumentException when the result is not possible
 */
function tournamentApplyResult(array $matches, int $matchId, int $winnerId, ?int $p1Legs = null, ?int $p2Legs = null, ?int $p1Sets = null, ?int $p2Sets = null): array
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
        return tournamentNormalize($matches);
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
function tournamentStandings(array $playerIds, array $matches, int $pointsWin = 2, int $pointsLoss = 0, array $averages = []): array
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
        if ($m['stage'] !== 'RR' || $m['status'] !== 'finished' || $m['winner_id'] === null) {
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
 */
function tournamentFinalRanks(string $format, array $playerIds, array $matches, array $standings = []): array
{
    if ($format === 'round_robin') {
        $ranks = [];
        foreach ($standings as $row) {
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
    return $ranks;
}

// Rounds of a draw for display: [{round, name, stage}]
function tournamentRounds(string $format, array $matches): array
{
    $rounds = [];
    if ($format === 'round_robin') {
        foreach ($matches as $m) {
            $rounds[$m['round']] = ['round' => $m['round'], 'name' => 'Round ' . $m['round'], 'stage' => 'RR'];
        }
        ksort($rounds);
        return array_values($rounds);
    }
    $total = 0;
    foreach ($matches as $m) {
        if ($m['stage'] === 'W') {
            $total = max($total, $m['round']);
        }
    }
    for ($r = 1; $r <= $total; $r++) {
        $rounds[] = ['round' => $r, 'name' => tournamentRoundName($r, $total), 'stage' => 'W'];
    }
    return $rounds;
}
