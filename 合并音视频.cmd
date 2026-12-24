@echo off
setlocal
powershell.exe -NoProfile -STA -File "%~dp0Merge-Tracks.ps1"
pause
