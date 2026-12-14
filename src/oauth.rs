// OAuth 2.0 Device Flow para YouTube Music (reescribe ytm_bridge.py: oauth_start/poll).
// Mismo flujo que ya montamos en tu Electron: el usuario autoriza en google.com/device.

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const SCOPE: &str = "https://www.googleapis.com/auth/youtube";
const DEVICE_CODE_URL: &str = "https://oauth2.googleapis.com/device/code";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";

// Credenciales OAuth de tipo "TV and Limited Input device" (Google Cloud Console).
// Crea las tuyas en https://console.cloud.google.com → APIs & Services → Credentials
// y guárdalas en %APPDATA%/SwiftTube/oauth_config.json como { "client_id": "...", "client_secret": "..." }
const DEFAULT_CLIENT_ID: &str = "TU_CLIENT_ID.apps.googleusercontent.com";
const DEFAULT_CLIENT_SECRET: &str = "TU_CLIENT_SECRET";

/// Lee client_id y client_secret de %APPDATA%/SwiftTube/oauth_config.json si existe,
/// o usa las credenciales por defecto de SwiftTube.
pub fn client_credentials() -> (String, String) {
    let p = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("SwiftTube")
        .join("oauth_config.json");
    if p.exists() {
        if let Ok(content) = std::fs::read_to_string(&p) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&content) {
                let cid = v
                    .get("client_id")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let csec = v
                    .get("client_secret")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !cid.is_empty() && !csec.is_empty() && !cid.starts_with("PEGA_AQUI") {
                    return (cid, csec);
                }
            }
        }
    }
    (
        DEFAULT_CLIENT_ID.to_string(),
        DEFAULT_CLIENT_SECRET.to_string(),
    )
}

fn token_path() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("SwiftTube").join("oauth.json")
}

#[derive(Serialize, Deserialize, Clone)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    #[serde(default = "default_verify")]
    pub verification_url: String,
    #[serde(default = "default_interval")]
    pub interval: u64,
    #[serde(default = "default_expires")]
    pub expires_in: u64,
}
fn default_verify() -> String {
    "https://www.google.com/device".into()
}
fn default_interval() -> u64 {
    5
}
fn default_expires() -> u64 {
    1800
}

#[derive(Deserialize)]
struct RawDevice {
    device_code: String,
    user_code: String,
    verification_url: Option<String>,
    verification_uri: Option<String>,
    interval: Option<u64>,
    expires_in: Option<u64>,
}

/// Paso 1: pide el código de dispositivo.
pub async fn start() -> Result<DeviceCode> {
    let (cid, _) = client_credentials();
    let res: RawDevice = reqwest::Client::new()
        .post(DEVICE_CODE_URL)
        .form(&[("client_id", cid.as_str()), ("scope", SCOPE)])
        .send()
        .await?
        .json()
        .await?;
    Ok(DeviceCode {
        device_code: res.device_code,
        user_code: res.user_code,
        verification_url: res
            .verification_url
            .or(res.verification_uri)
            .unwrap_or_else(default_verify),
        interval: res.interval.unwrap_or(5),
        expires_in: res.expires_in.unwrap_or(1800),
    })
}

#[derive(Deserialize)]
struct TokenResp {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    scope: Option<String>,
    token_type: Option<String>,
    error: Option<String>,
}

/// Paso 2: sondea una vez. Devuelve "authorized" | "pending" | "slow_down" | "denied" | "expired".
pub async fn poll(device_code: &str) -> Result<String> {
    let (cid, csec) = client_credentials();
    let tok: TokenResp = reqwest::Client::new()
        .post(TOKEN_URL)
        .form(&[
            ("client_id", cid.as_str()),
            ("client_secret", csec.as_str()),
            ("device_code", device_code),
            ("grant_type", DEVICE_GRANT),
        ])
        .send()
        .await?
        .json()
        .await?;

    if let (Some(access), Some(refresh)) = (tok.access_token, tok.refresh_token) {
        store_token(
            &access,
            &refresh,
            tok.expires_in.unwrap_or(3599),
            tok.scope,
            tok.token_type,
        )?;
        return Ok("authorized".into());
    }
    Ok(match tok.error.as_deref() {
        Some("authorization_pending") => "pending".into(),
        Some("slow_down") => "slow_down".into(),
        Some("access_denied") => "denied".into(),
        Some("expired_token") => "expired".into(),
        other => format!("error:{}", other.unwrap_or("desconocido")),
    })
}

/// Refresca el access_token utilizando el refresh_token guardado.
pub async fn refresh_token(refresh: &str) -> Result<String> {
    let (cid, csec) = client_credentials();
    let res = reqwest::Client::new()
        .post(TOKEN_URL)
        .form(&[
            ("client_id", cid.as_str()),
            ("client_secret", csec.as_str()),
            ("refresh_token", refresh),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await?;

    let tok: TokenResp = res.error_for_status()?.json().await?;
    let new_access = tok
        .access_token
        .ok_or_else(|| anyhow!("Respuesta de refresco sin access_token"))?;
    let refresh_to_store = tok.refresh_token.as_deref().unwrap_or(refresh);
    store_token(
        &new_access,
        refresh_to_store,
        tok.expires_in.unwrap_or(3599),
        tok.scope,
        tok.token_type,
    )?;
    Ok(new_access)
}

/// Retorna un access_token vigente. Si ya expiró o está por expirar en <60s, lo refresca de forma transparente.
pub async fn access_token() -> Result<String> {
    let p = token_path();
    if !p.exists() {
        return Err(anyhow!("No hay sesión iniciada (oauth.json no existe)"));
    }
    let content = std::fs::read_to_string(&p)?;
    let val: serde_json::Value = serde_json::from_str(&content)?;

    let access = val
        .get("access_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let refresh = val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let expires_at = val.get("expires_at").and_then(|v| v.as_u64()).unwrap_or(0);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    if access.is_empty() || (expires_at > 0 && now + 60 >= expires_at) {
        if !refresh.is_empty() {
            return refresh_token(&refresh).await;
        } else if !access.is_empty() {
            return Ok(access);
        } else {
            return Err(anyhow!("Token inválido o expirado sin refresh_token"));
        }
    }

    Ok(access)
}

fn store_token(
    access: &str,
    refresh: &str,
    expires_in: u64,
    scope: Option<String>,
    token_type: Option<String>,
) -> Result<()> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let data = serde_json::json!({
        "scope": scope.unwrap_or_else(|| SCOPE.into()),
        "token_type": token_type.unwrap_or_else(|| "Bearer".into()),
        "access_token": access,
        "refresh_token": refresh,
        "expires_in": expires_in,
        "expires_at": now + expires_in,
    });
    let path = token_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, serde_json::to_string_pretty(&data)?)?;
    Ok(())
}

pub fn is_logged_in() -> bool {
    token_path().exists()
}

/// Obtiene el nombre y la foto de la cuenta de Google/YouTube Music.
/// Lee primero de oauth.json (si ya están en caché); si no, consulta la API de YouTube channels?mine=true y los almacena.
pub async fn get_identity() -> Result<(Option<String>, Option<String>)> {
    let p = token_path();
    if !p.exists() {
        return Ok((None, None));
    }
    let content = std::fs::read_to_string(&p)?;
    let mut val: serde_json::Value = serde_json::from_str(&content)?;

    let cached_name = val.get("name").and_then(|v| v.as_str()).map(|s| s.to_string());
    let cached_photo = val.get("photo").and_then(|v| v.as_str()).map(|s| s.to_string());

    if let Some(ref name) = cached_name {
        if !name.is_empty() {
            return Ok((cached_name, cached_photo));
        }
    }

    let token = match access_token().await {
        Ok(t) => t,
        Err(_) => return Ok((None, None)),
    };

    // Fuente principal: InnerTube account_menu (sirve aunque la cuenta no tenga canal).
    if let Ok((Some(n), ph)) = crate::ytmusic::get_account_menu(&token).await {
        if !n.is_empty() {
            val["name"] = serde_json::Value::String(n.clone());
            if let Some(ref ph_url) = ph {
                val["photo"] = serde_json::Value::String(ph_url.clone());
            }
            let _ = std::fs::write(&p, serde_json::to_string_pretty(&val)?);
            return Ok((Some(n), ph));
        }
    }

    // Respaldo: canal de YouTube (channels?mine=true), por si account_menu falla.
    let client = reqwest::Client::new();
    let res = client
        .get("https://www.googleapis.com/youtube/v3/channels")
        .header("Authorization", format!("Bearer {token}"))
        .query(&[("part", "snippet"), ("mine", "true")])
        .send()
        .await;

    if let Ok(resp) = res {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<serde_json::Value>().await {
                if let Some(items) = data.get("items").and_then(|i| i.as_array()) {
                    if let Some(first) = items.first() {
                        let snip = first.get("snippet");
                        let name = snip
                            .and_then(|s| s.get("title"))
                            .and_then(|t| t.as_str())
                            .map(|s| s.to_string());
                        let photo = snip
                            .and_then(|s| s.get("thumbnails"))
                            .and_then(|th| {
                                th.get("high")
                                    .or_else(|| th.get("medium"))
                                    .or_else(|| th.get("default"))
                            })
                            .and_then(|m| m.get("url"))
                            .and_then(|u| u.as_str())
                            .map(|s| s.to_string());

                        if let Some(ref n) = name {
                            val["name"] = serde_json::Value::String(n.clone());
                        }
                        if let Some(ref ph) = photo {
                            val["photo"] = serde_json::Value::String(ph.clone());
                        }
                        let _ = std::fs::write(&p, serde_json::to_string_pretty(&val)?);

                        return Ok((name, photo));
                    }
                }
            }
        }
    }

    Ok((None, None))
}

pub fn logout() -> Result<()> {
    let p = token_path();
    if p.exists() {
        std::fs::remove_file(p)?;
    }
    Ok(())
}
