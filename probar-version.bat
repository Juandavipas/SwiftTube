@echo off
chcp 65001 >nul
title SwiftTube - version de prueba
cd /d "%~dp0"
echo  Abriendo SwiftTube en modo prueba (cargo tauri dev)...
echo  Cierra esta ventana para cerrar la app.
cargo tauri dev
if errorlevel 1 (
  echo.
  echo  [X] No se pudo abrir. Copia el error de arriba y envialo para revisarlo.
  pause
)
