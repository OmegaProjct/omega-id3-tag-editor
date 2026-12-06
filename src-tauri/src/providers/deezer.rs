use crate::models::TagCandidate;
use crate::tag_cleaner::MusicHint;
use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
struct DeezerSearchResp {
    #[serde(default)]
    data: Vec<DeezerTrack>,
}

#[derive(Deserialize)]
struct DeezerTrack {
    #[serde(default)]
    title: String,
    #[serde(default)]
    title_short: String,
    artist: Option<DeezerArtist>,
    album: Option<DeezerAlbum>,
    duration: Option<f64>,
    #[serde(default)]
    isrc: String,
    track_position: Option<u32>,
    #[serde(default)]
    release_date: String,
}

#[derive(Deserialize)]
struct DeezerArtist {
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct DeezerAlbum {
    #[serde(default)]
    title: String,
    #[serde(default)]
    cover_xl: String,
    #[serde(default)]
    cover_big: String,
    #[serde(default)]
    cover_medium: String,
    #[serde(default)]
    cover: String,
}

async fn fetch_query(client: &reqwest::Client, query: &str) -> Result<Vec<TagCandidate>, String> {
    let resp = client
        .get("https://api.deezer.com/search")
        .query(&[("q", query), ("limit", "5")])
        .send()
        .await
        .map_err(|e| format!("Deezer Anfrage fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Deezer HTTP {}", resp.status()));
    }

    let payload: DeezerSearchResp = resp
        .json()
        .await
        .map_err(|e| format!("Deezer JSON-Fehler: {e}"))?;

    let mut out = Vec::new();
    for item in payload.data {
        let title = if !item.title.trim().is_empty() {
            item.title.trim().to_string()
        } else {
            item.title_short.trim().to_string()
        };
        let artist = item.artist.map(|a| a.name.trim().to_string()).unwrap_or_default();
        let album_obj = item.album;
        let album = album_obj.as_ref().map(|a| a.title.trim().to_string()).unwrap_or_default();
        let cover_url = album_obj
            .as_ref()
            .and_then(|a| {
                [&a.cover_xl, &a.cover_big, &a.cover_medium, &a.cover]
                    .into_iter()
                    .find(|u| u.trim().starts_with("https://"))
                    .map(|u| u.trim().to_string())
            })
            .unwrap_or_default();
        let year: String = item.release_date.trim().chars().take(4).collect();
        let track_number = item.track_position.map(|n| n.to_string()).unwrap_or_default();

        out.push(TagCandidate {
            title,
            artist: artist.clone(),
            album,
            album_artist: artist,
            year,
            track_number,
            genre: String::new(),
            isrc: item.isrc.trim().to_string(),
            cover_url,
            duration_s: item.duration.filter(|&d| d > 0.0),
            source: "deezer".to_string(),
            confidence: 0.0,
            name_mismatch: false,
        });
    }
    Ok(out)
}

pub async fn lookup(hint: &MusicHint, timeout_s: u64) -> Vec<TagCandidate> {
    if hint.title.trim().is_empty() && hint.artist.trim().is_empty() {
        return Vec::new();
    }
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_s))
        .user_agent("OmegaID3TagEditor/0.1 (+https://id3tag.omegaprojects.de)")
        .build()
    else {
        return Vec::new();
    };

    if !hint.artist.trim().is_empty() && !hint.title.trim().is_empty() {
        let structured = format!("artist:\"{}\" track:\"{}\"", hint.artist.trim(), hint.title.trim());
        if let Ok(items) = fetch_query(&client, &structured).await {
            if !items.is_empty() {
                return items;
            }
        }
        let fallback = format!("{} {}", hint.artist.trim(), hint.title.trim());
        return fetch_query(&client, &fallback).await.unwrap_or_default();
    }

    let q = if !hint.title.trim().is_empty() {
        hint.title.trim()
    } else {
        hint.artist.trim()
    };
    fetch_query(&client, q).await.unwrap_or_default()
}
