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

/**
 * Helper function to send email using PHPMailer
 * This requires the PHPMailer library to be installed: 
 * Composer: composer require phpmailer/phpmailer
 * Or manual download from https://github.com/PHPMailer/PHPMailer
 */

// If PHPMailer is not available via autoloader, uncomment these lines and specify the correct path
// require 'path/to/PHPMailer/src/Exception.php';
// require 'path/to/PHPMailer/src/PHPMailer.php';
// require 'path/to/PHPMailer/src/SMTP.php';

use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;
use PHPMailer\PHPMailer\SMTP;

function sendMailWithPHPMailer($to, $subject, $htmlBody, $smtpConfig, $cc = []) {
    require 'log.php'; // Include the log function
    
    try {
        $mail = new PHPMailer(true); // true enables exceptions
        
        // Server settings
        $mail->isSMTP();
        $mail->Host = $smtpConfig['smtp_host'];
        $mail->Port = $smtpConfig['smtp_port'];
        
        // Security settings
        if (!empty($smtpConfig['smtp_secure']) && $smtpConfig['smtp_secure'] != 'none') {
            $mail->SMTPSecure = strtolower($smtpConfig['smtp_secure']);
        }
        
        // Authentication
        if (!empty($smtpConfig['smtp_username']) && !empty($smtpConfig['smtp_password'])) {
            $mail->SMTPAuth = true;
            $mail->Username = $smtpConfig['smtp_username'];
            $mail->Password = $smtpConfig['smtp_password'];
        }
        
        // Enable verbose debug output
        $mail->SMTPDebug = SMTP::DEBUG_OFF; // Change to DEBUG_SERVER for troubleshooting
        
        // Set who the message is from
        $mail->setFrom($smtpConfig['from_email'], $smtpConfig['from_name']);
        
        // Add recipients
        $mail->addAddress($to);
        
        // Add CC recipients
        foreach ($cc as $ccEmail) {
            if (!empty($ccEmail)) {
                $mail->addCC($ccEmail);
            }
        }
        
        // Set email format to HTML
        $mail->isHTML(true);
        $mail->Subject = $subject;
        $mail->Body = $htmlBody;
        
        // Create plain text version
        $mail->AltBody = strip_tags(str_replace(['<br>', '<br/>', '<br />', '</p>'], "\n", $htmlBody));
        
        // Send the email
        $mail->send();
        logMessage("PHPMailer", "Email sent successfully to $to");
        return true;
        
    } catch (Exception $e) {
        logMessage("PHPMailer Error", $mail->ErrorInfo);
        return false;
    }
}
?>
