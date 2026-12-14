// Módulo de letras musicales para SwiftTube (usando LRCLIB oficial).
// Provee letras sincronizadas (LRC) y texto plano sin depender de Node/Python.

use anyhow::Result;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricsResponse {
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub source: Option<String>,
}

#[derive(Deserialize)]
struct LrclibItem {
    #[serde(rename = "syncedLyrics")]
    synced_lyrics: Option<String>,
    #[serde(rename = "plainLyrics")]
    plain_lyrics: Option<String>,
}

// Idiomas CJK: si el título/artista están en japonés, coreano o chino,
// preferimos letras con caracteres originales antes que transliteraciones
// (romaji, ローマ字, etc.). No altera el parseo LRC ni la sincronización.
fn has_cjk(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{30ff}').contains(&c) // hiragana / katakana
            || ('\u{4e00}'..='\u{9fff}').contains(&c) // kanji / hanja / han
            || ('\u{ac00}'..='\u{d7af}').contains(&c) // hangul
    })
}

// Una letra cuenta como "original" sólo si los caracteres CJK son una parte
// real del texto (>= 30 % de las letras). Así una versión en romaji que trae
// sólo el título o una línea en kanji ya no gana a la letra original.
fn is_original(lyrics: &str) -> bool {
    let letters = lyrics.chars().filter(|c| c.is_alphabetic()).count();
    if letters == 0 {
        return false;
    }
    original_score(lyrics) * 10 >= letters * 3
}

fn original_score(lyrics: &str) -> usize {
    lyrics
        .chars()
        .filter(|c| {
            ('\u{3040}'..='\u{30ff}').contains(c) // hiragana / katakana
                || ('\u{4e00}'..='\u{9fff}').contains(c) // kanji / hanja / han
                || ('\u{ac00}'..='\u{d7af}').contains(c) // hangul
        })
        .count()
}

pub async fn get_lyrics(
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<Option<LyricsResponse>> {
    let client = reqwest::Client::new();
    let duration_sec = if duration_ms > 0 {
        if duration_ms > 1000 {
            duration_ms / 1000
        } else {
            duration_ms
        }
    } else {
        0
    };

    // Intento 1: /api/get con parámetros exactos
    let mut req = client
        .get("https://lrclib.net/api/get")
        .header("User-Agent", "SwiftTube (v0.1.0)")
        .query(&[("track_name", title), ("artist_name", artist)]);

    if duration_sec > 0 {
        let d_str = duration_sec.to_string();
        req = req.query(&[("duration", &d_str)]);
    }

    if let Ok(res) = req.send().await {
        if res.status().is_success() {
            if let Ok(item) = res.json::<LrclibItem>().await {
                let text = item
                    .synced_lyrics
                    .as_deref()
                    .or(item.plain_lyrics.as_deref())
                    .unwrap_or("");
                let prefer_original = has_cjk(title) || has_cjk(artist);
                let ok = if prefer_original {
                    is_original(text)
                } else {
                    item.synced_lyrics.is_some() || item.plain_lyrics.is_some()
                };
                if ok {
                    return Ok(Some(LyricsResponse {
                        synced: item.synced_lyrics,
                        plain: item.plain_lyrics,
                        source: Some("LRCLIB".to_string()),
                    }));
                }
            }
        }
    }

    // Intento 2: /api/search por texto
    let q = format!("{title} {artist}").trim().to_string();
    if let Ok(res) = client
        .get("https://lrclib.net/api/search")
        .header("User-Agent", "SwiftTube (v0.1.0)")
        .query(&[("q", &q)])
        .send()
        .await
    {
        if res.status().is_success() {
            if let Ok(items) = res.json::<Vec<LrclibItem>>().await {
                let prefer_original = has_cjk(title) || has_cjk(artist);
                let best = items
                    .into_iter()
                    .filter(|i| i.synced_lyrics.is_some() || i.plain_lyrics.is_some())
                    .filter(|i| {
                        if !prefer_original {
                            return true;
                        }
                        let text = i
                            .synced_lyrics
                            .as_deref()
                            .or(i.plain_lyrics.as_deref())
                            .unwrap_or("");
                        is_original(text)
                    })
                    .max_by_key(|i| {
                        let text = i
                            .synced_lyrics
                            .as_deref()
                            .or(i.plain_lyrics.as_deref())
                            .unwrap_or("");
                        let score = if prefer_original { original_score(text) } else { 0 };
                        (i.synced_lyrics.is_some(), score)
                    });
                if let Some(found) = best {
                    return Ok(Some(LyricsResponse {
                        synced: found.synced_lyrics,
                        plain: found.plain_lyrics,
                        source: Some("LRCLIB".to_string()),
                    }));
                }
            }
        }
    }

    Ok(None)
}
