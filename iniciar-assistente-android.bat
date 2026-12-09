@echo off
title MY Asistente - Android (HTTPS + QR Code)
cd /d "%~dp0"
echo Iniciando MY Asistente com HTTPS seguro para Android...
node index.js --tunnel
pause
