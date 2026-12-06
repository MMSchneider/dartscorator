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
# Install and control the per-user Windows Node/SQLite test app and preserve its data on removal.
[CmdletBinding()]
param(
    [ValidateSet('Install', 'Open', 'Stop', 'Remove')]
    [string]$Action = 'Install',
    [string]$Directory = (Join-Path $env:LOCALAPPDATA 'DartScorator Native'),
    [ValidateRange(1024, 65535)]
    [int]$Port,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$install = [IO.Path]::GetFullPath($Directory).TrimEnd('\')
$runtime = Join-Path $install 'runtime'
$stage = Join-Path $install 'stage'
$previous = Join-Path $install 'previous'
$data = Join-Path $install 'data'
$marker = Join-Path $install '.dartscorator-native'
$portFile = Join-Path $data 'native-port.txt'
$stopFile = Join-Path $runtime 'stop.request'

# Refuse to manage an unrelated folder or a link that can redirect writes and removal.
function Confirm-OwnedInstall {
    if (-not (Split-Path -Parent $install)) { throw 'Choose a subdirectory for DartScorator Native.' }
    if (-not (Test-Path -LiteralPath $install)) {
        if ($Action -ne 'Install') { return $false }
        New-Item -ItemType Directory -Path $install | Out-Null
        Set-Content -LiteralPath $marker -Value 'dartscorator-native-v1' -Encoding ascii
    }
    $folder = Get-Item -LiteralPath $install
    if (-not $folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        -not (Test-Path -LiteralPath $marker -PathType Leaf) -or
        (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'dartscorator-native-v1') {
        throw "Choose a new folder. $install is not a DartScorator Native installation."
    }
    foreach ($path in @($runtime, $stage, $previous, $data)) {
        if (Test-Path -LiteralPath $path) {
            $item = Get-Item -LiteralPath $path -Force
            if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Expected an ordinary application directory at $path."
            }
        }
    }
    return $true
}

# Remove only the resolved app-owned runtime or staging directory. Persistent data has no removal path here.
function Clear-RuntimeDirectory([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $resolved = (Resolve-Path -LiteralPath $Path).Path
    if ($resolved -notin @($runtime, $stage, $previous) -or (Split-Path -Parent $resolved) -ne $install) {
        throw "Unexpected runtime removal path $resolved."
    }
    if ((Get-Item -LiteralPath $resolved -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot remove linked runtime directory $resolved."
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}

# Identify only the server running this installation's bundled Node binary and entry file.
function Get-NativeServer {
    $node = Join-Path $runtime 'node\node.exe'
    $entry = Join-Path $runtime 'app\dist\core\src\server\main.js'
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
        $_.ExecutablePath -eq $node -and $_.CommandLine -and
            $_.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
}

# Ask the exact server process to drain HTTP connections and close SQLite before replacing its files.
function Stop-NativeServer {
    foreach ($server in Get-NativeServer) {
        $process = Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue
        if (-not $process -or $process.HasExited) { continue }
        Set-Content -LiteralPath $stopFile -Value $process.Id -Encoding ascii
        if (-not $process.WaitForExit(15000)) { throw "DartScorator Native could not stop. See $data\server.log." }
    }
}

# Start the packaged web listener on loopback. Check that the responding port belongs to this process.
function Start-NativeServer([int]$WebPort) {
    $server = Get-NativeServer | Select-Object -First 1
    $url = "http://127.0.0.1:$WebPort/"
    if (-not $server) {
        if (Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue) {
            throw "Port $WebPort is in use. Run setup with -Port to choose another port."
        }
        $entry = Join-Path $runtime 'app\dist\core\src\server\main.js'
        if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) { throw 'Run the native installer first.' }
        if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
        $settings = @{
            DARTSCORATOR_PUBLIC_WEB = '1'
            DARTSCORATOR_SQLITE_MODE = 'fresh'
            DARTSCORATOR_AUTO_BACKUP = '1'
            DARTSCORATOR_CORE_HOST = '127.0.0.1'
            DARTSCORATOR_CORE_PORT = "$WebPort"
            DARTSCORATOR_DESKTOP_PLATFORM = 'windows'
            DARTSCORATOR_WINDOWS_BIND = '127.0.0.1'
            DARTSCORATOR_APP_ROOT = Join-Path $runtime 'app'
            DARTSCORATOR_DB_PATH = Join-Path $data 'dartscorator.db'
            DARTS_DATA_DIR = $data
            DARTS_SOUND_LIBRARY_DIR = Join-Path $data 'sounds'
            DARTSCORATOR_STOP_REQUEST = $stopFile
        }
        $original = @{}
        try {
            foreach ($key in $settings.Keys) {
                $original[$key] = [Environment]::GetEnvironmentVariable($key)
                [Environment]::SetEnvironmentVariable($key, $settings[$key])
            }
            $process = Start-Process -FilePath (Join-Path $runtime 'node\node.exe') -ArgumentList "`"$entry`"" `
                -WorkingDirectory (Join-Path $runtime 'app') -PassThru -WindowStyle Hidden `
                -RedirectStandardOutput (Join-Path $data 'server.log') -RedirectStandardError (Join-Path $data 'server-error.log')
            $processId = $process.Id
        } finally {
            foreach ($key in $original.Keys) { [Environment]::SetEnvironmentVariable($key, $original[$key]) }
        }
    } else { $processId = $server.ProcessId }

    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $processId -ErrorAction SilentlyContinue)) { break }
        try {
            $health = Invoke-RestMethod -Uri "${url}api/health" -TimeoutSec 2
            if ($health.service -eq 'dartscorator-core' -and $health.status -eq 'ok' -and
                (Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue |
                    Where-Object OwningProcess -eq $processId)) { return $url }
        } catch { }
        Start-Sleep -Milliseconds 300
    }
    throw "DartScorator Native did not start. See $data\server.log and $data\server-error.log."
}

# Build a complete replacement from the source package before stopping the installed server.
function Build-NativeRuntime([string]$Source) {
    $version = (Get-Content -LiteralPath (Join-Path $Source '.nvmrc') -Raw).Trim()
    if ($version -notmatch '^24\.\d+\.\d+$') { throw 'The source package must pin its Node 24 runtime.' }
    $platform = $env:PROCESSOR_ARCHITEW6432
    if (-not $platform) { $platform = $env:PROCESSOR_ARCHITECTURE }
    $architecture = switch ($platform) {
        'AMD64' { 'x64' }
        'ARM64' { 'arm64' }
        default { throw "The native test installer requires 64-bit Windows. Detected $platform." }
    }
    $release = "node-v$version-win-$architecture"
    $distribution = "https://nodejs.org/dist/v$version"
    $archive = Join-Path $stage "$release.zip"
    $ProgressPreference = 'SilentlyContinue'
    $checksums = (Invoke-WebRequest -UseBasicParsing -Uri "$distribution/SHASUMS256.txt" -TimeoutSec 30).Content
    $expected = [regex]::Match([string]$checksums, "(?m)^([a-f0-9]{64})[ \t]+$([regex]::Escape($release)).zip\r?$")
    if (-not $expected.Success) { throw 'Node.js did not publish a checksum for this Windows build.' }
    Invoke-WebRequest -UseBasicParsing -Uri "$distribution/$release.zip" -OutFile $archive -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected.Groups[1].Value) {
        throw 'The Node.js ZIP failed SHA-256 verification.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $stage
    Rename-Item -LiteralPath (Join-Path $stage $release) -NewName 'node'
    Remove-Item -LiteralPath $archive

    $app = Join-Path $stage 'app'
    New-Item -ItemType Directory -Path $app, (Join-Path $app 'audio'), (Join-Path $app 'data'), (Join-Path $app 'docs') | Out-Null
    foreach ($file in @('src','js','css','images','public','package.json','package-lock.json','tsconfig.json',
                        'VERSION','LICENSE','favicon.ico','settings.js','dartscorator_commentary_rules.json')) {
        Copy-Item -LiteralPath (Join-Path $Source $file) -Destination $app -Recurse
    }
    Copy-Item -Path (Join-Path $Source '*.html') -Destination $app
    Copy-Item -LiteralPath (Join-Path $Source 'audio/packs'), (Join-Path $Source 'audio/library') -Destination (Join-Path $app 'audio') -Recurse
    Copy-Item -LiteralPath (Join-Path $Source 'docs/images') -Destination (Join-Path $app 'docs') -Recurse
    Copy-Item -LiteralPath (Join-Path $Source 'data/limited_dart_finishes_modified.json') -Destination (Join-Path $app 'data')
    Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $stage 'native.ps1')

    $node = Join-Path $stage 'node\node.exe'
    $npm = Join-Path $stage 'node\node_modules\npm\bin\npm-cli.js'
    Push-Location $app
    try {
        & $node $npm ci --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Could not install the pinned app dependencies.' }
        & $node (Join-Path $app 'node_modules\typescript\bin\tsc') -p tsconfig.json
        if ($LASTEXITCODE -ne 0) { throw 'Could not compile the native app.' }
        & $node $npm prune --omit=dev --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the app runtime dependencies.' }
    } finally { Pop-Location }
}

# Serialize install, start and removal for this directory, including across PowerShell processes.
$hash = [Security.Cryptography.SHA256]::Create()
try { $identity = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($install.ToUpperInvariant()))) }
finally { $hash.Dispose() }
$mutex = [Threading.Mutex]::new($false, "Local\DartScoratorNative-$identity")
$locked = $false
try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another DartScorator Native setup or launcher is running for this directory.' }
    if (-not (Confirm-OwnedInstall)) { return }
    if (-not (Test-Path -LiteralPath $runtime) -and (Test-Path -LiteralPath $previous)) {
        Rename-Item -LiteralPath $previous -NewName 'runtime'
    }
    if ($Action -in @('Stop', 'Remove')) {
        Stop-NativeServer
        if ($Action -eq 'Remove') {
            foreach ($path in @($runtime, $stage, $previous)) { Clear-RuntimeDirectory $path }
            Write-Host "DartScorator Native removed. Data and backups are in $data"
        }
        return
    }
    if (-not $PSBoundParameters.ContainsKey('Port')) {
        $Port = if (Test-Path -LiteralPath $portFile) { [int](Get-Content -LiteralPath $portFile -Raw) } else { 8089 }
    } elseif ($Action -ne 'Install') { throw 'Set the port during Install.' }
    if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Choose a port from 1024 to 65535.' }
    if ($Action -eq 'Install') {
        $owned = @(Get-NativeServer | Select-Object -ExpandProperty ProcessId)
        $occupied = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.OwningProcess -notin $owned }
        if ($occupied) { throw "Port $Port is in use. Run setup with -Port to choose another port." }
        $source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
        if (-not (Test-Path -LiteralPath (Join-Path $source 'package-lock.json'))) { throw 'Run Install from the extracted source package.' }
        New-Item -ItemType Directory -Path $data -Force | Out-Null
        Clear-RuntimeDirectory $stage
        New-Item -ItemType Directory -Path $stage | Out-Null
        try {
            Build-NativeRuntime $source
            Stop-NativeServer
            Clear-RuntimeDirectory $previous
            if (Test-Path -LiteralPath $runtime) { Rename-Item -LiteralPath $runtime -NewName 'previous' }
            try {
                Rename-Item -LiteralPath $stage -NewName 'runtime'
                $url = Start-NativeServer $Port
                Set-Content -LiteralPath $portFile -Value $Port -Encoding ascii
            } catch {
                Stop-NativeServer
                Clear-RuntimeDirectory $runtime
                if (Test-Path -LiteralPath $previous) { Rename-Item -LiteralPath $previous -NewName 'runtime' }
                throw
            }
            Clear-RuntimeDirectory $previous
        } finally { Clear-RuntimeDirectory $stage }
    } else { $url = Start-NativeServer $Port }
    Write-Host "DartScorator Native is ready at $url"
    if (-not $NoBrowser) { Start-Process $url }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
