# Guía de Instalación y Ejecución de SwiftTube en Arch Linux 🐧

SwiftTube está desarrollado en **Rust + Tauri v2**, por lo que es una aplicación nativa, ultra rápida y ligera para Linux (consume menos de 60 MB de RAM y arranca en 0 ms).

---

## 🚀 Opción Rápida (Script Automatizado de 1 Clic)

Si estás en **Arch Linux**, **Manjaro**, **EndeavourOS** o cualquier derivada de Arch:

1. Abre tu terminal en la carpeta del proyecto.
2. Dale permisos de ejecución y corre el script:
   ```bash
   chmod +x arch-linux/build-arch.sh
   ./arch-linux/build-arch.sh
   ```
El script instalará las dependencias necesarias con `pacman`, compilará el proyecto e instalará SwiftTube directamente en tu menú de aplicaciones con su icono oficial.

---

## 🛠️ Opción Manual Paso a Paso

### 1. Instalar dependencias en Arch Linux
Ejecuta en tu terminal:
```bash
sudo pacman -S --needed base-devel webkit2gtk-4.1 gtk3 nodejs npm rustup curl
rustup default stable
```

### 2. Compilar
Dentro de la carpeta `opcion-a-tauri`:
```bash
npm install
npx tauri build
```

El ejecutable compilado estará listo en:
```bash
target/release/swifttube
```

### 3. Ejecutar o Instalar en tu Sistema
- **Para ejecutar directamente:**
  ```bash
  ./target/release/swifttube
  ```
- **Para integrarlo en tu menú de aplicaciones (GNOME, KDE Plasma, Hyprland, XFCE):**
  ```bash
  sudo install -Dm755 target/release/swifttube /usr/bin/swifttube
  sudo install -Dm644 arch-linux/swifttube.desktop /usr/share/applications/swifttube.desktop
  sudo install -Dm644 icons/icon.png /usr/share/icons/hicolor/512x512/apps/swifttube.png
  ```

---

## 📦 Opción PKGBUILD (Estilo AUR / makepkg)

Si prefieres generar un paquete oficial de Arch Linux (`.pkg.tar.zst`):
```bash
cd arch-linux
makepkg -si
```
Esto creará el paquete nativo de `pacman` y lo instalará limpiamente en tu sistema, permitiéndote gestionarlo y desinstalarlo en cualquier momento con `sudo pacman -R swifttube`.

---

## 🎧 Características en Arch Linux
- **Audio 0ms y Modo Offline:** Guarda automáticamente las canciones en `~/.local/share/SwiftTube/downloads`.
- **Discord Rich Presence:** Funciona automáticamente vía Unix Sockets (`/run/user/$UID/discord-ipc-0`) si tienes Discord abierto en Linux.
- **Sin Python ni dependencias pesadas:** `yt-dlp` standalone para Linux se descarga automáticamente en segundo plano con permisos de ejecución nativos.
