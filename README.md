# SwiftTube

Reproductor de YouTube Music para Windows — construido desde cero con Rust y Tauri v2.  
Versión original de SwiftTube, más ligera que la variante basada en Mochy.

---

## ¿Qué es?

SwiftTube es un cliente no oficial de YouTube Music hecho completamente por **[Juandavipas](https://github.com/Juandavipas)**.  
El backend corre en Rust (Tauri v2) y el frontend usa el WebView del sistema — sin Electron, sin overhead.

## Características

- Reproducción de YouTube Music sin anuncios
- Descarga de canciones con yt-dlp (sin Python)
- Letras sincronizadas (LRC)
- Biblioteca local de canciones descargadas
- Servidor de audio interno con soporte Range/206 (cero latencia)
- Discord Rich Presence
- OAuth con Google (Device Flow — no necesita abrir navegador)
- Modo Miku y temas de anime en el frontend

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

Para conectar con tu cuenta de YouTube Music necesitas credenciales propias de Google Cloud:

1. Ve a [Google Cloud Console](https://console.cloud.google.com) → APIs & Services → Credentials
2. Crea un OAuth 2.0 Client ID de tipo **"TV and Limited Input devices"**
3. Guarda el resultado en `%APPDATA%\SwiftTube\oauth_config.json`:

```json
{
  "client_id": "TU_CLIENT_ID.apps.googleusercontent.com",
  "client_secret": "TU_CLIENT_SECRET"
}
```

## Licencia

MIT — ver [LICENSE](LICENSE).

---

*Proyecto fan no oficial. No afiliado ni respaldado por YouTube ni Google.*
