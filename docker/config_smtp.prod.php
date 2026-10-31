<?php
// Production (Raspberry Pi) mail config, baked into the image. Values come from the container environment (.env).
return [
    'smtp_host' => getenv('SMTP_HOST') ?: '',
    'smtp_port' => (int) (getenv('SMTP_PORT') ?: 587),
    'smtp_secure' => getenv('SMTP_SECURE') ?: 'tls', // 'tls', 'ssl' or 'none'

    'smtp_username' => getenv('SMTP_USERNAME') ?: '',
    'smtp_password' => getenv('SMTP_PASSWORD') ?: '',

    'from_email' => getenv('SMTP_FROM_EMAIL') ?: '',
    'from_name' => getenv('SMTP_FROM_NAME') ?: 'Dart Scorator',
    'admin_email' => getenv('ADMIN_EMAIL') ?: '',
];
?>
