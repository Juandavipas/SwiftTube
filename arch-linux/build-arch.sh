#!/usr/bin/env bash
# Script de instalación y compilación automatizada de SwiftTube para Arch Linux / Manjaro / EndeavourOS
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "=========================================================="
echo "          SwiftTube - Compilador para Arch Linux          "
echo "=========================================================="
echo ""

# 1. Instalar dependencias necesarias del sistema
echo "-> [1/4] Comprobando dependencias con pacman..."
if command -v pacman >/dev/null 2>&1; then
  sudo pacman -S --needed --noconfirm base-devel webkit2gtk-4.1 gtk3 nodejs npm rustup curl
fi

# 2. Configurar Rust stable
echo "-> [2/4] Configurando Rust estable..."
if command -v rustup >/dev/null 2>&1; then
  rustup default stable >/dev/null 2>&1 || true
fi

# 3. Compilar frontend y backend
cd "$ROOT_DIR"
echo "-> [3/4] Instalando dependencias de npm y compilando con Tauri..."
if [ -f package.json ]; then
  npm install --no-audit --no-fund
fi

if npx tauri --version >/dev/null 2>&1; then
  npx tauri build
else
  cargo build --release
fi

# 4. Ofrecer instalar a nivel de sistema
echo ""
echo "-> [4/4] ¡Compilación finalizada con éxito!"
echo "Binario generado en: $ROOT_DIR/target/release/swifttube"
echo ""

read -p "¿Deseas instalar SwiftTube en el sistema (/usr/bin/ y menú de apps)? (s/n): " respuesta
if [[ "$respuesta" =~ ^[Ss]$ ]]; then
  sudo install -Dm755 "$ROOT_DIR/target/release/swifttube" /usr/bin/swifttube
  sudo install -Dm644 "$SCRIPT_DIR/swifttube.desktop" /usr/share/applications/swifttube.desktop
  sudo install -Dm644 "$ROOT_DIR/icons/icon.png" /usr/share/icons/hicolor/512x512/apps/swifttube.png
  echo ""
  echo "✔ SwiftTube se ha instalado en tu sistema. Ya puedes abrirlo desde el menú de aplicaciones o escribiendo 'swifttube' en la terminal."
else
  echo ""
  echo "Para ejecutarlo directamente sin instalar:"
  echo "$ROOT_DIR/target/release/swifttube"
fi
