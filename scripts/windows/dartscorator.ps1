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

#Requires -Version 5.1
# Install, open, stop, remove or update Dart Scorator and its optional hardware adapters.
[CmdletBinding()]
param(
    [ValidateSet('Install', 'Open', 'Stop', 'Remove', 'Update')]
    [string]$Action = 'Install',
    [string]$Branch,
    [ValidateRange(1024, 65535)]
    [int]$Port,
    [switch]$Lan,
    [switch]$LocalOnly,
    [switch]$VisionSimulation,
    [switch]$VisionCameras,
    [switch]$VisionAi,
    [switch]$UsbKeypad,
    [switch]$All,
    [switch]$InstallNode,
    [switch]$NoBrowser,
    [switch]$Yes,
    [switch]$Quiet,
    [switch]$FromShortcut,
    [switch]$AutoStart
)

$ErrorActionPreference = 'Stop'
$installDir = Join-Path $env:LOCALAPPDATA 'DartScorator'
$envFile = Join-Path $installDir '.env'
$composeFile = Join-Path $installDir 'compose.yml'
$sqliteComposeFile = Join-Path $installDir 'compose.sqlite.yml'
$visionComposeFile = Join-Path $installDir 'compose.vision.yml'
$nativeComposeFile = Join-Path $installDir 'compose.vision-native.yml'
$keyserverComposeFile = Join-Path $installDir 'compose.keyserver.yml'
$keyserverProxyFile = Join-Path $installDir 'keyserver-proxy.conf'
$keyserverRuntime = Join-Path $installDir 'keyserver-runtime'
$keyserverNodeDir = Join-Path $installDir 'keyserver-node'
$keyserverEntry = Join-Path $keyserverRuntime 'keyserver.js'
$keyserverLog = Join-Path $installDir 'keyserver-error.log'
$visionRuntime = Join-Path $installDir 'vision-runtime'
$visionEntry = Join-Path $visionRuntime 'main.py'
$visionPython = Join-Path $visionRuntime '.venv\Scripts\python.exe'
$visionData = Join-Path $installDir 'vision-data'
$visionLog = Join-Path $installDir 'vision-error.log'
$installedScript = Join-Path $installDir 'dartscorator.ps1'
$desktopSettings = Join-Path $installDir 'desktop-settings'
. (Join-Path $PSScriptRoot 'desktop.ps1')
if ($AutoStart -and -not (Test-DesktopFlag $desktopSettings 'desktop-autostart')) { return }
$installLog = Join-Path $installDir 'install.log'
$showDetails = $PSBoundParameters.ContainsKey('Verbose') -and $PSBoundParameters['Verbose']

function Read-SetupChoice([string]$Label, [bool]$Default) {
    $shownDefault = if ($Default) { 'yes' } else { 'no' }
    while ($true) {
        Write-Host "  $Label (yes/no) [$shownDefault]: " -ForegroundColor Cyan -NoNewline
        switch -Regex (Read-Host) {
            '^$' { return $Default }
            '^(y|yes)$' { return $true }
            '^(n|no)$' { return $false }
            default { Write-Host '  Enter yes or no.' -ForegroundColor Yellow }
        }
    }
}

function Invoke-Docker([string[]]$DockerArgs, [switch]$CaptureOutput) {
    $logOutput = $Action -eq 'Install' -and (Test-Path -LiteralPath $installLog)
    $ErrorActionPreference = 'Continue'
    $maxAttempts = 5
    for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
        $contextLocked = $false
        $output = @()
        & $docker --context desktop-linux @DockerArgs 2>&1 | ForEach-Object {
            $line = "$_"
            $captureLine = $CaptureOutput -and $_ -isnot [System.Management.Automation.ErrorRecord]
            if ($line -match 'unable to resolve docker endpoint: context "desktop-linux".*meta\.json:.*being used by another process') {
                $contextLocked = $true
            }
            if ($logOutput) { Add-Content -LiteralPath $installLog -Value $line }
            if ($captureLine) { $output += $line }
            elseif (-not $logOutput -or $showDetails) { Write-Host $line }
        }
        $code = $LASTEXITCODE
        if ($code -eq 0) { return $output }
        # Docker has not reached the daemon when context resolution fails.
        if (-not $contextLocked -or $attempt -eq $maxAttempts) { break }
        $message = "Docker Desktop's Linux context is temporarily locked. Retrying ($attempt/$($maxAttempts - 1))..."
        if ($logOutput) { Add-Content -LiteralPath $installLog -Value $message }
        Write-Host $message -ForegroundColor Yellow
        Start-Sleep -Seconds ([math]::Pow(2, $attempt - 1))
    }

    $failure = if ($contextLocked) {
        'Docker Desktop still cannot read its Linux context file. Restart Docker Desktop, wait for the engine to start, and retry.'
    } else {
        "Docker command failed (exit $code)."
    }
    if ($logOutput) {
        if (-not $showDetails) { Get-Content -LiteralPath $installLog -Tail 12 | Out-Host }
        throw "$failure Full log: $installLog"
    }
    throw "$failure See the output above."
}

# Always use the installed project's name, volume names and persisted listener selection.
function Invoke-Compose([string[]]$ComposeArgs) {
    $files = @('-f', $composeFile)
    if (Test-Path -LiteralPath $nativeComposeFile) {
        $files += @('-f', $nativeComposeFile)
    } elseif (Test-Path -LiteralPath $visionComposeFile) {
        $files += @('-f', $visionComposeFile)
    }
    if (Test-Path -LiteralPath $keyserverComposeFile) { $files += @('-f', $keyserverComposeFile) }
    if (Test-Path -LiteralPath $sqliteComposeFile) { $files += @('-f', $sqliteComposeFile) }
    Invoke-Docker (@('compose', '--project-name', 'dartscorator-windows', '--env-file', $envFile) + $files + $ComposeArgs)
}

# Read installed settings before building images, including the SQLite mode and private database filename.
function Read-InstallSettings([string]$Path) {
    $settings = @{}
    if (Test-Path -LiteralPath $Path) {
        foreach ($line in Get-Content -LiteralPath $Path) {
            if ($line -match '^(DARTSCORATOR_WINDOWS_\w+|DARTSCORATOR_SQLITE_MODE|DARTSCORATOR_SQLITE_FILE)=(.*)$') {
                $settings[$Matches[1]] = $Matches[2]
            }
        }
    }
    return $settings
}

# Keep the legacy services available for rollback and start only the active web and optional camera services.
function Start-InstalledStack {
    $startArgs = @('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '600')
    if (Test-Path -LiteralPath $sqliteComposeFile) {
        $startArgs += 'web'
        if ((Test-Path -LiteralPath $visionComposeFile) -and -not (Test-Path -LiteralPath $nativeComposeFile)) {
            $startArgs += 'vision'
        }
        Invoke-Compose $startArgs
        Invoke-Compose @('stop', 'backup', 'db')
        return
    }
    Invoke-Compose $startArgs
}

function Connect-DockerDesktop {
    Write-Host 'Checking Docker Desktop...'
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    $desktopStarted = $false
    do {
        $engine = & {
            $ErrorActionPreference = 'Continue'
            & $docker --context desktop-linux info --format '{{.OSType}}' 2>$null
        }
        if ($LASTEXITCODE -eq 0 -and $engine -eq 'linux') { return }
        if (-not $desktopStarted) {
            if (Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue) {
                Write-Host 'Waiting for Docker Desktop in Linux container mode...'
            } else {
                Start-Process -FilePath $desktop -WindowStyle Hidden
                Write-Host 'Starting Docker Desktop. Complete its first-run prompts if shown.'
            }
            $desktopStarted = $true
        }
        Start-Sleep -Seconds 3
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Docker Desktop is unavailable. Open it, finish any setup prompts, and switch to Linux containers before retrying.'
}

function New-DatabasePassword {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $random.GetBytes($bytes)
        return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    } finally {
        $random.Dispose()
    }
}

# Build the selected listener from a clean staging context that excludes installed credentials and data.
function Build-Images([string]$Source, [string]$SqliteMode) {
    # Stage the web assets and schema without local database dumps, runtime data or SMTP credentials.
    $tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
    $context = Join-Path $tempParent ('DartScorator-build-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $context | Out-Null
    try {
        foreach ($dir in @('audio', 'commentary', 'css', 'images', 'js', 'public', 'src', 'vendor')) {
            Copy-Item -LiteralPath (Join-Path $Source $dir) -Destination $context -Recurse
        }
        foreach ($dir in @('data', 'docker', 'docker/db', 'docker/node', 'docs', 'php', 'scripts', 'sql')) {
            New-Item -ItemType Directory -Path (Join-Path $context $dir) | Out-Null
        }
        Get-ChildItem -LiteralPath (Join-Path $Source 'php') |
            Where-Object { $_.Name -notin @('config.php', 'config_smtp.php') } |
            Copy-Item -Destination (Join-Path $context 'php') -Recurse
        foreach ($file in @(
            'data/.htaccess', 'data/limited_dart_finishes_modified.json', 'docker/Dockerfile',
            'docker/config.prod.php', 'docker/config_smtp.prod.php', 'docker/seed-sounds.sh',
            'docker/install-tts.sh', 'docker/install-piper.sh', 'docker/install-kokoro.sh',
            'docker/db/Dockerfile', 'scripts/database-auto-backup.php', 'scripts/restore-mixer-volume.php',
            'scripts/synthesize-kokoro.py', 'docker/run-web.sh', 'dartscorator_commentary_rules.json',
            'docker/node/web.conf', 'docker/node/sqlite-web.conf', 'package.json', 'package-lock.json', 'tsconfig.json',
            'sql/schema.sql', '.dockerignore', 'favicon.ico', 'settings.js', 'VERSION'
        )) {
            Copy-Item -LiteralPath (Join-Path $Source $file) -Destination (Join-Path $context $file)
        }
        Copy-Item -Path (Join-Path $Source '*.html') -Destination $context
        Copy-Item -LiteralPath (Join-Path $Source 'docs/images') -Destination (Join-Path $context 'docs') -Recurse

        if ($SqliteMode -in @('fresh', 'imported')) {
            Invoke-Docker @('build', '--target', 'sqlite', '-f', (Join-Path $context 'docker/Dockerfile'),
                '-t', 'dartscorator-web:windows-sqlite', $context)
        } else {
            Invoke-Docker @('build', '--target', 'prod', '-f', (Join-Path $context 'docker/Dockerfile'),
                '-t', 'dartscorator-web:windows', $context)
            Invoke-Docker @('build', '-f', (Join-Path $context 'docker/db/Dockerfile'),
                '-t', 'dartscorator-db:windows', $context)
        }
        if ($VisionSimulation) {
            foreach ($dir in @('vision', 'vision/tools')) {
                New-Item -ItemType Directory -Path (Join-Path $context $dir) | Out-Null
            }
            Copy-Item -LiteralPath (Join-Path $Source 'vision/app') -Destination (Join-Path $context 'vision') -Recurse
            foreach ($file in @(
                'vision/Dockerfile', 'vision/main.py', 'vision/requirements-container.txt',
                'vision/requirements-ai.txt', 'vision/tools/install_throwvision_models.py'
            )) {
                Copy-Item -LiteralPath (Join-Path $Source $file) -Destination (Join-Path $context $file)
            }
            Invoke-Docker @('build', '-f', (Join-Path $context 'vision/Dockerfile'),
                '-t', 'dartscorator-vision:windows', $context)
        }
    } finally {
        $resolvedContext = (Resolve-Path -LiteralPath $context).Path
        if ($resolvedContext -eq $context) {
            Remove-Item -LiteralPath $resolvedContext -Recurse -Force
        }
    }
}

# Record which commit and branch this installation was built from, so Update can look for newer changes on GitHub.
# The updater passes both explicitly; otherwise a Git checkout or the COMMIT file of a GitHub archive is used.
function Save-BuildInfo([string]$Source) {
    $infoFile = Join-Path $installDir 'build-info.txt'
    $commit = $env:DARTSCORATOR_SOURCE_COMMIT
    $branchName = $env:DARTSCORATOR_SOURCE_BRANCH
    if (-not $commit -and (Test-Path -LiteralPath (Join-Path $Source '.git')) -and (Get-Command git.exe -ErrorAction SilentlyContinue)) {
        try {
            $commit = ([string](& git.exe -C $Source rev-parse HEAD 2>$null)).Trim()
            if (-not $branchName) { $branchName = ([string](& git.exe -C $Source symbolic-ref --short -q HEAD 2>$null)).Trim() }
        } catch { $commit = '' }
    }
    $commitFile = Join-Path $Source 'COMMIT'
    if (-not $commit -and (Test-Path -LiteralPath $commitFile)) { $commit = (Get-Content -LiteralPath $commitFile -Raw).Trim() }
    if ($commit -cnotmatch '^[0-9a-f]{40}$') {
        if (Test-Path -LiteralPath $infoFile) { Remove-Item -LiteralPath $infoFile }
        return
    }
    $lines = @("commit=$commit")
    if ($branchName -match '^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$') { $lines += "branch=$branchName" }
    Set-Content -LiteralPath $infoFile -Value $lines -Encoding ascii
}

# Download the newest commit of a GitHub branch and rerun its installer. Saved options and data are kept.
function Invoke-SourceUpdate {
    $repository = 'MMSchneider/dartscorator'
    $infoFile = Join-Path $installDir 'build-info.txt'
    $saved = @{}
    if (Test-Path -LiteralPath $infoFile) {
        foreach ($line in Get-Content -LiteralPath $infoFile) { if ($line -match '^(commit|branch)=(.+)$') { $saved[$Matches[1]] = $Matches[2] } }
    }
    $name = if ($Branch) { $Branch } elseif ($saved.branch) { $saved.branch } else { 'main' }
    if ($name -notmatch '^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$' -or $name.Contains('..') -or $name.Contains('//') -or
        $name.EndsWith('/') -or $name.EndsWith('.lock')) { throw "Invalid branch name '$name'." }
    if (-not (Test-Path -LiteralPath $composeFile)) { throw 'Dart Scorator is not installed. Run Install-DartScorator.cmd from the extracted source folder.' }
    $ProgressPreference = 'SilentlyContinue'
    $headers = @{ 'User-Agent' = 'dartscorator-updater'; Accept = 'application/vnd.github+json' }
    Write-Host "Checking GitHub for the newest changes on $name" -ForegroundColor Cyan
    $commit = (Invoke-RestMethod -Uri "https://api.github.com/repos/$repository/git/ref/heads/$name" -Headers $headers -TimeoutSec 30).object.sha
    if ($commit -cnotmatch '^[0-9a-f]{40}$') { throw 'GitHub returned an unexpected commit id.' }
    if ($saved.commit -eq $commit -and $saved.branch -eq $name) {
        Write-Host "Dart Scorator is already up to date ($($commit.Substring(0, 7)) on $name)."
        return
    }
    $work = Join-Path ([IO.Path]::GetTempPath()) "dartscorator-update-$($commit.Substring(0, 12))"
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
    New-Item -ItemType Directory -Path "$work\source" | Out-Null
    try {
        Write-Host "Downloading $($commit.Substring(0, 7)) from $name" -ForegroundColor Cyan
        Invoke-WebRequest -UseBasicParsing -Uri "https://codeload.github.com/$repository/tar.gz/$commit" -OutFile "$work\source.tar.gz" -TimeoutSec 600
        & (Join-Path $env:SystemRoot 'System32\tar.exe') -xzf "$work\source.tar.gz" --strip-components=1 -C "$work\source"
        if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the source archive.' }
        $installer = Join-Path $work 'source\scripts\windows\dartscorator.ps1'
        if (-not (Test-Path -LiteralPath $installer)) { throw "$name has no Windows installer, so it cannot be installed here." }
        $env:DARTSCORATOR_SOURCE_COMMIT = $commit
        $env:DARTSCORATOR_SOURCE_BRANCH = $name
        & (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $installer -Action Install -Yes -NoBrowser
        if ($LASTEXITCODE -ne 0) { throw 'The updated installer failed. Your data was not changed by the download.' }
    } finally {
        Remove-Item Env:\DARTSCORATOR_SOURCE_COMMIT, Env:\DARTSCORATOR_SOURCE_BRANCH -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Get-InstalledProcesses([string]$Executable, [string]$Script) {
    Get-CimInstance Win32_Process -Filter "Name = '$Executable'" | Where-Object {
        $_.CommandLine -and $_.CommandLine.Contains('"' + $Script + '"')
    }
}

function Stop-InstalledProcesses([string]$Executable, [string]$Script) {
    Get-InstalledProcesses $Executable $Script | ForEach-Object {
        Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    }
}

function Find-KeyserverRuntime([switch]$RequireNpm) {
    $ErrorActionPreference = 'Continue'
    $systemNode = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    foreach ($node in @((Join-Path $keyserverNodeDir 'node.exe'), $systemNode)) {
        if (-not $node -or -not (Test-Path -LiteralPath $node -PathType Leaf)) { continue }
        $version = & $node --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) { continue }
        $npm = Join-Path (Split-Path -Parent $node) 'npm.cmd'
        if ($RequireNpm) {
            if (-not (Test-Path -LiteralPath $npm -PathType Leaf)) { continue }
            $npmVersion = & $npm --version 2>$null
            if ($LASTEXITCODE -ne 0 -or $npmVersion -notmatch '^\d+\.\d+') { continue }
        }
        return @{ Node = $node; Npm = $npm }
    }
}

function Install-KeyserverRuntime {
    $platform = $env:PROCESSOR_ARCHITEW6432
    if (-not $platform) { $platform = $env:PROCESSOR_ARCHITECTURE }
    $architecture = switch ($platform) {
        'AMD64' { 'x64' }
        'ARM64' { 'arm64' }
        'x86' { 'x86' }
        default { throw "No automatic Node.js installation is available for $platform. Install Node.js LTS with npm and retry." }
    }

    $ProgressPreference = 'SilentlyContinue'
    $distribution = 'https://nodejs.org/dist'
    Write-Host 'Downloading Node.js 22 LTS with npm for Dart Scorator...'
    $checksums = (Invoke-WebRequest -UseBasicParsing -Uri "$distribution/latest-v22.x/SHASUMS256.txt" -TimeoutSec 60).Content
    $asset = [regex]::Match([string]$checksums,
        "(?m)^([a-f0-9]{64})[ \t]+(node-(v22\.\d+\.\d+)-win-$architecture)\.zip\r?$")
    if (-not $asset.Success) { throw "The Node.js download for Windows $architecture was missing from the checksum list." }
    $folder = $asset.Groups[2].Value
    $version = $asset.Groups[3].Value
    $tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
    $temp = Join-Path $tempParent ('DartScorator-node-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $archive = Join-Path $temp "$folder.zip"
        Invoke-WebRequest -UseBasicParsing -Uri "$distribution/$version/$folder.zip" -OutFile $archive -TimeoutSec 300
        if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $asset.Groups[1].Value) {
            throw 'The downloaded Node.js archive failed SHA-256 verification.'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $temp
        $extracted = Join-Path $temp $folder
        if (-not (Test-Path -LiteralPath (Join-Path $extracted 'node.exe')) -or
                -not (Test-Path -LiteralPath (Join-Path $extracted 'npm.cmd'))) {
            throw 'The verified Node.js archive did not contain both Node.js and npm.'
        }
        Stop-InstalledProcesses 'node.exe' $keyserverEntry
        New-Item -ItemType Directory -Path $keyserverNodeDir -Force | Out-Null
        Get-ChildItem -LiteralPath $extracted | Copy-Item -Destination $keyserverNodeDir -Recurse -Force
    } finally {
        $resolvedTemp = (Resolve-Path -LiteralPath $temp).Path
        if ($resolvedTemp -eq $temp) { Remove-Item -LiteralPath $resolvedTemp -Recurse -Force }
    }
}

function Install-Keyserver([string]$Source, [hashtable]$Runtime) {
    New-Item -ItemType Directory -Path $keyserverRuntime -Force | Out-Null
    Stop-InstalledProcesses 'node.exe' $keyserverEntry
    Copy-Item -LiteralPath (Join-Path $Source 'scripts/windows/keyserver/package.json'), `
        (Join-Path $Source 'scripts/windows/keyserver/package-lock.json'), `
        (Join-Path $Source 'RP5/server/keyserver.js') -Destination $keyserverRuntime -Force
    Push-Location $keyserverRuntime
    $savedPath = $env:Path
    try {
        $env:Path = (Split-Path -Parent $Runtime.Node) + ';' + $savedPath
        & $Runtime.Npm ci --omit=dev
        if ($LASTEXITCODE -ne 0) { throw 'Could not install the Windows Dartkeypad bridge dependencies.' }
    } finally {
        $env:Path = $savedPath
        Pop-Location
    }
}

function Start-Keyserver([int]$KeyserverPort) {
    if (Get-InstalledProcesses 'node.exe' $keyserverEntry) { return }
    $runtime = Find-KeyserverRuntime
    if (-not $runtime) { throw 'The keypad bridge requires Node.js 22 or later. Rerun Windows setup with -UsbKeypad.' }
    $env:KEYSERVER_HOST = '127.0.0.1'
    $env:KEYSERVER_PORT = "$KeyserverPort"
    $env:KEYPAD_SETTINGS_FILE = Join-Path $installDir 'keypad.json'
    Start-Process -FilePath $runtime.Node -ArgumentList "`"$keyserverEntry`"" -WorkingDirectory $keyserverRuntime `
        -RedirectStandardError $keyserverLog -RedirectStandardOutput (Join-Path $installDir 'keyserver-output.log') `
        -WindowStyle Hidden
}

function Test-Keyserver([int]$WebPort) {
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        $socket = New-Object Net.WebSockets.ClientWebSocket
        $timeout = New-Object Threading.CancellationTokenSource 2000
        try {
            $null = $socket.ConnectAsync([Uri]"ws://127.0.0.1:$WebPort/keyserver-ws", $timeout.Token).GetAwaiter().GetResult()
            $buffer = New-Object byte[] 4096
            $result = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $timeout.Token).GetAwaiter().GetResult()
            if ([Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count) -match '^\{"type":"keypad-status"') { return }
            $failure = 'Unexpected keypad status message.'
        } catch {
            $failure = $_.Exception.Message
        } finally {
            $socket.Dispose()
            $timeout.Dispose()
        }
        Start-Sleep -Seconds 1
    }
    throw "The Windows Dartkeypad bridge could not be reached. See $keyserverLog. $failure"
}

function Install-NativeVision([string]$Source) {
    New-Item -ItemType Directory -Path $visionRuntime, $visionData -Force | Out-Null
    Stop-InstalledProcesses 'python.exe' $visionEntry
    if (-not (Test-Path -LiteralPath $visionPython)) {
        & $pythonLauncher -3.12 -m venv (Join-Path $visionRuntime '.venv')
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the Vision Python environment.' }
    }
    & $visionPython -m pip install --only-binary=:all: -r (Join-Path $Source 'vision/requirements-windows.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the Windows Vision dependencies.' }
    if ($VisionAi) {
        # OpenVINO publishes Windows wheels for x64 only. Models live in the persistent vision data directory.
        & $visionPython -m pip install --only-binary=:all: -r (Join-Path $Source 'vision/requirements-ai.txt')
        if ($LASTEXITCODE -ne 0) { throw 'Could not install the Vision AI runtime. It requires 64-bit Intel/AMD Windows.' }
        & $visionPython (Join-Path $Source 'vision/tools/install_throwvision_models.py') both --root (Join-Path $visionData 'models')
        if ($LASTEXITCODE -ne 0) { throw 'Could not download the Vision AI models. Check your internet connection and rerun setup.' }
    }
    Copy-Item -LiteralPath (Join-Path $Source 'vision/main.py'), (Join-Path $Source 'vision/app') -Destination $visionRuntime -Recurse -Force
}

function Start-NativeVision([int]$VisionPort) {
    if (-not (Get-InstalledProcesses 'python.exe' $visionEntry)) {
        $env:VISION_HOST = '127.0.0.1'
        $env:VISION_PORT = "$VisionPort"
        $env:VISION_RELOAD = 'false'
        $env:VISION_SIMULATION = 'false'
        $env:VISION_CONFIG = Join-Path $visionData 'config.json'
        $env:VISION_SNAPSHOT_DIR = Join-Path $visionData 'snapshots'
        $env:VISION_DATASET_DIR = Join-Path $visionData 'datasets'
        $env:VISION_MODEL_DIR = Join-Path $visionData 'models'
        Start-Process -FilePath $visionPython -ArgumentList "-u `"$visionEntry`"" -WorkingDirectory $visionRuntime `
            -RedirectStandardError $visionLog -RedirectStandardOutput (Join-Path $installDir 'vision-output.log') -WindowStyle Hidden
    }
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$VisionPort/api/health" -TimeoutSec 2
            if ($health.service -eq 'dartscorator-vision' -and -not $health.simulation -and (Get-InstalledProcesses 'python.exe' $visionEntry)) { return }
        } catch { }
        Start-Sleep -Seconds 1
    }
    throw "Windows Vision could not start on port $VisionPort. See $visionLog"
}

try {
    if ($Action -eq 'Update') {
        Invoke-SourceUpdate
        return
    }
    if ($Lan -and $LocalOnly) { throw 'Choose either -Lan or -LocalOnly.' }
    # -All selects every module (commentary is part of the Docker image) and LAN access. -LocalOnly still applies.
    if ($All) {
        if ($Action -ne 'Install') { throw 'Set modules and network access during Install.' }
        $UsbKeypad = $true
        $VisionCameras = $true
        $VisionAi = $true
        $InstallNode = $true
        if (-not $LocalOnly) { $Lan = $true }
    }
    if ($VisionAi) {
        if ($Action -ne 'Install') { throw 'Set up Vision AI during Install.' }
        if ($VisionSimulation) { throw 'Vision AI needs real cameras. Use -VisionCameras instead of -VisionSimulation.' }
        $VisionCameras = $true
    }
    if ($Action -eq 'Install' -and (Test-Path -LiteralPath $keyserverComposeFile)) { $UsbKeypad = $true }
    if ($VisionSimulation -and $VisionCameras) { throw 'Choose either -VisionSimulation or -VisionCameras.' }
    if ($Action -eq 'Install' -and -not ($VisionSimulation -or $VisionCameras)) {
        $VisionCameras = Test-Path -LiteralPath $nativeComposeFile
        $VisionSimulation = -not $VisionCameras -and (Test-Path -LiteralPath $visionComposeFile)
    }
    $portChosen = $PSBoundParameters.ContainsKey('Port')
    $interactiveSetup = $Action -eq 'Install' -and -not $Yes -and -not [Console]::IsInputRedirected
    if ($interactiveSetup) {
        $savedPort = 8088
        $savedLan = $false
        if (Test-Path -LiteralPath $envFile) {
            foreach ($line in Get-Content -LiteralPath $envFile) {
                if ($line -match '^DARTSCORATOR_WINDOWS_PORT=(\d+)$') { $savedPort = [int]$Matches[1] }
                if ($line -eq 'DARTSCORATOR_WINDOWS_BIND=0.0.0.0') { $savedLan = $true }
            }
        }
        Write-Host "`nDart Scorator setup for Windows" -ForegroundColor Cyan
        if (-not $portChosen) {
            do {
                Write-Host "  Web app port [$savedPort]: " -ForegroundColor Cyan -NoNewline
                $answer = Read-Host
                if ($answer -eq '') { $answer = "$savedPort" }
                $valid = [int]::TryParse($answer, [ref]$Port) -and $Port -ge 1024 -and $Port -le 65535
                if (-not $valid) { Write-Host '  Enter a port from 1024 to 65535.' -ForegroundColor Yellow }
            } until ($valid)
            $portChosen = $true
        }
        if (-not $Lan -and -not $LocalOnly) {
            $Lan = Read-SetupChoice 'Allow phone keypads and displays on this network' $savedLan
            $LocalOnly = -not $Lan
        }
        if (-not ($VisionSimulation -or $VisionCameras)) {
            $VisionCameras = Read-SetupChoice 'Install Vision for Windows cameras (requires Python 3.12)' $false
            if (-not $VisionCameras) { $VisionSimulation = Read-SetupChoice 'Install Vision with simulated cameras' $false }
        }
        if (-not $UsbKeypad) { $UsbKeypad = Read-SetupChoice 'Install USB Dartkeypad bridge (requires Node.js)' $false }
        if ($VisionCameras -and -not $VisionAi) {
            $VisionAi = Read-SetupChoice 'Install Vision AI runtime and camera models (64-bit Intel/AMD Windows)' $false
        }
        if (-not $NoBrowser) { $NoBrowser = -not (Read-SetupChoice 'Open the browser when setup finishes' $true) }
        if (-not $Quiet -and -not $showDetails) { $showDetails = Read-SetupChoice 'Show detailed command output' $false }
        Write-Host "`nReview setup" -ForegroundColor Cyan
        Write-Host "  Web port: $Port"
        Write-Host "  Allow network devices: $Lan"
        $visionMode = if ($VisionCameras) { 'Windows cameras' } elseif ($VisionSimulation) { 'Simulation' } else { 'Off' }
        Write-Host "  Vision: $visionMode"
        Write-Host "  Vision AI models: $VisionAi"
        Write-Host "  USB Dartkeypad bridge: $UsbKeypad"
        Write-Host "  Open browser: $(-not $NoBrowser)"
        Write-Host "  Verbose output: $showDetails"
        if (-not (Read-SetupChoice 'Start installation' $true)) {
            Write-Host 'Setup cancelled.'
            return
        }
    }
    if ($Action -ne 'Install' -and -not (Test-Path -LiteralPath $composeFile)) {
        if ($Action -eq 'Remove') {
            Write-Host 'Dart Scorator is already uninstalled or was never installed.'
            return
        }
        throw 'Dart Scorator is not installed. Run Install-DartScorator.cmd from the extracted source folder.'
    }
    $desktop = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe')
        (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
    ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $desktop) {
        throw 'Install Docker Desktop for Windows first. https://docs.docker.com/desktop/setup/install/windows-install/'
    }
    $docker = Join-Path (Split-Path -Parent $desktop) 'resources\bin\docker.exe'
    if ($Action -eq 'Install') { Write-Host '[1/4] Preparing Docker Desktop' -ForegroundColor Cyan }
    Connect-DockerDesktop

    if ($Action -in @('Stop', 'Remove')) {
        if (Test-Path -LiteralPath $nativeComposeFile) { Stop-InstalledProcesses 'python.exe' $visionEntry }
        if (Test-Path -LiteralPath $keyserverComposeFile) { Stop-InstalledProcesses 'node.exe' $keyserverEntry }
        if ($Action -eq 'Stop') {
            Invoke-Compose @('stop')
        } else {
            Invoke-Compose @('down', '--remove-orphans')
            Set-DesktopShortcuts 'Dart Scorator' $installedScript '' -Remove
            foreach ($file in @($composeFile, $sqliteComposeFile, $visionComposeFile, $nativeComposeFile, $keyserverComposeFile,
                $keyserverProxyFile, $installedScript, (Join-Path $installDir 'lan.ps1'),
                (Join-Path $installDir 'desktop.ps1'), (Join-Path $installDir 'favicon.ico'))) {
                if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
            }
            Write-Host 'Dart Scorator removed. Docker volumes and database credentials were kept for reinstallation.'
        }
        return
    }

    $config = Read-InstallSettings $envFile
    if (-not (Test-Path -LiteralPath $envFile)) {
        if ($Action -ne 'Install') { throw "The installation is missing $envFile." }
        $config = @{
            DARTSCORATOR_WINDOWS_DB_PASSWORD = New-DatabasePassword
            DARTSCORATOR_WINDOWS_ROOT_PASSWORD = New-DatabasePassword
            DARTSCORATOR_WINDOWS_PORT = '8088'
            DARTSCORATOR_WINDOWS_BIND = '127.0.0.1'
            DARTSCORATOR_SQLITE_MODE = 'fresh'
        }
        if ($env:DARTSCORATOR_SQLITE_MODE) { $config.DARTSCORATOR_SQLITE_MODE = $env:DARTSCORATOR_SQLITE_MODE }
        if ($env:DARTSCORATOR_SQLITE_FILE) { $config.DARTSCORATOR_SQLITE_FILE = $env:DARTSCORATOR_SQLITE_FILE }
    }
    $sqliteMode = $config.DARTSCORATOR_SQLITE_MODE
    if ($sqliteMode -and $sqliteMode -cnotin @('legacy', 'fresh', 'imported')) {
        throw 'DARTSCORATOR_SQLITE_MODE must be legacy, fresh or imported.'
    }
    $useSqliteListener = $sqliteMode -in @('fresh', 'imported')

    if ($Action -eq 'Install') {
        $source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
        if (-not (Test-Path -LiteralPath (Join-Path $source 'docker/Dockerfile'))) {
            throw 'Run Install-DartScorator.cmd from the extracted source folder.'
        }
        if ($VisionCameras) {
            $pythonLauncher = (Get-Command py.exe -ErrorAction SilentlyContinue).Source
            if (-not $pythonLauncher) { throw 'Install 64-bit Python 3.12 with the Windows Python launcher, then rerun setup.' }
            & $pythonLauncher -3.12 -c "import struct; assert struct.calcsize('P') == 8"
            if ($LASTEXITCODE -ne 0) { throw 'Windows Vision requires 64-bit Python 3.12.' }
        }
        if ($UsbKeypad) {
            $keypadTools = Find-KeyserverRuntime -RequireNpm
            if (-not $keypadTools -and ($InstallNode -or ($interactiveSetup -and
                    (Read-SetupChoice 'Install Node.js LTS with npm for Dart Scorator' $false)))) {
                Install-KeyserverRuntime
                $keypadTools = Find-KeyserverRuntime -RequireNpm
                if (-not $keypadTools) { throw 'The app-local Node.js installation did not provide a working npm.' }
            }
            if (-not $keypadTools) {
                if (-not $interactiveSetup -or (Test-Path -LiteralPath $keyserverComposeFile)) {
                    throw 'USB Dartkeypad setup requires Node.js 22 or later with npm. Rerun with -InstallNode to install it.'
                }
                Write-Host 'Continuing without the USB Dartkeypad bridge.' -ForegroundColor Yellow
                $UsbKeypad = $false
            }
        }
        if (-not (Test-Path -LiteralPath $envFile)) {
            $existingVolumes = Invoke-Docker @('volume', 'ls', '--format', '{{.Name}}') -CaptureOutput
            if ($existingVolumes -contains 'dartscorator-windows_dbdata' -or
                $existingVolumes -contains 'dartscorator-windows_core-data') {
                throw "An existing database volume was found. Restore $envFile before running setup."
            }
        }
        New-Item -ItemType Directory -Path $installDir -Force | Out-Null
        Write-Host "Full log: $installLog"
        Add-Content -LiteralPath $installLog -Value "`nDart Scorator setup $(Get-Date -Format o)"
        Write-Host '[2/4] Building Docker images. This can take several minutes' -ForegroundColor Cyan
        Invoke-Docker @('compose', 'version')
        Build-Images $source $sqliteMode
        if ($VisionCameras) { Install-NativeVision $source }
        if ($UsbKeypad) { Install-Keyserver $source $keypadTools }
    }

    if ($Action -eq 'Install') {
        Write-Host '[3/4] Saving database credentials and network settings' -ForegroundColor Cyan
        if ($portChosen) { $config.DARTSCORATOR_WINDOWS_PORT = $Port }
        if ($Lan -or $LocalOnly) {
            $config.DARTSCORATOR_WINDOWS_BIND = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
        }
        if ($VisionCameras -and -not $config.DARTSCORATOR_WINDOWS_VISION_PORT) {
            $config.DARTSCORATOR_WINDOWS_VISION_PORT = '18001'
        }
        if ($UsbKeypad -and (-not $config.DARTSCORATOR_WINDOWS_KEYSERVER_PORT -or
                $config.DARTSCORATOR_WINDOWS_KEYSERVER_PORT -eq $config.DARTSCORATOR_WINDOWS_PORT)) {
            $config.DARTSCORATOR_WINDOWS_KEYSERVER_PORT = if ($config.DARTSCORATOR_WINDOWS_PORT -eq '18080') { '18081' } else { '18080' }
        }
        if ($useSqliteListener) { $config.DARTSCORATOR_SQLITE_WEB_IMAGE = 'dartscorator-web:windows-sqlite' }
        $config.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" } |
            Set-Content -LiteralPath "$envFile.tmp" -Encoding ascii
        Move-Item -LiteralPath "$envFile.tmp" -Destination $envFile -Force
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../desktop/compose.yml') -Destination $composeFile -Force
        if ($useSqliteListener) {
            Copy-Item -LiteralPath (Join-Path $source 'docker-compose.sqlite.yml') -Destination $sqliteComposeFile -Force
        } elseif (Test-Path -LiteralPath $sqliteComposeFile) {
            Remove-Item -LiteralPath $sqliteComposeFile
        }
        if ($VisionSimulation) {
            if (Test-Path -LiteralPath $nativeComposeFile) {
                Stop-InstalledProcesses 'python.exe' $visionEntry
                Remove-Item -LiteralPath $nativeComposeFile
            }
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'compose.vision.yml') -Destination $visionComposeFile -Force
        } elseif ($VisionCameras) {
            if (Test-Path -LiteralPath $visionComposeFile) {
                Invoke-Compose @('rm', '--stop', '--force', 'vision')
                Remove-Item -LiteralPath $visionComposeFile
            }
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'compose.vision-native.yml') -Destination $nativeComposeFile -Force
        }
        if ($UsbKeypad) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'keyserver-proxy.conf') -Destination $keyserverProxyFile -Force
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'compose.keyserver.yml') -Destination $keyserverComposeFile -Force
        }
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'lan.ps1'), (Join-Path $PSScriptRoot 'desktop.ps1') -Destination $installDir -Force
        Copy-Item -LiteralPath $PSCommandPath -Destination $installedScript -Force
        Save-BuildInfo $source
        Copy-Item -LiteralPath (Join-Path $source 'favicon.ico') -Destination $installDir -Force
        Initialize-DesktopFlags $desktopSettings
    }

    if ($Action -eq 'Install') {
        Write-Host '[4/4] Starting Dart Scorator and waiting for its services' -ForegroundColor Cyan
    } else {
        Write-Host 'Starting Dart Scorator...'
    }
    $nativeVision = Test-Path -LiteralPath $nativeComposeFile
    $keyserverInstalled = Test-Path -LiteralPath $keyserverComposeFile
    if ($nativeVision) { Start-NativeVision $config.DARTSCORATOR_WINDOWS_VISION_PORT }
    if ($keyserverInstalled) { Start-Keyserver $config.DARTSCORATOR_WINDOWS_KEYSERVER_PORT }
    # Refresh the host addresses on every launch without saving them in the installation's .env file.
    $previousLanIPs = $env:DARTSCORATOR_WINDOWS_LAN_IPS
    try {
        $env:DARTSCORATOR_WINDOWS_LAN_IPS = if ($config.DARTSCORATOR_WINDOWS_BIND -eq '0.0.0.0') {
            . (Join-Path $PSScriptRoot 'lan.ps1')
            (Get-LanIPv4Addresses) -join ','
        } else { '' }
        Start-InstalledStack
    } finally {
        $env:DARTSCORATOR_WINDOWS_LAN_IPS = $previousLanIPs
    }
    $url = "http://127.0.0.1:$($config.DARTSCORATOR_WINDOWS_PORT)/"
    # Compose checks the active settings reader. Confirm the published port reaches the same core.
    try {
        $health = Invoke-RestMethod -Uri "${url}api/health" -TimeoutSec 10
        if ($health.service -ne 'dartscorator-core' -or $health.status -ne 'ok') {
            throw 'Dart Scorator did not report a healthy core on the published port.'
        }
    } catch {
        # A previous image can still be opened before it is rebuilt by the installer.
        if ($Action -ne 'Open' -or -not $_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 404) { throw }
        Invoke-WebRequest -Uri "${url}php/load_settings.php" -UseBasicParsing -TimeoutSec 10 | Out-Null
    }
    if ($keyserverInstalled) {
        Test-Keyserver $config.DARTSCORATOR_WINDOWS_PORT
        Write-Host 'Open Settings > Keypad to select and test the USB Dartkeypad.'
    }
    if ($nativeVision -or (Test-Path -LiteralPath $visionComposeFile)) {
        $vision = Invoke-RestMethod -Uri "${url}vision-api/health" -TimeoutSec 10
        if ($vision.service -ne 'dartscorator-vision' -or $vision.simulation -eq $nativeVision) {
            throw 'The Vision service did not report the configured camera mode.'
        }
        Write-Host 'Open Settings > Vision > Camera setup to check the cameras.'
        if ($VisionAi) { Write-Host 'Enable the installed models in Settings > Vision > AI Settings.' }
    }
    if ($Action -eq 'Install') {
        Set-DesktopShortcuts 'Dart Scorator' $installedScript (Join-Path $installDir 'favicon.ico') ' -FromShortcut'
    }
    Write-Host "Dart Scorator is ready at $url"
    if (-not $NoBrowser) { Open-DesktopBrowser $url $desktopSettings }
} catch {
    if ($FromShortcut) {
        Write-Host $_.Exception.Message -ForegroundColor Red
        Read-Host 'Press Enter to close' | Out-Null
    }
    throw
}
