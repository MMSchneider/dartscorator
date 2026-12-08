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
# Run the native installer of a source tree downloaded by the app's self-updater, then record its exit code.
# The app starts this detached, because the installer stops and replaces the app that started it.
# The app reads the exit file to finish the status shown in Settings.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$ExitFile
)

$code = 0
try {
    & (Join-Path $Source 'scripts\windows\native.ps1') -Action Install -Directory $Directory -NoBrowser
    if (-not $?) { $code = 1 }
} catch {
    Write-Output $_.Exception.Message
    $code = 1
}
Set-Content -LiteralPath "$ExitFile.tmp" -Value $code -Encoding ascii
Move-Item -LiteralPath "$ExitFile.tmp" -Destination $ExitFile -Force
exit $code
