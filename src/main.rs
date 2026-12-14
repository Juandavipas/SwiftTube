// SwiftTube - Opción A (Tauri v2). Esqueleto base para continuar.
// - Carga TU frontend (src/renderer) en el WebView del sistema.
// - Instala yt-dlp en segundo plano al arrancar (sin Python).
// - WebView2 se instala solo si falta (ver tauri.conf.json -> webviewInstallMode).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod discord;
mod downloads;
mod library;
mod lyrics;
mod oauth;
mod proxy;
mod settings;
mod ytdlp;
mod ytmusic;

use std::sync::Arc;

use discord::DiscordRpcManager;
use downloads::DownloadsManager;
use library::LibraryManager;
use settings::Settings;
use tauri::Emitter;

fn main() {
    #[cfg(windows)]
    {
        // Permitir CORS y reproducción de streams de audio sin silenciar en Web Audio API (paridad con Electron)
        let curr = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        let flags = "--disable-web-security --autoplay-policy=no-user-gesture-required";
        let new_val = if curr.is_empty() { flags.to_string() } else { format!("{curr} {flags}") };
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", new_val);
    }

    let stream_cache = Arc::new(proxy::StreamCache::new());
    let audio_server = Arc::new(proxy::AudioServer::new(stream_cache.clone()));

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(audio_server.clone())
        .manage(Settings::load())
        .manage(LibraryManager::new())
        .manage(DownloadsManager::new())
        .manage(DiscordRpcManager::new())
        .setup({
            let audio_server = audio_server.clone();
            move |app| {
                let handle = app.handle().clone();
                let srv = audio_server.clone();

                // Inicia el servidor de audio loopback de alto rendimiento (0ms / Range 206)
                let srv_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Ok(port) = srv.start().await {
                        let _ = srv_handle.emit("audio-server-ready", port);
                    }
                });

                // Descarga de yt-dlp en segundo plano (no bloquea el arranque de la UI).
                let ytdlp_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    match ytdlp::ensure_ytdlp().await {
                        Ok(_) => {
                            let _ = ytdlp_handle.emit("ytdlp-ready", true);
                            // Mantenerlo al día sin molestar.
                            let _ = ytdlp::self_update().await;
                        }
                        Err(e) => {
                            let _ = ytdlp_handle.emit("ytdlp-error", e.to_string());
                        }
                    }
                });
                Ok(())
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Intercepta el cierre de la ventana para confirmar si hay música sonando
                api.prevent_close();
                let _ = window.emit("app:request-close", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::cfg_get_all,
            commands::cfg_get,
            commands::cfg_set,
            commands::get_audio_port,
            commands::ytdlp_ready,
            commands::ytdlp_stream_url,
            commands::ytdlp_search,
            commands::lyrics_get,
            commands::lib_list,
            commands::lib_get,
            commands::lib_create,
            commands::lib_remove,
            commands::lib_add_track,
            commands::lib_remove_track,
            commands::dl_download,
            commands::dl_download_track,
            commands::dl_list,
            commands::dl_list_ids,
            commands::dl_is_downloaded,
            commands::dl_get_file_path,
            commands::dl_delete_track,
            commands::dl_clear_all,
            commands::dl_stats,
            commands::dl_open_folder,
            commands::acc_oauth_start,
            commands::acc_oauth_poll,
            commands::acc_status,
            commands::acc_logout,
            commands::acc_playlists,
            commands::acc_playlist,
            commands::acc_add_to_playlist,
            commands::acc_create_playlist,
            commands::app_confirm_close,
            commands::discord_connect,
            commands::discord_disconnect,
            commands::discord_status,
            commands::discord_set_activity,
            commands::discord_clear,
            commands::util_pick_image,
            commands::util_pick_gif,
            commands::util_open_url
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar SwiftTube");
}
