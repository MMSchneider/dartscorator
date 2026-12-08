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

// Player profiles for the Player Statistics page (playerStats.html): everything about one or more players, calculated
// from the stored games with the helpers of stats_lib.php. All numbers are for the rows that are passed in, so the
// caller decides the period.

require_once __DIR__ . '/stats_lib.php';

function statsMonthKeys(int $months): array
{
    $keys = [];
    $now = new DateTime('first day of this month');
    for ($i = $months - 1; $i >= 0; $i--) {
        $m = (clone $now)->modify("-$i months");
        $keys[$m->format('Y-m')] = ['key' => $m->format('Y-m'), 'label' => $m->format('M'), 'year' => $m->format('Y')];
    }
    return $keys;
}

// Profiles of the players in $focusIds (those that have games in $rows), in the order of $focusIds
function statsBuildProfiles(array $rows, array $focusIds): array
{
    $agg = statsAggregatePlayers($rows);
    $board = statsLeaderboard($agg);
    $rank = [];
    foreach ($board as $i => $p) {
        $rank[$p['id']] = $i + 1;
    }
    $groups = statsGroupByGame($rows);
    $pairs = statsHeadToHead($rows);
    $months = statsMonthKeys(12);

    $profiles = [];
    foreach ($focusIds as $id) {
        if (!isset($agg[$id])) {
            continue;
        }
        $a = $agg[$id];
        $series = [];
        $byType = [];
        $byMonth = [];
        foreach ($months as $key => $m) {
            $byMonth[$key] = $m + ['games' => 0, 'wins' => 0, 'points' => 0, 'darts' => 0];
        }
        $legsPlayed = 0;
        $seconds = 0;
        $records = [];
        $consider = function (string $key, float $value, array $row, array $game) use (&$records) {
            if (!isset($records[$key]) || $value > $records[$key]['value']) {
                $records[$key] = [
                    'value' => $value, 'ts' => $row['end_ts'], 'game_id' => $row['game_id'],
                    'opponents' => statsOpponents($game['rows'], $row['player_id']),
                ];
            }
        };

        foreach ($groups as $game) {
            $mine = null;
            foreach ($game['rows'] as $r) {
                if ($r['player_id'] === $id) {
                    $mine = $r;
                }
            }
            if ($mine === null) {
                continue;
            }
            $legsPlayed += $mine['legs_won'] + $mine['legs_lost'];
            $seconds += $mine['duration'];
            $type = $mine['game_type'];
            $byType[$type] = $byType[$type] ?? ['type' => $type, 'games' => 0, 'wins' => 0, 'points' => 0, 'darts' => 0];
            $byType[$type]['games']++;
            $byType[$type]['wins'] += $mine['won'] ? 1 : 0;
            $byType[$type]['points'] += $mine['points'];
            $byType[$type]['darts'] += $mine['darts'];
            $mKey = date('Y-m', $mine['end_ts']);
            if (isset($byMonth[$mKey])) {
                $byMonth[$mKey]['games']++;
                $byMonth[$mKey]['wins'] += $mine['won'] ? 1 : 0;
                $byMonth[$mKey]['points'] += $mine['points'];
                $byMonth[$mKey]['darts'] += $mine['darts'];
            }
            if ($mine['darts'] >= STATS_MIN_DARTS) {
                $series[] = [
                    'ts' => $mine['end_ts'], 'avg' => round($mine['average'], 2), 'won' => $mine['won'], 'game_id' => $mine['game_id'],
                    'type' => $type, 'opponents' => statsOpponents($game['rows'], $id),
                ];
                $consider('best_average', $mine['average'], $mine, $game);
            }
            if ($mine['highest'] > 0) {
                $consider('highest_round', $mine['highest'], $mine, $game);
            }
            if ($mine['n180'] > 0) {
                $consider('most_180s', $mine['n180'], $mine, $game);
            }
            if ($mine['co_opps'] >= 3) {
                $consider('best_checkout', $mine['co_hits'] / $mine['co_opps'] * 100, $mine, $game);
            }
        }

        foreach ($byType as &$t) {
            $t['win_rate'] = statsRatio($t['wins'], $t['games']) * 100;
            $t['average'] = statsRatio($t['points'], $t['darts']) * 3;
        }
        unset($t);
        usort($byType, function ($x, $y) { return $y['games'] <=> $x['games']; });
        foreach ($byMonth as &$m) {
            $m['average'] = statsRatio($m['points'], $m['darts']) * 3;
        }
        unset($m);

        $opponents = [];
        foreach ($agg as $oid => $o) {
            if ($oid === $id) {
                continue;
            }
            $h = statsHeadToHeadFor($pairs, $id, $oid);
            if ($h['games'] > 0) {
                // Win rate of the games decided between the two (in games with more players somebody else may win)
                $decided = $h['wins'] + $h['losses'];
                $opponents[] = ['id' => $oid, 'name' => $o['name'], 'games' => $h['games'], 'wins' => $h['wins'], 'losses' => $h['losses'],
                    'decided' => $decided, 'win_rate' => statsRatio($h['wins'], $decided) * 100];
            }
        }
        usort($opponents, function ($x, $y) { return $y['games'] <=> $x['games']; });

        $rounds = (int) floor($a['darts'] / 3);
        $recent = array_slice(array_column($a['series'], 'avg'), -5);
        $before = array_slice(array_column($a['series'], 'avg'), -10, 5);
        $profile = [
            'id' => $id, 'name' => $a['name'], 'rank' => $rank[$id], 'players_total' => count($agg),
            'games' => $a['games'], 'wins' => $a['wins'], 'losses' => $a['losses'], 'win_rate' => $a['win_rate'],
            'darts' => $a['darts'], 'points' => $a['points'], 'average' => $a['average'], 'best_avg' => $a['best_avg'],
            'recent_avg' => $a['recent_avg'], 'trend' => count($a['series']) >= 10 && $recent && $before ? array_sum($recent) / count($recent) - array_sum($before) / count($before) : null,
            'highest' => $a['highest'], 'n180' => $a['n180'], 'n140' => $a['n140'], 'n100' => $a['n100'], 'n60' => $a['n60'],
            'rate60' => $a['rate60'], 'rate100' => $a['rate100'],
            'co_opps' => $a['co_opps'], 'co_hits' => $a['co_hits'], 'co_rate' => $a['co_rate'],
            'legs_won' => $a['legs_won'], 'legs_lost' => $a['legs_lost'], 'legs_played' => $legsPlayed,
            'sets_won' => $a['sets_won'], 'sets_lost' => $a['sets_lost'],
            'darts_per_leg' => $legsPlayed > 0 ? $a['darts'] / $legsPlayed : null,
            'seconds' => $seconds, 'first_ts' => $a['first_ts'], 'last_ts' => $a['last_ts'],
            'form' => array_slice($a['results'], -10), 'streak' => $a['streak'], 'best_streak' => $a['best_streak'],
            'series' => array_slice($series, -60),
            'by_type' => array_values($byType), 'by_month' => array_values($byMonth), 'opponents' => $opponents,
            'distribution' => [
                'rounds' => $rounds, 'r180' => $a['n180'], 'r100' => max(0, $a['n100'] - $a['n180']),
                'r60' => max(0, $a['n60'] - $a['n100']), 'rest' => max(0, $rounds - $a['n60']),
            ],
            'records' => $records,
        ];
        $profile['insights'] = statsProfileInsights($profile);
        $profiles[] = $profile;
    }
    return $profiles;
}

function statsProfileInsights(array $p): array
{
    $out = [];
    $add = function (string $icon, string $text) use (&$out) {
        $out[] = ['icon' => $icon, 'text' => $text];
    };

    if ($p['trend'] !== null && abs($p['trend']) >= 1) {
        $add($p['trend'] > 0 ? 'up' : 'down', sprintf('Averaging %.1f over the last 5 games, %.1f %s the five games before.',
            $p['recent_avg'], abs($p['trend']), $p['trend'] > 0 ? 'better than' : 'below'));
    } elseif ($p['recent_avg'] !== null && $p['games'] >= 6 && abs($p['recent_avg'] - $p['average']) >= 1.5) {
        $diff = $p['recent_avg'] - $p['average'];
        $add($diff > 0 ? 'up' : 'down', sprintf('The last 5 games average %.1f, %.1f %s the overall average of %.1f.', $p['recent_avg'], abs($diff), $diff > 0 ? 'above' : 'below', $p['average']));
    }
    if ($p['streak']['type'] === 'W' && $p['streak']['length'] >= 2) {
        $add('fire', sprintf('On a winning streak of %d games (best ever: %d).', $p['streak']['length'], $p['best_streak']));
    } elseif ($p['best_streak'] >= 3) {
        $add('fire', sprintf('Longest winning streak: %d games in a row.', $p['best_streak']));
    }

    $eligible = array_values(array_filter($p['opponents'], function ($o) { return $o['decided'] >= 3; }));
    if (count($eligible) >= 2) {
        usort($eligible, function ($x, $y) { return $y['win_rate'] <=> $x['win_rate']; });
        $best = $eligible[0];
        $worst = $eligible[count($eligible) - 1];
        $add('versus', sprintf('Best record against %s: %d-%d (%.0f%%).', $best['name'], $best['wins'], $best['losses'], $best['win_rate']));
        if ($worst['id'] !== $best['id']) {
            $add('versus', sprintf('Toughest opponent: %s, %d-%d (%.0f%%).', $worst['name'], $worst['wins'], $worst['losses'], $worst['win_rate']));
        }
    }

    $types = array_values(array_filter($p['by_type'], function ($t) { return $t['games'] >= 3; }));
    if (count($types) >= 2) {
        usort($types, function ($x, $y) { return $y['win_rate'] <=> $x['win_rate']; });
        $add('target', sprintf('Strongest game: %s with %.0f%% wins and an average of %.1f.', $types[0]['type'], $types[0]['win_rate'], $types[0]['average']));
    }

    $bestMonth = null;
    foreach ($p['by_month'] as $m) {
        if ($m['games'] >= 3 && ($bestMonth === null || $m['average'] > $bestMonth['average'])) {
            $bestMonth = $m;
        }
    }
    if ($bestMonth) {
        $add('star', sprintf('Best month: %s %s with an average of %.1f over %d games.', $bestMonth['label'], $bestMonth['year'], $bestMonth['average'], $bestMonth['games']));
    }

    if ($p['distribution']['rounds'] >= STATS_MIN_DARTS) {
        $add('bullseye', sprintf('Scores 60 or more in %.0f%% of the rounds and 100 or more in %.0f%%.', $p['rate60'], $p['rate100']));
    }
    if ($p['n180'] > 0) {
        $add('bullseye', sprintf('%d x 180 so far, one in every %.1f games.', $p['n180'], $p['games'] / $p['n180']));
    }
    if ($p['co_opps'] >= 10) {
        $add('flag', sprintf('Finishes %.0f%% of the checkout chances (%d of %d).', $p['co_rate'], $p['co_hits'], $p['co_opps']));
    }
    if ($p['darts_per_leg'] !== null && $p['legs_played'] >= 5) {
        $add('clock', sprintf('Needs %.1f darts per leg on average.', $p['darts_per_leg']));
    }
    return $out;
}

// Whole games that involve one of the players, newest first, for the "recent games" list
function statsRecentGamesFor(array $rows, array $focusIds, int $limit = 20): array
{
    $list = [];
    foreach (array_reverse(statsGroupByGame($rows), true) as $game) {
        $ids = array_column($game['rows'], 'player_id');
        if (!array_intersect($ids, $focusIds)) {
            continue;
        }
        $g = $game['game'];
        $players = [];
        foreach ($game['rows'] as $r) {
            $players[] = [
                'id' => $r['player_id'], 'name' => $r['name'], 'won' => $r['won'], 'average' => round($r['average'], 1),
                'highest' => $r['highest'], 'score' => $g['num_sets'] > 1 ? $r['sets_won'] : $r['legs_won'],
            ];
        }
        $list[] = ['id' => $g['game_id'], 'type' => $g['game_type'], 'end_ts' => $g['end_ts'], 'duration' => $g['duration'], 'players' => $players];
        if (count($list) >= $limit) {
            break;
        }
    }
    return $list;
}
