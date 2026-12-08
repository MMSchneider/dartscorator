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

// Tests of the slide settings of the tournament displays - included by run.php

require_once __DIR__ . '/../../php/lib/display_slides.php';

test('display slides: defaults and normalizing', function () {
    $d = displaySlidesNormalize(null);
    checkEquals(['live', 'bracket', 'table', 'highlights', 'stats'], $d['order'], 'default order');
    checkEquals(40, $d['slides']['live']['seconds'], 'default seconds of the live slide');
    checkEquals('idle', $d['board_mode'], 'default board mode');
    check($d['slides']['final']['on'] === true, 'final slide is on by default');

    $n = displaySlidesNormalize([
        'order' => ['stats', 'bogus', 'stats', 'live'],
        'slides' => ['bracket' => ['on' => false, 'seconds' => 1], 'table' => ['seconds' => 9999], 'stats' => ['seconds' => '20'], 'live' => 'junk'],
        'board_mode' => 'sometimes',
    ]);
    checkEquals(['stats', 'live', 'bracket', 'table', 'highlights'], $n['order'], 'order keeps known keys once and appends the rest');
    check($n['slides']['bracket']['on'] === false, 'slide can be switched off');
    checkEquals(3, $n['slides']['bracket']['seconds'], 'seconds have a minimum');
    checkEquals(300, $n['slides']['table']['seconds'], 'seconds have a maximum');
    checkEquals(20, $n['slides']['stats']['seconds'], 'numeric strings are accepted');
    checkEquals(40, $n['slides']['live']['seconds'], 'invalid slide entries fall back to the defaults');
    checkEquals('idle', $n['board_mode'], 'invalid board mode falls back to the default');
    checkEquals('always', displaySlidesNormalize(['board_mode' => 'always'])['board_mode'], 'valid board mode is kept');
});

test('display slides: single game profile', function () {
    $d = displaySlidesNormalize(null)['game'];
    checkEquals(['live', 'highlights', 'stats', 'versus', 'records'], $d['order'], 'default order of the single game');
    checkEquals(60, $d['slides']['live']['seconds'], 'the scoreboard stays longest');
    checkEquals('always', $d['mode'], 'default mode of the single game display');

    $n = displaySlidesNormalize([
        'game' => ['order' => ['records', 'bracket', 'live'], 'slides' => ['versus' => ['on' => false], 'stats' => ['seconds' => 1000]], 'mode' => 'idle'],
        'order' => ['table'],
    ]);
    checkEquals(['records', 'live', 'highlights', 'stats', 'versus'], $n['game']['order'], 'unknown keys of the other profile are dropped');
    check($n['game']['slides']['versus']['on'] === false, 'a game slide can be switched off');
    checkEquals(300, $n['game']['slides']['stats']['seconds'], 'seconds are limited');
    checkEquals('idle', $n['game']['mode'], 'mode is kept');
    checkEquals('table', $n['order'][0], 'the tournament profile is independent');
    checkEquals('always', displaySlidesNormalize(['game' => ['mode' => 'sometimes']])['game']['mode'], 'invalid game mode falls back');
    checkEquals(displaySlidesDefaults()['game'], displaySlidesNormalize(['game' => 'junk'])['game'], 'junk falls back to the defaults');
});

test('display slides: save and load', function () {
    $dir = sys_get_temp_dir() . '/darts-slides-' . bin2hex(random_bytes(4));
    mkdir($dir);
    checkEquals(displaySlidesDefaults(), displaySlidesLoad($dir), 'nothing saved: defaults');
    $saved = displaySlidesSave(['order' => ['table', 'bracket'], 'slides' => ['table' => ['seconds' => 25]], 'board_mode' => 'off'], $dir);
    checkEquals(25, $saved['slides']['table']['seconds'], 'save answers the saved settings');
    $loaded = displaySlidesLoad($dir);
    checkEquals($saved, $loaded, 'load returns what was saved');
    checkEquals('table', $loaded['order'][0], 'order is stored');
    file_put_contents(displaySlidesFile($dir), '{not json');
    checkEquals(displaySlidesDefaults(), displaySlidesLoad($dir), 'a broken file falls back to the defaults');
    @unlink(displaySlidesFile($dir));
    @rmdir($dir);
});
