use crate::models::TagCandidate;
use crate::tag_cleaner::MusicHint;
use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
struct ItunesSearchResp {
    #[serde(default)]
    results: Vec<ItunesItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItunesItem {
    #[serde(default)]
    track_name: String,
    #[serde(default)]
    artist_name: String,
    #[serde(default)]
    collection_name: String,
    #[serde(default)]
    collection_artist_name: String,
    #[serde(default)]
    release_date: String,
    track_number: Option<u32>,
    #[serde(default)]
    primary_genre_name: String,
    track_time_millis: Option<f64>,
    #[serde(default)]
    artwork_url100: String,
}

pub async fn lookup(hint: &MusicHint, timeout_s: u64) -> Vec<TagCandidate> {
    let term = format!("{} {}", hint.artist.trim(), hint.title.trim()).trim().to_string();
    if term.is_empty() {
        return Vec::new();
    }

    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_s))
        .user_agent("OmegaID3TagEditor/0.1 (+https://id3tag.omegaprojects.de)")
        .build()
    else {
        return Vec::new();
    };

    let Ok(resp) = client
        .get("https://itunes.apple.com/search")
        .query(&[
            ("term", term.as_str()),
            ("media", "music"),
            ("entity", "song"),
            ("limit", "5"),
        ])
        .send()
        .await
    else {
        return Vec::new();
    };

    if !resp.status().is_success() {
        return Vec::new();
    }

    let Ok(payload) = resp.json::<ItunesSearchResp>().await else {
        return Vec::new();
    };

    payload
        .results
        .into_iter()
        .map(|item| {
            let artist = item.artist_name.trim().to_string();
            let album_artist = if !item.collection_artist_name.trim().is_empty() {
                item.collection_artist_name.trim().to_string()
            } else {
                artist.clone()
            };
            let cover_url = if item.artwork_url100.trim().starts_with("https://") {
                item.artwork_url100.trim().replace("100x100bb", "1000x1000bb")
            } else {
                String::new()
            };
            TagCandidate {
                title: item.track_name.trim().to_string(),
                artist,
                album: item.collection_name.trim().to_string(),
                album_artist,
                year: item.release_date.trim().chars().take(4).collect(),
                track_number: item.track_number.map(|n| n.to_string()).unwrap_or_default(),
                genre: item.primary_genre_name.trim().to_string(),
                isrc: String::new(),
                cover_url,
                duration_s: item.track_time_millis.map(|ms| ms / 1000.0).filter(|&d| d > 0.0),
                source: "itunes".to_string(),
                confidence: 0.0,
                name_mismatch: false,
            }
        })
        .collect()
}
