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


function logMessage($message, $variable = null) {
    $logDir = __DIR__ . '/../logs';
    $logFile = $logDir . '/log.txt';

    // Create logs directory if it doesn't exist
    if (!is_dir($logDir)) {
        mkdir($logDir, 0777, true);
    }

    // Get the calling function's name and file
    $backtrace = debug_backtrace();
    $callingFunction = isset($backtrace[1]['function']) ? $backtrace[1]['function'] : 'global scope';
    $callingFile = isset($backtrace[1]['file']) ? basename($backtrace[1]['file']) : 'unknown file';
    $callingLine = isset($backtrace[1]['line']) ? $backtrace[1]['line'] : 'unknown line';

    // Format the log message
    $timestamp = date('Y-m-d H:i:s');
    $logEntry = "[$timestamp] [$callingFunction] [$callingFile:$callingLine] $message";
    if ($variable !== null) {
        $logEntry .= ' ' . print_r($variable, true);
    }
    $logEntry .= PHP_EOL;

    // Append the log message to the log file
    file_put_contents($logFile, $logEntry, FILE_APPEND);
}
?>