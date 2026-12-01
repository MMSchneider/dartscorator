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

// Small, non-secret runtime settings needed by browser JavaScript.
header('Content-Type: application/javascript; charset=utf-8');
header('Cache-Control: no-store');

$keyserverPort = filter_var(getenv('KEYSERVER_PORT') ?: 8080, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 65535],
]);
if ($keyserverPort === false) {
    $keyserverPort = 8080;
}

$visionPort = filter_var(getenv('VISION_PORT') ?: 8001, FILTER_VALIDATE_INT, [
    'options' => ['min_range' => 1, 'max_range' => 65535],
]);
if ($visionPort === false) {
    $visionPort = 8001;
}

echo 'window.DartScoratorConfig = Object.freeze(';
echo json_encode(['keyserverPort' => $keyserverPort, 'visionPort' => $visionPort,
    'keyserverProxyPath' => getenv('KEYSERVER_PROXY_PATH') ?: null,
    'visionProxyPath' => getenv('VISION_PROXY_PATH') ?: null,
    'desktopPlatform' => getenv('DARTSCORATOR_DESKTOP_PLATFORM') ?: null], JSON_UNESCAPED_SLASHES);
echo ');';
