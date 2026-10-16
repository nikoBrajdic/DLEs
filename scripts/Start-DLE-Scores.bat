@echo off
cd /d "%~dp0\..\release\win-unpacked"
start "" "DLE Scores.exe"
echo Launched DLE Scores.
echo If no window appears, check:
echo   %%APPDATA%%\dle-score-app\boot.log
echo.
explorer "%APPDATA%\dle-score-app"
