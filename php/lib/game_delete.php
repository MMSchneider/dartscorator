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

// Deleting games (Game History page): the opposite of php/lib/game_finish.php, in ONE database transaction.
//
//   - game_history / game_player_stats   the game and its statistics rows are removed
//   - player_averages                    the average rows of the game are removed
//   - players (allTime...)               the values of the game are taken out of the all-time statistics
//
// A game of a tournament cannot be removed alone (the bracket would no longer match the results): deleting it deletes the whole
// tournament with all its games.

require_once __DIR__ . '/game_finish.php';
require_once __DIR__ . '/tournament_repo.php';

// Columns of the all-time statistics and the column of game_player_stats that was added to each of them
const GAME_DELETE_SUMS = [
    'allTimeTotalGamePoints' => 'total_game_points',
    'allTimeCheckoutOpportunities' => 'checkout_opportunities',
    'allTimeSuccessfulCheckouts' => 'successful_checkouts',
    'allTimeThrows' => 'game_throws',
    'allTimeLegsPlayed' => 'legs_played',
    'allTimeSetsPlayed' => 'sets_played',
    'allTimeLegsLost' => 'legs_lost',
    'allTimeSetsLost' => 'sets_lost',
    'allTimeLegsWon' => 'legs_won',
    'allTimeSetsWon' => 'sets_won',
    'allTimeGamesLost' => 'game_lost',
    'allTimeGamesWon' => 'game_won',
    'allTime180s' => 'num_180s',
    'allTime140s' => 'num_140s',
    'allTime100plus' => 'num_100plus',
    'allTime60plus' => 'num_60plus',
];

// New all-time values of a player after the result $row of one game was taken out (the game rows are already deleted)
function gdAllTimeWithout(PDO $pdo, array $old, array $row): array
{
    $playerId = (int) $old['id'];
    $new = [];
    foreach (GAME_DELETE_SUMS as $column => $field) {
        $new[$column] = max(0, gfInt($old[$column] ?? 0) - gfInt($row[$field] ?? 0));
    }
    $previousGames = gfInt($old['allTimeGamesPlayed'] ?? 0);
    $games = max(0, $previousGames - 1);
    $new['allTimeGamesPlayed'] = $games;
    $new['allTimeCheckoutQuote'] = $new['allTimeCheckoutOpportunities'] > 0
        ? round($new['allTimeSuccessfulCheckouts'] / $new['allTimeCheckoutOpportunities'] * 100, 2)
        : 0.0;

    // the average is the weighted average of all games: exact from the remaining games, otherwise taken out of the stored value
    $average = $pdo->prepare('SELECT COUNT(*) AS games, AVG(game_average) AS average FROM player_averages WHERE player_id = ?');
    $average->execute([$playerId]);
    $left = $average->fetch();
    if ($games === 0) {
        $new['allTimeAverage'] = 0.0;
    } elseif ((int) $left['games'] === $games) {
        $new['allTimeAverage'] = round((float) $left['average'], 2);
    } else {
        $new['allTimeAverage'] = max(0.0, round((gfFloat($old['allTimeAverage'] ?? 0) * $previousGames - gfFloat($row['game_average'] ?? 0)) / $games, 2));
    }

    // the highest round only changes when it was the one of the deleted game
    $highest = gfInt($old['allTimeHighestTotal'] ?? 0);
    if (gfInt($row['highest_total'] ?? 0) >= $highest) {
        $remaining = $pdo->prepare(
            "SELECT COALESCE(MAX(s.highest_total), 0) FROM game_player_stats s
             JOIN game_history g ON g.game_id = s.game_id
             WHERE s.player_id = ? AND g.game_type NOT IN ('" . GAME_TYPE_CONNECT_FOUR . "', '" . GAME_TYPE_CRICKET . "', '" . GAME_TYPE_AROUND_WORLD . "')"
        );
        $remaining->execute([$playerId]);
        $highest = (int) $remaining->fetchColumn();
    }
    $new['allTimeHighestTotal'] = $highest;
    return $new;
}

/**
 * Deletes one game and takes it out of the statistics (inside a transaction of the caller).
 *
 * @return bool false when the game does not exist
 */
function gdDeleteGameRows(PDO $pdo, string $gameId): bool
{
    $lock = $pdo->prepare('SELECT game_type FROM game_history WHERE game_id = ? FOR UPDATE');
    $lock->execute([$gameId]);
    $type = $lock->fetchColumn();
    if ($type === false) {
        return false;
    }

    $rows = $pdo->prepare('SELECT * FROM game_player_stats WHERE game_id = ?');
    $rows->execute([$gameId]);
    $results = $rows->fetchAll();

    $pdo->prepare('DELETE FROM player_averages WHERE game_id = ?')->execute([$gameId]);
    $pdo->prepare('DELETE FROM game_history WHERE game_id = ?')->execute([$gameId]); // game_player_stats follows (ON DELETE CASCADE)

    // Connect Four and Cricket are recorded but never added to the all-time statistics (see finishGameRecord)
    if (gfCountsForAverages((string) $type)) {
        $lockPlayer = $pdo->prepare('SELECT * FROM players WHERE id = ? FOR UPDATE');
        foreach ($results as $row) {
            $lockPlayer->execute([(int) $row['player_id']]);
            $old = $lockPlayer->fetch();
            if (!$old) {
                continue;
            }
            $new = gdAllTimeWithout($pdo, $old, $row);
            $set = implode(', ', array_map(fn($column) => "$column = ?", array_keys($new)));
            $pdo->prepare("UPDATE players SET $set WHERE id = ?")->execute([...array_values($new), (int) $old['id']]);
        }
    }
    return true;
}

// Runs $work in a transaction (or inside the one of the caller)
function gdTransaction(PDO $pdo, callable $work)
{
    if ($pdo->inTransaction()) {
        return $work();
    }
    $pdo->beginTransaction();
    try {
        $result = $work();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/**
 * Deletes a game. A game of a tournament deletes the whole tournament.
 *
 * @return array{games: int, tournament_id: ?int}  number of deleted games, id of the deleted tournament
 */
function deleteGame(PDO $pdo, string $gameId): array
{
    tournamentEnsureSchema($pdo);
    $find = $pdo->prepare(
        'SELECT g.tournament_id, EXISTS(SELECT 1 FROM tournaments t WHERE t.id = g.tournament_id) AS tournament_exists
         FROM game_history g WHERE g.game_id = ?'
    );
    $find->execute([$gameId]);
    $link = $find->fetch();
    if (!$link) {
        throw new TournamentException('Game not found', 404);
    }
    // a tournament that was deleted on its own page leaves its games behind: they are ordinary games now
    if ($link['tournament_id'] !== null && (int) $link['tournament_exists'] === 1) {
        return deleteTournamentWithGames($pdo, (int) $link['tournament_id']);
    }
    $deleted = gdTransaction($pdo, fn() => gdDeleteGameRows($pdo, $gameId));
    if (!$deleted) {
        throw new TournamentException('Game not found', 404);
    }
    return ['games' => 1, 'tournament_id' => null];
}

/**
 * Deletes a tournament (whatever its state) with all its games; their results leave the statistics.
 *
 * @return array{games: int, tournament_id: int}
 */
function deleteTournamentWithGames(PDO $pdo, int $tournamentId): array
{
    tournamentEnsureSchema($pdo);
    return gdTransaction($pdo, function () use ($pdo, $tournamentId) {
        tournamentLockRow($pdo, $tournamentId); // 404 for an unknown tournament
        $ids = $pdo->prepare(
            'SELECT game_id FROM game_history WHERE tournament_id = ?
             UNION SELECT game_id FROM tournament_matches WHERE tournament_id = ? AND game_id IS NOT NULL'
        );
        $ids->execute([$tournamentId, $tournamentId]);
        $deleted = 0;
        foreach ($ids->fetchAll(PDO::FETCH_COLUMN) as $gameId) {
            if (gdDeleteGameRows($pdo, (string) $gameId)) {
                $deleted++;
            }
        }
        try {
            // matches in progress are saved under t<tournament>-m<match>
            $pdo->prepare('DELETE FROM active_games WHERE game_key LIKE ?')->execute(["t{$tournamentId}-m%"]);
        } catch (PDOException $e) {
            // no saved games on this installation
        }
        tournamentDelete($pdo, $tournamentId);
        return ['games' => $deleted, 'tournament_id' => $tournamentId];
    });
}
