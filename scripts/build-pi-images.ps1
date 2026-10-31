param(
    [Parameter(Mandatory)][string]$PiHost,    # ssh host/alias of the NEW docker Pi, e.g. pi@dartscorator.local
    [string]$Folder = 'dartscorator',         # folder in the Pi home directory
    [string]$Platform = 'linux/arm64',        # Pi 3 / 4 / 5 with a 64-bit OS
    [switch]$BuildOnly                        # build the images, do not copy anything to the Pi
)
# Cross-builds the production images on this PC and loads them on the Pi, so the Pi does not need to build anything.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

docker buildx build --platform $Platform -f docker/Dockerfile --target prod -t dartscorator-web:pi --load .
if ($LASTEXITCODE) { throw 'web build failed' }
docker buildx build --platform $Platform -f docker/db/Dockerfile -t dartscorator-db:pi --load .
if ($LASTEXITCODE) { throw 'db build failed' }
docker buildx build --platform $Platform -f docker/keyserver/Dockerfile -t dartscorator-keyserver:pi --load .
if ($LASTEXITCODE) { throw 'keyserver build failed' }
if ($BuildOnly) { return }

ssh $PiHost "mkdir -p ~/$Folder"
if ($LASTEXITCODE) { throw 'ssh failed' }
scp docker-compose.pi.yml "${PiHost}:$Folder/docker-compose.yml"
if ($LASTEXITCODE) { throw 'scp failed' }
scp .env.pi.example "${PiHost}:$Folder/.env.example"
if ($LASTEXITCODE) { throw 'scp failed' }

# cmd is used for the pipe because the PowerShell pipeline would corrupt the binary stream
cmd /c "docker save dartscorator-web:pi dartscorator-db:pi dartscorator-keyserver:pi | ssh $PiHost docker load"
if ($LASTEXITCODE) { throw 'image transfer failed' }
Write-Host "Done. On the Pi: cd ~/$Folder; cp -n .env.example .env; nano .env; docker compose up -d"
