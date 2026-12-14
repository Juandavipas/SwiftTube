// Gestor de yt-dlp: descarga el binario standalone en segundo plano (sin Python)
// y lo invoca para búsqueda, URL de stream y descarga.
//
// Reemplaza a tu src/ytdlp.js (que corría yt-dlp bajo Python). Aquí el binario
// standalone NO necesita Python, y se instala solo al primer arranque —igual que
// tus complementos vendored en Electron, pero automático.

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;

#[cfg(windows)]
const YTDLP_FILENAME: &str = "yt-dlp.exe";
#[cfg(windows)]
const YTDLP_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";

#[cfg(target_os = "macos")]
const YTDLP_FILENAME: &str = "yt-dlp_macos";
#[cfg(target_os = "macos")]
const YTDLP_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos";

#[cfg(all(unix, not(target_os = "macos")))]
const YTDLP_FILENAME: &str = "yt-dlp";
#[cfg(all(unix, not(target_os = "macos")))]
const YTDLP_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";

/// Estructura de pista normalizada requerida por el renderer de SwiftTube:
/// { id, title, artist, album, thumb, duration (en milisegundos) }
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    pub thumb: String,
    pub duration: u64,
}

/// Carpeta de datos de la app: %APPDATA%/SwiftTube/bin (o equivalente).
pub fn bin_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("SwiftTube").join("bin")
}

pub fn ytdlp_path() -> PathBuf {
    bin_dir().join(YTDLP_FILENAME)
}

pub fn is_installed() -> bool {
    ytdlp_path().exists()
}

/// Descarga yt-dlp si no está presente. Pensado para correr en segundo plano
/// al arrancar la app (emite eventos al frontend desde main.rs).
pub async fn ensure_ytdlp() -> Result<PathBuf> {
    let path = ytdlp_path();
    if path.exists() {
        return Ok(path);
    }
    std::fs::create_dir_all(bin_dir())?;

    let bytes = reqwest::Client::new()
        .get(YTDLP_URL)
        .header("User-Agent", "SwiftTube")
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    tokio::fs::write(&path, &bytes).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&path)?.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms)?;
    }
    Ok(path)
}

/// Mantiene yt-dlp al día (equivalente a `yt-dlp -U`). Opcional, en segundo plano.
pub async fn self_update() -> Result<()> {
    let path = ytdlp_path();
    if !path.exists() {
        return Ok(());
    }
    let mut cmd = Command::new(&path);
    cmd.arg("-U");
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let _ = cmd.output().await?;
    Ok(())
}

async fn run(args: &[&str]) -> Result<String> {
    let path = ytdlp_path();
    if !path.exists() {
        return Err(anyhow!("yt-dlp aún no está instalado"));
    }
    let mut cmd = Command::new(&path);
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let out = cmd.output().await?;
    if !out.status.success() {
        return Err(anyhow!(
            "yt-dlp error: {}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Selecciona la carátula con mejor resolución disponible (preferencia >= 400px)
/// con fallback a la URL directa estándar de YouTube.
fn pick_thumb(thumbs: Option<&Vec<serde_json::Value>>, id: &str) -> String {
    if let Some(list) = thumbs {
        if !list.is_empty() {
            let mut candidates: Vec<(u32, &str)> = Vec::new();
            for t in list {
                if let Some(url) = t.get("url").and_then(|u| u.as_str()) {
                    let w = t.get("width").and_then(|w| w.as_u64()).unwrap_or(0) as u32;
                    candidates.push((w, url));
                }
            }
            if let Some(&(_, url)) = candidates.iter().find(|(w, _)| *w >= 400) {
                return url.to_string();
            }
            if let Some(&(_, url)) = candidates.last() {
                return url.to_string();
            }
        }
    }
    format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")
}

/// Parsea un objeto JSON de resultado yt-dlp a Track normalizado
fn parse_entry(val: &serde_json::Value) -> Option<Track> {
    let id = val
        .get("id")
        .and_then(|v| v.as_str())
        .or_else(|| val.get("url").and_then(|v| v.as_str()))?;
    if id.is_empty() {
        return None;
    }

    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("—")
        .to_string();

    let artist = val
        .get("artist")
        .and_then(|v| v.as_str())
        .or_else(|| val.get("uploader").and_then(|v| v.as_str()))
        .or_else(|| val.get("channel").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();

    let album = val
        .get("album")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    // La duración en yt-dlp viene en segundos (ej. 215 o 215.4), el renderer espera milisegundos
    let duration_secs = val.get("duration").and_then(|d| d.as_f64()).unwrap_or(0.0);
    let duration = (duration_secs * 1000.0) as u64;

    let thumbs = val.get("thumbnails").and_then(|t| t.as_array());
    let thumb = pick_thumb(thumbs, id);

    Some(Track {
        id: id.to_string(),
        title,
        artist,
        album,
        thumb,
        duration,
    })
}

fn cookie_args() -> Vec<String> {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let p = base.join("SwiftTube").join("cookies.txt");
    if p.exists() {
        vec!["--cookies".to_string(), p.to_string_lossy().to_string()]
    } else {
        Vec::new()
    }
}

/// URL de audio reproducible para un videoId (equivale a yt:streamUrl).
/// Utiliza el selector universal 'ba[ext=webm]/ba[ext=m4a]/ba/b' de alta fidelidad,
/// sin restricciones de PO-token de web_music y compatible 100% con <audio>.
pub async fn stream_url(video_id: &str) -> Result<String> {
    let target = format!("https://www.youtube.com/watch?v={video_id}");
    let mut args: Vec<String> = vec![
        "-f".into(),
        "ba[ext=webm]/ba[ext=m4a]/ba/b".into(),
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--no-check-certificates".into(),
    ];
    args.extend(cookie_args());
    args.push("-g".into());
    args.push(target);

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let out = run(&arg_refs).await?;

    let lines: Vec<&str> = out
        .lines()
        .map(|s| s.trim())
        .filter(|s| s.starts_with("http"))
        .collect();

    // Filtrar manifiestos .m3u8 que Chromium <audio> en Windows/Linux no reproduce de forma nativa sin HLS.js
    if let Some(&direct) = lines.iter().find(|l| {
        !l.contains(".m3u8")
            && !l.contains("manifest")
            && !l.contains("hls_playlist")
    }) {
        return Ok(direct.to_string());
    }

    lines
        .first()
        .map(|s| s.to_string())
        .ok_or_else(|| anyhow!("yt-dlp no devolvió URL de audio válida"))
}

/// Descarga una pista a un archivo local (equivale a dl.download).
pub async fn download(video_id: &str, out_dir: &Path) -> Result<String> {
    std::fs::create_dir_all(out_dir)?;
    let target = format!("https://www.youtube.com/watch?v={video_id}");
    let template = out_dir.join("%(id)s.%(ext)s");
    let template_str = template.to_string_lossy().to_string();

    let mut args: Vec<String> = vec![
        "-f".into(),
        "ba[ext=webm]/ba[ext=m4a]/ba/b".into(),
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--no-check-certificates".into(),
    ];
    args.extend(cookie_args());
    args.push("-o".into());
    args.push(template_str);
    args.push(target);

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    run(&arg_refs).await?;
    Ok(video_id.to_string())
}

/// Descarga una pista guardándola con un ID específico (para reemplazos automáticos de canciones eliminadas)
pub async fn download_with_target_id(
    video_id: &str,
    save_id: &str,
    out_dir: &Path,
) -> Result<String> {
    std::fs::create_dir_all(out_dir)?;
    let target = format!("https://www.youtube.com/watch?v={video_id}");
    let template = out_dir.join(format!("{save_id}.%(ext)s"));
    let template_str = template.to_string_lossy().to_string();

    let mut args: Vec<String> = vec![
        "-f".into(),
        "ba[ext=webm]/ba[ext=m4a]/ba/b".into(),
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--no-check-certificates".into(),
    ];
    args.extend(cookie_args());
    args.push("-o".into());
    args.push(template_str);
    args.push(target);

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    run(&arg_refs).await?;
    Ok(save_id.to_string())
}

/// Búsqueda en YouTube Music devolviendo un array normalizado de Track con el shape esperado:
/// [{ id, title, artist, album, thumb, duration }]
pub async fn search(query: &str, limit: u32) -> Result<Vec<Track>> {
    let q = format!("ytsearch{limit}:{query}");
    let out = run(&[
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        "--skip-download",
        "--extractor-args",
        "youtube:player_client=web_music,web",
        &q,
    ])
    .await?;

    let mut tracks = Vec::new();
    for line in out.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            // Manejar tanto formato línea por línea como un wrapper con "entries"
            if let Some(entries) = val.get("entries").and_then(|e| e.as_array()) {
                for entry in entries {
                    if let Some(t) = parse_entry(entry) {
                        tracks.push(t);
                    }
                }
            } else if let Some(t) = parse_entry(&val) {
                tracks.push(t);
            }
        }
    }
    Ok(tracks)
}
