@echo off
rem Starts the Kahoot-style quiz app with the bundled Node 22 runtime
rem (needed on this PC because better-sqlite3 ships a prebuilt binary for Node 22 here).
set "PATH=%~dp0..\node22-runtime;%PATH%"
cd /d "%~dp0"
node server/index.js
pause
