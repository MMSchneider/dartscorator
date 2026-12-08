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

// Charts for the e-mail reports, drawn with GD as PNG (e-mail clients do not run JavaScript or show inline SVG).
// The text uses a TrueType font when one is installed (the Docker image installs DejaVu), otherwise GD's built-in font.

const CHART_PALETTE = [
    [76, 154, 255],   // blue
    [52, 201, 139],   // green
    [245, 166, 35],   // amber
    [167, 139, 250],  // purple
    [255, 93, 108],   // red
    [45, 190, 210],   // teal
];

function chartFontFile(): ?string
{
    foreach (['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/dejavu/DejaVuSans.ttf',
        'C:\\Windows\\Fonts\\arial.ttf', '/Library/Fonts/Arial.ttf'] as $file) {
        if (is_file($file)) {
            return $file;
        }
    }
    return null;
}

function chartText($img, float $size, int $x, int $y, int $color, string $text, string $align = 'left'): void
{
    $font = chartFontFile();
    if ($font && function_exists('imagettftext')) {
        $box = imagettfbbox($size, 0, $font, $text);
        $width = $box[2] - $box[0];
        $left = $align === 'right' ? $x - $width : ($align === 'center' ? (int) ($x - $width / 2) : $x);
        imagettftext($img, $size, 0, $left, $y, $color, $font, $text);
        return;
    }
    $charWidth = imagefontwidth(3);
    $width = strlen($text) * $charWidth;
    $left = $align === 'right' ? $x - $width : ($align === 'center' ? (int) ($x - $width / 2) : $x);
    imagestring($img, 3, $left, $y - 12, $text, $color);
}

// Line chart of the game averages over time.
// $series = [['name' => 'Mike', 'points' => [['ts' => unixTimestamp, 'avg' => average], ...]], ...]. Returns PNG bytes or null.
function chartAverageTrend(array $series, int $width = 820, int $height = 540): ?string
{
    if (!function_exists('imagecreatetruecolor') || !$series) {
        return null;
    }
    $all = [];
    foreach ($series as $s) {
        foreach ($s['points'] as $pt) {
            $all[] = $pt;
        }
    }
    if (!$all) {
        return null;
    }

    $img = imagecreatetruecolor($width, $height);
    imageantialias($img, true);
    $white = imagecolorallocate($img, 255, 255, 255);
    $grid = imagecolorallocate($img, 228, 232, 238);
    $axis = imagecolorallocate($img, 120, 128, 140);
    $text = imagecolorallocate($img, 70, 78, 92);
    imagefilledrectangle($img, 0, 0, $width, $height, $white);

    $fontSize = 21;
    $left = 92;
    $right = 28;
    $legendHeight = 66;
    $top = $legendHeight + 18;
    $bottom = 72;
    $plotW = $width - $left - $right;
    $plotH = $height - $top - $bottom;

    $values = array_column($all, 'avg');
    $minV = max(0, floor((min($values) - 5) / 10) * 10);
    $maxV = ceil((max($values) + 5) / 10) * 10;
    if ($maxV - $minV < 20) {
        $maxV = $minV + 20;
    }
    $minT = min(array_column($all, 'ts'));
    $maxT = max(array_column($all, 'ts'));
    $span = max(1, $maxT - $minT);
    $singleTime = $maxT === $minT;

    $xFor = function ($t) use ($left, $plotW, $minT, $span, $singleTime) {
        return $singleTime ? $left + $plotW / 2 : $left + ($t - $minT) / $span * $plotW;
    };
    $yFor = function ($v) use ($top, $plotH, $minV, $maxV) {
        return $top + $plotH - ($v - $minV) / ($maxV - $minV) * $plotH;
    };

    // Horizontal grid with labels
    $step = ($maxV - $minV) <= 40 ? 10 : 20;
    for ($v = $minV; $v <= $maxV; $v += $step) {
        $y = (int) $yFor($v);
        imageline($img, $left, $y, $width - $right, $y, $grid);
        chartText($img, $fontSize, $left - 12, $y + 6, $text, (string) $v, 'right');
    }
    imageline($img, $left, $top + $plotH, $width - $right, $top + $plotH, $axis);

    // Date labels (start, middle, end)
    $labelTs = $singleTime ? [$minT] : [$minT, (int) (($minT + $maxT) / 2), $maxT];
    $format = $span > 86400 * 200 ? 'M Y' : 'd M';
    foreach ($labelTs as $i => $t) {
        $align = $singleTime ? 'center' : ($i === 0 ? 'left' : ($i === 2 ? 'right' : 'center'));
        $x = (int) ($singleTime ? $left + $plotW / 2 : ($i === 0 ? $left : ($i === 2 ? $left + $plotW : $left + $plotW / 2)));
        chartText($img, $fontSize, $x, $top + $plotH + 44, $text, date($format, $t), $align);
    }

    // Lines, points and legend
    $legendX = $left;
    foreach ($series as $i => $s) {
        $c = CHART_PALETTE[$i % count(CHART_PALETTE)];
        $color = imagecolorallocate($img, $c[0], $c[1], $c[2]);
        $pts = [];
        foreach ($s['points'] as $pt) {
            $pts[] = [$xFor($pt['ts']), $yFor($pt['avg'])];
        }
        imagesetthickness($img, 5);
        for ($k = 1; $k < count($pts); $k++) {
            imageline($img, (int) $pts[$k - 1][0], (int) $pts[$k - 1][1], (int) $pts[$k][0], (int) $pts[$k][1], $color);
        }
        imagesetthickness($img, 1);
        foreach ($pts as $pt) {
            imagefilledellipse($img, (int) $pt[0], (int) $pt[1], 16, 16, $color);
            imagefilledellipse($img, (int) $pt[0], (int) $pt[1], 7, 7, $white);
        }
        // Legend
        imagefilledrectangle($img, $legendX, 24, $legendX + 26, 38, $color);
        $label = function_exists('mb_strimwidth') ? mb_strimwidth($s['name'], 0, 13, '.') : (strlen($s['name']) > 13 ? substr($s['name'], 0, 12) . '.' : $s['name']);
        chartText($img, $fontSize, $legendX + 36, 40, $text, $label);
        $legendX += 36 + (int) (strlen($label) * $fontSize * 0.62) + 30;
    }

    ob_start();
    imagepng($img, null, 6);
    $png = ob_get_clean();
    imagedestroy($img);
    return $png ?: null;
}
