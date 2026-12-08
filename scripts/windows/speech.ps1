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

# Stage the Windows speech providers and their replaceable model files.

# Reuse a verified Kokoro asset from the previous runtime or download the pinned release file.
function Install-KokoroAsset([string]$Destination, [string]$Previous, [string]$Name, [string]$Sha256) {
    $target = Join-Path $Destination $Name
    $cached = Join-Path $Previous $Name
    if ((Test-Path -LiteralPath $cached -PathType Leaf) -and
        (Get-FileHash -LiteralPath $cached -Algorithm SHA256).Hash -eq $Sha256) {
        Copy-Item -LiteralPath $cached -Destination $target
        return
    }
    $ProgressPreference = 'SilentlyContinue'
    $release = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1'
    Invoke-WebRequest -UseBasicParsing -Uri "$release/$Name" -OutFile $target -TimeoutSec 300
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $Sha256) {
        throw "The Kokoro asset $Name failed SHA-256 verification."
    }
}

# Build a relocatable private environment using the same engines and voices as the Docker package.
function Build-SpeechRuntime([string]$Destination, [string]$Previous, [string]$PythonLauncher) {
    $environment = Join-Path $Destination 'runtime'
    $models = Join-Path $Destination 'piper-models'
    New-Item -ItemType Directory -Path $Destination, $models | Out-Null
    & $PythonLauncher -3.12 -m venv $environment
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the speech Python environment.' }
    $python = Join-Path $environment 'Scripts\python.exe'
    & $python -m pip install --disable-pip-version-check --only-binary=:all: 'piper-tts==1.4.2' 'kokoro-onnx==0.6.1'
    if ($LASTEXITCODE -ne 0) { throw 'Could not install Piper and Kokoro.' }
    & $python -c 'import piper, kokoro_onnx'
    if ($LASTEXITCODE -ne 0) { throw 'Could not load Piper and Kokoro.' }

    foreach ($voice in @('en_US-ryan-high', 'de_DE-thorsten-high')) {
        foreach ($name in @("$voice.onnx", "$voice.onnx.json")) {
            $cached = Join-Path $Previous "piper-models\$name"
            if (Test-Path -LiteralPath $cached -PathType Leaf) { Copy-Item -LiteralPath $cached -Destination $models }
        }
    }
    & $python -m piper.download_voices --data-dir $models en_US-ryan-high de_DE-thorsten-high
    if ($LASTEXITCODE -ne 0) { throw 'Could not download the Piper voices.' }

    Install-KokoroAsset $Destination $Previous 'kokoro-v1.0.int8.onnx' 'ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c'
    Install-KokoroAsset $Destination $Previous 'voices-v1.0.bin' 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'
}
