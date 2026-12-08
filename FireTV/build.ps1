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

$ErrorActionPreference = 'Stop'

$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$toolsDir = Join-Path $projectDir '.tooling'
$localJdk = Join-Path $toolsDir 'jdk-17'
$localSdk = Join-Path $toolsDir 'android-sdk'
$downloads = Join-Path $toolsDir 'downloads'
New-Item -ItemType Directory -Force -Path $toolsDir, $downloads | Out-Null

function Get-RemoteFile([string]$uri, [string]$destination) {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
        & $curl.Source --fail --location --retry 3 --output $destination $uri
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $uri" }
    } else {
        Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $destination
    }
}

function Get-JavaMajor([string]$javaExe) {
    if (-not (Test-Path -LiteralPath $javaExe)) { return 0 }
    $versionText = (& cmd.exe /d /c "`"$javaExe`" -version 2>&1" | Select-Object -First 1) -join ''
    if ($versionText -match 'version "(\d+)') { return [int]$Matches[1] }
    return 0
}

$javaExe = $null
if ($env:JAVA_HOME) {
    $candidate = Join-Path $env:JAVA_HOME 'bin\java.exe'
    if ((Get-JavaMajor $candidate) -ge 17) { $javaExe = $candidate }
}
if (-not $javaExe) {
    $command = Get-Command java.exe -ErrorAction SilentlyContinue
    if ($command -and (Get-JavaMajor $command.Source) -ge 17) { $javaExe = $command.Source }
}
if (-not $javaExe) {
    $studioJava = 'C:\Program Files\Android\Android Studio\jbr\bin\java.exe'
    if ((Get-JavaMajor $studioJava) -ge 17) { $javaExe = $studioJava }
}
if (-not $javaExe) {
    $javaExe = Join-Path $localJdk 'bin\java.exe'
    if ((Get-JavaMajor $javaExe) -lt 17) {
        Write-Host 'JDK 17 was not found. Downloading a local Eclipse Temurin JDK...'
        $jdkZip = Join-Path $downloads 'jdk17.zip'
        Get-RemoteFile 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk' $jdkZip
        $extractDir = Join-Path $toolsDir 'jdk-extract'
        if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force }
        Expand-Archive -LiteralPath $jdkZip -DestinationPath $extractDir -Force
        $extractedJdk = Get-ChildItem -LiteralPath $extractDir -Directory | Select-Object -First 1
        if (Test-Path -LiteralPath $localJdk) { Remove-Item -LiteralPath $localJdk -Recurse -Force }
        Move-Item -LiteralPath $extractedJdk.FullName -Destination $localJdk
        Remove-Item -LiteralPath $extractDir -Recurse -Force
    }
}
$env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent $javaExe)
$env:Path = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:Path

$sdkDir = $null
foreach ($candidate in @($env:ANDROID_SDK_ROOT, $env:ANDROID_HOME, "$env:LOCALAPPDATA\Android\Sdk", $localSdk)) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { $sdkDir = $candidate; break }
}
if (-not $sdkDir) { $sdkDir = $localSdk }
$sdkManager = Join-Path $sdkDir 'cmdline-tools\latest\bin\sdkmanager.bat'
if (-not (Test-Path -LiteralPath $sdkManager)) {
    Write-Host 'Android SDK command-line tools were not found. Downloading a local copy...'
    $sdkZip = Join-Path $downloads 'android-command-line-tools.zip'
    Get-RemoteFile 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' $sdkZip
    $sdkExtract = Join-Path $toolsDir 'sdk-extract'
    if (Test-Path -LiteralPath $sdkExtract) { Remove-Item -LiteralPath $sdkExtract -Recurse -Force }
    Expand-Archive -LiteralPath $sdkZip -DestinationPath $sdkExtract -Force
    $latestDir = Join-Path $sdkDir 'cmdline-tools\latest'
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $latestDir) | Out-Null
    if (Test-Path -LiteralPath $latestDir) { Remove-Item -LiteralPath $latestDir -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $sdkExtract 'cmdline-tools') -Destination $latestDir
    Remove-Item -LiteralPath $sdkExtract -Recurse -Force
}
$env:ANDROID_HOME = $sdkDir
$env:ANDROID_SDK_ROOT = $sdkDir

if (-not (Test-Path -LiteralPath (Join-Path $sdkDir 'platforms\android-35\android.jar'))) {
    Write-Host 'Installing Android SDK 35 and build tools...'
    $licenseDir = Join-Path $sdkDir 'licenses'
    New-Item -ItemType Directory -Force -Path $licenseDir | Out-Null
    @(
        '24333f8a63b6825ea9c5514f83c2829b004d1fee'
        'd56f5187479451eabf01fb78af6dfcb131a6481e'
    ) | Set-Content -LiteralPath (Join-Path $licenseDir 'android-sdk-license') -Encoding Ascii
    & $sdkManager --sdk_root=$sdkDir 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools'
    if ($LASTEXITCODE -ne 0) { throw "Android SDK installation failed with exit code $LASTEXITCODE." }
    if (-not (Test-Path -LiteralPath (Join-Path $sdkDir 'platforms\android-35\android.jar'))) {
        throw 'Android SDK Platform 35 was not installed.'
    }
}

$wrapperJar = Join-Path $projectDir 'gradle\wrapper\gradle-wrapper.jar'
if (-not (Test-Path -LiteralPath $wrapperJar)) {
    Write-Host 'Creating the Gradle 8.7 wrapper...'
    $gradleZip = Join-Path $downloads 'gradle-8.7-bin.zip'
    if (-not (Test-Path -LiteralPath $gradleZip)) {
        Get-RemoteFile 'https://services.gradle.org/distributions/gradle-8.7-bin.zip' $gradleZip
    }
    $gradleExtract = Join-Path $toolsDir 'gradle'
    if (-not (Test-Path -LiteralPath (Join-Path $gradleExtract 'gradle-8.7\bin\gradle.bat'))) {
        Expand-Archive -LiteralPath $gradleZip -DestinationPath $gradleExtract -Force
    }
    & (Join-Path $gradleExtract 'gradle-8.7\bin\gradle.bat') -p $projectDir wrapper --gradle-version 8.7 --distribution-type bin
    if ($LASTEXITCODE -ne 0) { throw "Gradle wrapper creation failed with exit code $LASTEXITCODE." }
}

Write-Host 'Building DartScorator for Fire TV...'
& (Join-Path $projectDir 'gradlew.bat') -p $projectDir --no-daemon assembleDebug
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE." }

$apk = Join-Path $projectDir 'app\build\outputs\apk\debug\DartScorator-debug.apk'
$dist = Join-Path $projectDir 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
Copy-Item -LiteralPath $apk -Destination (Join-Path $dist 'DartScorator-FireTV.apk') -Force
Write-Host "Build complete: $dist\DartScorator-FireTV.apk"
