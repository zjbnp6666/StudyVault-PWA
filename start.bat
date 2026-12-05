@echo off
cd /d "D:\QTT\StudyVault-PWA"
python tools\sync-pwa.py >nul 2>&1
start "" /min cmd /c "python -m http.server 8849"
timeout /t 1 >nul
start "" "http://localhost:8849/"
