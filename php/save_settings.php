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

header('Content-Type: application/json');

// Check if the request method is POST
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405); // Method Not Allowed
    echo json_encode(['error' => 'Invalid request method']);
    exit;
}

// Get the raw POST data
$input = file_get_contents('php://input');
$data = json_decode($input, true);

if (!is_array($data)) {
    http_response_code(400); // Bad Request
    echo json_encode(['error' => 'Invalid input data']);
    exit;
}

// Include database config
$config = require '../php/config.php';

try {
    $pdo = new PDO("mysql:host={$config['host']};dbname={$config['database']}", $config['username'], $config['password']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    require_once __DIR__ . '/game_settings_schema.php';
    $emailColumn = ensureEmailSummaryColumn($pdo);
    $connectColumn = ensureConnectConfigColumn($pdo);
    $cricketColumn = ensureCricketConfigColumn($pdo);
    $aroundColumn = ensureAroundConfigColumn($pdo);

    // Every setting is optional in the request (the start page and the sound settings each save their own part):
    // a missing one keeps its current value, a new installation uses the defaults
    $current = $pdo->query("SELECT * FROM game_settings ORDER BY created_at DESC LIMIT 1")->fetch(PDO::FETCH_ASSOC) ?: [];
    $defaults = [
        'gameType' => ['game_type', '501'],
        'checkinRule' => ['checkin_rule', 'Straight'],
        'checkoutRule' => ['checkout_rule', 'Straight'],
        'sets' => ['sets', 1],
        'legs' => ['legs', 1],
        'gameFormat' => ['game_format', 'First to'],
        'speechLanguage' => ['speech_language', 'English'],
        'speechType' => ['speech_type', 'WAV'],
    ];
    $values = [];
    foreach ($defaults as $field => [$column, $default]) {
        $values[$field] = isset($data[$field]) ? $data[$field] : ($current[$column] ?? $default);
    }

    // Text settings are short labels (letters, digits, spaces); anything else is refused instead of stored
    $text = function ($value) {
        $value = trim((string) $value);
        if (!preg_match('/^[\p{L}\p{N} ._-]{1,20}$/u', $value)) {
            http_response_code(400); // Bad Request
            echo json_encode(['error' => 'Invalid input data']);
            exit;
        }
        return $value;
    };
    $gameType = $text($values['gameType']);
    $checkinRule = $text($values['checkinRule']);
    $checkoutRule = $text($values['checkoutRule']);
    $sets = filter_var($values['sets'], FILTER_VALIDATE_INT);
    $legs = filter_var($values['legs'], FILTER_VALIDATE_INT);
    $gameFormat = $text($values['gameFormat']);
    $speechLanguage = $text($values['speechLanguage']);
    $speechType = $text($values['speechType']);
    if ($sets === false || $legs === false) {
        http_response_code(400); // Bad Request
        echo json_encode(['error' => 'Invalid input data']);
        exit;
    }

    // The mail option is optional in the request (older cached pages do not send it): then keep the current value
    if (array_key_exists('emailSummary', $data)) {
        $emailSummary = filter_var($data['emailSummary'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
    } else {
        $emailSummary = $emailColumn ? (int) ($current['email_summary'] ?? 0) : 0;
    }

    // Connect Four (matrix size and targets) is optional like the others: a missing value keeps the current one
    $connectConfig = null;
    if ($connectColumn) {
        if (array_key_exists('connectConfig', $data)) {
            $connectConfig = connectConfigClean($data['connectConfig'], true);
            if ($connectConfig === null) {
                http_response_code(400); // Bad Request
                echo json_encode(['error' => 'Invalid input data']);
                exit;
            }
        } else {
            $connectConfig = connectConfigClean($current['connect_config'] ?? null);
        }
    }

    // Cricket likewise
    $cricketConfig = null;
    if ($cricketColumn) {
        if (array_key_exists('cricketConfig', $data)) {
            $cricketConfig = cricketConfigClean($data['cricketConfig'], true);
            if ($cricketConfig === null) {
                http_response_code(400); // Bad Request
                echo json_encode(['error' => 'Invalid input data']);
                exit;
            }
        } else {
            $cricketConfig = cricketConfigClean($current['cricket_config'] ?? null);
        }
    }

    $hasAroundConfig = array_key_exists('aroundConfig', $data);
    $aroundConfig = aroundConfigClean($hasAroundConfig ? $data['aroundConfig'] : ($current['around_config'] ?? null), $hasAroundConfig);
    if ($aroundConfig === null) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid Around the World settings']);
        exit;
    }

    // Truncate the game_settings table
    $pdo->exec("TRUNCATE TABLE game_settings");

    // Insert or update settings
    $columns = 'game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type';
    $placeholders = ':game_type, :checkin_rule, :checkout_rule, :sets, :legs, :game_format, :speech_language, :speech_type';
    $params = [
        ':game_type' => $gameType,
        ':checkin_rule' => $checkinRule,
        ':checkout_rule' => $checkoutRule,
        ':sets' => $sets,
        ':legs' => $legs,
        ':game_format' => $gameFormat,
        ':speech_language' => $speechLanguage,
        ':speech_type' => $speechType,
    ];
    if ($emailColumn) {
        $columns .= ', email_summary';
        $placeholders .= ', :email_summary';
        $params[':email_summary'] = $emailSummary;
    }
    if ($connectColumn) {
        $columns .= ', connect_config';
        $placeholders .= ', :connect_config';
        $params[':connect_config'] = json_encode($connectConfig);
    }
    if ($cricketColumn) {
        $columns .= ', cricket_config';
        $placeholders .= ', :cricket_config';
        $params[':cricket_config'] = json_encode($cricketConfig);
    }
    if ($aroundColumn) {
        $columns .= ', around_config';
        $placeholders .= ', :around_config';
        $params[':around_config'] = json_encode($aroundConfig);
    }
    $stmt = $pdo->prepare("INSERT INTO game_settings ($columns) VALUES ($placeholders)");
    $stmt->execute($params);

    echo json_encode(['success' => true]);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
?>
