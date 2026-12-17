@echo off
REM Dart Scorator - Your darts night, on the big screen.
REM Copyright (C) 2026 Mike Schneider
REM
REM This program is free software: you can redistribute it and/or modify
REM it under the terms of the GNU General Public License as published by
REM the Free Software Foundation, either version 3 of the License, or
REM (at your option) any later version.
REM
REM This program is distributed in the hope that it will be useful,
REM but WITHOUT ANY WARRANTY; without even the implied warranty of
REM MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
REM GNU General Public License for more details.
REM
REM You should have received a copy of the GNU General Public License
REM along with this program.  If not, see <https://www.gnu.org/licenses/>.

rem Start Docker Compose from an extracted Windows trainer kit and issue a one-use connection file.
setlocal
cd /d "%~dp0"
if not exist "vision3\compose.yaml" (
    echo Extract the entire setup ZIP first.
    goto failed
)
if not exist "DartScorator-Vision3-Training.zip" (
    echo Place the unopened DartScorator-Vision3-Training.zip next to this launcher.
    goto failed
)
docker info >nul 2>&1
if errorlevel 1 (
    echo Open Docker Desktop in Linux container mode and wait until Docker is running.
    goto failed
)
echo 1 of 3   Preparing the trainer. The first download can take several minutes.
docker compose -p vision3 -f vision3\compose.yaml up -d --build
if errorlevel 1 goto failed
echo 2 of 3   Testing the private pack, processor and model. Please wait.
docker compose -p vision3 -f vision3\compose.yaml exec -T trainer python -m training.trainer wait
if errorlevel 1 (
    docker compose -p vision3 -f vision3\compose.yaml logs --tail 12 trainer
    goto failed
)
docker compose -p vision3 -f vision3\compose.yaml exec -T trainer python -m training.trainer pair > "Connect Vision 3.txt"
if errorlevel 1 goto failed
powershell -NoProfile -Command "(Get-NetIPConfiguration | Where-Object IPv4DefaultGateway | Select-Object -First 1).IPv4Address.IPAddress" >> "Connect Vision 3.txt"
echo 3 of 3   Ready. Copy Connect Vision 3.txt to the scoring computer within 10 minutes.
echo Open Vision 3, Detector training, Add computer and choose that file.
echo Keep Docker running. To generate a fresh file, run this launcher again.
ipconfig | findstr /i "IPv4"
pause
exit /b 0
:failed
echo Setup could not finish. Check Docker Desktop, disk space and the private ZIP, then try again.
pause
exit /b 1
