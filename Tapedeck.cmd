@echo off
title Tapedeck
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Python was not found. Install it from https://www.python.org and try again.
) else (
  py -3 start.py
)
pause
