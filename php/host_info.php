<?php
// Network address of the device that runs the app, for the QR code of the phone keypad.
// Inside the container only the Pi host knows its LAN address. The kiosk session on the Pi publishes it in the
// shared folder data/display/host.txt (see scripts/pi/kiosk-session.sh); elsewhere there is no such file.
//
//   GET  -> {"hostname": "dartscorator", "ips": ["192.168.1.20"]}   (both empty when unknown)

header('Content-Type: application/json');
header('Cache-Control: no-store');

$file = __DIR__ . '/../data/display/host.txt';
$info = ['hostname' => '', 'ips' => []];

foreach (is_file($file) ? (file($file, FILE_IGNORE_NEW_LINES) ?: []) : [] as $line) {
    if (preg_match('/^hostname=([A-Za-z0-9-]{1,63})$/', $line, $m)) {
        $info['hostname'] = $m[1];
    } elseif (preg_match('/^ip=(\d{1,3}(?:\.\d{1,3}){3})$/', $line, $m) && filter_var($m[1], FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        $info['ips'][] = $m[1];
    }
}

echo json_encode($info);
