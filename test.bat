@echo off
REM The whole suite is offline and runs in about a second.
cd /d "%~dp0"
call npm test
