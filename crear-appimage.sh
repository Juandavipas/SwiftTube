#!/usr/bin/env bash
# Generador automático de AppImage para SwiftTube (en Arch Linux, Ubuntu, Debian, etc.)
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

echo "=========================================================="
echo "          Generador de AppImage para SwiftTube            "
echo "=========================================================="
echo ""

# 1. Verificar dependencias según la distro
if command -v pacman >/dev/null 2>&1; then
  echo "-> Instalando librerías necesarias con pacman (Arch / Manjaro)..."
  sudo pacman -S --needed --noconfirm base-devel webkit2gtk-4.1 gtk3 nodejs npm rustup curl fuse2
elif command -v apt-get >/dev/null 2>&1; then
  echo "-> Instalando librerías necesarias con apt (Ubuntu / Debian)..."
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev
fi

# 2. Generar AppImage con Tauri
echo "-> Empaquetando SwiftTube en formato .AppImage..."
if [ -f package.json ]; then
  npm install --no-audit --no-fund
fi

# Instalar tauri cli si no está
if ! command -v cargo-tauri >/dev/null 2>&1 && ! npx @tauri-apps/cli --version >/dev/null 2>&1; then
  cargo install tauri-cli --version "^2.0.0" || npm install --save-dev @tauri-apps/cli
fi

# Ejecutar el build de AppImage
npx @tauri-apps/cli build --bundles appimage || cargo tauri build --bundles appimage

# Copiar el AppImage generado a la raíz
APPIMAGE_PATH=$(find target/release/bundle/appimage -name "*.AppImage" 2>/dev/null | head -n 1)

if [ -n "$APPIMAGE_PATH" ]; then
  cp "$APPIMAGE_PATH" ./SwiftTube.AppImage
  chmod +x ./SwiftTube.AppImage
  echo ""
  echo "=========================================================="
  echo " ¡AppImage creado con éxito!"
  echo " Archivo: $DIR/SwiftTube.AppImage"
  echo " Para ejecutarlo simplemente haz doble clic o ejecuta:"
  echo " ./SwiftTube.AppImage"
  echo "=========================================================="
else
  echo "El AppImage se encuentra en target/release/bundle/appimage/"
fi
