@echo off
REM =========================================================================
REM  Lancement du harnais E2E finance (base JETABLE .finance-test)
REM  Usage : scripts\e2e-desktop\run-e2e.cmd
REM  Rapport : scripts\e2e-desktop\derniere-sortie.txt
REM =========================================================================
setlocal
cd /d "%~dp0..\.."
set SAHED_TEST_WEB_PORT=48443
set SAHED_TEST_DB_PORT=54341
node "%~dp0finance-e2e.mjs"
echo EXITCODE=%ERRORLEVEL% >> "%~dp0derniere-sortie.txt"
exit /b %ERRORLEVEL%
