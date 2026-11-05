<?php

// The production backup container runs this at startup and once per hour.
// The endpoint creates at most one automatic backup per local calendar day.
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST['action'] = 'automatic';
require __DIR__ . '/../php/database_backup.php';
