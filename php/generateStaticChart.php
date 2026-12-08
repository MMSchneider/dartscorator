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

// Add error logging to help debugging
function logChartError($message, $data = null) {
    $logDir = __DIR__ . '/../logs';
    $logFile = $logDir . '/chart_errors.log';
    
    // Create logs directory if it doesn't exist
    if (!is_dir($logDir)) {
        mkdir($logDir, 0777, true);
    }
    
    // Format the log message
    $timestamp = date('Y-m-d H:i:s');
    $logEntry = "[$timestamp] $message";
    if ($data !== null) {
        $logEntry .= ' ' . print_r($data, true);
    }
    $logEntry .= PHP_EOL;
    
    // Append the log message to the log file
    file_put_contents($logFile, $logEntry, FILE_APPEND);
}

// Set proper content type for JSON response
header('Content-Type: application/json');

try {
    // Load configuration
    $config = require '../php/config.php';

    // Create database connection
    $conn = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);

    // Check connection
    if ($conn->connect_error) {
        logChartError("Database connection failed", $conn->connect_error);
        die(json_encode(['error' => 'Connection failed: ' . $conn->connect_error]));
    }

    // Get player IDs from the request
    $playerIds = isset($_GET['players']) ? $_GET['players'] : null;

    // Validate input
    if (!$playerIds) {
        logChartError("No player IDs provided", $_GET);
        die(json_encode(['error' => 'No player IDs provided']));
    }

    // Process player IDs (can be comma-separated list)
    $playerIdArray = explode(',', $playerIds);
    logChartError("Processing player IDs", $playerIdArray);

    // Prepare placeholder for SQL IN clause
    $placeholders = str_repeat('?,', count($playerIdArray) - 1) . '?';

    // Prepare SQL query to get player averages
    $sql = "SELECT player_id, player_name, game_id, date_time, game_average 
            FROM player_averages 
            WHERE player_id IN ($placeholders)
            ORDER BY date_time ASC";

    // Prepare statement
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        logChartError("Prepare statement failed", $conn->error);
        die(json_encode(['error' => 'Prepare statement failed: ' . $conn->error]));
    }

    // Bind parameters dynamically
    $types = str_repeat('i', count($playerIdArray)); // All parameters are integers
    $stmt->bind_param($types, ...$playerIdArray);

    // Execute statement
    if (!$stmt->execute()) {
        logChartError("Execute statement failed", $stmt->error);
        die(json_encode(['error' => 'Execute statement failed: ' . $stmt->error]));
    }

    // Get results
    $result = $stmt->get_result();

    // Check if we have any data
    if ($result->num_rows == 0) {
        logChartError("No data found for players", $playerIdArray);
        // Instead of error, return a placeholder image
        $placeholderImage = createPlaceholderChart("No player data available");
        echo json_encode(['image' => base64_encode($placeholderImage)]);
        exit;
    }

    // Prepare data for chart
    $data = [];
    $playerNames = [];
    $maxPoints = 0;

    // Group data by player
    while ($row = $result->fetch_assoc()) {
        $playerId = $row['player_id'];
        $playerNames[$playerId] = $row['player_name'];
        
        if (!isset($data[$playerId])) {
            $data[$playerId] = [];
        }
        
        $data[$playerId][] = floatval($row['game_average']);
        
        // Update max points count
        $maxPoints = max($maxPoints, count($data[$playerId]));
    }

    // Close database connection
    $stmt->close();
    $conn->close();

    // Create image
    $width = 800;
    $height = 400;
    $padding = 50;

    // Create image resource
    $image = imagecreatetruecolor($width, $height);
    if (!$image) {
        logChartError("Failed to create image resource");
        die(json_encode(['error' => 'Failed to create image resource']));
    }

    // Define colors
    $backgroundColor = imagecolorallocate($image, 43, 58, 66); // Dark blue-gray
    $gridColor = imagecolorallocate($image, 100, 100, 100); // Gray
    $textColor = imagecolorallocate($image, 255, 255, 255); // White
    $titleColor = imagecolorallocate($image, 255, 255, 255); // White

    // Player colors
    $playerColors = [
        imagecolorallocate($image, 54, 162, 235),   // Blue
        imagecolorallocate($image, 255, 99, 132),   // Red
        imagecolorallocate($image, 75, 192, 192),   // Teal
        imagecolorallocate($image, 255, 159, 64),   // Orange
        imagecolorallocate($image, 153, 102, 255),  // Purple
        imagecolorallocate($image, 255, 205, 86),   // Yellow
        imagecolorallocate($image, 201, 203, 207),  // Gray
    ];

    // Fill background
    imagefill($image, 0, 0, $backgroundColor);

    // Draw border
    imagerectangle($image, 0, 0, $width - 1, $height - 1, $gridColor);

    // Draw title
    $title = "Player Averages History";
    $titleFontSize = 5; // Use a valid font size (1-5)
    $titleX = 20;
    $titleY = 20;
    imagestring($image, $titleFontSize, $titleX, $titleY, $title, $titleColor);

    // Draw axes
    $chartTop = $padding + 20; // Add space for title
    $chartBottom = $height - $padding;
    $chartLeft = $padding + 20; // Add space for y-axis labels
    $chartRight = $width - $padding;
    $chartWidth = $chartRight - $chartLeft;
    $chartHeight = $chartBottom - $chartTop;

    // Draw x and y axes
    imageline($image, $chartLeft, $chartBottom, $chartRight, $chartBottom, $gridColor); // x-axis
    imageline($image, $chartLeft, $chartTop, $chartLeft, $chartBottom, $gridColor); // y-axis

    // Find the max average value for scaling
    $maxAverage = 0;
    foreach ($data as $playerData) {
        foreach ($playerData as $average) {
            $maxAverage = max($maxAverage, $average);
        }
    }
    $maxAverage = ceil($maxAverage / 10) * 10; // Round up to nearest 10
    if ($maxAverage == 0) $maxAverage = 100; // Default if no real data

    // Draw grid lines and y-axis labels
    $yStep = $chartHeight / 5;
    for ($i = 0; $i <= 5; $i++) {
        $y = $chartBottom - $i * $yStep;
        imageline($image, $chartLeft, $y, $chartRight, $y, $gridColor);
        
        $label = round($maxAverage * $i / 5);
        imagestring($image, 3, $chartLeft - 30, $y - 7, $label, $textColor);
    }

    // Draw x-axis labels
    $xStep = $chartWidth / max(1, $maxPoints - 1);
    for ($i = 0; $i < $maxPoints; $i++) {
        $x = $chartLeft + $i * $xStep;
        imageline($image, $x, $chartBottom, $x, $chartBottom + 5, $gridColor);
        imagestring($image, 3, $x - 5, $chartBottom + 10, $i + 1, $textColor);
    }

    // Draw axis labels
    imagestring($image, 4, $width / 2 - 40, $height - 20, "Games Played", $textColor);
    imagestringup($image, 4, 10, $height / 2 + 40, "Average", $textColor);

    // Draw data points and lines for each player
    $colorIndex = 0;
    foreach ($data as $playerId => $playerData) {
        $color = $playerColors[$colorIndex % count($playerColors)];
        $colorIndex++;
        
        $points = [];
        for ($i = 0; $i < count($playerData); $i++) {
            $x = $chartLeft + $i * $xStep;
            $y = $chartBottom - ($playerData[$i] / $maxAverage) * $chartHeight;
            $points[] = ['x' => $x, 'y' => $y];
            
            // Draw data point
            imagefilledellipse($image, $x, $y, 8, 8, $color);
        }
        
        // Draw lines connecting points
        for ($i = 1; $i < count($points); $i++) {
            imageline(
                $image,
                $points[$i-1]['x'], $points[$i-1]['y'],
                $points[$i]['x'], $points[$i]['y'],
                $color
            );
        }
    }

    // Draw legend
    $legendY = $chartTop;
    $legendHeight = 20;
    
    foreach ($playerNames as $playerId => $playerName) {
        $legendY += $legendHeight;
        $currentColor = $playerColors[($colorIndex++) % count($playerColors)];
        
        // Draw color square
        imagefilledrectangle($image, $chartRight - 140, $legendY - 8, $chartRight - 125, $legendY + 2, $currentColor);
        
        // Draw player name
        imagestring($image, 3, $chartRight - 120, $legendY - 8, $playerName, $textColor);
    }

    // Output the image as base64
    ob_start();
    imagepng($image);
    $imageData = ob_get_clean();
    imagedestroy($image);

    // Return clean base64 image data, removing any whitespace
    $base64 = base64_encode($imageData);
    echo json_encode(['image' => $base64]);
    
} catch (Exception $e) {
    logChartError("Exception in chart generation", $e->getMessage());
    die(json_encode(['error' => 'Error generating chart: ' . $e->getMessage()]));
}

// Function to create a placeholder chart when no data is available
function createPlaceholderChart($message) {
    $width = 800;
    $height = 400;
    
    $image = imagecreatetruecolor($width, $height);
    $backgroundColor = imagecolorallocate($image, 43, 58, 66); // Dark blue-gray
    $textColor = imagecolorallocate($image, 255, 255, 255); // White
    
    imagefill($image, 0, 0, $backgroundColor);
    
    // Draw message in center of image
    $fontSize = 5; // Valid GD font size (1-5)
    $fontWidth = imagefontwidth($fontSize);
    $fontHeight = imagefontheight($fontSize);
    $textWidth = $fontWidth * strlen($message);
    $textX = ($width - $textWidth) / 2;
    $textY = ($height - $fontHeight) / 2;
    
    imagestring($image, $fontSize, $textX, $textY, $message, $textColor);
    
    // Output the image data
    ob_start();
    imagepng($image);
    $imageData = ob_get_contents();
    ob_end_clean();
    imagedestroy($image);
    
    return $imageData;
}
?>
