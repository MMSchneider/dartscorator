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

// Slide settings of the tournament displays (see php/lib/display_slides.php)
//
//   GET                       the settings (defaults for everything that was not saved)
//   POST (JSON body)          save {order, slides: {live: {on, seconds}, ...}, board_mode}; the answer is the saved settings
//   POST {"reset": true}      back to the defaults

require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/display_slides.php';

header('Cache-Control: no-store');

try {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        jsonResponse(displaySlidesLoad());
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        jsonError(405, 'Use GET or POST');
    }
    $in = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($in)) {
        jsonError(400, 'Invalid JSON');
    }
    jsonResponse(displaySlidesSave(!empty($in['reset']) ? [] : $in));
} catch (Throwable $e) {
    error_log('display_slides: ' . $e->getMessage());
    jsonError(500, $e->getMessage());
}
