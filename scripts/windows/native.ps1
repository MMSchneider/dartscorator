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
    [switch]$Lan,
    [switch]$LocalOnly,
    [switch]$UsbKeypad,
    [ValidateRange(1024, 65535)]
    [int]$KeypadPort,
    [switch]$VisionCameras,
    [switch]$VisionAi,
    [ValidateRange(1024, 65535)]
    [int]$VisionPort,
    [switch]$Speech,
    [ValidateRange(1024, 65535)]
    [int]$SpeechPort,
    [switch]$All,
    [switch]$NoBrowser,
    [switch]$AutoStart
)

$ErrorActionPreference = 'Stop'
$install = [IO.Path]::GetFullPath($Directory).TrimEnd('\')
$runtime = Join-Path $install 'runtime'
$stage = Join-Path $install 'stage'
$previous = Join-Path $install 'previous'
$data = Join-Path $install 'data'
$desktopSettings = Join-Path $data 'update'
$installedLauncher = Join-Path $runtime 'native.ps1'
$desktopName = if ($install -eq (Join-Path $env:LOCALAPPDATA 'DartScorator Native')) { 'DartScorator Native' } else {
    "DartScorator Native ($([IO.Path]::GetFileName($install)))"
}
. (Join-Path $PSScriptRoot 'desktop.ps1')
if ($AutoStart -and -not (Test-DesktopFlag $desktopSettings 'desktop-autostart')) { return }
$marker = Join-Path $install '.dartscorator-native'
$portFile = Join-Path $data 'native-port.txt'
$bindFile = Join-Path $data 'native-bind.txt'
$stopFile = Join-Path $runtime 'stop.request'
$nodeExe = Join-Path $runtime 'node\node.exe'
$webEntry = Join-Path $runtime 'app\dist\core\src\server\main.js'
$keypadRuntime = Join-Path $runtime 'keyserver'
$keypadEntry = Join-Path $keypadRuntime 'keyserver.js'
$keypadPortFile = Join-Path $keypadRuntime 'port.txt'
$keypadStopFile = Join-Path $keypadRuntime 'stop.request'
$visionRuntime = Join-Path $runtime 'vision'
$visionData = Join-Path $data 'vision'
$visionPython = Join-Path $visionRuntime '.venv\Scripts\python.exe'
$visionEntry = Join-Path $visionRuntime 'main.py'
$visionPortFile = Join-Path $visionRuntime 'port.txt'
$visionAiFile = Join-Path $visionRuntime 'ai.txt'
$visionStopFile = Join-Path $visionRuntime 'stop.request'
$speechRuntime = Join-Path $runtime 'speech'
$speechEntry = Join-Path $runtime 'app\commentary\server.js'
$speechPortFile = Join-Path $speechRuntime 'port.txt'
$speechStopFile = Join-Path $speechRuntime 'stop.request'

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

# Identify only the requested service using this installation's executable and quoted entry file.
function Get-NativeProcess([string]$Entry, [string]$Executable = $nodeExe) {
    $name = Split-Path -Leaf $Executable
    Get-CimInstance Win32_Process -Filter "Name = '$name'" | Where-Object {
        $_.ExecutablePath -eq $Executable -and $_.CommandLine -and
            $_.CommandLine.IndexOf("`"$Entry`"", [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
}

# Ask the exact service to close its sockets and release its data or hardware before replacing its files.
function Stop-NativeProcess([string]$Entry, [string]$RequestFile, [string]$LogName,
                            [string]$Executable = $nodeExe, [int]$WaitMilliseconds = 15000) {
    foreach ($server in Get-NativeProcess $Entry $Executable) {
        $process = Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue
        if (-not $process -or $process.HasExited) { continue }
        Set-Content -LiteralPath $RequestFile -Value $process.Id -Encoding ascii
        if (-not $process.WaitForExit($WaitMilliseconds)) { throw "DartScorator Native could not stop. See $data\$LogName.log." }
    }
}

# Allow in-flight name or score synthesis to finish its bounded request before replacing the app.
function Stop-NativeWeb {
    $timeout = if (Test-Path -LiteralPath $speechPortFile) { 55000 } else { 15000 }
    Stop-NativeProcess $webEntry $stopFile 'server' -WaitMilliseconds $timeout
}

# Drain the browser connections before stopping the services behind the web proxy.
function Stop-NativeApp {
    try { Stop-NativeWeb }
    finally {
        try { Stop-NativeProcess $keypadEntry $keypadStopFile 'keyserver' }
        finally {
            try { Stop-NativeProcess $visionEntry $visionStopFile 'vision' $visionPython }
            finally { Stop-NativeProcess $speechEntry $speechStopFile 'commentary' -WaitMilliseconds 180000 }
        }
    }
}

# Launch a managed process with temporary environment overrides and per-installation logs.
function Start-NativeProcess([string]$Entry, [string]$WorkingDirectory, [hashtable]$Settings, [string]$LogName,
                             [string]$Executable = $nodeExe, [string]$Options = '') {
    $original = @{}
    try {
        foreach ($key in $Settings.Keys) {
            $original[$key] = [Environment]::GetEnvironmentVariable($key)
            [Environment]::SetEnvironmentVariable($key, $Settings[$key])
        }
        $arguments = "$Options `"$Entry`"".TrimStart()
        Start-Process -FilePath $Executable -ArgumentList $arguments `
            -WorkingDirectory $WorkingDirectory -PassThru -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $data "$LogName.log") -RedirectStandardError (Join-Path $data "$LogName-error.log")
    } finally {
        foreach ($key in $original.Keys) { [Environment]::SetEnvironmentVariable($key, $original[$key]) }
    }
}

# Return the bridge's process ID. Its listener stays on loopback behind the app's WebSocket proxy.
function Start-NativeKeypad([int]$BridgePort) {
    $server = Get-NativeProcess $keypadEntry | Select-Object -First 1
    if ($server) { return $server.ProcessId }
    if (Get-NetTCPConnection -LocalPort $BridgePort -State Listen -ErrorAction SilentlyContinue) {
        throw "Keypad bridge port $BridgePort is in use. Run setup with -UsbKeypad -KeypadPort to choose another port."
    }
    if (Test-Path -LiteralPath $keypadStopFile) { Remove-Item -LiteralPath $keypadStopFile }
    $process = Start-NativeProcess $keypadEntry $keypadRuntime @{
        KEYSERVER_HOST = '127.0.0.1'
        KEYSERVER_PORT = "$BridgePort"
        KEYPAD_SETTINGS_FILE = Join-Path $data 'keypad.json'
        KEYSERVER_STOP_REQUEST = $keypadStopFile
    } 'keyserver'
    return $process.Id
}

# Check the same-origin bridge status used by Settings. A disconnected keypad is a valid status.
function Test-NativeKeypad([int]$WebPort, [int]$BridgePort, [int]$ProcessId) {
    for ($attempt = 0; $attempt -lt 6; $attempt++) {
        if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { break }
        $socket = [Net.WebSockets.ClientWebSocket]::new()
        $timeout = [Threading.CancellationTokenSource]::new(2000)
        try {
            if (Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $BridgePort -State Listen -ErrorAction SilentlyContinue |
                    Where-Object OwningProcess -eq $ProcessId) {
                $null = $socket.ConnectAsync([Uri]"ws://127.0.0.1:$WebPort/keyserver-ws", $timeout.Token).GetAwaiter().GetResult()
                $buffer = New-Object byte[] 1024
                $frame = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $timeout.Token).GetAwaiter().GetResult()
                if ([Text.Encoding]::UTF8.GetString($buffer, 0, $frame.Count).StartsWith('{"type":"keypad-status"')) { return }
            }
        } catch { }
        finally {
            $socket.Dispose()
            $timeout.Dispose()
        }
        Start-Sleep -Milliseconds 400
    }
    throw "The native keypad bridge did not respond. See $data\keyserver.log and $data\keyserver-error.log."
}

# Both Node services use the same staged providers. Clear inherited overrides on core-only installs.
function Get-NativeSpeechSettings([int]$CommentaryPort) {
    @{
        DARTS_COMMENTARY_PORT = if ($CommentaryPort) { "$CommentaryPort" } else { '' }
        PIPER_PYTHON = if ($CommentaryPort) { Join-Path $speechRuntime 'runtime\Scripts\python.exe' } else { '' }
        PIPER_BIN = ''
        PIPER_MODEL_DIR = if ($CommentaryPort) { Join-Path $speechRuntime 'piper-models' } else { '' }
        KOKORO_TTS_DIR = if ($CommentaryPort) { $speechRuntime } else { '' }
    }
}

# Start the packaged listener on the selected interface and verify the port belongs to this process.
function Start-NativeServer([int]$WebPort, [int]$BridgePort, [int]$CameraPort, [int]$CommentaryPort, [string]$BindAddress) {
    $server = Get-NativeProcess $webEntry | Select-Object -First 1
    $url = "http://127.0.0.1:$WebPort/"
    if (-not $server) {
        if (Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue) {
            throw "Port $WebPort is in use. Run setup with -Port to choose another port."
        }
        if (-not (Test-Path -LiteralPath $webEntry -PathType Leaf)) { throw 'Run the native installer first.' }
        if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile }
        $addresses = if ($BindAddress -eq '0.0.0.0') {
            . (Join-Path $PSScriptRoot 'lan.ps1')
            (Get-LanIPv4Addresses) -join ','
        }
        $settings = @{
            DARTSCORATOR_PUBLIC_WEB = '1'
            DARTSCORATOR_SQLITE_MODE = 'fresh'
            DARTSCORATOR_AUTO_BACKUP = '1'
            DARTSCORATOR_CORE_HOST = $BindAddress
            DARTSCORATOR_CORE_PORT = "$WebPort"
            DARTSCORATOR_DESKTOP_PLATFORM = 'windows'
            DARTSCORATOR_NATIVE_ROOT = $install
            DARTSCORATOR_WINDOWS_BIND = $BindAddress
            DARTSCORATOR_WINDOWS_LAN_IPS = $addresses
            DARTSCORATOR_APP_ROOT = Join-Path $runtime 'app'
            DARTSCORATOR_DB_PATH = Join-Path $data 'dartscorator.db'
            DARTS_DATA_DIR = $data
            DARTS_SOUND_LIBRARY_DIR = Join-Path $data 'sounds'
            DARTSCORATOR_STOP_REQUEST = $stopFile
            KEYSERVER_PROXY_PATH = if ($BridgePort) { '/keyserver-ws' } else { '' }
            DARTS_KEYSERVER_ENDPOINT = if ($BridgePort) { "127.0.0.1:$BridgePort" } else { '' }
            DARTS_KEYSERVER_PORT = ''
            DARTS_COMMENTARY_DISABLED = if ($CommentaryPort) { '' } else { '1' }
            VISION_PROXY_PATH = if ($CameraPort) { '/vision-api/' } else { '' }
            DARTS_VISION_ENDPOINT = if ($CameraPort) { "127.0.0.1:$CameraPort" } else { '' }
            DARTS_VISION_DATA_DIR = if ($CameraPort) { $visionData } else { '' }
        } + (Get-NativeSpeechSettings $CommentaryPort)
        $processId = (Start-NativeProcess $webEntry (Join-Path $runtime 'app') $settings 'server').Id
    } else { $processId = $server.ProcessId }

    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $processId -ErrorAction SilentlyContinue)) { break }
        try {
            $health = Invoke-RestMethod -Uri "${url}api/health" -TimeoutSec 2
            if ($health.service -eq 'dartscorator-core' -and $health.status -eq 'ok' -and
                (Get-NetTCPConnection -LocalAddress $BindAddress -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue |
                    Where-Object OwningProcess -eq $processId)) { return $url }
        } catch { }
        Start-Sleep -Milliseconds 300
    }
    throw "DartScorator Native did not start. See $data\server.log and $data\server-error.log."
}

# Start the existing commentary worker on loopback and keep its preferences and cache in the data directory.
function Start-NativeSpeech([int]$CommentaryPort) {
    $server = Get-NativeProcess $speechEntry | Select-Object -First 1
    if ($server) { return $server.ProcessId }
    if (Get-NetTCPConnection -LocalPort $CommentaryPort -State Listen -ErrorAction SilentlyContinue) {
        throw "Commentary port $CommentaryPort is in use. Run setup with -SpeechPort to choose another port."
    }
    if (Test-Path -LiteralPath $speechStopFile) { Remove-Item -LiteralPath $speechStopFile }
    $settings = @{
        DARTSCORATOR_APP_ROOT = Join-Path $runtime 'app'
        DARTS_COMMENTARY_DATA = $data
        DARTS_COMMENTARY_TTS_ENTRY = Join-Path $runtime 'app\dist\core\src\services\commentary-tts.js'
        DARTS_COMMENTARY_STOP_REQUEST = $speechStopFile
    } + (Get-NativeSpeechSettings $CommentaryPort)
    return (Start-NativeProcess $speechEntry (Join-Path $runtime 'app') $settings 'commentary').Id
}

# Check that the selected worker owns the listener and advertises both providers through the app origin.
function Test-NativeSpeech([int]$WebPort, [int]$CommentaryPort, [int]$ProcessId) {
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { break }
        try {
            if (Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $CommentaryPort -State Listen -ErrorAction SilentlyContinue |
                    Where-Object OwningProcess -eq $ProcessId) {
                $config = Invoke-RestMethod -Uri "http://127.0.0.1:$WebPort/commentary-api/config" -TimeoutSec 7
                $voices = $config.voices | Where-Object available | Select-Object -ExpandProperty provider
                if ('piper' -in $voices -and 'kokoro' -in $voices) { return }
            }
        } catch { }
        Start-Sleep -Milliseconds 400
    }
    throw "Speech could not start. Check the Python installation and see $data\commentary-error.log."
}

# A Windows venv launcher can delegate the listener to its child interpreter.
function Get-VisionProcessIds([int]$LauncherId) {
    $LauncherId
    Get-CimInstance Win32_Process -Filter "Name = 'python.exe' AND ParentProcessId = $LauncherId" |
        Select-Object -ExpandProperty ProcessId
}

# Run the camera service on loopback with persistent camera profiles and an app-owned stop file.
function Start-NativeVision([int]$CameraPort) {
    $server = Get-NativeProcess $visionEntry $visionPython | Select-Object -First 1
    if ($server) { return $server.ProcessId }
    if (-not (Test-Path -LiteralPath $visionPython -PathType Leaf)) {
        throw 'Vision runtime is missing. Rerun setup with -VisionCameras.'
    }
    if (Get-NetTCPConnection -LocalPort $CameraPort -State Listen -ErrorAction SilentlyContinue) {
        throw "Vision port $CameraPort is in use. Run setup with -VisionPort to choose another port."
    }
    if (Test-Path -LiteralPath $visionStopFile) { Remove-Item -LiteralPath $visionStopFile }
    $process = Start-NativeProcess $visionEntry $visionRuntime @{
        VISION_HOST = '127.0.0.1'
        VISION_PORT = "$CameraPort"
        VISION_SIMULATION = 'false'
        VISION_CONFIG = Join-Path $visionData 'config.json'
        VISION_SNAPSHOT_DIR = Join-Path $visionData 'snapshots'
        VISION_DATASET_DIR = Join-Path $visionData 'datasets'
        VISION_MODEL_DIR = Join-Path $visionData 'models'
        VISION_BACKUP_GROUP = ''
        VISION_STOP_REQUEST = $visionStopFile
    } 'vision' $visionPython '-u'
    return $process.Id
}

# Confirm the app proxies the managed camera service. A camera is only required when enabling capture.
function Test-NativeVision([int]$WebPort, [int]$CameraPort, [int]$LauncherId) {
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $LauncherId -ErrorAction SilentlyContinue)) { break }
        try {
            $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $CameraPort -State Listen -ErrorAction SilentlyContinue
            if ($listener -and $listener.OwningProcess -in (Get-VisionProcessIds $LauncherId)) {
                $health = Invoke-RestMethod -Uri "http://127.0.0.1:$WebPort/vision-api/health" -TimeoutSec 2
                if ($health.service -eq 'dartscorator-vision' -and $health.ok -and -not $health.simulation) { return }
            }
        } catch { }
        Start-Sleep -Milliseconds 400
    }
    throw "Windows Vision could not start. Check that Python 3.12 is installed and see $data\vision-error.log."
}

# Start the selected services and clean up newly started processes if readiness fails.
function Open-NativeApp([int]$WebPort, [int]$BridgePort, [int]$CameraPort, [int]$CommentaryPort, [string]$BindAddress) {
    $webRunning = Get-NativeProcess $webEntry
    $keypadRunning = if ($BridgePort) { Get-NativeProcess $keypadEntry }
    $visionRunning = if ($CameraPort) { Get-NativeProcess $visionEntry $visionPython }
    $speechRunning = if ($CommentaryPort) { Get-NativeProcess $speechEntry }
    try {
        if ($BridgePort) { $bridgeProcess = Start-NativeKeypad $BridgePort }
        if ($CameraPort) { $cameraProcess = Start-NativeVision $CameraPort }
        if ($CommentaryPort) { $speechProcess = Start-NativeSpeech $CommentaryPort }
        $url = Start-NativeServer $WebPort $BridgePort $CameraPort $CommentaryPort $BindAddress
        if ($BridgePort) { Test-NativeKeypad $WebPort $BridgePort $bridgeProcess }
        if ($CameraPort) { Test-NativeVision $WebPort $CameraPort $cameraProcess }
        if ($CommentaryPort) { Test-NativeSpeech $WebPort $CommentaryPort $speechProcess }
        return $url
    } catch {
        try {
            if (-not $webRunning) { Stop-NativeWeb }
        } finally {
            try {
                if ($BridgePort -and -not $keypadRunning) { Stop-NativeProcess $keypadEntry $keypadStopFile 'keyserver' }
            } finally {
                try {
                    if ($CameraPort -and -not $visionRunning) { Stop-NativeProcess $visionEntry $visionStopFile 'vision' $visionPython }
                } finally {
                    if ($CommentaryPort -and -not $speechRunning) {
                        Stop-NativeProcess $speechEntry $speechStopFile 'commentary' -WaitMilliseconds 180000
                    }
                }
            }
        }
        throw
    }
}

# Locate a compatible already-installed interpreter before building a replacement runtime.
function Get-NativePythonLauncher([bool]$ForSpeech) {
    $launcher = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($launcher) {
        try {
            # Listing first also prevents the Python install manager from installing a missing runtime implicitly.
            $installed = & $launcher.Source -0p 2>$null
            if ($LASTEXITCODE -eq 0 -and $installed -match '^\s*-(?:V:(?:PythonCore/)?)?3\.12(?:-64|-arm64)?\s') {
                $check = if ($ForSpeech) { "import sysconfig; raise SystemExit(sysconfig.get_platform() != 'win-amd64')" }
                    else { "import struct; raise SystemExit(struct.calcsize('P') != 8)" }
                & $launcher.Source -3.12 -c $check 2>$null
                if ($LASTEXITCODE -eq 0) { return $launcher.Source }
            }
        } catch { }
    }
    $feature = if ($ForSpeech) { 'Windows speech' } else { 'Windows Vision' }
    $architecture = if ($ForSpeech) { 'x64' } else { '64-bit' }
    $pythonTag = if ($ForSpeech) { '3.12-64' } else { '3.12' }
    throw "$feature requires $architecture Python 3.12 and the py launcher. Install Python Install Manager from https://www.python.org/downloads/windows/, open a new PowerShell, run pymanager install $pythonTag, then rerun setup."
}

# Install camera support in a private virtual environment using the existing Windows dependencies.
# With -WithAi it also installs the OpenVINO runtime and the pinned models into the persistent data directory.
function Build-VisionRuntime([string]$Source, [string]$PythonLauncher, [int]$CameraPort, [bool]$WithAi) {
    $visionSource = Join-Path $Source 'vision'
    $visionStage = Join-Path $stage 'vision'
    $environment = Join-Path $visionStage '.venv'
    New-Item -ItemType Directory -Path $visionStage | Out-Null
    Copy-Item -LiteralPath (Join-Path $visionSource 'main.py'), (Join-Path $visionSource 'app') -Destination $visionStage -Recurse
    & $PythonLauncher -3.12 -m venv $environment
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Vision Python environment.' }
    $python = Join-Path $environment 'Scripts\python.exe'
    & $python -m pip install --disable-pip-version-check --only-binary=:all: -r (Join-Path $visionSource 'requirements-windows.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the Windows Vision dependencies.' }
    & $python -c 'import cv2, cv2_enumerate_cameras, fastapi, uvicorn'
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the Windows Vision dependencies.' }
    if ($WithAi) {
        # OpenVINO publishes Windows wheels for x64 only.
        & $python -m pip install --disable-pip-version-check --only-binary=:all: -r (Join-Path $visionSource 'requirements-ai.txt')
        if ($LASTEXITCODE -ne 0) { throw 'Could not install the Vision AI runtime. It requires 64-bit Intel/AMD Windows.' }
        & $python -c 'import openvino'
        if ($LASTEXITCODE -ne 0) { throw 'Could not load the Vision AI runtime.' }
        & $python (Join-Path $visionSource 'tools/install_throwvision_models.py') both --root (Join-Path $visionData 'models')
        if ($LASTEXITCODE -ne 0) { throw 'Could not download the Vision AI models. Check your internet connection and rerun setup.' }
        Set-Content -LiteralPath (Join-Path $visionStage 'ai.txt') -Value 1 -Encoding ascii
    }
    Set-Content -LiteralPath (Join-Path $visionStage 'port.txt') -Value $CameraPort -Encoding ascii
}

# Record which commit and branch this runtime was built from, so the app can look for newer changes on GitHub.
# The updater passes both explicitly; otherwise a Git checkout or the COMMIT file of a GitHub archive is used.
# Unknown values are left out and the app then offers to install the newest changes of a chosen branch.
function Write-BuildInfo([string]$Source, [string]$Target) {
    $commit = $env:DARTSCORATOR_SOURCE_COMMIT
    $branch = $env:DARTSCORATOR_SOURCE_BRANCH
    if (-not $commit -and (Test-Path -LiteralPath (Join-Path $Source '.git')) -and (Get-Command git.exe -ErrorAction SilentlyContinue)) {
        try {
            $commit = ([string](& git.exe -C $Source rev-parse HEAD 2>$null)).Trim()
            if (-not $branch) { $branch = ([string](& git.exe -C $Source symbolic-ref --short -q HEAD 2>$null)).Trim() }
        } catch { $commit = '' }
    }
    $commitFile = Join-Path $Source 'COMMIT'
    if (-not $commit -and (Test-Path -LiteralPath $commitFile)) { $commit = (Get-Content -LiteralPath $commitFile -Raw).Trim() }
    if ($commit -cnotmatch '^[0-9a-f]{40}$') { return }
    $branchValue = if ($branch -match '^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$') { "`"$branch`"" } else { 'null' }
    Set-Content -LiteralPath (Join-Path $Target 'BUILD_INFO.json') -Value "{`"commit`":`"$commit`",`"branch`":$branchValue}" -Encoding ascii
}

# Build a complete replacement from the source package before stopping the installed services.
function Build-NativeRuntime([string]$Source, [int]$BridgePort, [int]$CameraPort, [int]$CommentaryPort, [string]$PythonLauncher, [bool]$WithVisionAi) {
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
    Copy-Item -LiteralPath $PSCommandPath, (Join-Path $PSScriptRoot 'lan.ps1'), (Join-Path $PSScriptRoot 'desktop.ps1') -Destination $stage
    Write-BuildInfo $Source $app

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
    if ($BridgePort) {
        $bridge = Join-Path $stage 'keyserver'
        New-Item -ItemType Directory -Path $bridge | Out-Null
        Copy-Item -LiteralPath (Join-Path $Source 'scripts/windows/keyserver/package.json'), `
            (Join-Path $Source 'scripts/windows/keyserver/package-lock.json'), `
            (Join-Path $Source 'RP5/server/keyserver.js') -Destination $bridge
        Push-Location $bridge
        try {
            & $node $npm ci --omit=dev --ignore-scripts --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw 'Could not install the pinned keypad bridge dependencies.' }
            # SerialPort ships a native binding. Verify it loads on this Windows architecture before replacing a running app.
            & $node -e "require('serialport')"
            if ($LASTEXITCODE -ne 0) { throw 'Could not load the USB serial binding on this Windows architecture.' }
            Set-Content -LiteralPath (Join-Path $bridge 'port.txt') -Value $BridgePort -Encoding ascii
        } finally { Pop-Location }
    }
    if ($CameraPort) { Build-VisionRuntime $Source $PythonLauncher $CameraPort $WithVisionAi }
    if ($CommentaryPort) {
        . (Join-Path $PSScriptRoot 'speech.ps1')
        $speechStage = Join-Path $stage 'speech'
        Build-SpeechRuntime $speechStage $speechRuntime $PythonLauncher
        Set-Content -LiteralPath (Join-Path $speechStage 'port.txt') -Value $CommentaryPort -Encoding ascii
        Copy-Item -LiteralPath (Join-Path $Source 'commentary') -Destination $app -Recurse
        $scripts = New-Item -ItemType Directory -Path (Join-Path $app 'scripts')
        Copy-Item -LiteralPath (Join-Path $Source 'scripts/synthesize-kokoro.py') -Destination $scripts.FullName
    }
}

# Snapshot the stopped database with the shared SQLite maintenance CLI before the new version can migrate it.
function Backup-NativeDatabase {
    $database = Join-Path $data 'dartscorator.db'
    if (-not (Test-Path -LiteralPath $database -PathType Leaf)) { return }
    $folder = Join-Path $data 'upgrade-backups'
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    $target = Join-Path $folder ('before-update-{0}.db' -f [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))
    $original = $env:DARTSCORATOR_DB_PATH
    try {
        $env:DARTSCORATOR_DB_PATH = $database
        & (Join-Path $stage 'node\node.exe') (Join-Path $stage 'app\dist\core\src\database\cli.js') backup $target | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not save the pre-update database backup. The runtime has not been replaced.' }
    } finally { $env:DARTSCORATOR_DB_PATH = $original }
    Write-Host "Pre-update SQLite backup saved at $target."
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
    if ($Lan -and $LocalOnly) { throw 'Choose either -Lan or -LocalOnly.' }
    # -All selects every module and LAN access, while explicit ports and -LocalOnly still apply.
    if ($All) {
        if ($Action -ne 'Install') { throw 'Set modules and network access during Install.' }
        $UsbKeypad = $true
        $VisionCameras = $true
        $VisionAi = $true
        $Speech = $true
        if (-not $LocalOnly) { $Lan = $true }
    }
    if ($VisionAi) { $VisionCameras = $true }
    if (($Lan -or $LocalOnly) -and $Action -notin @('Install', 'Open')) { throw 'Set network access during Install or Open.' }
    if (-not (Confirm-OwnedInstall)) { return }
    if (-not (Test-Path -LiteralPath $runtime) -and (Test-Path -LiteralPath $previous)) {
        Rename-Item -LiteralPath $previous -NewName 'runtime'
    }
    if ($Action -in @('Stop', 'Remove')) {
        Stop-NativeApp
        if ($Action -eq 'Remove') {
            Set-DesktopShortcuts $desktopName $installedLauncher '' -Remove
            foreach ($path in @($runtime, $stage, $previous)) { Clear-RuntimeDirectory $path }
            Write-Host "DartScorator Native removed. Data and backups are in $data"
        }
        return
    }
    if (-not $PSBoundParameters.ContainsKey('Port')) {
        $Port = if (Test-Path -LiteralPath $portFile) { [int](Get-Content -LiteralPath $portFile -Raw) } else { 8089 }
    } elseif ($Action -ne 'Install') { throw 'Set the port during Install.' }
    if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Choose a port from 1024 to 65535.' }
    $previousBind = '127.0.0.1'
    if ((Test-Path -LiteralPath $bindFile) -and (Get-Content -LiteralPath $bindFile -Raw).Trim() -eq '0.0.0.0') {
        $previousBind = '0.0.0.0'
    }
    $bindAddress = if ($Lan) { '0.0.0.0' } elseif ($LocalOnly) { '127.0.0.1' } else { $previousBind }
    $bridgePort = if (Test-Path -LiteralPath $keypadPortFile) { [int](Get-Content -LiteralPath $keypadPortFile -Raw) } else { 0 }
    if ($PSBoundParameters.ContainsKey('KeypadPort') -or $UsbKeypad) {
        if ($Action -ne 'Install') { throw 'Set up the keypad bridge during Install.' }
        if ($PSBoundParameters.ContainsKey('KeypadPort')) { $bridgePort = $KeypadPort }
        elseif (-not $bridgePort) { $bridgePort = if ($Port -eq 18081) { 18082 } else { 18081 } }
    }
    if ($bridgePort -and ($bridgePort -lt 1024 -or $bridgePort -gt 65535 -or $bridgePort -eq $Port)) {
        throw 'Choose a different keypad bridge port from 1024 to 65535 using -KeypadPort.'
    }
    $cameraPort = if (Test-Path -LiteralPath $visionPortFile) { [int](Get-Content -LiteralPath $visionPortFile -Raw) } else { 0 }
    if ($PSBoundParameters.ContainsKey('VisionPort') -or $VisionCameras) {
        if ($Action -ne 'Install') { throw 'Set up Windows Vision during Install.' }
        if ($PSBoundParameters.ContainsKey('VisionPort')) { $cameraPort = $VisionPort }
        elseif (-not $cameraPort) {
            $cameraPort = 18083
            while ($cameraPort -in @($Port, $bridgePort)) { $cameraPort++ }
        }
    }
    if ($cameraPort -and ($cameraPort -lt 1024 -or $cameraPort -gt 65535 -or $cameraPort -in @($Port, $bridgePort))) {
        throw 'Choose a distinct Vision port from 1024 to 65535 using -VisionPort.'
    }
    $commentaryPort = if (Test-Path -LiteralPath $speechPortFile) { [int](Get-Content -LiteralPath $speechPortFile -Raw) } else { 0 }
    if ($PSBoundParameters.ContainsKey('SpeechPort') -or $Speech) {
        if ($Action -ne 'Install') { throw 'Set up Windows speech during Install.' }
        if ($PSBoundParameters.ContainsKey('SpeechPort')) { $commentaryPort = $SpeechPort }
        elseif (-not $commentaryPort) {
            $commentaryPort = 18085
            while ($commentaryPort -in @($Port, $bridgePort, $cameraPort)) { $commentaryPort++ }
        }
    }
    if ($commentaryPort -and ($commentaryPort -lt 1024 -or $commentaryPort -gt 65535 -or $commentaryPort -in @($Port, $bridgePort, $cameraPort))) {
        throw 'Choose a distinct commentary port from 1024 to 65535 using -SpeechPort.'
    }
    if ($Action -eq 'Install') {
        $owned = @(Get-NativeProcess $webEntry; Get-NativeProcess $keypadEntry; Get-NativeProcess $speechEntry) |
            Select-Object -ExpandProperty ProcessId
        foreach ($vision in Get-NativeProcess $visionEntry $visionPython) {
            $owned = @($owned) + @(Get-VisionProcessIds $vision.ProcessId)
        }
        $ports = @($Port, $bridgePort, $cameraPort, $commentaryPort) | Where-Object { $_ -gt 0 }
        $occupied = Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.OwningProcess -notin $owned }
        if ($occupied) { throw "Port $($occupied[0].LocalPort) is in use. Choose a free port with -Port, -KeypadPort, -VisionPort, or -SpeechPort for that service." }
        $source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
        if (-not (Test-Path -LiteralPath (Join-Path $source 'package-lock.json'))) { throw 'Run Install from the extracted source package.' }
        $pythonLauncher = if ($cameraPort -or $commentaryPort) { Get-NativePythonLauncher ($commentaryPort -gt 0) }
        # The installed marker keeps the AI runtime across upgrades, because every install rebuilds the environment.
        $withVisionAi = [bool]($cameraPort -and ($VisionAi -or (Test-Path -LiteralPath $visionAiFile)))
        New-Item -ItemType Directory -Path $data -Force | Out-Null
        Clear-RuntimeDirectory $stage
        New-Item -ItemType Directory -Path $stage | Out-Null
        try {
            Build-NativeRuntime $source $bridgePort $cameraPort $commentaryPort $pythonLauncher $withVisionAi
            $wasRunning = [bool](Get-NativeProcess $webEntry)
            Stop-NativeApp
            try { Backup-NativeDatabase } catch {
                if ($wasRunning) {
                    try { $null = Open-NativeApp $Port $bridgePort $cameraPort $commentaryPort $previousBind }
                    catch { Write-Warning "Could not restart the previous runtime. See $data\server-error.log." }
                }
                throw
            }
            Clear-RuntimeDirectory $previous
            if (Test-Path -LiteralPath $runtime) { Rename-Item -LiteralPath $runtime -NewName 'previous' }
            try {
                Rename-Item -LiteralPath $stage -NewName 'runtime'
                $url = Open-NativeApp $Port $bridgePort $cameraPort $commentaryPort $bindAddress
                Set-Content -LiteralPath $portFile -Value $Port -Encoding ascii
                Set-Content -LiteralPath $bindFile -Value $bindAddress -Encoding ascii
            } catch {
                Stop-NativeApp
                Clear-RuntimeDirectory $runtime
                if (Test-Path -LiteralPath $previous) { Rename-Item -LiteralPath $previous -NewName 'runtime' }
                throw
            }
            Clear-RuntimeDirectory $previous
        } finally { Clear-RuntimeDirectory $stage }
        Initialize-DesktopFlags $desktopSettings
        Set-DesktopShortcuts $desktopName $installedLauncher (Join-Path $runtime 'app\favicon.ico') " -Directory `"$install`""
    } else {
        # A mode change only restarts the public listener so connected hardware keeps its service.
        $modeChanged = $bindAddress -ne $previousBind
        $wasRunning = $modeChanged -and [bool](Get-NativeProcess $webEntry)
        if ($wasRunning) { Stop-NativeWeb }
        try {
            $url = Open-NativeApp $Port $bridgePort $cameraPort $commentaryPort $bindAddress
            if ($modeChanged) { Set-Content -LiteralPath $bindFile -Value $bindAddress -Encoding ascii }
        } catch {
            if ($modeChanged) {
                Stop-NativeWeb
                if ($wasRunning) {
                    try { $null = Open-NativeApp $Port $bridgePort $cameraPort $commentaryPort $previousBind }
                    catch { Write-Warning "Could not restart DartScorator Native with its previous network setting. See $data\server-error.log." }
                }
            }
            throw
        }
    }
    Write-Host "DartScorator Native is ready at $url"
    if ($Action -eq 'Install' -and $withVisionAi) { Write-Host 'Enable the installed models in Settings > Vision > AI Settings.' }
    if (-not $NoBrowser) { Open-DesktopBrowser $url $desktopSettings }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
