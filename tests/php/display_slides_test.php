<?php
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
