<?php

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