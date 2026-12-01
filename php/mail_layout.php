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

// Building blocks for the HTML e-mails. E-mail clients are stuck in the past: layout is made of tables, all styling is
// inline (a small <style> block only adds the mobile adjustments), no JavaScript, no web fonts, no flex/grid.
// All text passed in is escaped here (mailH), so callers hand over plain text.

const MAIL_COLORS = [
    'page' => '#eef1f5', 'card' => '#ffffff', 'ink' => '#1f2733', 'muted' => '#6b7685', 'line' => '#e6eaf0',
    'head' => '#11161d', 'accent' => '#2f7bf5', 'green' => '#17794f', 'greenbg' => '#e8f7f0', 'amber' => '#b36b00',
    'amberbg' => '#fff4dd', 'red' => '#c5303c', 'redbg' => '#fdecee', 'soft' => '#f5f7fa',
];
const MAIL_FONT = "'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";

function mailH($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

// Shortens a name to $max characters (multibyte-safe where the mbstring extension exists)
function mailShorten(string $text, int $max): string
{
    if (function_exists('mb_strimwidth')) {
        return mb_strimwidth($text, 0, $max, '.');
    }
    return strlen($text) > $max ? substr($text, 0, $max - 1) . '.' : $text;
}

function mailDate(int $ts, bool $withTime = false): string
{
    return date($withTime ? 'D, j M Y \a\t H:i' : 'D, j M Y', $ts);
}

function mailNumber($value, int $decimals = 0): string
{
    return number_format((float) $value, $decimals, '.', ',');
}

function mailDocument(string $title, string $preheader, string $inner): string
{
    $c = MAIL_COLORS;
    return '<!DOCTYPE html>
<html lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>' . mailH($title) . '</title>
<style>
  body { margin:0; padding:0; background:' . $c['page'] . '; -webkit-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  img { border:0; max-width:100%; height:auto; }
  @media only screen and (max-width:660px) {
    .wrap { width:100% !important; }
    .pad { padding-left:16px !important; padding-right:16px !important; }
    .kpi { padding:0 6px 6px 0 !important; }
    .kp { padding:10px 9px 8px 9px !important; }
    .kv { font-size:21px !important; line-height:25px !important; }
    .kl { font-size:10px !important; line-height:13px !important; letter-spacing:.3px !important; }
    .ks { font-size:11px !important; }
    .c { padding:8px 6px !important; }
    .big { font-size:28px !important; }
    .hide-sm { display:none !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:' . $c['page'] . ';">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:' . $c['page'] . ';">' . mailH($preheader) . '&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' . $c['page'] . '">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="wrap" width="640" cellpadding="0" cellspacing="0" border="0" style="width:640px;max-width:640px;table-layout:fixed;font-family:' . MAIL_FONT . ';color:' . $c['ink'] . ';">
' . $inner . '
</table>
</td></tr>
</table>
</body>
</html>';
}

// Dark title band of the mail
function mailHeader(string $kicker, string $title, string $subtitle = ''): string
{
    $c = MAIL_COLORS;
    return '<tr><td class="pad" bgcolor="' . $c['head'] . '" style="background-color:' . $c['head'] . ';padding:28px 32px 26px 32px;border-radius:14px 14px 0 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="font-size:12px;letter-spacing:2px;font-weight:700;color:#7fb2ff;text-transform:uppercase;font-family:' . MAIL_FONT . ';">&#9679; DART SCORATOR &nbsp;&middot;&nbsp; ' . mailH($kicker) . '</td></tr>
<tr><td class="big" style="padding-top:10px;font-size:32px;line-height:38px;font-weight:800;color:#ffffff;font-family:' . MAIL_FONT . ';">' . mailH($title) . '</td></tr>'
        . ($subtitle !== '' ? '<tr><td style="padding-top:8px;font-size:15px;line-height:22px;color:#aab4c3;font-family:' . MAIL_FONT . ';">' . mailH($subtitle) . '</td></tr>' : '') . '
</table>
</td></tr>
<tr><td height="4" bgcolor="' . $c['accent'] . '" style="background-color:' . $c['accent'] . ';font-size:0;line-height:0;">&nbsp;</td></tr>';
}

// White card with a heading; $inner is HTML
function mailSection(string $title, string $inner, string $subtitle = ''): string
{
    $c = MAIL_COLORS;
    return '<tr><td class="pad" bgcolor="' . $c['card'] . '" style="background-color:' . $c['card'] . ';padding:26px 32px 6px 32px;border-top:1px solid ' . $c['line'] . ';">
<div style="font-size:19px;line-height:24px;font-weight:800;color:' . $c['ink'] . ';font-family:' . MAIL_FONT . ';">' . mailH($title) . '</div>'
        . ($subtitle !== '' ? '<div style="font-size:13px;line-height:19px;color:' . $c['muted'] . ';padding-top:3px;font-family:' . MAIL_FONT . ';">' . mailH($subtitle) . '</div>' : '') . '
<div style="padding-top:14px;padding-bottom:20px;">' . $inner . '</div>
</td></tr>';
}

function mailFooter(string $text): string
{
    $c = MAIL_COLORS;
    return '<tr><td class="pad" bgcolor="' . $c['soft'] . '" style="background-color:' . $c['soft'] . ';padding:22px 32px;border-top:1px solid ' . $c['line'] . ';border-radius:0 0 14px 14px;text-align:center;font-size:12px;line-height:18px;color:' . $c['muted'] . ';font-family:' . MAIL_FONT . ';">'
        . $text . '</td></tr>';
}

// Row of figures: $items = [['value' => '12', 'label' => 'Games', 'sub' => 'optional'], ...], three per row
function mailKpis(array $items, int $perRow = 3): string
{
    $c = MAIL_COLORS;
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    foreach (array_chunk($items, $perRow) as $row) {
        $html .= '<tr>';
        foreach ($row as $item) {
            $html .= '<td class="kpi" width="' . floor(100 / $perRow) . '%" valign="top" style="padding:0 8px 8px 0;">
<table role="presentation" width="100%" height="92" cellpadding="0" cellspacing="0" border="0" bgcolor="' . $c['soft'] . '" style="height:92px;background-color:' . $c['soft'] . ';border:1px solid ' . $c['line'] . ';border-radius:10px;">
<tr><td class="kp" style="padding:14px 14px 12px 14px;">
<div class="kv" style="font-size:26px;line-height:30px;font-weight:800;color:' . $c['ink'] . ';font-family:' . MAIL_FONT . ';">' . mailH($item['value']) . '</div>
<div class="kl" style="font-size:12px;line-height:16px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:' . $c['muted'] . ';padding-top:3px;font-family:' . MAIL_FONT . ';">' . mailH($item['label']) . '</div>'
                . (!empty($item['sub']) ? '<div class="ks" style="font-size:12px;line-height:16px;color:' . $c['muted'] . ';padding-top:2px;font-family:' . MAIL_FONT . ';">' . mailH($item['sub']) . '</div>' : '') . '
</td></tr></table></td>';
        }
        for ($i = count($row); $i < $perRow; $i++) {
            $html .= '<td class="kpi" width="' . floor(100 / $perRow) . '%" style="padding:0 8px 8px 0;">&nbsp;</td>';
        }
        $html .= '</tr>';
    }
    return $html . '</table>';
}

// Data table. $columns = [['label' => 'Player', 'align' => 'left', 'hide' => true (hidden on phones)], ...]
// $rows = [[cell, cell, ...], ...] where a cell is text, or ['html' => '...'], or ['text' => '..', 'best' => true]
function mailTable(array $columns, array $rows, int $fontSize = 14): string
{
    $c = MAIL_COLORS;
    $html = '<div class="scroll" style="overflow-x:auto;-webkit-overflow-scrolling:touch;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ' . $c['line'] . ';border-radius:8px;font-family:' . MAIL_FONT . ';">';
    $html .= '<tr>';
    foreach ($columns as $col) {
        $html .= '<th class="c' . (!empty($col['hide']) ? ' hide-sm' : '') . '" align="' . ($col['align'] ?? 'left') . '" bgcolor="' . $c['soft'] . '" style="background-color:' . $c['soft'] . ';padding:9px 10px;font-size:11px;line-height:14px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:' . $c['muted'] . ';border-bottom:1px solid ' . $c['line'] . ';white-space:nowrap;">' . mailH($col['label']) . '</th>';
    }
    $html .= '</tr>';
    foreach ($rows as $i => $row) {
        $html .= '<tr>';
        foreach ($row as $k => $cell) {
            $align = $columns[$k]['align'] ?? 'left';
            $style = 'padding:9px 10px;font-size:' . $fontSize . 'px;line-height:19px;color:' . $c['ink'] . ';border-bottom:1px solid ' . $c['line'] . ';';
            $bg = '';
            if (is_array($cell) && !empty($cell['best'])) {
                $style .= 'background-color:' . $c['greenbg'] . ';color:' . $c['green'] . ';font-weight:700;';
                $bg = ' bgcolor="' . $c['greenbg'] . '"';
            }
            if ($k === 0) {
                $style .= 'font-weight:700;';
            }
            $content = is_array($cell) ? ($cell['html'] ?? mailH($cell['text'] ?? '')) : mailH($cell);
            $html .= '<td class="c' . (!empty($columns[$k]['hide']) ? ' hide-sm' : '') . '" align="' . $align . '"' . $bg . ' style="' . $style . '">' . $content . '</td>';
        }
        $html .= '</tr>';
    }
    return $html . '</table></div>';
}

// Horizontal bars: $items = [['label' => 'Mike', 'value' => 62.4, 'display' => '62.4', 'color' => '#2f7bf5'], ...]
function mailBars(array $items, ?float $max = null): string
{
    $c = MAIL_COLORS;
    $max = $max ?? max(1.0, max(array_column($items, 'value')));
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    foreach ($items as $item) {
        $pct = max(2, min(100, (int) round($item['value'] / $max * 100)));
        $color = $item['color'] ?? $c['accent'];
        $html .= '<tr>
<td width="26%" style="padding:5px 10px 5px 0;font-size:14px;line-height:18px;font-weight:600;color:' . $c['ink'] . ';font-family:' . MAIL_FONT . ';white-space:nowrap;overflow:hidden;">' . mailH($item['label']) . '</td>
<td style="padding:5px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' . $c['soft'] . '" style="background-color:' . $c['soft'] . ';border-radius:6px;"><tr>
<td width="' . $pct . '%" bgcolor="' . $color . '" height="14" style="background-color:' . $color . ';height:14px;line-height:14px;font-size:1px;border-radius:6px;">&nbsp;</td>
<td style="font-size:1px;line-height:14px;">&nbsp;</td></tr></table></td>
<td width="14%" align="right" style="padding:5px 0 5px 10px;font-size:14px;line-height:18px;font-weight:700;color:' . $c['ink'] . ';font-family:' . MAIL_FONT . ';white-space:nowrap;">' . mailH($item['display']) . '</td>
</tr>';
    }
    return $html . '</table>';
}

// Last results as coloured boxes, oldest first: W / L
function mailFormBoxes(array $results): string
{
    $c = MAIL_COLORS;
    if (!$results) {
        return '<span style="color:' . $c['muted'] . ';">-</span>';
    }
    $html = '<span style="white-space:nowrap;">';
    foreach ($results as $r) {
        $win = $r === 'W';
        $html .= '<span style="display:inline-block;width:20px;height:20px;line-height:20px;margin-right:3px;border-radius:4px;text-align:center;font-size:11px;font-weight:800;background-color:'
            . ($win ? '#2fbf86' : '#e9edf3') . ';color:' . ($win ? '#ffffff' : '#6b7685') . ';">' . ($win ? 'W' : 'L') . '</span>';
    }
    return $html . '</span>';
}

function mailBadge(string $text, string $bg, string $color): string
{
    return '<span style="display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;line-height:16px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;background-color:'
        . $bg . ';color:' . $color . ';">' . mailH($text) . '</span>';
}

const MAIL_ICONS = [
    'trophy' => '&#127942;', 'up' => '&#128200;', 'down' => '&#128201;', 'star' => '&#11088;', 'bullseye' => '&#127919;',
    'target' => '&#127937;', 'versus' => '&#9876;&#65039;', 'fire' => '&#128293;', 'flag' => '&#128681;', 'clock' => '&#9201;&#65039;',
    'info' => '&#8505;&#65039;',
];

// "Highlights": icon + sentence per row. $insights = [['icon' => 'trophy', 'text' => '...'], ...]
function mailInsights(array $insights): string
{
    $c = MAIL_COLORS;
    if (!$insights) {
        return '<div style="font-size:14px;color:' . $c['muted'] . ';">Nothing special to report this time.</div>';
    }
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">';
    foreach ($insights as $i) {
        $html .= '<tr><td width="34" valign="top" style="padding:7px 0;font-size:18px;line-height:22px;">' . (MAIL_ICONS[$i['icon']] ?? MAIL_ICONS['info']) . '</td>
<td valign="top" style="padding:7px 0;font-size:15px;line-height:22px;color:' . $c['ink'] . ';font-family:' . MAIL_FONT . ';border-bottom:1px solid ' . $c['line'] . ';">' . mailH($i['text']) . '</td></tr>';
    }
    return $html . '</table>';
}

// Inline image (the PNG is attached with the given content id)
function mailImage(string $cid, string $alt, int $width = 576): string
{
    return '<img src="cid:' . mailH($cid) . '" width="' . $width . '" alt="' . mailH($alt) . '" style="display:block;width:100%;max-width:' . $width . 'px;height:auto;border:1px solid ' . MAIL_COLORS['line'] . ';border-radius:8px;">';
}

function mailParagraph(string $text): string
{
    return '<div style="font-size:14px;line-height:21px;color:' . MAIL_COLORS['muted'] . ';font-family:' . MAIL_FONT . ';">' . mailH($text) . '</div>';
}
