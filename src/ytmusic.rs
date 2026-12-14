// Módulo de integración con YouTube Music / InnerTube API y YouTube Data API v3 con Bearer OAuth.
// Reemplaza a ytm_bridge.py (cmd_playlists, cmd_playlist, cmd_add_to_playlist, cmd_create_playlist).

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ytdlp::Track;

const INNERTUBE_BROWSE_URL: &str = "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false";
const INNERTUBE_ACCOUNT_MENU: &str =
    "https://music.youtube.com/youtubei/v1/account/account_menu?prettyPrint=false";

/// Nombre y foto reales de la cuenta vía InnerTube (account_menu). Funciona
/// aunque la cuenta NO tenga canal de YouTube (caso típico de cuentas solo-música,
/// donde channels?mine=true viene vacío). Es lo que usaba ytmusicapi.get_account_info.
pub async fn get_account_menu(token: &str) -> Result<(Option<String>, Option<String>)> {
    let body = serde_json::json!({
        "context": {
            "client": { "clientName": "WEB_REMIX", "clientVersion": "1.20240101.01.00" }
        }
    });
    let client = reqwest::Client::new();
    let resp = client
        .post(INNERTUBE_ACCOUNT_MENU)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .header("X-Goog-AuthUser", "0")
        .header("Origin", "https://music.youtube.com")
        .json(&body)
        .send()
        .await?;
    if !resp.status().is_success() {
        return Ok((None, None));
    }
    let data: Value = resp.json().await?;
    let header = data
        .get("actions")
        .and_then(|a| a.as_array())
        .and_then(|arr| {
            arr.iter().find_map(|act| {
                act.pointer(
                    "/openPopupAction/popup/multiPageMenuRenderer/header/activeAccountHeaderRenderer",
                )
            })
        });
    let header = match header {
        Some(h) => h,
        None => return Ok((None, None)),
    };
    let name = header
        .pointer("/accountName/runs/0/text")
        .and_then(|t| t.as_str())
        .map(|s| s.to_string());
    let photo = header
        .get("accountPhoto")
        .and_then(|p| p.get("thumbnails"))
        .and_then(|t| t.as_array())
        .and_then(|list| list.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string());
    Ok((name, photo))
}
const YT_API_PLAYLISTS: &str = "https://www.googleapis.com/youtube/v3/playlists";
const YT_API_PLAYLIST_ITEMS: &str = "https://www.googleapis.com/youtube/v3/playlistItems";
const YT_API_RATE: &str = "https://www.googleapis.com/youtube/v3/videos/rate";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistSummary {
    pub id: String,
    pub name: String,
    pub count: u64,
    pub thumb: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistsResponse {
    pub playlists: Vec<PlaylistSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistDetail {
    pub name: String,
    pub tracks: Vec<Track>,
}

fn pick_best_thumb(val: Option<&Value>, default_id: &str) -> String {
    if let Some(v) = val {
        if let Some(list) = v.as_array() {
            if let Some(last) = list.last() {
                if let Some(u) = last.get("url").and_then(|u| u.as_str()) {
                    return u.to_string();
                }
            }
        } else if let Some(map) = v.as_object() {
            for key in ["maxres", "standard", "high", "medium", "default"] {
                if let Some(url) = map
                    .get(key)
                    .and_then(|o| o.get("url"))
                    .and_then(|u| u.as_str())
                {
                    return url.to_string();
                }
            }
        }
    }
    if !default_id.is_empty() {
        format!("https://i.ytimg.com/vi/{default_id}/hqdefault.jpg")
    } else {
        String::new()
    }
}

fn parse_duration_str_to_ms(s: &str) -> u64 {
    let parts: Vec<&str> = s.split(':').collect();
    let mut secs: u64 = 0;
    for part in parts {
        if let Ok(n) = part.trim().parse::<u64>() {
            secs = secs * 60 + n;
        }
    }
    secs * 1000
}

/// Obtiene la carátula oficial cuadrada de YouTube Music para una playlist dada vía InnerTube.
/// Para "Tus me gusta" devuelve el recurso oficial `liked-music-@576.png`.
pub async fn fetch_playlist_thumb(playlist_id: &str) -> Option<String> {
    let pid = playlist_id.trim();
    if pid.eq_ignore_ascii_case("ll")
        || pid.eq_ignore_ascii_case("lm")
        || pid.eq_ignore_ascii_case("liked-songs")
    {
        return Some("https://www.gstatic.com/youtube/media/ytm/images/pbg/liked-music-@576.png".to_string());
    }

    let browse_id = if pid.starts_with("VL") {
        pid.to_string()
    } else {
        format!("VL{}", pid)
    };

    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20261110.01.00",
                "hl": "es"
            },
            "user": {}
        },
        "browseId": browse_id
    });

    let resp = client
        .post("https://music.youtube.com/youtubei/v1/browse?alt=json")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:88.0) Gecko/20100101 Firefox/88.0")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .ok()?;

    if !resp.status().is_success() {
        return None;
    }

    let json: Value = resp.json().await.ok()?;

    // 1. Probar microformat (contiene la miniatura cuadrada oficial de máxima resolución 544x544)
    if let Some(url) = json
        .get("microformat")
        .and_then(|m| m.get("microformatDataRenderer"))
        .and_then(|m| m.get("thumbnail"))
        .and_then(|t| t.get("thumbnails"))
        .and_then(|arr| arr.as_array())
        .and_then(|arr| arr.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
    {
        if !url.is_empty() {
            return Some(url.to_string());
        }
    }

    // 2. Probar header de dos columnas
    if let Some(url) = json
        .get("contents")
        .and_then(|c| c.get("twoColumnBrowseResultsRenderer"))
        .and_then(|t| t.get("tabs"))
        .and_then(|tabs| tabs.as_array())
        .and_then(|arr| arr.first())
        .and_then(|t| t.get("tabRenderer"))
        .and_then(|tr| tr.get("content"))
        .and_then(|c| c.get("sectionListRenderer"))
        .and_then(|s| s.get("contents"))
        .and_then(|arr| arr.as_array())
        .and_then(|arr| arr.first())
        .and_then(|sec| sec.get("musicResponsiveHeaderRenderer"))
        .and_then(|mrh| mrh.get("thumbnail"))
        .and_then(|mtr| mtr.get("musicThumbnailRenderer"))
        .and_then(|t| t.get("thumbnail"))
        .and_then(|t| t.get("thumbnails"))
        .and_then(|arr| arr.as_array())
        .and_then(|arr| arr.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
    {
        if !url.is_empty() {
            return Some(url.to_string());
        }
    }

    // 3. Probar background thumbnail
    if let Some(url) = json
        .get("background")
        .and_then(|b| b.get("musicThumbnailRenderer"))
        .and_then(|mtr| mtr.get("thumbnail"))
        .and_then(|t| t.get("thumbnails"))
        .and_then(|arr| arr.as_array())
        .and_then(|arr| arr.last())
        .and_then(|t| t.get("url"))
        .and_then(|u| u.as_str())
    {
        if !url.is_empty() {
            return Some(url.to_string());
        }
    }

    None
}

/// Obtiene las playlists del usuario autenticado (incluyendo "Tus me gusta").
pub async fn get_playlists(token: &str) -> Result<PlaylistsResponse> {
    let client = reqwest::Client::new();
    let mut playlists: Vec<PlaylistSummary> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    // 1. Incluir "Tus me gusta" (playlist LL) con la carátula oficial de YouTube Music
    let ll_res = client
        .get(YT_API_PLAYLISTS)
        .header("Authorization", format!("Bearer {token}"))
        .query(&[("part", "snippet,contentDetails"), ("id", "LL")])
        .send()
        .await;

    if let Ok(resp) = ll_res {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(items) = json.get("items").and_then(|i| i.as_array()) {
                    if let Some(p) = items.first() {
                        let cd = p.get("contentDetails");
                        let count = cd.and_then(|c| c.get("itemCount")).and_then(|n| n.as_u64()).unwrap_or(0);
                        // Portada oficial de YouTube Music para "Tus me gusta"
                        let thumb = "https://www.gstatic.com/youtube/media/ytm/images/pbg/liked-music-@576.png".to_string();

                        seen_ids.insert("ll".to_string());
                        seen_ids.insert("lm".to_string());
                        playlists.push(PlaylistSummary {
                            id: "LL".to_string(),
                            name: "Tus me gusta".to_string(),
                            count,
                            thumb,
                        });
                    }
                }
            }
        }
    }

    // 2. Playlists creadas por el usuario autenticado
    let mut page_token: Option<String> = None;
    for _ in 0..5 {
        let mut req = client
            .get(YT_API_PLAYLISTS)
            .header("Authorization", format!("Bearer {token}"))
            .query(&[
                ("part", "snippet,contentDetails"),
                ("mine", "true"),
                ("maxResults", "50"),
            ]);

        if let Some(ref pt) = page_token {
            req = req.query(&[("pageToken", pt.as_str())]);
        }

        let resp = req.send().await?;
        if !resp.status().is_success() {
            break;
        }

        let json: Value = resp.json().await?;
        if let Some(items) = json.get("items").and_then(|i| i.as_array()) {
            for p in items {
                let id = match p.get("id").and_then(|v| v.as_str()) {
                    Some(id) if !id.is_empty() => id.to_string(),
                    _ => continue,
                };
                let id_lower = id.to_lowercase();
                if seen_ids.contains(&id_lower) {
                    continue;
                }
                seen_ids.insert(id_lower);

                let snip = p.get("snippet");
                let cd = p.get("contentDetails");
                let title = snip
                    .and_then(|s| s.get("title"))
                    .and_then(|t| t.as_str())
                    .unwrap_or("Sin título")
                    .to_string();
                let count = cd
                    .and_then(|c| c.get("itemCount"))
                    .and_then(|n| n.as_u64())
                    .unwrap_or(0);
                let mut thumb = pick_best_thumb(snip.and_then(|s| s.get("thumbnails")), "");

                // Si la playlist no tiene miniatura explícita, recuperar del primer tema
                if thumb.is_empty() {
                    if let Ok(f_res) = client
                        .get(YT_API_PLAYLIST_ITEMS)
                        .header("Authorization", format!("Bearer {token}"))
                        .query(&[("part", "snippet"), ("playlistId", &id), ("maxResults", "1")])
                        .send()
                        .await
                    {
                        if let Ok(f_json) = f_res.json::<Value>().await {
                            if let Some(f_items) = f_json.get("items").and_then(|i| i.as_array()) {
                                if let Some(f0) = f_items.first() {
                                    let sn = f0.get("snippet");
                                    let vid = sn
                                        .and_then(|s| s.get("resourceId"))
                                        .and_then(|r| r.get("videoId"))
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("");
                                    thumb = pick_best_thumb(sn.and_then(|s| s.get("thumbnails")), vid);
                                }
                            }
                        }
                    }
                }

                playlists.push(PlaylistSummary {
                    id,
                    name: title,
                    count,
                    thumb,
                });
            }
        }

        page_token = json
            .get("nextPageToken")
            .and_then(|pt| pt.as_str())
            .map(|s| s.to_string());
        if page_token.is_none() {
            break;
        }
    }

    // 3. Enriquecer en paralelo las carátulas con la portada oficial cuadrada de YouTube Music
    let futures: Vec<_> = playlists
        .iter()
        .map(|p| {
            let pid = p.id.clone();
            async move { (pid.clone(), fetch_playlist_thumb(&pid).await) }
        })
        .collect();

    let results = futures_util::future::join_all(futures).await;
    let thumb_map: std::collections::HashMap<String, String> = results
        .into_iter()
        .filter_map(|(id, opt)| opt.map(|url| (id, url)))
        .collect();

    for p in &mut playlists {
        if let Some(official_thumb) = thumb_map.get(&p.id) {
            if !official_thumb.is_empty() {
                p.thumb = official_thumb.clone();
            }
        }
    }

    Ok(PlaylistsResponse { playlists })
}

/// Obtiene los detalles y canciones de una playlist vía InnerTube o YouTube API v3.
pub async fn get_playlist(token: Option<&str>, playlist_id: &str) -> Result<PlaylistDetail> {
    let client = reqwest::Client::new();

    // Caso especial: Liked Songs (LL / LM / liked-songs)
    if playlist_id.eq_ignore_ascii_case("ll")
        || playlist_id.eq_ignore_ascii_case("lm")
        || playlist_id.eq_ignore_ascii_case("liked-songs")
    {
        let tok = token.ok_or_else(|| anyhow!("Se requiere sesión iniciada para ver tus Me Gusta"))?;
        let mut tracks = Vec::new();
        let mut page_token: Option<String> = None;

        for _ in 0..10 {
            let mut req = client
                .get(YT_API_PLAYLIST_ITEMS)
                .header("Authorization", format!("Bearer {tok}"))
                .query(&[
                    ("part", "snippet,contentDetails"),
                    ("playlistId", "LL"),
                    ("maxResults", "50"),
                ]);
            if let Some(ref pt) = page_token {
                req = req.query(&[("pageToken", pt.as_str())]);
            }

            let resp = req.send().await?;
            if !resp.status().is_success() {
                break;
            }
            let json: Value = resp.json().await?;
            if let Some(items) = json.get("items").and_then(|i| i.as_array()) {
                for item in items {
                    let snip = item.get("snippet");
                    let cd = item.get("contentDetails");
                    let vid = cd
                        .and_then(|c| c.get("videoId"))
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            snip.and_then(|s| s.get("resourceId"))
                                .and_then(|r| r.get("videoId"))
                                .and_then(|v| v.as_str())
                        });

                    let title = snip
                        .and_then(|s| s.get("title"))
                        .and_then(|t| t.as_str())
                        .unwrap_or("");
                    if vid.is_none() || title.is_empty() || title == "Private video" || title == "Deleted video" {
                        continue;
                    }
                    let video_id = vid.unwrap().to_string();

                    let mut artist = snip
                        .and_then(|s| s.get("videoOwnerChannelTitle"))
                        .or_else(|| snip.and_then(|s| s.get("channelTitle")))
                        .and_then(|c| c.as_str())
                        .unwrap_or("")
                        .to_string();
                    if artist.ends_with(" - Topic") {
                        artist = artist.trim_end_matches(" - Topic").to_string();
                    }

                    let thumb = pick_best_thumb(snip.and_then(|s| s.get("thumbnails")), &video_id);

                    tracks.push(Track {
                        id: video_id,
                        title: title.to_string(),
                        artist,
                        album: String::new(),
                        thumb,
                        duration: 0,
                    });
                }
            }

            page_token = json
                .get("nextPageToken")
                .and_then(|pt| pt.as_str())
                .map(|s| s.to_string());
            if page_token.is_none() {
                break;
            }
        }

        return Ok(PlaylistDetail {
            name: "Tus me gusta".to_string(),
            tracks,
        });
    }

    // Intento 1: InnerTube browse API (ofrece duraciones exactas, artistas y álbumes de YouTube Music)
    let browse_id = if playlist_id.starts_with("VL") {
        playlist_id.to_string()
    } else {
        format!("VL{}", playlist_id)
    };

    let inner_body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20240101.01.00",
                "hl": "es"
            }
        },
        "browseId": browse_id
    });

    let mut inner_req = client
        .post(INNERTUBE_BROWSE_URL)
        .header("Content-Type", "application/json")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        );

    if let Some(tok) = token {
        inner_req = inner_req.header("Authorization", format!("Bearer {tok}"));
    }

    if let Ok(resp) = inner_req.json(&inner_body).send().await {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(detail) = parse_innertube_playlist(&json) {
                    if !detail.tracks.is_empty() {
                        return Ok(detail);
                    }
                }
            }
        }
    }

    // Intento 2: Fallback a YouTube Data API v3 si está autenticado
    if let Some(tok) = token {
        let mut pl_name = "Playlist".to_string();
        if let Ok(resp) = client
            .get(YT_API_PLAYLISTS)
            .header("Authorization", format!("Bearer {tok}"))
            .query(&[("part", "snippet"), ("id", playlist_id)])
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<Value>().await {
                    if let Some(items) = json.get("items").and_then(|i| i.as_array()) {
                        if let Some(first) = items.first() {
                            if let Some(t) = first.get("snippet").and_then(|s| s.get("title")).and_then(|t| t.as_str()) {
                                pl_name = t.to_string();
                            }
                        }
                    }
                }
            }
        }

        let mut tracks = Vec::new();
        let mut page_token: Option<String> = None;
        for _ in 0..10 {
            let mut req = client
                .get(YT_API_PLAYLIST_ITEMS)
                .header("Authorization", format!("Bearer {tok}"))
                .query(&[
                    ("part", "snippet,contentDetails"),
                    ("playlistId", playlist_id),
                    ("maxResults", "50"),
                ]);
            if let Some(ref pt) = page_token {
                req = req.query(&[("pageToken", pt.as_str())]);
            }

            let resp = req.send().await?;
            if !resp.status().is_success() {
                break;
            }
            let json: Value = resp.json().await?;
            if let Some(items) = json.get("items").and_then(|i| i.as_array()) {
                for item in items {
                    let snip = item.get("snippet");
                    let cd = item.get("contentDetails");
                    let vid = cd
                        .and_then(|c| c.get("videoId"))
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            snip.and_then(|s| s.get("resourceId"))
                                .and_then(|r| r.get("videoId"))
                                .and_then(|v| v.as_str())
                        });

                    let title = snip
                        .and_then(|s| s.get("title"))
                        .and_then(|t| t.as_str())
                        .unwrap_or("");
                    if vid.is_none() || title.is_empty() || title == "Private video" || title == "Deleted video" {
                        continue;
                    }
                    let video_id = vid.unwrap().to_string();

                    let mut artist = snip
                        .and_then(|s| s.get("videoOwnerChannelTitle"))
                        .or_else(|| snip.and_then(|s| s.get("channelTitle")))
                        .and_then(|c| c.as_str())
                        .unwrap_or("")
                        .to_string();
                    if artist.ends_with(" - Topic") {
                        artist = artist.trim_end_matches(" - Topic").to_string();
                    }

                    let thumb = pick_best_thumb(snip.and_then(|s| s.get("thumbnails")), &video_id);

                    tracks.push(Track {
                        id: video_id,
                        title: title.to_string(),
                        artist,
                        album: String::new(),
                        thumb,
                        duration: 0,
                    });
                }
            }

            page_token = json
                .get("nextPageToken")
                .and_then(|pt| pt.as_str())
                .map(|s| s.to_string());
            if page_token.is_none() {
                break;
            }
        }

        return Ok(PlaylistDetail {
            name: pl_name,
            tracks,
        });
    }

    Err(anyhow!("No se pudo cargar la playlist (verifica conexión o ID)"))
}

fn parse_innertube_playlist(json: &Value) -> Option<PlaylistDetail> {
    let col2 = json
        .get("contents")
        .and_then(|c| c.get("twoColumnBrowseResultsRenderer"))?;

    // Título de la playlist
    let pl_name = col2
        .get("tabs")
        .and_then(|t| t.get(0))
        .and_then(|t0| t0.get("tabRenderer"))
        .and_then(|tr| tr.get("content"))
        .and_then(|c| c.get("sectionListRenderer"))
        .and_then(|sl| sl.get("contents"))
        .and_then(|c| c.get(0))
        .and_then(|first| first.get("musicResponsiveHeaderRenderer"))
        .and_then(|h| h.get("title"))
        .and_then(|t| t.get("runs"))
        .and_then(|r| r.get(0))
        .and_then(|r0| r0.get("text"))
        .and_then(|s| s.as_str())
        .unwrap_or("Playlist")
        .to_string();

    let sec_contents = col2
        .get("secondaryContents")
        .and_then(|sc| sc.get("sectionListRenderer"))
        .and_then(|sl| sl.get("contents"))
        .and_then(|c| c.as_array())?;

    let shelf = sec_contents
        .first()
        .and_then(|first| {
            first
                .get("musicPlaylistShelfRenderer")
                .or_else(|| first.get("musicShelfRenderer"))
        })?;

    let items = shelf.get("contents").and_then(|c| c.as_array())?;
    let mut tracks = Vec::new();

    for item in items {
        let renderer = match item.get("musicResponsiveListItemRenderer") {
            Some(r) => r,
            None => continue,
        };

        let video_id = renderer
            .get("playlistItemData")
            .and_then(|p| p.get("videoId"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or_else(|| {
                renderer
                    .get("flexColumns")
                    .and_then(|fc| fc.get(0))
                    .and_then(|col| col.get("musicResponsiveListItemFlexColumnRenderer"))
                    .and_then(|r| r.get("text"))
                    .and_then(|t| t.get("runs"))
                    .and_then(|runs| runs.get(0))
                    .and_then(|r0| r0.get("navigationEndpoint"))
                    .and_then(|ne| ne.get("watchEndpoint"))
                    .and_then(|we| we.get("videoId"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            });

        let vid = match video_id {
            Some(v) if !v.is_empty() => v,
            _ => continue,
        };

        // Extraer título
        let title = renderer
            .get("flexColumns")
            .and_then(|fc| fc.get(0))
            .and_then(|col| col.get("musicResponsiveListItemFlexColumnRenderer"))
            .and_then(|r| r.get("text"))
            .and_then(|t| t.get("runs"))
            .and_then(|runs| runs.get(0))
            .and_then(|r0| r0.get("text"))
            .and_then(|s| s.as_str())
            .unwrap_or("—")
            .to_string();

        // Extraer artista(s)
        let artist = renderer
            .get("flexColumns")
            .and_then(|fc| fc.get(1))
            .and_then(|col| col.get("musicResponsiveListItemFlexColumnRenderer"))
            .and_then(|r| r.get("text"))
            .and_then(|t| t.get("runs"))
            .and_then(|runs| runs.as_array())
            .map(|runs| {
                runs.iter()
                    .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<&str>>()
                    .concat()
            })
            .unwrap_or_default();

        // Extraer álbum
        let album = renderer
            .get("flexColumns")
            .and_then(|fc| fc.get(2))
            .and_then(|col| col.get("musicResponsiveListItemFlexColumnRenderer"))
            .and_then(|r| r.get("text"))
            .and_then(|t| t.get("runs"))
            .and_then(|runs| runs.get(0))
            .and_then(|r0| r0.get("text"))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();

        // Extraer duración
        let duration = renderer
            .get("fixedColumns")
            .and_then(|fc| fc.get(0))
            .and_then(|col| col.get("musicResponsiveListItemFixedColumnRenderer"))
            .and_then(|r| r.get("text"))
            .and_then(|t| t.get("runs"))
            .and_then(|runs| runs.get(0))
            .and_then(|r0| r0.get("text"))
            .and_then(|s| s.as_str())
            .map(parse_duration_str_to_ms)
            .unwrap_or(0);

        // Extraer carátula
        let thumb = renderer
            .get("thumbnail")
            .and_then(|t| t.get("musicThumbnailRenderer"))
            .and_then(|m| m.get("thumbnail"))
            .and_then(|th| th.get("thumbnails"))
            .and_then(|arr| pick_best_thumb(Some(arr), &vid).into())
            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"));

        tracks.push(Track {
            id: vid,
            title,
            artist,
            album,
            duration,
            thumb,
        });
    }

    Some(PlaylistDetail {
        name: pl_name,
        tracks,
    })
}

/// Añade un videoId a una playlist de YouTube Music / YouTube.
pub async fn add_to_playlist(token: &str, playlist_id: &str, video_id: &str) -> Result<Value> {
    let client = reqwest::Client::new();

    if playlist_id.eq_ignore_ascii_case("ll")
        || playlist_id.eq_ignore_ascii_case("lm")
        || playlist_id.eq_ignore_ascii_case("liked-songs")
    {
        let res = client
            .post(YT_API_RATE)
            .header("Authorization", format!("Bearer {token}"))
            .query(&[("id", video_id), ("rating", "like")])
            .send()
            .await?;
        return Ok(serde_json::json!({
            "status": "ok",
            "result": res.status().is_success()
        }));
    }

    let body = serde_json::json!({
        "snippet": {
            "playlistId": playlist_id,
            "resourceId": {
                "kind": "youtube#video",
                "videoId": video_id
            }
        }
    });

    let res = client
        .post(YT_API_PLAYLIST_ITEMS)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .query(&[("part", "snippet")])
        .json(&body)
        .send()
        .await?;

    if res.status().is_success() {
        let v: Value = res.json().await?;
        Ok(serde_json::json!({ "status": "ok", "result": v }))
    } else {
        let err_text = res.text().await.unwrap_or_default();
        Err(anyhow!("Error al agregar a la playlist: {err_text}"))
    }
}

/// Crea una nueva playlist en YouTube Music / YouTube.
pub async fn create_playlist(token: &str, title: &str, description: &str) -> Result<Value> {
    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "snippet": {
            "title": title,
            "description": description
        },
        "status": {
            "privacyStatus": "private"
        }
    });

    let res = client
        .post(YT_API_PLAYLISTS)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .query(&[("part", "snippet,status")])
        .json(&body)
        .send()
        .await?;

    if res.status().is_success() {
        let v: Value = res.json().await?;
        let pid = v
            .get("id")
            .and_then(|id| id.as_str())
            .unwrap_or("")
            .to_string();
        Ok(serde_json::json!({ "status": "ok", "id": pid, "title": title }))
    } else {
        let err_text = res.text().await.unwrap_or_default();
        Err(anyhow!("Error al crear la playlist: {err_text}"))
    }
}
