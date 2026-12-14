// Módulo Discord Rich Presence usando discord-rich-presence.
// Actualiza el estado del reproductor en Discord sin dependencias de Python.

use anyhow::{anyhow, Result};
use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

const DEFAULT_CLIENT_ID: &str = "463097721130188830"; // ID universal de YouTube Music para Discord

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordButton {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiscordActivityPayload {
    #[serde(rename = "type")]
    pub activity_type: Option<u8>,
    pub details: Option<String>,
    pub state: Option<String>,
    #[serde(rename = "startTimestamp")]
    pub start_timestamp: Option<i64>,
    #[serde(rename = "endTimestamp")]
    pub end_timestamp: Option<i64>,
    #[serde(rename = "largeImageKey")]
    pub large_image_key: Option<String>,
    #[serde(rename = "largeImageText")]
    pub large_image_text: Option<String>,
    #[serde(rename = "smallImageKey")]
    pub small_image_key: Option<String>,
    #[serde(rename = "smallImageText")]
    pub small_image_text: Option<String>,
    pub buttons: Option<Vec<DiscordButton>>,
}

pub struct DiscordRpcManager {
    client: Mutex<Option<DiscordIpcClient>>,
    client_id: Mutex<String>,
}

impl DiscordRpcManager {
    pub fn new() -> Self {
        Self {
            client: Mutex::new(None),
            client_id: Mutex::new(DEFAULT_CLIENT_ID.to_string()),
        }
    }

    pub fn connect(&self, client_id_opt: Option<&str>) -> bool {
        let mut id_lock = self.client_id.lock().unwrap();
        let target_id = client_id_opt
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_CLIENT_ID)
            .to_string();

        let mut client_lock = self.client.lock().unwrap();

        // Si ya hay un cliente con el mismo ID, asumir que está listo
        if client_lock.is_some() && *id_lock == target_id {
            return true;
        }

        // Si había otro cliente abierto, cerrarlo primero
        if let Some(mut old) = client_lock.take() {
            let _ = old.close();
        }

        match DiscordIpcClient::new(&target_id) {
            Ok(mut new_client) => match new_client.connect() {
                Ok(_) => {
                    *id_lock = target_id;
                    *client_lock = Some(new_client);
                    true
                }
                Err(_) => false,
            },
            Err(_) => false,
        }
    }

    pub fn disconnect(&self) {
        let mut client_lock = self.client.lock().unwrap();
        if let Some(mut c) = client_lock.take() {
            let _ = c.close();
        }
    }

    pub fn is_connected(&self) -> bool {
        let client_lock = self.client.lock().unwrap();
        client_lock.is_some()
    }

    pub fn clear(&self) -> Result<()> {
        let mut client_lock = self.client.lock().unwrap();
        if let Some(c) = client_lock.as_mut() {
            c.clear_activity().map_err(|e| anyhow!("{e}"))?;
        }
        Ok(())
    }

    pub fn set_activity(&self, payload: DiscordActivityPayload) -> Result<()> {
        // Asegurar conexión si no está establecida
        if !self.is_connected() {
            self.connect(None);
        }

        let mut client_lock = self.client.lock().unwrap();
        let client = client_lock
            .as_mut()
            .ok_or_else(|| anyhow!("Discord no está conectado o cerrado"))?;

        let mut act = activity::Activity::new();

        // Configurar tipo de actividad (por defecto 2 = Listening, para habilitar la barra interactiva estilo Spotify)
        let atype = match payload.activity_type.unwrap_or(2) {
            0 => activity::ActivityType::Playing,
            2 => activity::ActivityType::Listening,
            3 => activity::ActivityType::Watching,
            5 => activity::ActivityType::Competing,
            _ => activity::ActivityType::Listening,
        };
        act = act.activity_type(atype);

        if let Some(ref det) = payload.details {
            if !det.trim().is_empty() {
                act = act.details(det);
            }
        }

        if let Some(ref st) = payload.state {
            if !st.trim().is_empty() {
                act = act.state(st);
            }
        }

        if let Some(start) = payload.start_timestamp {
            if start > 0 {
                let start_sec = if start > 10_000_000_000 {
                    start / 1000
                } else {
                    start
                };
                let mut ts = activity::Timestamps::new().start(start_sec);
                if let Some(end) = payload.end_timestamp {
                    if end > 0 {
                        let end_sec = if end > 10_000_000_000 {
                            end / 1000
                        } else {
                            end
                        };
                        ts = ts.end(end_sec);
                    }
                }
                act = act.timestamps(ts);
            }
        }

        // Assets (carátula y texto emergente)
        let mut assets = activity::Assets::new();
        let mut has_assets = false;
        if let Some(ref key) = payload.large_image_key {
            if !key.trim().is_empty() {
                assets = assets.large_image(key);
                has_assets = true;
            }
        }
        if let Some(ref txt) = payload.large_image_text {
            if !txt.trim().is_empty() {
                assets = assets.large_text(txt);
                has_assets = true;
            }
        }
        if let Some(ref key) = payload.small_image_key {
            if !key.trim().is_empty() {
                assets = assets.small_image(key);
                has_assets = true;
            }
        }
        if let Some(ref txt) = payload.small_image_text {
            if !txt.trim().is_empty() {
                assets = assets.small_text(txt);
                has_assets = true;
            }
        }
        if has_assets {
            act = act.assets(assets);
        }

        // Botones interactivos (máximo 2 en Discord)
        if let Some(ref btns) = payload.buttons {
            let mut list = Vec::new();
            for b in btns.iter().take(2) {
                if !b.label.trim().is_empty() && b.url.starts_with("http") {
                    list.push(activity::Button::new(&b.label, &b.url));
                }
            }
            if !list.is_empty() {
                act = act.buttons(list);
            }
        }

        client.set_activity(act).map_err(|e| anyhow!("{e}"))?;
        Ok(())
    }
}
