@echo off
chcp 65001 >nul
title SwiftTube - Compilar las 3 versiones
set "HERE=%~dp0"
cd /d "%HERE%"
for %%I in ("%HERE%..") do set "SALIDA=%%~fI"
rem Limpia una carpeta anidada que creo una version anterior de este script
if exist "%HERE%SwiftTube\Para mi" rd /s /q "%HERE%SwiftTube"
echo.
echo  ==========================================================
echo   SwiftTube - compila las tres versiones finales:
echo     Para mi\                SwiftTube.exe (portable)
echo     Para compartir\         SwiftTube Setup.exe + portable
echo     PC de bajos recursos\   SwiftTube Lite Setup.exe + portable
echo  ==========================================================
echo.
where cargo >nul 2>nul || (echo  [X] No se encontro cargo. Instala Rust desde https://rustup.rs & pause & exit /b 1)
cargo tauri --version >nul 2>nul
if errorlevel 1 (
  echo  [*] Instalando tauri-cli (solo la primera vez^)...
  cargo install tauri-cli --version "^2" --locked || (echo  [X] No se pudo instalar tauri-cli. & pause & exit /b 1)
)
taskkill /im swifttube.exe /f >nul 2>nul
taskkill /im "SwiftTube.exe" /f >nul 2>nul
taskkill /im "SwiftTube Lite.exe" /f >nul 2>nul

set "TMPOUT=%HERE%target\final"
if exist "%TMPOUT%" rd /s /q "%TMPOUT%"
mkdir "%TMPOUT%"
if exist "target\release\bundle\nsis" rd /s /q "target\release\bundle\nsis"

echo  [1/2] Compilando version normal... (5-15 min la primera vez^)
> "frontend\build-flags.js" echo window.SWIFTTUBE_LITE = false;
cargo tauri build --bundles nsis
if errorlevel 1 goto :fallo
copy /y "target\release\swifttube.exe" "%TMPOUT%\SwiftTube.exe" >nul
for %%F in ("target\release\bundle\nsis\SwiftTube_*-setup.exe") do copy /y "%%F" "%TMPOUT%\SwiftTube Setup.exe" >nul

echo  [2/2] Compilando version ligera (PC de bajos recursos^)...
if exist "frontend-lite" rd /s /q "frontend-lite"
robocopy "frontend" "frontend-lite" /e /njh /njs /nfl /ndl >nul
> "frontend-lite\build-flags.js" echo window.SWIFTTUBE_LITE = true;
cargo tauri build --bundles nsis --config tauri.lite.json
if errorlevel 1 goto :fallo
copy /y "target\release\swifttube.exe" "%TMPOUT%\SwiftTube Lite.exe" >nul
for %%F in ("target\release\bundle\nsis\SwiftTube Lite_*-setup.exe") do copy /y "%%F" "%TMPOUT%\SwiftTube Lite Setup.exe" >nul
rd /s /q "frontend-lite"

for %%D in ("Para mi" "Para compartir" "PC de bajos recursos") do if not exist "%SALIDA%\%%~D" mkdir "%SALIDA%\%%~D"
del /q "%SALIDA%\Para mi\*.exe" "%SALIDA%\Para compartir\*.exe" "%SALIDA%\PC de bajos recursos\*.exe" >nul 2>nul
copy /y "%TMPOUT%\SwiftTube.exe" "%SALIDA%\Para mi\SwiftTube.exe" >nul
copy /y "%TMPOUT%\SwiftTube Setup.exe" "%SALIDA%\Para compartir\SwiftTube Setup.exe" >nul
copy /y "%TMPOUT%\SwiftTube.exe" "%SALIDA%\Para compartir\SwiftTube (Portable).exe" >nul
copy /y "%TMPOUT%\SwiftTube Lite Setup.exe" "%SALIDA%\PC de bajos recursos\SwiftTube Lite Setup.exe" >nul
copy /y "%TMPOUT%\SwiftTube Lite.exe" "%SALIDA%\PC de bajos recursos\SwiftTube Lite (Portable).exe" >nul
rd /s /q "%TMPOUT%"

echo.
echo  [OK] Listo. Versiones en: %SALIDA%
start "" "%SALIDA%\Para mi\SwiftTube.exe"
explorer "%SALIDA%"
timeout /t 6 >nul
exit /b 0

:fallo
if exist "frontend-lite" rd /s /q "frontend-lite"
> "frontend\build-flags.js" echo window.SWIFTTUBE_LITE = false;
echo.
echo  [X] La compilacion fallo. Copia el error de arriba y envialo para revisarlo.
pause
exit /b 1
