@echo off
setlocal
call "%~dp0Install-DartScorator.cmd" -Action Remove
exit /b %errorlevel%
