<?php
// Copy to config_smtp.php and fill in the real password. config_smtp.php is not tracked by git.
return [
    'smtp_host' => 'smtp.strato.de',
    'smtp_port' => 587, // TLS port (587) or SSL port (465)
    'smtp_secure' => 'tls', // 'tls' or 'ssl'

    'smtp_username' => 'dartscorator@dubmajor.de',
    'smtp_password' => 'CHANGE_ME',

    'from_email' => 'dartscorator@dubmajor.de',
    'from_name' => 'Dart Scorator',
    'admin_email' => 'mike@unteresholz.de',
];
?>
