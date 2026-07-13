@echo off
cd /d "%~dp0"
if exist ".python\python.exe" (
  ".python\python.exe" scripts\review_gui.py
) else (
  python scripts\review_gui.py
)
if errorlevel 1 pause
