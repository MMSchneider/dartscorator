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

param([switch]$DryRun)
# Deploys the working tree to /var/www/html on the Pi. Run only when you want to update the live system.
# Keeps the target's database/mail configuration and runtime data. A backup of the live code is kept in ~/backups on the Pi.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$excludes = @('.git', '.gitignore', 'scripts', 'logs', 'node_modules', 'php/config.php',
    'php/config_smtp.php', 'sql/darts-dump.sql', 'sql/backup', 'data/database_backups', 'audio/events',
    'data/mail_settings.json*', 'data/sound_settings.json', 'data/live_state.json',
    'data/tournament_secret', 'data/remote_keys*', 'data/live_state-*.json', '.vscode', 'docker',
    'docs', 'docker-compose.yml', 'docker-compose.pi.yml', '.env', '.env.*', '.dockerignore',
    'README.md', 'bootstrap.sh', 'install.sh', 'Install-DartScorator.cmd') |
    ForEach-Object { "--exclude=$_" }

if ($DryRun) {
    cmd /c "tar -czf - $($excludes -join ' ') . | tar -tzf -" | Where-Object { $_ -notmatch '/$' }
    return
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
ssh dartscorator "mkdir -p ~/backups && cd /var/www/html && tar czf ~/backups/html-$stamp.tgz --exclude=./audio ."
if ($LASTEXITCODE) { throw 'Backup failed, aborting deploy' }

$ex = $excludes -join ' '
cmd /c "tar -czf - $ex . | ssh dartscorator ""cd /var/www/html && sudo tar xzf - --no-same-permissions --owner=www-data --group=www-data"""
if ($LASTEXITCODE) { throw 'Deploy failed' }
Write-Host "Deployed. Backup: ~/backups/html-$stamp.tgz on the Pi"
