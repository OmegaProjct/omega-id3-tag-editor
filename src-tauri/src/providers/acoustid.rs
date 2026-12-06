use crate::models::TagCandidate;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

static ACOUSTID_LAST_REQ: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();

async fn wait_rate_limit() {
    let lock = ACOUSTID_LAST_REQ.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().await;
    if let Some(last) = *guard {
        let elapsed = last.elapsed();
        let min_gap = Duration::from_millis(360); // <= 3 req/sec AcoustID limit
        if elapsed < min_gap {
            tokio::time::sleep(min_gap - elapsed).await;
        }
    }
    *guard = Some(Instant::now());
}

#[derive(Debug, Clone)]
pub struct AcoustIdHit {
    pub score: f64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_s: Option<f64>,
    pub release_id: String,
}

#[derive(Deserialize)]
struct AcoustIdResponse {
    #[serde(default)]
    status: String,
    #[serde(default)]
    results: Vec<AcoustIdResult>,
    error: Option<AcoustIdError>,
}

#[derive(Deserialize)]
struct AcoustIdError {
    #[serde(default)]
    message: String,
}

#[derive(Deserialize)]
struct AcoustIdResult {
    #[serde(default)]
    score: f64,
    #[serde(default)]
    recordings: Vec<AcoustIdRecording>,
}

#[derive(Deserialize)]
struct AcoustIdRecording {
    #[serde(default)]
    title: String,
    duration: Option<f64>,
    #[serde(default)]
    artists: Vec<AcoustIdArtist>,
    #[serde(default)]
    releasegroups: Vec<AcoustIdReleaseGroup>,
}

#[derive(Deserialize)]
struct AcoustIdArtist {
    #[serde(default)]
    name: String,
    #[serde(default)]
    joinphrase: String,
}

#[derive(Deserialize)]
struct AcoustIdReleaseGroup {
    #[serde(default)]
    title: String,
    #[serde(default)]
    releases: Vec<AcoustIdRelease>,
}

#[derive(Deserialize)]
struct AcoustIdRelease {
    #[serde(default)]
    id: String,
}

#[derive(Serialize)]
struct ProxyLookupBody<'a> {
    duration: u64,
    fingerprint: &'a str,
}

/// Queries AcoustID directly with a user-supplied key, or via the VPS proxy when no local key is set.
pub async fn lookup_fingerprint(
    duration_s: u64,
    fingerprint: &str,
    user_api_key: &str,
    vps_proxy_url: &str,
) -> Result<Vec<AcoustIdHit>, String> {
    if fingerprint.trim().is_empty() || duration_s == 0 {
        return Ok(Vec::new());
    }

    wait_rate_limit().await;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("OmegaID3TagEditor/0.1 (+https://id3tag.omegaprojects.de)")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let resp = if !user_api_key.trim().is_empty() {
        client
            .post("https://api.acoustid.org/v2/lookup")
            .form(&[
                ("client", user_api_key.trim()),
                ("duration", &duration_s.to_string()),
                ("fingerprint", fingerprint),
                ("meta", "recordings releasegroups releases compress"),
            ])
            .send()
            .await
            .map_err(|e| format!("AcoustID Anfrage fehlgeschlagen: {e}"))?
    } else {
        let base = vps_proxy_url.trim().trim_end_matches('/');
        if !base.starts_with("https://") {
            return Err("Kein AcoustID-Schlüssel und keine gültige HTTPS-Vermittler-URL konfiguriert".to_string());
        }
        let endpoint = format!("{base}/api/fingerprint/lookup");
        client
            .post(endpoint)
            .json(&ProxyLookupBody {
                duration: duration_s,
                fingerprint,
            })
            .send()
            .await
            .map_err(|e| format!("Klang-Vermittler nicht erreichbar: {e}"))?
    };

    if !resp.status().is_success() {
        return Err(format!("Klang-Abfrage HTTP {}", resp.status()));
    }

    let payload: AcoustIdResponse = resp
        .json()
        .await
        .map_err(|e| format!("AcoustID JSON-Fehler: {e}"))?;

    if payload.status != "ok" {
        let msg = payload.error.map(|e| e.message).unwrap_or_else(|| "Unbekannter Fehler".into());
        return Err(format!("AcoustID Fehler: {msg}"));
    }

    let mut hits = Vec::new();
    for res in payload.results {
        if res.score < 0.55 {
            continue;
        }
        for rec in res.recordings {
            if rec.title.trim().is_empty() {
                continue;
            }
            let artist: String = rec
                .artists
                .iter()
                .map(|a| format!("{}{}", a.name, a.joinphrase))
                .collect::<String>()
                .trim()
                .to_string();
            let first_rg = rec.releasegroups.first();
            let album = first_rg.map(|rg| rg.title.trim().to_string()).unwrap_or_default();
            let release_id = first_rg
                .and_then(|rg| rg.releases.first())
                .map(|r| r.id.trim().to_string())
                .unwrap_or_default();

            hits.push(AcoustIdHit {
                score: res.score,
                title: rec.title.trim().to_string(),
                artist,
                album,
                duration_s: rec.duration,
                release_id,
            });
        }
    }

    hits.sort_by(|a, b| b.score.total_cmp(&a.score));
    Ok(hits)
}

impl From<&AcoustIdHit> for TagCandidate {
    fn from(hit: &AcoustIdHit) -> Self {
        let cover_url = if !hit.release_id.is_empty() {
            format!("https://coverartarchive.org/release/{}/front-500", hit.release_id)
        } else {
            String::new()
        };
        TagCandidate {
            title: hit.title.clone(),
            artist: hit.artist.clone(),
            album: hit.album.clone(),
            album_artist: hit.artist.clone(),
            year: String::new(),
            track_number: String::new(),
            genre: String::new(),
            isrc: String::new(),
            cover_url,
            duration_s: hit.duration_s,
            source: "acoustid".to_string(),
            confidence: hit.score,
            name_mismatch: false,
        }
    }
}
