<?php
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
