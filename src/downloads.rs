// Gestor de descargas y modo sin conexión (offline playback).
// Guarda y organiza archivos en %APPDATA%/SwiftTube/downloads y sincroniza downloads.json.
// Reemplaza a src/downloads.js de la versión original de Electron.

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::ytdlp::Track;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadedTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub duration: u64,
    #[serde(default)]
    pub thumb: String,
    #[serde(default)]
    pub filename: String,
    #[serde(rename = "filePath", default)]
    pub file_path: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub ext: String,
    #[serde(rename = "downloadedAt", default)]
    pub downloaded_at: u64,
}

pub struct DownloadsManager {
    dir: PathBuf,
    index_file: PathBuf,
    data: Mutex<HashMap<String, DownloadedTrack>>,
}

impl DownloadsManager {
    pub fn new() -> Self {
        let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
        let dir = base.join("SwiftTube").join("downloads");
        let index_file = dir.join("downloads.json");
        let _ = std::fs::create_dir_all(&dir);

        let initial_data = Self::load_index(&index_file, &dir);
        let mgr = Self {
            dir,
            index_file,
            data: Mutex::new(initial_data),
        };
        mgr.scan_disk();
        mgr
    }

    pub fn dir(&self) -> PathBuf {
        self.dir.clone()
    }

    fn load_index(index_file: &Path, _dir: &Path) -> HashMap<String, DownloadedTrack> {
        let mut clean = HashMap::new();
        if let Ok(content) = std::fs::read_to_string(index_file) {
            if let Ok(raw) = serde_json::from_str::<HashMap<String, DownloadedTrack>>(&content) {
                for (id, item) in raw {
                    if Path::new(&item.file_path).exists() {
                        clean.insert(id, item);
                    }
                }
            }
        }
        clean
    }

    fn persist(&self, map: &HashMap<String, DownloadedTrack>) -> Result<()> {
        let _ = std::fs::create_dir_all(&self.dir);
        let json = serde_json::to_string_pretty(map)?;
        std::fs::write(&self.index_file, json)?;
        Ok(())
    }

    /// Escanea la carpeta en disco para reconocer archivos ya descargados (.webm, .m4a, .opus, etc.)
    pub fn scan_disk(&self) {
        let entries = match std::fs::read_dir(&self.dir) {
            Ok(e) => e,
            Err(_) => return,
        };

        let valid_exts = ["webm", "m4a", "mp3", "ogg", "opus", "aac", "mp4"];
        let mut changed = false;
        let mut lock = self.data.lock().unwrap();

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }

            let file_name = match path.file_name().and_then(|n| n.to_str()) {
                Some(n) => n.to_string(),
                None => continue,
            };

            // Ignorar temporales y archivo de índice
            if file_name.ends_with(".part")
                || file_name.ends_with(".ytdl")
                || file_name == "downloads.json"
            {
                continue;
            }

            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if !valid_exts.contains(&ext.as_str()) {
                continue;
            }

            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            if stem.is_empty() {
                continue;
            }

            if let Ok(meta) = std::fs::metadata(&path) {
                if meta.len() > 1024 {
                    let entry_exists = lock.get(&stem).map(|it| Path::new(&it.file_path).exists()).unwrap_or(false);
                    if !entry_exists {
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0);
                        lock.insert(
                            stem.clone(),
                            DownloadedTrack {
                                id: stem.clone(),
                                title: stem.clone(),
                                artist: String::new(),
                                album: String::new(),
                                duration: 0,
                                thumb: format!("https://i.ytimg.com/vi/{stem}/hqdefault.jpg"),
                                filename: file_name,
                                file_path: path.to_string_lossy().to_string(),
                                size: meta.len(),
                                ext,
                                downloaded_at: now,
                            },
                        );
                        changed = true;
                    }
                }
            }
        }

        if changed {
            let _ = self.persist(&lock);
        }
    }

    pub fn list(&self) -> Vec<DownloadedTrack> {
        self.scan_disk();
        let lock = self.data.lock().unwrap();
        let mut list: Vec<DownloadedTrack> = lock.values().cloned().collect();
        list.sort_by(|a, b| b.downloaded_at.cmp(&a.downloaded_at));
        list
    }

    pub fn list_ids(&self) -> HashMap<String, bool> {
        let lock = self.data.lock().unwrap();
        let mut map = HashMap::new();
        for id in lock.keys() {
            map.insert(id.clone(), true);
        }
        map
    }

    pub fn is_downloaded(&self, id: &str) -> bool {
        let lock = self.data.lock().unwrap();
        if let Some(item) = lock.get(id) {
            if Path::new(&item.file_path).exists() {
                return true;
            }
        }
        // Verificación directa en disco
        Self::find_file_on_disk(&self.dir, id).is_some()
    }

    pub fn get_file_path(&self, id: &str) -> Option<String> {
        let lock = self.data.lock().unwrap();
        if let Some(item) = lock.get(id) {
            if Path::new(&item.file_path).exists() {
                return Some(item.file_path.clone());
            }
        }
        Self::find_file_on_disk(&self.dir, id).map(|p| p.to_string_lossy().to_string())
    }

    fn find_file_on_disk(dir: &Path, id: &str) -> Option<PathBuf> {
        let valid_exts = ["opus", "webm", "m4a", "mp3", "ogg", "aac", "mp4"];
        for ext in valid_exts {
            let p = dir.join(format!("{id}.{ext}"));
            if p.exists() {
                if let Ok(meta) = std::fs::metadata(&p) {
                    if meta.len() > 1024 {
                        return Some(p);
                    }
                }
            }
        }
        None
    }

    pub fn record_download(&self, track: Track) -> Result<DownloadedTrack> {
        let id = track.id.clone();
        let found = Self::find_file_on_disk(&self.dir, &id)
            .ok_or_else(|| anyhow!("Archivo descargado no encontrado en disco para ID {id}"))?;

        let meta = std::fs::metadata(&found)?;
        let file_name = found
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        let ext = found
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_string();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let entry = DownloadedTrack {
            id: id.clone(),
            title: track.title,
            artist: track.artist,
            album: track.album,
            duration: track.duration,
            thumb: track.thumb,
            filename: file_name,
            file_path: found.to_string_lossy().to_string(),
            size: meta.len(),
            ext,
            downloaded_at: now,
        };

        let mut lock = self.data.lock().unwrap();
        lock.insert(id, entry.clone());
        self.persist(&lock)?;
        Ok(entry)
    }

    pub fn delete_track(&self, id: &str) -> bool {
        let mut lock = self.data.lock().unwrap();
        if let Some(item) = lock.remove(id) {
            let _ = std::fs::remove_file(&item.file_path);
        }
        if let Some(p) = Self::find_file_on_disk(&self.dir, id) {
            let _ = std::fs::remove_file(p);
        }
        let _ = self.persist(&lock);
        true
    }

    pub fn clear_all(&self) -> bool {
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(entries) = std::fs::read_dir(&self.dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
        let mut lock = self.data.lock().unwrap();
        lock.clear();
        let _ = self.persist(&lock);
        true
    }

    pub fn stats(&self) -> Value {
        let lock = self.data.lock().unwrap();
        let mut total_bytes: u64 = 0;
        for item in lock.values() {
            total_bytes += item.size;
        }
        serde_json::json!({
            "count": lock.len(),
            "totalBytes": total_bytes
        })
    }
}
