<?php
// Local Docker override of php/config_smtp.php: mail goes to Mailpit (http://localhost:8025), never to the real SMTP server.
return [
    'smtp_host' => 'mailpit',
    'smtp_port' => 1025,
    'smtp_secure' => 'none',

    'smtp_username' => '',
    'smtp_password' => '',

    'from_email' => 'dartscorator@dartscorator.test',
    'from_name' => 'Dart Scorator (local)',
    'admin_email' => 'dev@dartscorator.test',
];
?>
