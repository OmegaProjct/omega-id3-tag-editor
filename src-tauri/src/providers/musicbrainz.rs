use crate::models::TagCandidate;
use crate::tag_cleaner::MusicHint;
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

static MB_LAST_REQ: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();

async fn wait_rate_limit() {
    let lock = MB_LAST_REQ.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().await;
    if let Some(last) = *guard {
        let elapsed = last.elapsed();
        let min_gap = Duration::from_millis(1050);
        if elapsed < min_gap {
            tokio::time::sleep(min_gap - elapsed).await;
        }
    }
    *guard = Some(Instant::now());
}

#[derive(Deserialize)]
struct MbResp {
    #[serde(default)]
    recordings: Vec<MbRecording>,
}

#[derive(Deserialize)]
struct MbRecording {
    #[serde(default)]
    title: String,
    #[serde(rename = "artist-credit", default)]
    artist_credit: Vec<MbArtistCredit>,
    #[serde(default)]
    releases: Vec<MbRelease>,
    length: Option<f64>,
    #[serde(default)]
    isrcs: Vec<String>,
    #[serde(default)]
    tags: Vec<MbTag>,
}

#[derive(Deserialize)]
struct MbArtistCredit {
    #[serde(default)]
    name: String,
    #[serde(default)]
    joinphrase: String,
}

#[derive(Deserialize)]
struct MbRelease {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    date: String,
}

#[derive(Deserialize)]
struct MbTag {
    #[serde(default)]
    name: String,
}

pub async fn lookup(hint: &MusicHint, timeout_s: u64) -> Vec<TagCandidate> {
    if hint.title.trim().is_empty() && hint.artist.trim().is_empty() {
        return Vec::new();
    }

    wait_rate_limit().await;

    let query = if !hint.artist.trim().is_empty() && !hint.title.trim().is_empty() {
        format!("recording:\"{}\" AND artist:\"{}\"", hint.title.trim(), hint.artist.trim())
    } else {
        format!("recording:\"{}\"", if !hint.title.trim().is_empty() { hint.title.trim() } else { hint.artist.trim() })
    };

    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_s))
        .user_agent("OmegaID3TagEditor/0.1 (+https://id3tag.omegaprojects.de)")
        .build()
    else {
        return Vec::new();
    };

    let Ok(resp) = client
        .get("https://musicbrainz.org/ws/2/recording/")
        .header("Accept", "application/json")
        .query(&[("query", query.as_str()), ("fmt", "json"), ("limit", "5")])
        .send()
        .await
    else {
        return Vec::new();
    };

    if !resp.status().is_success() {
        return Vec::new();
    }

    let Ok(payload) = resp.json::<MbResp>().await else {
        return Vec::new();
    };

    payload
        .recordings
        .into_iter()
        .map(|rec| {
            let artist: String = rec
                .artist_credit
                .iter()
                .map(|ac| format!("{}{}", ac.name, ac.joinphrase))
                .collect::<String>()
                .trim()
                .to_string();

            let first_rel = rec.releases.first();
            let album = first_rel.map(|r| r.title.trim().to_string()).unwrap_or_default();
            let year = first_rel
                .map(|r| r.date.trim().chars().take(4).collect())
                .unwrap_or_default();
            let release_id = first_rel.map(|r| r.id.trim().to_string()).unwrap_or_default();
            let cover_url = if !release_id.is_empty() {
                format!("https://coverartarchive.org/release/{release_id}/front-500")
            } else {
                String::new()
            };

            TagCandidate {
                title: rec.title.trim().to_string(),
                artist: artist.clone(),
                album,
                album_artist: artist,
                year,
                track_number: String::new(),
                genre: rec.tags.first().map(|t| t.name.trim().to_string()).unwrap_or_default(),
                isrc: rec.isrcs.first().map(|s| s.trim().to_string()).unwrap_or_default(),
                cover_url,
                duration_s: rec.length.map(|ms| ms / 1000.0).filter(|&d| d > 0.0),
                source: "musicbrainz".to_string(),
                confidence: 0.0,
                name_mismatch: false,
            }
        })
        .collect()
}
