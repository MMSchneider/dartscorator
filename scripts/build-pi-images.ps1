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

param(
    [Parameter(Mandatory)][string]$PiHost,    # ssh host/alias of the NEW docker Pi, e.g. pi@dartscorator.local
    [string]$Folder = 'dartscorator',         # folder in the Pi home directory
    [string]$Platform = 'linux/arm64',        # Pi 3 / 4 / 5 with a 64-bit OS
    [switch]$BuildOnly,                       # build the images, do not copy anything to the Pi
    [switch]$Legacy                           # build images for a retained MariaDB installation
)
# Cross-builds the production images on this PC and loads them on the Pi, so the Pi does not need to build anything.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$webTarget = if ($Legacy) { 'prod' } else { 'sqlite' }
$webImage = if ($Legacy) { 'dartscorator-web:pi' } else { 'dartscorator-web:sqlite' }
docker buildx build --platform $Platform -f docker/Dockerfile --target $webTarget -t $webImage --load .
if ($LASTEXITCODE) { throw 'web build failed' }
$images = @($webImage, 'dartscorator-keyserver:pi')
if ($Legacy) {
    docker buildx build --platform $Platform -f docker/db/Dockerfile -t dartscorator-db:pi --load .
    if ($LASTEXITCODE) { throw 'db build failed' }
    $images += 'dartscorator-db:pi'
}
docker buildx build --platform $Platform -f docker/keyserver/Dockerfile -t dartscorator-keyserver:pi --load .
if ($LASTEXITCODE) { throw 'keyserver build failed' }
if ($BuildOnly) { return }

ssh $PiHost "mkdir -p ~/$Folder"
if ($LASTEXITCODE) { throw 'ssh failed' }
scp docker-compose.pi.yml "${PiHost}:$Folder/docker-compose.yml"
if ($LASTEXITCODE) { throw 'scp failed' }
if (-not $Legacy) {
    scp docker-compose.sqlite.yml "${PiHost}:$Folder/docker-compose.sqlite.yml"
    if ($LASTEXITCODE) { throw 'scp failed' }
}
scp .env.pi.example "${PiHost}:$Folder/.env.example"
if ($LASTEXITCODE) { throw 'scp failed' }

# cmd is used for the pipe because the PowerShell pipeline would corrupt the binary stream
cmd /c "docker save $($images -join ' ') | ssh $PiHost docker load"
if ($LASTEXITCODE) { throw 'image transfer failed' }
if ($Legacy) {
    Write-Host "Done. On the Pi: cd ~/$Folder; cp -n .env.example .env; nano .env; docker compose up -d"
} else {
    Write-Host "Done. On the Pi: cd ~/$Folder; cp -n .env.example .env; nano .env"
    Write-Host 'Set DARTSCORATOR_SQLITE_MODE=fresh for an empty installation or imported after validating the imported database.'
    Write-Host 'Start with: docker compose -f docker-compose.yml -f docker-compose.sqlite.yml up -d --no-build web vision keyserver'
}
