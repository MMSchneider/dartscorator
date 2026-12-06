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

# Discover the Windows host addresses used by the phone keypad and display links.

# Prefer active physical adapters and also allow routed virtual adapters used by some VMs.
function Get-LanIPv4Addresses {
    try {
        $interfaces = Get-NetIPConfiguration -ErrorAction Stop | Where-Object {
            $_.NetAdapter.Status -eq 'Up' -and ($_.NetAdapter.HardwareInterface -or $_.IPv4DefaultGateway)
        } | Sort-Object -Property @{ Expression = { [bool]$_.NetAdapter.HardwareInterface }; Descending = $true },
            @{ Expression = { [bool]$_.IPv4DefaultGateway }; Descending = $true },
            @{ Expression = { $_.NetIPv4Interface.InterfaceMetric } }
        # Skip addresses that Windows will not select for outbound traffic, including link-local fallbacks.
        $interfaces | ForEach-Object { $_.IPv4Address } | Where-Object {
            $_.AddressState -eq 'Preferred' -and -not $_.SkipAsSource -and
                $_.IPAddress -notmatch '^(0\.|127\.|169\.254\.)'
        } | Select-Object -ExpandProperty IPAddress -Unique
    } catch {
        Write-Warning 'Windows LAN addresses could not be detected. Open Dart Scorator using the PC network address to generate a keypad QR code.'
    }
}
