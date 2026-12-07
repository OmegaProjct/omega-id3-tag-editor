use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AttributeKey {
    Title,
    Artist,
    Album,
    AlbumArtist,
    Year,
    TrackNumber,
    Genre,
    Cover,
    Isrc,
}

impl AttributeKey {
    pub const ALL: [AttributeKey; 9] = [
        AttributeKey::Title,
        AttributeKey::Artist,
        AttributeKey::Album,
        AttributeKey::AlbumArtist,
        AttributeKey::Year,
        AttributeKey::TrackNumber,
        AttributeKey::Genre,
        AttributeKey::Cover,
        AttributeKey::Isrc,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleCondition {
    Required,
    Missing,
    Ignore,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BucketId {
    Complete,
    Partial,
    Minimal,
    Unassigned,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketRule {
    pub conditions: HashMap<AttributeKey, RuleCondition>,
    pub min_present: Option<usize>,
    pub max_present: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleMatrixConfig {
    pub preset_name: String,
    pub complete: BucketRule,
    pub partial: BucketRule,
    pub minimal: BucketRule,
    pub evaluation_order: Vec<BucketId>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMetadata {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub year: String,
    pub track_number: String,
    pub genre: String,
    pub isrc: String,
    pub cover_url: String,
    pub cover_data_url: Option<String>,
    pub cover_mime: Option<String>,
    pub cover_width: Option<u32>,
    pub cover_height: Option<u32>,
    pub cover_bytes: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedTrack {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub file_size: u64,
    pub duration_s: Option<f64>,
    pub tags: TrackMetadata,
    pub has_cover: bool,
    pub bucket: BucketId,
    pub present_count: usize,
    pub scan_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCandidate {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub year: String,
    pub track_number: String,
    pub genre: String,
    pub isrc: String,
    pub cover_url: String,
    pub duration_s: Option<f64>,
    pub source: String,
    pub confidence: f64,
    pub name_mismatch: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupOutcome {
    pub file_path: String,
    pub best: Option<TagCandidate>,
    pub candidates: Vec<TagCandidate>,
    pub used_audio_fingerprint: bool,
    pub fingerprint_matched: bool,
    pub fallback_to_text: bool,
    pub name_mismatch: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOptions {
    pub overwrite_existing: bool,
    pub rename_files: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSaveRequest {
    pub file_path: String,
    pub file_name_stem: Option<String>,
    #[serde(default)]
    pub rename_only: bool,
    pub metadata: TrackMetadata,
    pub custom_cover_path: Option<String>,
    pub custom_cover_base64: Option<String>,
    pub remove_cover: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSaveResult {
    pub old_path: String,
    pub new_path: String,
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub language: String,
    pub acoustid_api_key: String,
    pub vps_proxy_url: String,
    pub min_confidence: f64,
    pub providers: Vec<String>,
    pub audio_first: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            language: "de".to_string(),
            acoustid_api_key: String::new(),
            vps_proxy_url: "https://id3tag.omegaprojects.de".to_string(),
            min_confidence: 0.75,
            providers: vec![
                "deezer".to_string(),
                "itunes".to_string(),
                "musicbrainz".to_string(),
            ],
            audio_first: true,
        }
    }
}
