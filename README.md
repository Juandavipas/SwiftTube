<div align="center">

<img src="icons/icon.png" alt="SwiftTube" width="110" />

# SwiftTube

**Tu música, a tu estilo — ligero y hecho en Rust.**

Cliente no oficial de YouTube Music para Windows · Rust + Tauri v2

[![Descargar](https://img.shields.io/badge/Descargar-Releases-ff5c8a?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Juandavipas/SwiftTube/releases)
[![Licencia](https://img.shields.io/badge/Licencia-MIT-39c5bb?style=for-the-badge)](LICENSE)
[![Rust](https://img.shields.io/badge/Rust-Tauri%20v2-d2b48c?style=for-the-badge&logo=rust&logoColor=white)](https://tauri.app)

<img src="frontend/assets/miku_dance.webp" alt="Modo Miku bailando" width="380" />

</div>

---

## Lo que te va a gustar

- 🎵 **YouTube Music sin anuncios** — escucha tu cuenta desde una app nativa, no una pestaña del navegador.
- ⬇️ **Descargas con yt-dlp** — tus canciones para escuchar sin conexión, sin instalar Python.
- 📝 **Letras sincronizadas** — letras LRC que siguen la canción.
- 🎨 **Modo Miku y temas de anime** — personaliza la app con tu personaje favorito.
- 🔐 **Inicia sesión fácil** — OAuth con Google (Device Flow), sin complicaciones.
- 🎧 **Reproducción al instante** — servidor de audio interno con soporte Range/206 (cero latencia).

## ¿Por qué SwiftTube?

SwiftTube es la **versión original**, hecha desde cero con **Rust + Tauri v2**: usa el WebView del sistema, así que no necesita Electron ni arrastra un navegador entero. Es súper ligera y va directa al grano.

> ¿Buscas la versión con temas animados y todas las funciones nuevas? Prueba **[SwiftTube Mochy](https://github.com/Juandavipas/SwiftTube-Mochy)**.

## Stack técnico

| Capa | Tecnología |
|------|------------|
| Backend | Rust · Tauri v2 |
| Frontend | HTML · CSS · JavaScript |
| Audio | yt-dlp · proxy interno Rust |
| Auth | OAuth 2.0 Device Flow (Google) |
| Extras | Discord RPC · reqwest · tokio |

## Compilar

Requiere Rust 1.77+ y [Tauri CLI v2](https://tauri.app/start/create-project/).

```sh
# Desarrollo
cargo tauri dev

# Release
cargo tauri build
```

## Configurar credenciales OAuth

Para conectar tu cuenta de YouTube Music necesitas credenciales propias de Google Cloud:

1. Ve a [Google Cloud Console](https://console.cloud.google.com) → **APIs & Services** → **Credentials**
2. Crea un **OAuth 2.0 Client ID** de tipo **"TV and Limited Input devices"**
3. Guarda el resultado en `%APPDATA%\SwiftTube\oauth_config.json`:

```json
{
  "client_id": "TU_CLIENT_ID.apps.googleusercontent.com",
  "client_secret": "TU_CLIENT_SECRET"
}
```

## Créditos

Creado con cariño por **[Juandavipas](https://github.com/Juandavipas)**.

## Licencia

MIT — ver [LICENSE](LICENSE).

---

<div align="center">
<sub>Proyecto fan no oficial. No afiliado ni respaldado por YouTube ni Google.</sub>
</div>
