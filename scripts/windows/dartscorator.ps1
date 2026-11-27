#Requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Install', 'Open', 'Stop', 'Remove')]
    [string]$Action = 'Install',
    [ValidateRange(1024, 65535)]
    [int]$Port,
    [switch]$Lan,
    [switch]$LocalOnly,
    [switch]$NoBrowser,
    [switch]$Yes,
    [switch]$Quiet,
    [switch]$FromShortcut
)

$ErrorActionPreference = 'Stop'
$installDir = Join-Path $env:LOCALAPPDATA 'DartScorator'
$envFile = Join-Path $installDir '.env'
$composeFile = Join-Path $installDir 'compose.yml'
$installedScript = Join-Path $installDir 'dartscorator.ps1'
$shortcutFile = Join-Path ([Environment]::GetFolderPath('Programs')) 'Dart Scorator.lnk'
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

function Invoke-Docker([string[]]$DockerArgs) {
    if ($Action -eq 'Install' -and (Test-Path -LiteralPath $installLog)) {
        $ErrorActionPreference = 'Continue'
        & $docker --context desktop-linux @DockerArgs 2>&1 | ForEach-Object {
            $line = "$_"
            Add-Content -LiteralPath $installLog -Value $line
            if ($showDetails) { Write-Host $line }
        }
    } else {
        & $docker --context desktop-linux @DockerArgs
    }
    if ($LASTEXITCODE -ne 0) {
        $code = $LASTEXITCODE
        if ($Action -eq 'Install' -and (Test-Path -LiteralPath $installLog)) {
            if (-not $showDetails) { Get-Content -LiteralPath $installLog -Tail 12 | Out-Host }
            throw "Docker command failed (exit $code). Full log: $installLog"
        }
        throw "Docker command failed (exit $code). See the output above."
    }
}

function Invoke-Compose([string[]]$ComposeArgs) {
    Invoke-Docker (@('compose', '--project-name', 'dartscorator-windows', '--env-file', $envFile,
        '-f', $composeFile) + $ComposeArgs)
}

function Connect-DockerDesktop {
    Write-Host 'Checking Docker Desktop...'
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    $desktopStarted = $false
    do {
        $engine = & $docker --context desktop-linux info --format '{{.OSType}}' 2>$null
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

function Build-Images([string]$Source) {
    # Stage the web assets and schema without local database dumps, runtime data or SMTP credentials.
    $tempParent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
    $context = Join-Path $tempParent ('DartScorator-build-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $context | Out-Null
    try {
        foreach ($dir in @('audio', 'commentary', 'css', 'images', 'js', 'public', 'vendor')) {
            Copy-Item -LiteralPath (Join-Path $Source $dir) -Destination $context -Recurse
        }
        foreach ($dir in @('data', 'docker', 'docker/db', 'docs', 'php', 'scripts', 'sql')) {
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
            'scripts/synthesize-kokoro.py', 'scripts/commentary-tts.php', 'docker/run-web.sh', 'dartscorator_commentary_rules.json',
            'sql/schema.sql', '.dockerignore', 'favicon.ico', 'settings.js', 'VERSION'
        )) {
            Copy-Item -LiteralPath (Join-Path $Source $file) -Destination (Join-Path $context $file)
        }
        Copy-Item -Path (Join-Path $Source '*.html') -Destination $context
        Copy-Item -LiteralPath (Join-Path $Source 'docs/images') -Destination (Join-Path $context 'docs') -Recurse

        Invoke-Docker @('build', '--target', 'prod', '-f', (Join-Path $context 'docker/Dockerfile'),
            '-t', 'dartscorator-web:windows', $context)
        Invoke-Docker @('build', '-f', (Join-Path $context 'docker/db/Dockerfile'),
            '-t', 'dartscorator-db:windows', $context)
    } finally {
        $resolvedContext = (Resolve-Path -LiteralPath $context).Path
        if ($resolvedContext -eq $context) {
            Remove-Item -LiteralPath $resolvedContext -Recurse -Force
        }
    }
}

try {
    if ($Lan -and $LocalOnly) { throw 'Choose either -Lan or -LocalOnly.' }
    $portChosen = $PSBoundParameters.ContainsKey('Port')
    if ($Action -eq 'Install' -and -not $Yes -and -not [Console]::IsInputRedirected) {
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
        if (-not $NoBrowser) { $NoBrowser = -not (Read-SetupChoice 'Open the browser when setup finishes' $true) }
        if (-not $Quiet -and -not $showDetails) { $showDetails = Read-SetupChoice 'Show detailed command output' $false }
        Write-Host "`nReview setup" -ForegroundColor Cyan
        Write-Host "  Web port: $Port"
        Write-Host "  Allow network devices: $Lan"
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
        if ($Action -eq 'Stop') {
            Invoke-Compose @('stop')
        } else {
            Invoke-Compose @('down', '--remove-orphans')
            foreach ($file in @($shortcutFile, $composeFile, $installedScript, (Join-Path $installDir 'favicon.ico'))) {
                if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
            }
            Write-Host 'Dart Scorator removed. Docker volumes and database credentials were kept for reinstallation.'
        }
        return
    }

    if ($Action -eq 'Install') {
        $source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
        if (-not (Test-Path -LiteralPath (Join-Path $source 'docker/Dockerfile'))) {
            throw 'Run Install-DartScorator.cmd from the extracted source folder.'
        }
        if (-not (Test-Path -LiteralPath $envFile)) {
            $existingVolumes = & $docker --context desktop-linux volume ls --format '{{.Name}}'
            if ($LASTEXITCODE -ne 0) { throw 'Could not check for an existing Dart Scorator database.' }
            if ($existingVolumes -contains 'dartscorator-windows_dbdata') {
                throw "An existing database volume was found. Restore $envFile before running setup."
            }
        }
        New-Item -ItemType Directory -Path $installDir -Force | Out-Null
        Write-Host "Full log: $installLog"
        Add-Content -LiteralPath $installLog -Value "`nDart Scorator setup $(Get-Date -Format o)"
        Write-Host '[2/4] Building Docker images. This can take several minutes' -ForegroundColor Cyan
        Invoke-Docker @('compose', 'version')
        Build-Images $source
    }

    $config = @{}
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line -match '^(DARTSCORATOR_WINDOWS_\w+)=(.*)$') { $config[$Matches[1]] = $Matches[2] }
        }
    } else {
        if ($Action -ne 'Install') { throw "The installation is missing $envFile." }
        $config = @{
            DARTSCORATOR_WINDOWS_DB_PASSWORD = New-DatabasePassword
            DARTSCORATOR_WINDOWS_ROOT_PASSWORD = New-DatabasePassword
            DARTSCORATOR_WINDOWS_PORT = '8088'
            DARTSCORATOR_WINDOWS_BIND = '127.0.0.1'
        }
    }

    if ($Action -eq 'Install') {
        Write-Host '[3/4] Saving database credentials and network settings' -ForegroundColor Cyan
        if ($portChosen) { $config.DARTSCORATOR_WINDOWS_PORT = $Port }
        if ($Lan -or $LocalOnly) {
            $config.DARTSCORATOR_WINDOWS_BIND = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
        }
        $config.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" } |
            Set-Content -LiteralPath "$envFile.tmp" -Encoding ascii
        Move-Item -LiteralPath "$envFile.tmp" -Destination $envFile -Force
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../desktop/compose.yml') -Destination $composeFile -Force
        Copy-Item -LiteralPath $PSCommandPath -Destination $installedScript -Force
        Copy-Item -LiteralPath (Join-Path $source 'favicon.ico') -Destination $installDir -Force
    }

    if ($Action -eq 'Install') {
        Write-Host '[4/4] Starting Dart Scorator and waiting for its services' -ForegroundColor Cyan
    } else {
        Write-Host 'Starting Dart Scorator...'
    }
    Invoke-Compose @('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '600')
    $url = "http://127.0.0.1:$($config.DARTSCORATOR_WINDOWS_PORT)/"
    Invoke-WebRequest -Uri "${url}php/load_settings.php" -UseBasicParsing -TimeoutSec 10 | Out-Null
    if ($Action -eq 'Install') {
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutFile)
        $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$installedScript`" -Action Open -FromShortcut"
        $shortcut.WorkingDirectory = $installDir
        $shortcut.IconLocation = (Join-Path $installDir 'favicon.ico') + ',0'
        $shortcut.Save()
    }
    Write-Host "Dart Scorator is ready at $url"
    if (-not $NoBrowser) { Start-Process $url }
} catch {
    if ($FromShortcut) {
        Write-Host $_.Exception.Message -ForegroundColor Red
        Read-Host 'Press Enter to close' | Out-Null
    }
    throw
}
