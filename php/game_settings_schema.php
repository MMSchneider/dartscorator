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

// game_settings.email_summary: "send the statistics by e-mail after each game" (0 = off, the default).
// New installations get the column from sql/schema.sql. Databases that already exist get it here, on first use,
// so no manual migration is needed after an update. information_schema works on MySQL and MariaDB alike.

function ensureEmailSummaryColumn(PDO $pdo): bool
{
    static $available = null;
    if ($available !== null) {
        return $available;
    }
    try {
        $exists = (int) $pdo->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_settings' AND COLUMN_NAME = 'email_summary'"
        )->fetchColumn();
        if ($exists === 0) {
            $pdo->exec("ALTER TABLE game_settings ADD COLUMN email_summary TINYINT(1) NOT NULL DEFAULT 0");
        }
        return $available = true;
    } catch (PDOException $e) {
        // E.g. the database user may not alter tables: the option then stays off instead of breaking the settings
        error_log('game_settings.email_summary is not available: ' . $e->getMessage());
        return $available = false;
    }
}

// game_settings.connect_config: the settings of Connect Four Darts as JSON (rows, columns, singles, doubles, triples,
// multipliersCountAsSingles). Added like email_summary: new installations from sql/schema.sql, older databases here on first use.
function ensureConnectConfigColumn(PDO $pdo): bool
{
    static $available = null;
    if ($available !== null) {
        return $available;
    }
    try {
        $exists = (int) $pdo->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_settings' AND COLUMN_NAME = 'connect_config'"
        )->fetchColumn();
        if ($exists === 0) {
            $pdo->exec("ALTER TABLE game_settings ADD COLUMN connect_config TEXT NULL");
        }
        return $available = true;
    } catch (PDOException $e) {
        error_log('game_settings.connect_config is not available: ' . $e->getMessage());
        return $available = false;
    }
}

const CONNECT_DEFAULT_CONFIG = ['rows' => 4, 'columns' => 5, 'singles' => true, 'doubles' => false, 'triples' => false, 'multipliersCountAsSingles' => true, 'multiStrike' => false];

// game_settings.cricket_config: the settings of Cricket as JSON ({"variant": "standard" | "cutthroat" | "noscore"}), added like connect_config
function ensureCricketConfigColumn(PDO $pdo): bool
{
    static $available = null;
    if ($available !== null) {
        return $available;
    }
    try {
        $exists = (int) $pdo->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_settings' AND COLUMN_NAME = 'cricket_config'"
        )->fetchColumn();
        if ($exists === 0) {
            $pdo->exec("ALTER TABLE game_settings ADD COLUMN cricket_config TEXT NULL");
        }
        return $available = true;
    } catch (PDOException $e) {
        error_log('game_settings.cricket_config is not available: ' . $e->getMessage());
        return $available = false;
    }
}

const CRICKET_VARIANTS = ['standard', 'cutthroat', 'noscore'];
const CRICKET_DEFAULT_CONFIG = ['variant' => 'standard'];

const AROUND_DEFAULT_CONFIG = ['direction' => 'ascending', 'bull' => true, 'announcements' => 'off'];

function ensureAroundConfigColumn(PDO $pdo): bool
{
    static $available = null;
    if ($available !== null) {
        return $available;
    }
    try {
        $exists = (int) $pdo->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_settings' AND COLUMN_NAME = 'around_config'"
        )->fetchColumn();
        if ($exists === 0) {
            $pdo->exec("ALTER TABLE game_settings ADD COLUMN around_config TEXT NULL");
        }
        return $available = true;
    } catch (PDOException $e) {
        if ((int) ($e->errorInfo[1] ?? 0) === 1060) {
            return $available = true; // another request added the column
        }
        error_log('game_settings.around_config is not available: ' . $e->getMessage());
        return $available = false;
    }
}

function aroundConfigClean($input, bool $strict = false): ?array
{
    if (is_string($input)) {
        $input = json_decode($input, true);
    }
    if (!is_array($input)) {
        return $strict ? null : AROUND_DEFAULT_CONFIG;
    }
    $config = AROUND_DEFAULT_CONFIG;
    $allowed = [
        'direction' => ['ascending', 'descending'],
        'bull' => [true, false],
        'announcements' => ['off', 'turn', 'target'],
    ];
    foreach ($allowed as $field => $values) {
        if (!array_key_exists($field, $input)) {
            continue;
        }
        if (in_array($input[$field], $values, true)) {
            $config[$field] = $input[$field];
        } elseif ($strict) {
            return null;
        }
    }
    return $config;
}

// A Cricket configuration from a request or the database: the same rules as Cricket.normalizeConfig (js/cricket.js).
// $strict (request): a wrong value is refused (null); otherwise (stored value) it is replaced by the default.
function cricketConfigClean($input, bool $strict = false): ?array
{
    if (is_string($input)) {
        $input = json_decode($input, true);
    }
    if (!is_array($input)) {
        return $strict ? null : CRICKET_DEFAULT_CONFIG;
    }
    $config = CRICKET_DEFAULT_CONFIG;
    if (array_key_exists('variant', $input)) {
        $variant = is_string($input['variant']) ? strtolower(preg_replace('/[^A-Za-z]/', '', $input['variant'])) : '';
        if (!in_array($variant, CRICKET_VARIANTS, true)) {
            return $strict ? null : $config;
        }
        $config['variant'] = $variant;
    }
    return $config;
}

// A Connect Four configuration from a request or the database: the same rules as ConnectFour.normalizeConfig (js/connectFour.js).
// $strict (request): a wrong value is refused (null); otherwise (stored value) it is replaced by the default.
function connectConfigClean($input, bool $strict = false): ?array
{
    if (is_string($input)) {
        $input = json_decode($input, true);
    }
    if (!is_array($input)) {
        return $strict ? null : CONNECT_DEFAULT_CONFIG;
    }
    $config = CONNECT_DEFAULT_CONFIG;
    foreach (['rows', 'columns'] as $key) {
        if (!array_key_exists($key, $input)) {
            continue;
        }
        $value = filter_var($input[$key], FILTER_VALIDATE_INT);
        if ($value === false || $value < 4 || $value > 8) {
            if ($strict) {
                return null;
            }
            continue;
        }
        $config[$key] = $value;
    }
    foreach (['singles', 'doubles', 'triples', 'multipliersCountAsSingles', 'multiStrike'] as $key) {
        if (array_key_exists($key, $input)) {
            $value = filter_var($input[$key], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            if ($value === null) {
                if ($strict) {
                    return null;
                }
                continue;
            }
            $config[$key] = $value;
        }
    }
    if ($config['multiStrike']) {
        $config['multipliersCountAsSingles'] = true; // striking several singles includes hitting one
    }
    if (!$config['singles'] && !$config['doubles'] && !$config['triples']) {
        if ($strict) {
            return null;
        }
        $config['singles'] = true;
    }
    return $config;
}
