// Gestor de playlists locales en JSON (%APPDATA%/SwiftTube/library.json).
// Reemplaza a src/library.js de la versión original de Electron.

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

use crate::ytdlp::Track;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalPlaylist {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub created: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalPlaylistSummary {
    pub id: String,
    pub name: String,
    pub count: usize,
    pub thumb: String,
}

pub struct LibraryManager {
    file_path: PathBuf,
    cache: Mutex<Vec<LocalPlaylist>>,
}

impl LibraryManager {
    pub fn new() -> Self {
        let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
        let file_path = base.join("SwiftTube").join("library.json");
        let initial = Self::load_file(&file_path).unwrap_or_default();
        Self {
            file_path,
            cache: Mutex::new(initial),
        }
    }

    fn load_file(path: &PathBuf) -> Result<Vec<LocalPlaylist>> {
        if !path.exists() {
            return Ok(Vec::new());
        }
        let content = std::fs::read_to_string(path)?;
        // Soporta tanto array [{id,...}] como objeto {"playlists": [...]}
        if let Ok(list) = serde_json::from_str::<Vec<LocalPlaylist>>(&content) {
            return Ok(list);
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Some(pls) = val.get("playlists") {
                if let Ok(list) = serde_json::from_value::<Vec<LocalPlaylist>>(pls.clone()) {
                    return Ok(list);
                }
            }
        }
        Ok(Vec::new())
    }

    fn persist(&self, playlists: &[LocalPlaylist]) -> Result<()> {
        if let Some(parent) = self.file_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(playlists)?;
        std::fs::write(&self.file_path, json)?;
        Ok(())
    }

    pub fn list(&self) -> Vec<LocalPlaylistSummary> {
        let lock = self.cache.lock().unwrap();
        lock.iter()
            .map(|p| LocalPlaylistSummary {
                id: p.id.clone(),
                name: p.name.clone(),
                count: p.tracks.len(),
                thumb: p
                    .tracks
                    .first()
                    .map(|t| t.thumb.clone())
                    .unwrap_or_default(),
            })
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<LocalPlaylist> {
        let lock = self.cache.lock().unwrap();
        lock.iter().find(|p| p.id == id).cloned()
    }

    pub fn create(&self, name: &str) -> Result<LocalPlaylist> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let rand_suffix = (std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0)
            % 0xFFFF) as u16;

        let pl = LocalPlaylist {
            id: format!("pl_{:x}_{:04x}", now, rand_suffix),
            name: if name.trim().is_empty() {
                "Nueva playlist".to_string()
            } else {
                name.trim().to_string()
            },
            tracks: Vec::new(),
            created: now,
        };

        let mut lock = self.cache.lock().unwrap();
        lock.push(pl.clone());
        self.persist(&lock)?;
        Ok(pl)
    }

    pub fn remove(&self, id: &str) -> Result<bool> {
        let mut lock = self.cache.lock().unwrap();
        let prev_len = lock.len();
        lock.retain(|p| p.id != id);
        if lock.len() != prev_len {
            self.persist(&lock)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn add_track(&self, playlist_id: &str, track: Track) -> Result<bool> {
        let mut lock = self.cache.lock().unwrap();
        if let Some(pl) = lock.iter_mut().find(|p| p.id == playlist_id) {
            if !pl.tracks.iter().any(|t| t.id == track.id) {
                pl.tracks.push(track);
                self.persist(&lock)?;
            }
            Ok(true)
        } else {
            Err(anyhow!("Playlist local no encontrada"))
        }
    }

    pub fn remove_track(&self, playlist_id: &str, index: usize) -> Result<bool> {
        let mut lock = self.cache.lock().unwrap();
        if let Some(pl) = lock.iter_mut().find(|p| p.id == playlist_id) {
            if index < pl.tracks.len() {
                pl.tracks.remove(index);
                self.persist(&lock)?;
                return Ok(true);
            }
        }
        Ok(false)
    }
}
