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

// Tournaments in the database: create, load, results, admin PIN. The draw itself is made by php/lib/tournament_engine.php.

require_once __DIR__ . '/tournament_engine.php';
require_once __DIR__ . '/tournament_schema.php';

class TournamentException extends RuntimeException
{
    public int $status;
    public array $data;

    public function __construct(string $message, int $status = 400, array $data = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->data = $data;
    }
}

const TOURNAMENT_FORMATS = ['single_elim', 'round_robin', 'double_elim', 'groups_ko', 'swiss'];
const TOURNAMENT_FORMAT_NAMES = ['single_elim' => 'Single elimination', 'round_robin' => 'Round robin', 'double_elim' => 'Double elimination', 'groups_ko' => 'Groups + knock-out', 'swiss' => 'Swiss system'];
const TOURNAMENT_PAIRING = ['qr', 'chooser', 'both'];
const TOURNAMENT_TOKEN_SECONDS = 1800;
const TOURNAMENT_KEYPAD_TOKEN_SECONDS = 1209600;
const TOURNAMENT_PIN_MAX_FAILURES = 5;

// ---------------------------------------------------------------- input

function tournamentDefaultMatchSettings(): array
{
    return ['gameType' => '501', 'gameFormat' => 'First to', 'numSets' => 1, 'numLegs' => 3, 'checkinRule' => 'Straight', 'checkoutRule' => 'Double'];
}

function tournamentCleanMatchSettings($in, array $fallback): array
{
    $in = is_array($in) ? $in : [];
    $out = $fallback;
    $pick = function (string $key, array $allowed) use ($in, &$out) {
        if (isset($in[$key])) {
            if (!in_array((string) $in[$key], $allowed, true)) {
                throw new TournamentException("Invalid match setting: $key");
            }
            $out[$key] = (string) $in[$key];
        }
    };
    $pick('gameType', ['301', '501', '701']);
    $pick('gameFormat', ['First to', 'Best of']);
    $pick('checkinRule', ['Straight', 'Double', 'Bulls']);
    $pick('checkoutRule', ['Straight', 'Double', 'Bulls']);
    foreach (['numSets', 'numLegs'] as $key) {
        if (isset($in[$key])) {
            $value = filter_var($in[$key], FILTER_VALIDATE_INT);
            if ($value === false || $value < 1 || $value > 21) {
                throw new TournamentException("Invalid match setting: $key");
            }
            $out[$key] = $value;
        }
    }
    if ($out['gameFormat'] === 'Best of' && ($out['numSets'] % 2 === 0 || $out['numLegs'] % 2 === 0)) {
        throw new TournamentException('Best of needs an odd number of sets and legs');
    }
    return $out;
}

/**
 * Checks the input of "create" / "preview" and returns it in a clean form.
 * players: [{id: 5} | {guest: "Name", email: ""}] in seed order.
 */
function tournamentCleanInput(array $in): array
{
    $name = trim((string) ($in['name'] ?? ''));
    if ($name === '' || mb_strlen($name) > 100) {
        throw new TournamentException('Please enter a name (up to 100 characters)');
    }
    $format = (string) ($in['format'] ?? '');
    if (!in_array($format, TOURNAMENT_FORMATS, true)) {
        throw new TournamentException('Unknown format');
    }
    $boards = filter_var($in['boards'] ?? 1, FILTER_VALIDATE_INT);
    if ($boards === false || $boards < 1 || $boards > 4) {
        throw new TournamentException('Boards: 1 to 4');
    }
    $pairing = (string) ($in['keypad_pairing'] ?? 'both');
    if (!in_array($pairing, TOURNAMENT_PAIRING, true)) {
        throw new TournamentException('Unknown keypad pairing');
    }

    $players = [];
    $seenIds = [];
    $seenNames = [];
    foreach ((array) ($in['players'] ?? []) as $ref) {
        if (is_array($ref) && isset($ref['id'])) {
            $id = filter_var($ref['id'], FILTER_VALIDATE_INT);
            if ($id === false || $id <= 0 || isset($seenIds[$id])) {
                throw new TournamentException('Invalid or duplicate player');
            }
            $seenIds[$id] = true;
            $players[] = ['id' => $id];
        } elseif (is_array($ref) && isset($ref['guest'])) {
            $guest = trim((string) $ref['guest']);
            if ($guest === '' || mb_strlen($guest) > 60 || isset($seenNames[mb_strtolower($guest)])) {
                throw new TournamentException('Invalid or duplicate guest name');
            }
            $seenNames[mb_strtolower($guest)] = true;
            $players[] = ['guest' => $guest, 'email' => mb_substr(trim((string) ($ref['email'] ?? '')), 0, 255)];
        } else {
            throw new TournamentException('Invalid player');
        }
    }
    $count = count($players);
    if ($format === 'single_elim' && ($count < 2 || $count > TOURNAMENT_MAX_KNOCKOUT)) {
        throw new TournamentException('Single elimination needs 2 to ' . TOURNAMENT_MAX_KNOCKOUT . ' players');
    }
    if ($format === 'round_robin' && ($count < TOURNAMENT_MIN_ROUND_ROBIN || $count > TOURNAMENT_MAX_ROUND_ROBIN)) {
        throw new TournamentException('Round robin needs ' . TOURNAMENT_MIN_ROUND_ROBIN . ' to ' . TOURNAMENT_MAX_ROUND_ROBIN . ' players');
    }
    if ($format === 'double_elim' && ($count < TOURNAMENT_MIN_DOUBLE_ELIM || $count > TOURNAMENT_MAX_KNOCKOUT)) {
        throw new TournamentException('Double elimination needs ' . TOURNAMENT_MIN_DOUBLE_ELIM . ' to ' . TOURNAMENT_MAX_KNOCKOUT . ' players');
    }
    $swissRounds = null;
    if ($format === 'swiss') {
        $swissRounds = filter_var($in['swiss_rounds'] ?? tournamentDefaultSwissRounds($count), FILTER_VALIDATE_INT);
        $problem = $swissRounds === false ? 'Invalid number of rounds' : tournamentSwissProblem($count, $swissRounds);
        if ($problem !== null) {
            throw new TournamentException($problem);
        }
    }
    $groups = null;
    $advance = null;
    if ($format === 'groups_ko') {
        $groups = filter_var($in['groups'] ?? tournamentDefaultGroups($count), FILTER_VALIDATE_INT);
        $advance = filter_var($in['advance'] ?? 2, FILTER_VALIDATE_INT);
        $problem = $groups === false || $advance === false ? 'Invalid groups' : tournamentGroupsProblem($count, $groups, $advance);
        if ($problem !== null) {
            throw new TournamentException($problem);
        }
    }

    $ms = (array) ($in['match_settings'] ?? []);
    $default = tournamentCleanMatchSettings($ms['default'] ?? [], tournamentDefaultMatchSettings());
    $rounds = [];
    foreach ((array) ($ms['rounds'] ?? []) as $round => $settings) {
        if (!preg_match('/^(\d{1,2}|[WLFS]\d{1,2}|G)$/', (string) $round)) {
            throw new TournamentException('Invalid round in the match settings');
        }
        $rounds[$round] = tournamentCleanMatchSettings($settings, $default);
    }

    $pointsWin = filter_var($in['points_win'] ?? 2, FILTER_VALIDATE_INT);
    if ($pointsWin === false || $pointsWin < 1 || $pointsWin > 5) {
        throw new TournamentException('Points per win: 1 to 5');
    }

    return [
        'name' => $name, 'format' => $format, 'boards' => $boards, 'keypad_pairing' => $pairing,
        'players' => $players,
        'settings' => [
            'format' => $format,
            'third_place' => !empty($in['third_place']) && in_array($format, ['single_elim', 'groups_ko'], true),
            'double_round' => !empty($in['double_round']) && $format === 'round_robin',
            'grand_final_reset' => $format === 'double_elim' && !empty($in['grand_final_reset']),
            'groups' => $groups,
            'advance' => $advance,
            'swiss_rounds' => $swissRounds,
            'points_win' => $pointsWin,
            'seeding' => in_array($in['seeding'] ?? '', ['random', 'average', 'manual'], true) ? $in['seeding'] : 'manual',
            'match_settings' => ['default' => $default, 'rounds' => $rounds],
        ],
    ];
}

// Draw for the (clean) input; $ids = one player id per entry of input.players, in seed order
function tournamentBuildDraw(array $clean, array $ids): array
{
    $s = $clean['settings'];
    switch ($clean['format']) {
        case 'single_elim':
            return tournamentSingleElimination($ids, $s['third_place']);
        case 'double_elim':
            return tournamentDoubleElimination($ids, $s['grand_final_reset']);
        case 'groups_ko':
            return tournamentGroupsKnockout($ids, $s['groups'], $s['advance'], $s['third_place']);
        case 'swiss':
            return tournamentSwiss($ids, $s['swiss_rounds']);
        default:
            return tournamentRoundRobin($ids, $s['double_round']);
    }
}

// Settings of one match: the override of its round (see tournamentSettingsKey), the default otherwise. The third place match has the round
// of the final. Tournaments from before the other formats have no format in their settings: the key is the round number.
function tournamentMatchSettings(array $settings, array $match): array
{
    $ms = $settings['match_settings'];
    return $ms['rounds'][tournamentSettingsKey($settings['format'] ?? null, $match)] ?? $ms['default'];
}

// ---------------------------------------------------------------- preview and create

// Draw for the wizard preview: nothing is stored. Guests get negative temporary ids.
function tournamentPreview(PDO $pdo, array $input): array
{
    tournamentEnsureSchema($pdo);
    $clean = tournamentCleanInput($input);
    $ids = [];
    $players = [];
    $temp = 0;
    $find = $pdo->prepare('SELECT id, name, allTimeAverage FROM players WHERE id = ?');
    foreach ($clean['players'] as $seed => $ref) {
        if (isset($ref['id'])) {
            $find->execute([$ref['id']]);
            $row = $find->fetch();
            if (!$row) {
                throw new TournamentException('Unknown player', 404);
            }
            $ids[] = (int) $row['id'];
            $players[] = ['id' => (int) $row['id'], 'name' => $row['name'], 'seed' => $seed + 1, 'average' => (float) $row['allTimeAverage']];
        } else {
            $ids[] = --$temp;
            $players[] = ['id' => $temp, 'name' => $ref['guest'], 'seed' => $seed + 1, 'average' => 0.0, 'guest' => true];
        }
    }
    $matches = tournamentBuildDraw($clean, $ids);
    $rounds = tournamentRounds($clean['format'], $matches);
    foreach ($matches as $i => $m) {
        $matches[$i]['settings'] = tournamentMatchSettings($clean['settings'], $m);
        $matches[$i]['round_name'] = tournamentMatchRoundName($rounds, $m);
    }
    $preview = [
        'players' => $players,
        'matches' => $matches,
        'rounds' => $rounds,
        'setting_rounds' => tournamentSettingRounds($clean['format'], $matches),
        'settings' => $clean['settings'],
    ];
    if ($clean['format'] === 'groups_ko') {
        $preview['groups'] = array_values(tournamentGroupStandings($matches, ['seeds' => array_column($players, 'seed', 'id')]));
    }
    return $preview;
}

function tournamentCreate(PDO $pdo, array $input, string $pin): int
{
    tournamentEnsureSchema($pdo);
    if (!preg_match('/^\d{4,8}$/', $pin)) {
        throw new TournamentException('The PIN needs 4 to 8 digits');
    }
    $clean = tournamentCleanInput($input);

    $pdo->beginTransaction();
    try {
        $ids = tournamentResolvePlayers($pdo, $clean);

        $pdo->prepare(
            'INSERT INTO tournaments (name, format, boards, admin_pin_hash, keypad_pairing, settings) VALUES (?, ?, ?, ?, ?, ?)'
        )->execute([
            $clean['name'], $clean['format'], $clean['boards'], password_hash($pin, PASSWORD_DEFAULT),
            $clean['keypad_pairing'], json_encode($clean['settings']),
        ]);
        $tournamentId = (int) $pdo->lastInsertId();
        tournamentStoreDraw($pdo, $tournamentId, $clean, $ids);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return $tournamentId;
}

// Player ids for the (clean) players of the input, in seed order; guests that are new get a player row. Inside a transaction.
function tournamentResolvePlayers(PDO $pdo, array $clean): array
{
    $ids = [];
    $findPlayer = $pdo->prepare('SELECT id FROM players WHERE id = ?');
    $newGuest = $pdo->prepare("INSERT INTO players (name, email, is_guest) VALUES (?, ?, 1)");
    foreach ($clean['players'] as $ref) {
        if (isset($ref['id'])) {
            $findPlayer->execute([$ref['id']]);
            if (!$findPlayer->fetchColumn()) {
                throw new TournamentException('Unknown player', 404);
            }
            $ids[] = $ref['id'];
        } else {
            $newGuest->execute([$ref['guest'], $ref['email']]);
            $ids[] = (int) $pdo->lastInsertId();
        }
    }
    return $ids;
}

// Writes the players and the matches of the draw of a tournament. Inside a transaction.
function tournamentStoreDraw(PDO $pdo, int $tournamentId, array $clean, array $ids): void
{
    $matches = tournamentBuildDraw($clean, $ids);
    $addPlayer = $pdo->prepare('INSERT INTO tournament_players (tournament_id, player_id, seed) VALUES (?, ?, ?)');
    foreach ($ids as $seed => $playerId) {
        $addPlayer->execute([$tournamentId, $playerId, $seed + 1]);
    }

    // the matches are generated so that the matches they depend on come first and already have their database id
    $dbId = [];
    $addMatch = $pdo->prepare(
        'INSERT INTO tournament_matches
            (tournament_id, stage, round, slot, p1_id, p2_id, p1_from, p2_from, p1_kind, p2_kind, p1_ref, p2_ref, status, settings, winner_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    foreach ($matches as $m) {
        $addMatch->execute([
            $tournamentId, $m['stage'], $m['round'], $m['slot'], $m['p1_id'], $m['p2_id'],
            $m['p1_from'] !== null ? $dbId[$m['p1_from']] : null,
            $m['p2_from'] !== null ? $dbId[$m['p2_from']] : null,
            $m['p1_kind'], $m['p2_kind'], $m['p1_ref'], $m['p2_ref'], $m['status'],
            json_encode(tournamentMatchSettings($clean['settings'], $m)), $m['winner_id'],
        ]);
        $dbId[$m['id']] = (int) $pdo->lastInsertId();
    }
}

/**
 * Changes a tournament that is not started yet (admin): same input as "create" (name, format, boards, players, settings ...),
 * the draw is made again. A new PIN is optional. Guests that are no longer in the tournament are removed.
 */
function tournamentUpdate(PDO $pdo, int $id, array $input, ?string $newPin = null): void
{
    tournamentEnsureSchema($pdo);
    if ($newPin !== null && $newPin !== '' && !preg_match('/^\d{4,8}$/', $newPin)) {
        throw new TournamentException('The PIN needs 4 to 8 digits');
    }
    $clean = tournamentCleanInput($input);

    $pdo->beginTransaction();
    try {
        $row = tournamentLockRow($pdo, $id);
        if ($row['status'] !== 'setup') {
            throw new TournamentException('Only a tournament that is not started yet can be changed', 409);
        }
        $old = $pdo->prepare('SELECT tp.player_id FROM tournament_players tp JOIN players p ON p.id = tp.player_id WHERE tp.tournament_id = ? AND p.is_guest = 1');
        $old->execute([$id]);
        $oldGuests = array_map('intval', $old->fetchAll(PDO::FETCH_COLUMN));

        $pdo->prepare('DELETE FROM tournament_matches WHERE tournament_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM tournament_players WHERE tournament_id = ?')->execute([$id]);
        $ids = tournamentResolvePlayers($pdo, $clean);
        tournamentStoreDraw($pdo, $id, $clean, $ids);

        $pdo->prepare('UPDATE tournaments SET name = ?, format = ?, boards = ?, keypad_pairing = ?, settings = ? WHERE id = ?')->execute([
            $clean['name'], $clean['format'], $clean['boards'], $clean['keypad_pairing'], json_encode($clean['settings']), $id,
        ]);
        if ($newPin !== null && $newPin !== '') {
            $pdo->prepare('UPDATE tournaments SET admin_pin_hash = ?, pin_failures = 0, pin_locked_until = NULL WHERE id = ?')
                ->execute([password_hash($newPin, PASSWORD_DEFAULT), $id]);
        }
        // fewer boards: the devices of the boards that are gone are removed
        $pdo->prepare('DELETE FROM tournament_board_clients WHERE tournament_id = ? AND board_no > ?')->execute([$id, $clean['boards']]);
        foreach (array_diff($oldGuests, $ids) as $guestId) {
            $pdo->prepare('DELETE FROM players WHERE id = ? AND is_guest = 1 AND NOT EXISTS (SELECT 1 FROM tournament_players WHERE player_id = ?)')
                ->execute([$guestId, $guestId]);
        }
        tournamentBump($pdo, $id);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

// ---------------------------------------------------------------- load

function tournamentMatchFromRow(array $row): array
{
    $int = fn($v) => $v === null ? null : (int) $v;
    return [
        'id' => (int) $row['id'], 'stage' => $row['stage'], 'round' => (int) $row['round'], 'slot' => (int) $row['slot'],
        'p1_id' => $int($row['p1_id']), 'p2_id' => $int($row['p2_id']),
        'p1_from' => $int($row['p1_from']), 'p2_from' => $int($row['p2_from']),
        'p1_kind' => $row['p1_kind'], 'p2_kind' => $row['p2_kind'],
        'p1_ref' => $row['p1_ref'] ?? null, 'p2_ref' => $row['p2_ref'] ?? null,
        'status' => $row['status'], 'winner_id' => $int($row['winner_id']),
        'p1_legs' => $int($row['p1_legs']), 'p2_legs' => $int($row['p2_legs']),
        'p1_sets' => $int($row['p1_sets']), 'p2_sets' => $int($row['p2_sets']),
        'board' => $int($row['board']), 'game_id' => $row['game_id'],
        'claimed_by' => $row['claimed_by'] ?? null, 'claim_label' => $row['claim_label'] ?? null,
        'claim_active' => !empty($row['claim_active']),
        'settings' => json_decode($row['settings'], true) ?: [],
    ];
}

function tournamentLoadMatches(PDO $pdo, int $id): array
{
    $stmt = $pdo->prepare(
        'SELECT *, (claim_expires IS NOT NULL AND claim_expires > NOW()) AS claim_active FROM tournament_matches
         WHERE tournament_id = ? ORDER BY id'
    );
    $stmt->execute([$id]);
    return array_map('tournamentMatchFromRow', $stmt->fetchAll());
}

// Average of every player over the games of this tournament (last tie-break of the round robin table)
function tournamentAverages(PDO $pdo, int $id): array
{
    try {
        $stmt = $pdo->prepare(
            'SELECT gps.player_id, AVG(gps.game_average) AS average FROM game_player_stats gps
             JOIN game_history gh ON gh.game_id = gps.game_id WHERE gh.tournament_id = ? GROUP BY gps.player_id'
        );
        $stmt->execute([$id]);
        $averages = [];
        foreach ($stmt->fetchAll() as $row) {
            $averages[(int) $row['player_id']] = round((float) $row['average'], 2);
        }
        return $averages;
    } catch (PDOException $e) {
        return [];
    }
}

// What the engine needs besides the matches: points per win, average of every player in this tournament (tie-break), seeds
function tournamentEngineOptions(PDO $pdo, int $id, array $settings): array
{
    $stmt = $pdo->prepare('SELECT player_id, seed FROM tournament_players WHERE tournament_id = ?');
    $stmt->execute([$id]);
    $seeds = [];
    foreach ($stmt->fetchAll() as $row) {
        $seeds[(int) $row['player_id']] = (int) $row['seed'];
    }
    return ['points_win' => (int) ($settings['points_win'] ?? 2), 'averages' => tournamentAverages($pdo, $id), 'seeds' => $seeds];
}

// Everything a page needs; never contains the PIN hash
function tournamentLoad(PDO $pdo, int $id): array
{
    tournamentEnsureSchema($pdo);
    $stmt = $pdo->prepare('SELECT * FROM tournaments WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        throw new TournamentException('Tournament not found', 404);
    }
    $settings = json_decode($row['settings'], true) ?: [];
    $matches = tournamentLoadMatches($pdo, $id);

    $stmt = $pdo->prepare(
        'SELECT tp.player_id AS id, p.name, tp.seed, tp.final_rank, p.allTimeAverage AS average, p.is_guest
         FROM tournament_players tp JOIN players p ON p.id = tp.player_id
         WHERE tp.tournament_id = ? ORDER BY tp.seed'
    );
    $stmt->execute([$id]);
    $players = array_map(fn($p) => [
        'id' => (int) $p['id'], 'name' => $p['name'], 'seed' => (int) $p['seed'],
        'final_rank' => $p['final_rank'] === null ? null : (int) $p['final_rank'],
        'average' => (float) $p['average'], 'guest' => (bool) $p['is_guest'],
    ], $stmt->fetchAll());

    $rounds = tournamentRounds($row['format'], $matches);
    foreach ($matches as $i => $m) {
        $matches[$i]['round_name'] = tournamentMatchRoundName($rounds, $m);
    }

    // byes are not matches that are played (nor are the places of the Swiss byes that are not drawn yet)
    $played = array_filter($matches, fn($m) => $m['status'] !== 'bye' && !tournamentIsByeSlot($m));
    $done = count(array_filter($played, fn($m) => $m['status'] === 'finished'));
    $result = [
        'tournament' => [
            'id' => (int) $row['id'], 'name' => $row['name'], 'format' => $row['format'], 'status' => $row['status'],
            'boards' => (int) $row['boards'], 'keypad_pairing' => $row['keypad_pairing'], 'version' => (int) $row['version'],
            'created_at' => $row['created_at'], 'started_at' => $row['started_at'], 'finished_at' => $row['finished_at'],
            'winner_id' => $row['winner_id'] === null ? null : (int) $row['winner_id'],
            'settings' => $settings,
            'progress' => ['done' => $done, 'total' => count($played)],
        ],
        'players' => $players,
        'matches' => $matches,
        'rounds' => $rounds,
    ];
    $averages = tournamentAverages($pdo, $id);
    if ($row['format'] === 'groups_ko') {
        $result['groups'] = array_values(tournamentGroupStandings($matches, tournamentEngineOptions($pdo, $id, $settings)));
    }
    if ($row['format'] === 'round_robin') {
        $result['standings'] = tournamentStandings(
            array_column($players, 'id'), $matches, (int) ($settings['points_win'] ?? 2), 0, $averages
        );
    }
    if ($row['format'] === 'swiss') {
        $options = tournamentEngineOptions($pdo, $id, $settings);
        $result['standings'] = tournamentSwissStandings(array_column($players, 'id'), $matches, $options['points_win'], $averages, $options['seeds']);
    }
    $result['averages'] = $averages;
    return $result;
}

function tournamentList(PDO $pdo): array
{
    tournamentEnsureSchema($pdo);
    $rows = $pdo->query(
        "SELECT t.id, t.name, t.format, t.status, t.boards, t.created_at, t.winner_id, w.name AS winner_name,
                (SELECT COUNT(*) FROM tournament_players tp WHERE tp.tournament_id = t.id) AS players,
                (SELECT COUNT(*) FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.status <> 'bye'
                    AND NOT (tm.stage = 'S' AND tm.p2_id IS NULL AND tm.p2_ref IS NULL AND tm.p2_from IS NULL)) AS matches_total,
                (SELECT COUNT(*) FROM tournament_matches tm WHERE tm.tournament_id = t.id AND tm.status = 'finished') AS matches_done
         FROM tournaments t LEFT JOIN players w ON w.id = t.winner_id
         ORDER BY FIELD(t.status, 'running', 'setup', 'finished', 'aborted'), t.created_at DESC, t.id DESC"
    )->fetchAll();
    return array_map(fn($r) => [
        'id' => (int) $r['id'], 'name' => $r['name'], 'format' => $r['format'], 'status' => $r['status'],
        'boards' => (int) $r['boards'], 'created_at' => $r['created_at'], 'players' => (int) $r['players'],
        'winner' => $r['winner_name'], 'done' => (int) $r['matches_done'], 'total' => (int) $r['matches_total'],
    ], $rows);
}

// Version only (cheap), for polling
function tournamentVersion(PDO $pdo, int $id): ?int
{
    $stmt = $pdo->prepare('SELECT version FROM tournaments WHERE id = ?');
    $stmt->execute([$id]);
    $v = $stmt->fetchColumn();
    return $v === false ? null : (int) $v;
}

// ---------------------------------------------------------------- changes

function tournamentBump(PDO $pdo, int $id): void
{
    $pdo->prepare('UPDATE tournaments SET version = version + 1 WHERE id = ?')->execute([$id]);
}

function tournamentLockRow(PDO $pdo, int $id): array
{
    $stmt = $pdo->prepare('SELECT * FROM tournaments WHERE id = ? FOR UPDATE');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        throw new TournamentException('Tournament not found', 404);
    }
    return $row;
}

function tournamentStart(PDO $pdo, int $id): void
{
    $pdo->beginTransaction();
    try {
        $row = tournamentLockRow($pdo, $id);
        if ($row['status'] !== 'setup') {
            throw new TournamentException('The tournament was already started', 409);
        }
        $pdo->prepare("UPDATE tournaments SET status = 'running', started_at = NOW() WHERE id = ?")->execute([$id]);
        tournamentBump($pdo, $id);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function tournamentSetStatus(PDO $pdo, int $id, string $status): void
{
    $pdo->beginTransaction();
    try {
        $row = tournamentLockRow($pdo, $id);
        if (in_array($row['status'], ['finished', 'aborted'], true)) {
            throw new TournamentException('The tournament is already over', 409);
        }
        $pdo->prepare('UPDATE tournaments SET status = ?, finished_at = NOW() WHERE id = ?')->execute([$status, $id]);
        tournamentBump($pdo, $id);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function tournamentDelete(PDO $pdo, int $id): void
{
    $stmt = $pdo->prepare('DELETE FROM tournaments WHERE id = ?');
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) {
        throw new TournamentException('Tournament not found', 404);
    }
}

/**
 * Writes the result of a match inside an open transaction (the tournament row is locked by the caller): the winner advances,
 * the table is updated, the tournament ends with its last match. Used for results entered by the admin and for matches that
 * were played with the scorer (php/lib/tournament_play.php).
 */
function tournamentStoreResult(PDO $pdo, array $row, int $matchId, int $winnerId, ?int $p1Legs, ?int $p2Legs, ?int $p1Sets = null, ?int $p2Sets = null, ?string $gameId = null): void
{
    $id = (int) $row['id'];
    if ($row['status'] !== 'running') {
        throw new TournamentException('The tournament is not running', 409);
    }
    $before = tournamentLoadMatches($pdo, $id);
    $settings = json_decode($row['settings'], true) ?: [];
    $options = tournamentEngineOptions($pdo, $id, $settings);
    try {
        $after = tournamentApplyResult($before, $matchId, $winnerId, $p1Legs, $p2Legs, $p1Sets, $p2Sets, $options);
    } catch (InvalidArgumentException $e) {
        throw new TournamentException($e->getMessage(), 409);
    }

    $changed = array_flip(tournamentChangedMatches($before, $after));
    $update = $pdo->prepare(
        'UPDATE tournament_matches SET p1_id = ?, p2_id = ?, status = ?, winner_id = ?, p1_legs = ?, p2_legs = ?,
                p1_sets = ?, p2_sets = ?, finished_at = IF(? = \'finished\', NOW(), finished_at)
         WHERE id = ? AND tournament_id = ?'
    );
    foreach ($after as $m) {
        if (isset($changed[$m['id']])) {
            $update->execute([
                $m['p1_id'], $m['p2_id'], $m['status'], $m['winner_id'], $m['p1_legs'], $m['p2_legs'],
                $m['p1_sets'], $m['p2_sets'], $m['status'], $m['id'], $id,
            ]);
        }
    }
    // the match is over: nobody holds it any more, its game is linked, the saved running game is not needed
    $pdo->prepare('UPDATE tournament_matches SET claimed_by = NULL, claim_label = NULL, claim_expires = NULL, game_id = ? WHERE id = ? AND tournament_id = ?')
        ->execute([$gameId, $matchId, $id]);
    try {
        $pdo->prepare('DELETE FROM active_games WHERE game_key = ?')->execute(["t{$id}-m{$matchId}"]);
    } catch (PDOException $e) {
        // no saved games on this installation
    }

    if (tournamentIsFinished($after)) {
        $stmt = $pdo->prepare('SELECT player_id FROM tournament_players WHERE tournament_id = ? ORDER BY seed');
        $stmt->execute([$id]);
        $playerIds = array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));
        $standings = $row['format'] === 'round_robin'
            ? tournamentStandings($playerIds, $after, $options['points_win'], 0, $options['averages'])
            : [];
        $ranks = tournamentFinalRanks($row['format'], $playerIds, $after, $standings, $options);
        $setRank = $pdo->prepare('UPDATE tournament_players SET final_rank = ? WHERE tournament_id = ? AND player_id = ?');
        $winner = null;
        foreach ($ranks as $playerId => $rank) {
            $setRank->execute([$rank, $id, $playerId]);
            if ($rank === 1 && $winner === null) {
                $winner = $playerId;
            }
        }
        $pdo->prepare("UPDATE tournaments SET status = 'finished', finished_at = NOW(), winner_id = ? WHERE id = ?")
            ->execute([$winner, $id]);
    }
    tournamentBump($pdo, $id);
}

// Result entered by the admin (own transaction)
function tournamentSetResult(PDO $pdo, int $id, int $matchId, int $winnerId, ?int $p1Legs, ?int $p2Legs): void
{
    $pdo->beginTransaction();
    try {
        tournamentStoreResult($pdo, tournamentLockRow($pdo, $id), $matchId, $winnerId, $p1Legs, $p2Legs);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

// ---------------------------------------------------------------- admin PIN and token

function tournamentSecret(): string
{
    $dir = getenv('DARTS_DATA_DIR') ?: __DIR__ . '/../../data';
    $file = $dir . '/tournament_secret';
    if (is_file($file)) {
        $secret = trim((string) file_get_contents($file));
        if (strlen($secret) >= 32) {
            return $secret;
        }
    }
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        throw new TournamentException('Cannot create the data folder', 500);
    }
    $secret = bin2hex(random_bytes(32));
    if (file_put_contents($file, $secret, LOCK_EX) === false) {
        throw new TournamentException('Cannot store the server secret (no write permission for the data folder)', 500);
    }
    @chmod($file, 0600);
    return $secret;
}

function tournamentBase64Url(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function tournamentSignToken(array $payload): string
{
    $body = tournamentBase64Url(json_encode($payload));
    return $body . '.' . hash_hmac('sha256', $body, tournamentSecret());
}

// Payload of a token with a valid signature that is not expired, otherwise null
function tournamentReadToken(?string $token, ?int $now = null): ?array
{
    if (!$token || substr_count($token, '.') !== 1) {
        return null;
    }
    [$payload, $signature] = explode('.', $token);
    if (!hash_equals(hash_hmac('sha256', $payload, tournamentSecret()), $signature)) {
        return null;
    }
    $data = json_decode((string) base64_decode(strtr($payload, '-_', '+/')), true);
    return is_array($data) && ($data['e'] ?? 0) >= ($now ?? time()) ? $data : null;
}

function tournamentIssueToken(int $id, ?int $now = null): string
{
    return tournamentSignToken(['t' => $id, 'e' => ($now ?? time()) + TOURNAMENT_TOKEN_SECONDS]);
}

function tournamentTokenValid(?string $token, int $id, ?int $now = null): bool
{
    $data = tournamentReadToken($token, $now);
    // keypad tokens ("k") never work as admin token
    return $data !== null && !isset($data['k']) && ($data['t'] ?? null) === $id;
}

// A keypad that was paired with a board of a tournament: it may send keys to this board only (checked by tournamentKeypadAllowed)
function tournamentIssueKeypadToken(int $id, int $board, string $client, ?int $now = null): string
{
    return tournamentSignToken(['t' => $id, 'b' => $board, 'c' => $client, 'k' => 'keypad', 'e' => ($now ?? time()) + TOURNAMENT_KEYPAD_TOKEN_SECONDS]);
}
// Admin token for the correct PIN; wrong PINs are counted and lock the tournament for a growing time
function tournamentUnlock(PDO $pdo, int $id, string $pin): string
{
    $pdo->beginTransaction();
    try {
        $row = tournamentLockRow($pdo, $id);
        if ($row['pin_locked_until'] !== null && strtotime($row['pin_locked_until']) > time()) {
            $wait = strtotime($row['pin_locked_until']) - time();
            $pdo->commit();
            throw new TournamentException("Too many wrong PINs, try again in $wait seconds", 429);
        }
        if (!password_verify($pin, $row['admin_pin_hash'])) {
            $failures = (int) $row['pin_failures'] + 1;
            $lock = $failures >= TOURNAMENT_PIN_MAX_FAILURES ? min(300, 15 * (2 ** ($failures - TOURNAMENT_PIN_MAX_FAILURES))) : 0;
            $pdo->prepare('UPDATE tournaments SET pin_failures = ?, pin_locked_until = ? WHERE id = ?')
                ->execute([$failures, $lock > 0 ? date('Y-m-d H:i:s', time() + $lock) : null, $id]);
            $pdo->commit();
            error_log("Tournament $id: wrong admin PIN ($failures)");
            throw new TournamentException('Wrong PIN', 403);
        }
        $pdo->prepare('UPDATE tournaments SET pin_failures = 0, pin_locked_until = NULL WHERE id = ?')->execute([$id]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return tournamentIssueToken($id);
}
