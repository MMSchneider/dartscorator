# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Create per-user Windows shortcuts and apply the installed browser launch preferences.

# Read the first byte shared with the web process. Older files may end with a newline.
function Test-DesktopFlag([string]$Settings, [string]$Name) {
    $path = Join-Path $Settings $Name
    return (Test-Path -LiteralPath $path -PathType Leaf) -and
        [IO.File]::ReadAllText($path).StartsWith('1')
}

# Initialize the two independent preferences without overwriting existing selections.
function Initialize-DesktopFlags([string]$Settings) {
    New-Item -ItemType Directory -Path $Settings -Force | Out-Null
    foreach ($name in @('desktop-autostart', 'desktop-fullscreen')) {
        $path = Join-Path $Settings $name
        if (-not (Test-Path -LiteralPath $path)) { [IO.File]::WriteAllText($path, '0') }
    }
}

# Install or remove the app's Desktop, Start menu and Startup links. Leave unrelated links alone.
function Set-DesktopShortcuts([string]$Name, [string]$Entry, [string]$Icon, [string]$OpenArguments = '', [switch]$Remove) {
    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in @('DesktopDirectory', 'Programs', 'Startup')) {
        $directory = [Environment]::GetFolderPath($folder)
        if (-not $directory) { continue }
        $path = Join-Path $directory "$Name.lnk"
        $shortcut = $shell.CreateShortcut($path)
        if ((Test-Path -LiteralPath $path) -and -not $shortcut.Arguments.Contains("-File `"$Entry`"")) { continue }
        if ($Remove) {
            if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
            continue
        }
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
        $startup = if ($folder -eq 'Startup') { ' -AutoStart' } else { '' }
        $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Entry`" -Action Open$OpenArguments$startup"
        $shortcut.WorkingDirectory = Split-Path -Parent $Entry
        $shortcut.IconLocation = "$Icon,0"
        $shortcut.Save()
    }
}

# Open a regular browser window or a Chromium/Firefox kiosk using a separate profile.
function Open-DesktopBrowser([string]$Url, [string]$Settings) {
    if (Test-DesktopFlag $Settings 'desktop-fullscreen') {
        $roots = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA) | Where-Object { $_ }
        foreach ($relative in @('Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe', 'Mozilla Firefox\firefox.exe')) {
            foreach ($root in $roots) {
                $browser = Join-Path $root $relative
                if (-not (Test-Path -LiteralPath $browser -PathType Leaf)) { continue }
                $profile = Join-Path $Settings ("browser-" + [IO.Path]::GetFileNameWithoutExtension($browser))
                New-Item -ItemType Directory -Path $profile -Force | Out-Null
                $arguments = if ($browser.EndsWith('firefox.exe')) {
                    "-no-remote -profile `"$profile`" --kiosk $Url"
                } else {
                    "--user-data-dir=`"$profile`" --no-first-run --kiosk $Url"
                }
                Start-Process -FilePath $browser -ArgumentList $arguments -WindowStyle Normal
                return
            }
        }
        Write-Warning 'Fullscreen mode requires Edge, Chrome or Firefox.'
    }
    Start-Process $Url
}
