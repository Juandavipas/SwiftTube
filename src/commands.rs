// Comandos Tauri expuestos al frontend (reemplazan el IPC de Electron window.api.*).
// El shim frontend-shim/tauri-api-shim.js convierte window.api.X(...) en invoke("...").

use crate::{
    discord::{DiscordActivityPayload, DiscordRpcManager},
    downloads::{DownloadedTrack, DownloadsManager},
    library::{LibraryManager, LocalPlaylist, LocalPlaylistSummary},
    lyrics::{self, LyricsResponse},
    oauth,
    settings::Settings,
    ytdlp, ytmusic,
};
use serde_json::Value;
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, State};

// ---------- Ajustes (window.api.cfg.*) ----------
#[tauri::command]
pub fn cfg_get_all(settings: State<'_, Settings>) -> Value {
    settings.get_all()
}

#[tauri::command]
pub fn cfg_get(settings: State<'_, Settings>, key: String) -> Value {
    settings.get(&key)
}

#[tauri::command]
pub fn cfg_set(settings: State<'_, Settings>, key: String, value: Value) {
    settings.set(&key, value);
}

// ---------- yt-dlp (window.api.ytdlp.* / audio) ----------
#[tauri::command]
pub fn get_audio_port(server: State<'_, std::sync::Arc<crate::proxy::AudioServer>>) -> u16 {
    server.port()
}

#[tauri::command]
pub fn ytdlp_ready() -> bool {
    ytdlp::is_installed()
}

#[tauri::command]
pub async fn ytdlp_stream_url(video_id: String) -> Result<String, String> {
    ytdlp::stream_url(&video_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ytdlp_search(query: String, limit: Option<u32>) -> Result<Vec<ytdlp::Track>, String> {
    ytdlp::search(&query, limit.unwrap_or(20))
        .await
        .map_err(|e| e.to_string())
}

// ---------- Letras (window.api.lyrics.*) ----------
#[tauri::command]
pub async fn lyrics_get(
    title: String,
    artist: String,
    duration: Option<u64>,
    _video_id: Option<String>,
    _force: Option<bool>,
) -> Result<Option<LyricsResponse>, String> {
    lyrics::get_lyrics(&title, &artist, duration.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

// ---------- Biblioteca local (window.api.lib.*) ----------
#[tauri::command]
pub fn lib_list(library: State<'_, LibraryManager>) -> Vec<LocalPlaylistSummary> {
    library.list()
}

#[tauri::command]
pub fn lib_get(library: State<'_, LibraryManager>, id: String) -> Option<LocalPlaylist> {
    library.get(&id)
}

#[tauri::command]
pub fn lib_create(library: State<'_, LibraryManager>, name: String) -> Result<LocalPlaylist, String> {
    library.create(&name).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_remove(library: State<'_, LibraryManager>, id: String) -> Result<bool, String> {
    library.remove(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_add_track(
    library: State<'_, LibraryManager>,
    playlist_id: String,
    track: ytdlp::Track,
) -> Result<bool, String> {
    library.add_track(&playlist_id, track).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_remove_track(
    library: State<'_, LibraryManager>,
    playlist_id: String,
    index: usize,
) -> Result<bool, String> {
    library.remove_track(&playlist_id, index).map_err(|e| e.to_string())
}

// ---------- Descargas (window.api.dl.*) ----------
#[tauri::command]
pub async fn dl_download(
    downloads: State<'_, DownloadsManager>,
    video_id: String,
) -> Result<String, String> {
    let dir = downloads.dir();
    ytdlp::download(&video_id, &dir)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn dl_download_track(
    app: AppHandle,
    downloads: State<'_, DownloadsManager>,
    track: ytdlp::Track,
) -> Result<DownloadedTrack, String> {
    let dir = downloads.dir();
    let video_id = track.id.clone();

    let _ = app.emit(
        "dl:track-progress",
        serde_json::json!({
            "status": "downloading",
            "trackId": &video_id,
            "track": &track,
            "done": false
        }),
    );

    // Intento 1: Descargar el video_id original directamente
    let dl_result = match ytdlp::download(&video_id, &dir).await {
        Ok(res) => Ok(res),
        Err(initial_err) => {
            let err_str = initial_err.to_string();
            let is_unavailable = err_str.contains("Video unavailable")
                || err_str.contains("not available")
                || err_str.contains("private video")
                || err_str.contains("Incomplete YouTube ID")
                || err_str.contains("404")
                || err_str.contains("This video has been removed")
                || err_str.contains("Sign in to confirm your age");

            // Si el video de YouTube fue eliminado o bloqueado, buscar automáticamente un reemplazo activo
            if is_unavailable && !track.title.is_empty() {
                let query = format!("{} {} audio", track.title, track.artist)
                    .trim()
                    .to_string();

                let mut fallback_success = None;
                if let Ok(candidates) = ytdlp::search(&query, 5).await {
                    for cand in candidates {
                        if cand.id != video_id {
                            // Descargar el audio del candidato alternativo guardándolo con el ID original
                            if ytdlp::download_with_target_id(&cand.id, &video_id, &dir).await.is_ok() {
                                fallback_success = Some(cand.id);
                                break;
                            }
                        }
                    }
                }

                // Segundo intento de búsqueda si la consulta con "audio" no bastó
                if fallback_success.is_none() {
                    let query_simple = format!("{} {}", track.title, track.artist)
                        .trim()
                        .to_string();
                    if let Ok(candidates2) = ytdlp::search(&query_simple, 5).await {
                        for cand in candidates2 {
                            if cand.id != video_id {
                                if ytdlp::download_with_target_id(&cand.id, &video_id, &dir).await.is_ok() {
                                    fallback_success = Some(cand.id);
                                    break;
                                }
                            }
                        }
                    }
                }

                if let Some(_cand_id) = fallback_success {
                    Ok(video_id.clone())
                } else {
                    Err(format!(
                        "La versión original de esta canción ya no está disponible en YouTube (video eliminado o con restricción regional) y no se encontró una versión alternativa activa."
                    ))
                }
            } else {
                Err(initial_err.to_string())
            }
        }
    };

    match dl_result {
        Ok(_) => match downloads.record_download(track.clone()) {
            Ok(entry) => {
                let _ = app.emit(
                    "dl:track-progress",
                    serde_json::json!({
                        "status": "completed",
                        "trackId": &video_id,
                        "track": &track,
                        "entry": &entry,
                        "done": true
                    }),
                );
                Ok(entry)
            }
            Err(e) => {
                let _ = app.emit(
                    "dl:track-progress",
                    serde_json::json!({
                        "status": "error",
                        "trackId": &video_id,
                        "track": &track,
                        "error": e.to_string(),
                        "done": true
                    }),
                );
                Err(e.to_string())
            }
        },
        Err(e) => {
            let _ = app.emit(
                "dl:track-progress",
                serde_json::json!({
                    "status": "error",
                    "trackId": &video_id,
                    "track": &track,
                    "error": &e,
                    "done": true
                }),
            );
            Err(e)
        }
    }
}

#[tauri::command]
pub fn dl_list(downloads: State<'_, DownloadsManager>) -> Vec<DownloadedTrack> {
    downloads.list()
}

#[tauri::command]
pub fn dl_list_ids(downloads: State<'_, DownloadsManager>) -> HashMap<String, bool> {
    downloads.list_ids()
}

#[tauri::command]
pub fn dl_is_downloaded(downloads: State<'_, DownloadsManager>, id: String) -> bool {
    downloads.is_downloaded(&id)
}

#[tauri::command]
pub fn dl_get_file_path(downloads: State<'_, DownloadsManager>, id: String) -> Option<String> {
    downloads.get_file_path(&id)
}

#[tauri::command]
pub fn dl_delete_track(downloads: State<'_, DownloadsManager>, id: String) -> bool {
    downloads.delete_track(&id)
}

#[tauri::command]
pub fn dl_clear_all(downloads: State<'_, DownloadsManager>) -> bool {
    downloads.clear_all()
}

#[tauri::command]
pub fn dl_stats(downloads: State<'_, DownloadsManager>) -> Value {
    downloads.stats()
}

#[tauri::command]
pub fn dl_open_folder(downloads: State<'_, DownloadsManager>) -> Result<(), String> {
    let dir = downloads.dir();
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(dir).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(dir).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(dir).spawn();
    }
    Ok(())
}

// ---------- Cuenta / OAuth / YouTube Music (window.api.acc.*) ----------
#[tauri::command]
pub async fn acc_oauth_start() -> Result<oauth::DeviceCode, String> {
    oauth::start().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn acc_oauth_poll(device_code: String) -> Result<Value, String> {
    let status = oauth::poll(&device_code).await.map_err(|e| e.to_string())?;
    if status == "authorized" {
        let (name, photo) = oauth::get_identity().await.unwrap_or((None, None));
        Ok(serde_json::json!({
            "status": "authorized",
            "name": name,
            "photo": photo
        }))
    } else {
        Ok(serde_json::json!({ "status": status }))
    }
}

#[tauri::command]
pub async fn acc_status() -> Value {
    let logged = oauth::is_logged_in();
    if !logged {
        return serde_json::json!({ "loggedIn": false, "valid": false });
    }
    let (name, photo) = oauth::get_identity().await.unwrap_or((None, None));
    serde_json::json!({
        "loggedIn": true,
        "valid": true,
        "name": name,
        "photo": photo
    })
}

#[tauri::command]
pub fn acc_logout() -> Result<(), String> {
    oauth::logout().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn acc_playlists() -> Result<ytmusic::PlaylistsResponse, String> {
    let token = oauth::access_token().await.map_err(|e| e.to_string())?;
    ytmusic::get_playlists(&token)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn acc_playlist(id: String) -> Result<ytmusic::PlaylistDetail, String> {
    let token = oauth::access_token().await.ok();
    ytmusic::get_playlist(token.as_deref(), &id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn acc_add_to_playlist(playlist_id: String, video_id: String) -> Result<Value, String> {
    let token = oauth::access_token().await.map_err(|e| e.to_string())?;
    ytmusic::add_to_playlist(&token, &playlist_id, &video_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn acc_create_playlist(
    title: String,
    description: Option<String>,
) -> Result<Value, String> {
    let token = oauth::access_token().await.map_err(|e| e.to_string())?;
    ytmusic::create_playlist(&token, &title, description.as_deref().unwrap_or(""))
        .await
        .map_err(|e| e.to_string())
}

// ---------- Cierre de aplicación (window.api.app.*) ----------
#[tauri::command]
pub fn app_confirm_close(app: AppHandle) {
    app.exit(0);
}

// ---------- Discord RPC (window.api.discord.*) ----------
#[tauri::command]
pub fn discord_connect(
    discord: State<'_, DiscordRpcManager>,
    client_id: Option<String>,
) -> bool {
    discord.connect(client_id.as_deref())
}

#[tauri::command]
pub fn discord_disconnect(discord: State<'_, DiscordRpcManager>) -> bool {
    discord.disconnect();
    true
}

#[tauri::command]
pub fn discord_status(discord: State<'_, DiscordRpcManager>) -> Value {
    serde_json::json!({
        "connected": discord.is_connected(),
        "user": null
    })
}

#[tauri::command]
pub fn discord_set_activity(
    discord: State<'_, DiscordRpcManager>,
    activity: DiscordActivityPayload,
) -> Result<(), String> {
    discord.set_activity(activity).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn discord_clear(discord: State<'_, DiscordRpcManager>) -> Result<(), String> {
    discord.clear().map_err(|e| e.to_string())
}

// ---------- Selectores de imagen y GIF a base64 (window.api.util.*) ----------
fn to_base64(bytes: &[u8]) -> String {
    const CHARSET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);

        out.push(CHARSET[(b0 >> 2) as usize] as char);
        out.push(CHARSET[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(CHARSET[(((b1 & 0x0F) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(CHARSET[(b2 & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[tauri::command]
pub fn util_pick_image(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file = app
        .dialog()
        .file()
        .add_filter(
            "Imágenes y GIFs (*.jpg, *.jpeg, *.png, *.webp, *.gif)",
            &["jpg", "jpeg", "png", "webp", "gif"],
        )
        .blocking_pick_file();

    let path = match file {
        Some(f) => match f.as_path() {
            Some(p) => p.to_path_buf(),
            None => return Ok(None),
        },
        None => return Ok(None),
    };

    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    let encoded = to_base64(&bytes);
    Ok(Some(format!("data:{mime};base64,{encoded}")))
}

#[tauri::command]
pub fn util_pick_gif(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file = app
        .dialog()
        .file()
        .add_filter("GIFs animados (*.gif)", &["gif"])
        .blocking_pick_file();

    let path = match file {
        Some(f) => match f.as_path() {
            Some(p) => p.to_path_buf(),
            None => return Ok(None),
        },
        None => return Ok(None),
    };

    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let encoded = to_base64(&bytes);
    Ok(Some(format!("data:image/gif;base64,{encoded}")))
}

#[tauri::command]
pub fn util_open_url(url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("URL inválida".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd")
            .args(["/c", "start", "", &url])
            .creation_flags(0x08000000)
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(&url).spawn();
    }
    Ok(())
}
