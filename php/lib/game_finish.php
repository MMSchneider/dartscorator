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

// Finishing a game: everything that has to happen when a game is over, in ONE database transaction.
//
//   - game_history            the game
//   - game_player_stats       the statistics of every player in this game
//   - players (allTime...)    all-time statistics, calculated from the stored values with row locks (never overwritten with
//                             numbers that a browser calculated from an old copy)
//   - player_averages         the average of every player (history chart)
//
// Calling it again for the same game id changes nothing (status "duplicate"), so a client may safely retry after a lost
// answer, a crash or a power loss. Used by php/finishGame.php (and later by the tournament matches).

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/cricket_stats.php';

// Connect Four Darts (js/connectFourGame.js): game_type is a varchar(10)
const GAME_TYPE_CONNECT_FOUR = 'connect4';
// Cricket (js/cricketGame.js): recorded like Connect Four, but no 3-dart average and no darts statistics
const GAME_TYPE_CRICKET = 'cricket';
const GAME_TYPE_AROUND_WORLD = 'around';

// Only games of X01 are darts scores: the all-time values, the averages and the statistics are about them
function gfCountsForAverages(string $gameType): bool
{
    return !in_array($gameType, [GAME_TYPE_CONNECT_FOUR, GAME_TYPE_CRICKET, GAME_TYPE_AROUND_WORLD], true);
}

class GameFinishException extends RuntimeException
{
}

// Whole number from a client value (stats arrive as numbers or numeric strings)
function gfInt($value): int
{
    return is_numeric($value) ? (int) round((float) $value) : 0;
}

function gfFloat($value): float
{
    return is_numeric($value) ? (float) $value : 0.0;
}

// ISO string of the browser (UTC) -> local server time for the DATETIME columns
function gfDateTime($value, ?DateTimeInterface $fallback = null): string
{
    $fallback = $fallback ?? new DateTimeImmutable('now');
    try {
        $date = is_string($value) && trim($value) !== '' ? new DateTimeImmutable($value) : $fallback;
    } catch (Exception $e) {
        $date = $fallback;
    }
    return $date->setTimezone(new DateTimeZone(date_default_timezone_get()))->format('Y-m-d H:i:s');
}

// New all-time values of a player: stored values + this game ($current = playerStats of the game)
function gfAllTime(array $old, array $current): array
{
    $sum = fn(string $column, string $field) => gfInt($old[$column] ?? 0) + gfInt($current[$field] ?? 0);

    $opportunities = $sum('allTimeCheckoutOpportunities', 'currentCheckoutOpportunities');
    $successful = $sum('allTimeSuccessfulCheckouts', 'currentSuccessfulCheckouts');
    $previousGames = gfInt($old['allTimeGamesPlayed'] ?? 0);
    $games = $previousGames + max(1, gfInt($current['currentNumberOfGamesPlayed'] ?? 0));

    return [
        'allTimeTotalGamePoints' => $sum('allTimeTotalGamePoints', 'currentTotalGamePoints'),
        'allTimeHighestTotal' => max(gfInt($old['allTimeHighestTotal'] ?? 0), gfInt($current['currentHighestTotal'] ?? 0)),
        'allTimeCheckoutOpportunities' => $opportunities,
        'allTimeSuccessfulCheckouts' => $successful,
        'allTimeCheckoutQuote' => $opportunities > 0 ? round($successful / $opportunities * 100, 2) : 0.0,
        // weighted average over all games
        'allTimeAverage' => round((gfFloat($old['allTimeAverage'] ?? 0) * $previousGames + gfFloat($current['currentGameAverage'] ?? 0)) / $games, 2),
        'allTimeThrows' => $sum('allTimeThrows', 'currentGameThrows'),
        'allTimeLegsPlayed' => $sum('allTimeLegsPlayed', 'currentNumberOfLegsPlayed'),
        'allTimeSetsPlayed' => $sum('allTimeSetsPlayed', 'currentNumberOfSetsPlayed'),
        'allTimeGamesPlayed' => $games,
        'allTimeLegsLost' => $sum('allTimeLegsLost', 'currentNumberOfLegsLost'),
        'allTimeSetsLost' => $sum('allTimeSetsLost', 'currentNumberOfSetsLost'),
        'allTimeGamesLost' => $sum('allTimeGamesLost', 'currentNumberOfGamesLost'),
        'allTimeLegsWon' => $sum('allTimeLegsWon', 'currentNumberOfLegsWon'),
        'allTimeSetsWon' => $sum('allTimeSetsWon', 'currentNumberOfSetsWon'),
        'allTimeGamesWon' => $sum('allTimeGamesWon', 'currentNumberOfGamesWon'),
        'allTime180s' => $sum('allTime180s', 'currentNumberOf180s'),
        'allTime140s' => $sum('allTime140s', 'currentNumberOf140s'),
        'allTime100plus' => $sum('allTime100plus', 'currentNumberOf100plus'),
        'allTime60plus' => $sum('allTime60plus', 'currentNumberOf60plus'),
    ];
}

// Columns of game_player_stats from the playerStats of the game
function gfPlayerStatsRow(string $gameId, int $playerId, array $s): array
{
    return [
        'game_id' => $gameId,
        'player_id' => $playerId,
        'total_game_points' => gfInt($s['currentTotalGamePoints'] ?? 0),
        'highest_total' => gfInt($s['currentHighestTotal'] ?? 0),
        'checkout_opportunities' => gfInt($s['currentCheckoutOpportunities'] ?? 0),
        'checkout_quote' => gfFloat($s['currentCheckoutQuote'] ?? 0),
        'successful_checkouts' => gfInt($s['currentSuccessfulCheckouts'] ?? 0),
        'game_average' => gfFloat($s['currentGameAverage'] ?? 0),
        'game_throws' => gfInt($s['currentGameThrows'] ?? 0),
        'legs_played' => gfInt($s['currentNumberOfLegsPlayed'] ?? 0),
        'sets_played' => gfInt($s['currentNumberOfSetsPlayed'] ?? 0),
        'legs_lost' => gfInt($s['currentNumberOfLegsLost'] ?? 0),
        'sets_lost' => gfInt($s['currentNumberOfSetsLost'] ?? 0),
        'legs_won' => gfInt($s['currentNumberOfLegsWon'] ?? 0),
        'sets_won' => gfInt($s['currentNumberOfSetsWon'] ?? 0),
        'game_won' => gfInt($s['currentNumberOfGamesWon'] ?? 0),
        'game_lost' => gfInt($s['currentNumberOfGamesLost'] ?? 0),
        'num_180s' => gfInt($s['currentNumberOf180s'] ?? 0),
        'num_140s' => gfInt($s['currentNumberOf140s'] ?? 0),
        'num_100plus' => gfInt($s['currentNumberOf100plus'] ?? 0),
        'num_60plus' => gfInt($s['currentNumberOf60plus'] ?? 0),
    ];
}

function gfInsert(PDO $pdo, string $table, array $row): void
{
    $columns = implode(', ', array_keys($row));
    $marks = implode(', ', array_fill(0, count($row), '?'));
    $pdo->prepare("INSERT INTO $table ($columns) VALUES ($marks)")->execute(array_values($row));
}

/**
 * @param array $gameInfo gameId, gameType, gameFormat, checkinRule, checkoutRule, numSets, numLegs,
 *                        gameStartDateTime, gameEndDateTime, gameDuration, winnerId (+ optional tournamentId, tournamentMatchId)
 * @param array $players  [{id, name, playerStats: {current...}}]
 * @return array{status: string, players: int}  status "recorded" or "duplicate"
 */
function finishGameRecord(PDO $pdo, array $gameInfo, array $players): array
{
    foreach (['gameId', 'gameType', 'gameFormat', 'checkinRule', 'checkoutRule', 'numSets', 'numLegs', 'winnerId'] as $field) {
        if (!isset($gameInfo[$field]) || $gameInfo[$field] === '') {
            throw new GameFinishException("Missing game field: $field");
        }
    }
    $gameId = (string) $gameInfo['gameId'];
    if (strlen($gameId) > 50) {
        throw new GameFinishException('Game id is too long');
    }
    $winnerId = gfInt($gameInfo['winnerId']);

    $end = gfDateTime($gameInfo['gameEndDateTime'] ?? null);
    $start = gfDateTime($gameInfo['gameStartDateTime'] ?? null, new DateTimeImmutable($end));
    $duration = isset($gameInfo['gameDuration']) && is_numeric($gameInfo['gameDuration'])
        ? max(0, gfInt($gameInfo['gameDuration']))
        : max(0, strtotime($end) - strtotime($start));

    $recorded = 0;
    $countsForAverages = gfCountsForAverages((string) $gameInfo['gameType']);
    if ((string) $gameInfo['gameType'] === GAME_TYPE_CRICKET && !$pdo->inTransaction()) {
        cricketEnsureStatsTable($pdo);
    }
    // inside a transaction of the caller (tournament match) the caller decides about commit and rollback
    $owner = !$pdo->inTransaction();
    if ($owner) {
        $pdo->beginTransaction();
    }
    try {
        $existing = $pdo->prepare('SELECT 1 FROM game_history WHERE game_id = ? FOR UPDATE');
        $existing->execute([$gameId]);
        if ($existing->fetchColumn()) {
            if ($owner) {
                $pdo->rollBack();
            }
            return ['status' => 'duplicate', 'players' => 0];
        }

        $tournamentLink = [];
        if (!empty($gameInfo['tournamentId']) && !empty($gameInfo['tournamentMatchId'])) {
            $tournamentLink = [
                'tournament_id' => gfInt($gameInfo['tournamentId']),
                'tournament_match_id' => gfInt($gameInfo['tournamentMatchId']),
            ];
        }
        gfInsert($pdo, 'game_history', $tournamentLink + [
            'game_id' => $gameId,
            'game_type' => (string) $gameInfo['gameType'],
            'game_format' => (string) $gameInfo['gameFormat'],
            'checkin_rule' => (string) $gameInfo['checkinRule'],
            'checkout_rule' => (string) $gameInfo['checkoutRule'],
            'num_sets' => gfInt($gameInfo['numSets']),
            'num_legs' => gfInt($gameInfo['numLegs']),
            'game_start_datetime' => $start,
            'game_end_datetime' => $end,
            'game_duration' => $duration,
            'winner_id' => $winnerId > 0 ? $winnerId : null,
        ]);

        $lockPlayer = $pdo->prepare('SELECT * FROM players WHERE id = ? FOR UPDATE');
        foreach ($players as $player) {
            $playerId = isset($player['id']) && ctype_digit((string) $player['id']) ? (int) $player['id'] : 0;
            $stats = $player['playerStats'] ?? null;
            // Guests or players that are not stored (ids like "player1") have no statistics rows
            if ($playerId <= 0 || !is_array($stats)) {
                continue;
            }
            $lockPlayer->execute([$playerId]);
            $old = $lockPlayer->fetch();
            if (!$old) {
                continue;
            }

            gfInsert($pdo, 'game_player_stats', gfPlayerStatsRow($gameId, $playerId, $stats));
            if ((string) $gameInfo['gameType'] === GAME_TYPE_CRICKET) {
                gfInsert($pdo, 'cricket_player_stats', [
                    'game_id' => $gameId,
                    'player_id' => $playerId,
                    'marks' => max(0, gfInt($player['cricketMarks'] ?? 0)),
                    'target_hits' => json_encode(cricketTargetHits($player['cricketTargetHits'] ?? [])),
                ]);
            }
            // Connect Four is recorded, but it is no darts score: the all-time averages and the average history stay as they are
            if (!$countsForAverages) {
                $recorded++;
                continue;
            }

            $new = gfAllTime($old, $stats);
            $set = implode(', ', array_map(fn($column) => "$column = ?", array_keys($new)));
            $pdo->prepare("UPDATE players SET $set WHERE id = ?")->execute([...array_values($new), $playerId]);

            gfInsert($pdo, 'player_averages', [
                'player_id' => $playerId,
                'player_name' => (string) ($player['name'] ?? $old['name']),
                'game_id' => $gameId,
                'date_time' => $end,
                'game_average' => gfFloat($stats['currentGameAverage'] ?? 0),
            ]);
            $recorded++;
        }
        if ($owner) {
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($owner && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return ['status' => 'recorded', 'players' => $recorded];
}
