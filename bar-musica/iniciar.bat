@echo off
title Musica del bar - iniciador
cd /d "%~dp0"

REM El reproductor ahora corre en la tele (musica.flowmarket.party/tv).
REM Pon 1 aqui si quieres abrirlo tambien en esta PC (no lo hagas si la tele ya esta reproduciendo: sonaria doble).
set ABRIR_REPRODUCTOR=0

echo ==========================================
echo   MUSICA DEL BAR - iniciando...
echo ==========================================
echo.

if not exist "server.js" (
  echo No encuentro server.js. Este archivo debe estar en la carpeta del proyecto.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo No encuentro Node.js. Instalalo desde nodejs.org y vuelve a intentar.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Primera vez: instalando librerias, espera un momento...
  call npm.cmd install
)

REM El tunel con direccion fija corre como servicio de Windows (Cloudflared) y arranca solo con la PC.
sc query Cloudflared | find "RUNNING" >nul 2>nul
if errorlevel 1 (
  echo AVISO: el servicio "Cloudflared" no esta activo. El QR no funcionara con datos moviles.
  echo Abre PowerShell como administrador y escribe: net start Cloudflared
  echo.
)

echo [1/2] Iniciando servidor...
start "Servidor - NO CERRAR" cmd /k "cd /d %~dp0 && npm.cmd start"

timeout /t 4 /nobreak >nul

echo [2/2] Abriendo panel de admin...
set "BRAVE=%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
if not exist "%BRAVE%" set "BRAVE=%ProgramFiles(x86)%\BraveSoftware\Brave-Browser\Application\brave.exe"
if not exist "%BRAVE%" set "BRAVE=%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"

if exist "%BRAVE%" (
  start "" "%BRAVE%" --new-window "http://localhost:3000/admin.html"
) else (
  start "" "http://localhost:3000/admin.html"
)
if "%ABRIR_REPRODUCTOR%"=="1" (
  timeout /t 2 /nobreak >nul
  if exist "%BRAVE%" ( start "" "%BRAVE%" "http://localhost:3000/player.html" ) else ( start "" "http://localhost:3000/player.html" )
)

echo.
echo ==========================================
echo   Listo. Abre en la tele: musica.flowmarket.party/tv y toca "Iniciar".
echo   El panel de admin se abrio en el navegador (pide el PIN).
echo   Direccion publica: https://musica.flowmarket.party/pedir.html
echo   NO cierres la ventana "Servidor". Cierrala al terminar el dia.
echo ==========================================
echo.
pause
