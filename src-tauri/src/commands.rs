use crate::cover::{download_and_prepare_cover, to_data_url};
use crate::fingerprint::compute_mp3_fingerprint;
use crate::models::{
    AppSettings, LookupOutcome, RuleMatrixConfig, SaveOptions, ScannedTrack, TagCandidate, TrackSaveRequest,
    TrackSaveResult,
};
use crate::providers::{resolve_track_metadata, search_all_providers};
use crate::rules::{classify_track, count_present_attributes, load_rule_presets, save_rule_presets};
use crate::scanner::{read_embedded_cover_data_url, scan_paths, scan_single_mp3};
use crate::settings::{load_settings, save_settings};
use crate::tag_cleaner::build_music_hint_from_track;
use crate::updater::{check_for_updates, download_and_launch_update, UpdateCheckResult};
use crate::writer::save_track;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

const MAX_PREVIEW_AUDIO_BYTES: u64 = 120 * 1024 * 1024; // 120 MB safety guard

pub struct LookupCancelState {
    pub cancelled: Arc<AtomicBool>,
}

impl Default for LookupCancelState {
    fn default() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProgressEvent {
    pub completed: usize,
    pub total: usize,
    pub file_path: String,
    pub phase: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupTrackInput {
    pub file_path: String,
    pub file_name: String,
    pub duration_s: Option<f64>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub isrc: String,
}

fn app_data_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| format!("App-Datenverzeichnis nicht verfügbar: {e}"))
}

#[tauri::command]
pub async fn scan_folders(
    inputs: Vec<String>,
    recursive: bool,
    rules: RuleMatrixConfig,
) -> Result<Vec<ScannedTrack>, String> {
    tokio::task::spawn_blocking(move || scan_paths(&inputs, recursive, &rules))
        .await
        .map_err(|e| format!("Scan-Task fehlgeschlagen: {e}"))
}

#[tauri::command]
pub fn reclassify_tracks(mut tracks: Vec<ScannedTrack>, rules: RuleMatrixConfig) -> Vec<ScannedTrack> {
    for track in &mut tracks {
        track.bucket = classify_track(&rules, &track.tags, track.has_cover);
        track.present_count = count_present_attributes(&track.tags, track.has_cover);
    }
    tracks
}

#[tauri::command]
pub fn get_rule_presets(app: AppHandle) -> Result<Vec<RuleMatrixConfig>, String> {
    let dir = app_data_path(&app)?;
    Ok(load_rule_presets(&dir))
}

#[tauri::command]
pub fn save_rule_presets_cmd(app: AppHandle, presets: Vec<RuleMatrixConfig>) -> Result<(), String> {
    let dir = app_data_path(&app)?;
    save_rule_presets(&dir, &presets)
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Result<AppSettings, String> {
    let dir = app_data_path(&app)?;
    Ok(load_settings(&dir))
}

#[tauri::command]
pub fn save_settings_cmd(app: AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let dir = app_data_path(&app)?;
    save_settings(&dir, settings)
}

#[tauri::command]
pub fn cancel_batch_lookup(state: State<'_, LookupCancelState>) {
    state.cancelled.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn lookup_batch_metadata(
    app: AppHandle,
    cancel_state: State<'_, LookupCancelState>,
    tracks: Vec<LookupTrackInput>,
    settings: AppSettings,
) -> Result<Vec<LookupOutcome>, String> {
    cancel_state.cancelled.store(false, Ordering::SeqCst);
    let cancel_flag = cancel_state.cancelled.clone();
    let total = tracks.len();
    let mut outcomes = Vec::with_capacity(total);

    for (idx, item) in tracks.into_iter().enumerate() {
        if cancel_flag.load(Ordering::SeqCst) {
            break;
        }

        let path = PathBuf::from(&item.file_path);
        let hint = build_music_hint_from_track(
            &item.title,
            &item.artist,
            &item.album,
            &item.isrc,
            &item.file_name,
            item.duration_s,
        );

        let fp_res = if settings.audio_first {
            let _ = app.emit(
                "lookup-progress",
                BatchProgressEvent {
                    completed: idx,
                    total,
                    file_path: item.file_path.clone(),
                    phase: "fingerprint".to_string(),
                },
            );
            let p_clone = path.clone();
            let dur = item.duration_s;
            let res = tokio::task::spawn_blocking(move || compute_mp3_fingerprint(&p_clone, dur))
                .await
                .unwrap_or_else(|e| Err(format!("Fingerprint-Task fehlgeschlagen: {e}")));
            Some(res)
        } else {
            None
        };

        if cancel_flag.load(Ordering::SeqCst) {
            break;
        }

        let _ = app.emit(
            "lookup-progress",
            BatchProgressEvent {
                completed: idx,
                total,
                file_path: item.file_path.clone(),
                phase: "lookup".to_string(),
            },
        );

        let outcome = resolve_track_metadata(item.file_path.clone(), &hint, fp_res, &settings).await;
        let _ = app.emit("track-lookup-result", &outcome);
        outcomes.push(outcome);

        let _ = app.emit(
            "lookup-progress",
            BatchProgressEvent {
                completed: idx + 1,
                total,
                file_path: item.file_path,
                phase: "done".to_string(),
            },
        );
    }

    Ok(outcomes)
}

#[tauri::command]
pub async fn search_online_candidates(artist: String, title: String) -> Result<Vec<TagCandidate>, String> {
    let hint = build_music_hint_from_track(&title, &artist, "", "", "", None);
    Ok(search_all_providers(&hint, 6).await)
}

#[tauri::command]
pub async fn load_cover_preview(file_path: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || read_embedded_cover_data_url(Path::new(&file_path)))
        .await
        .map_err(|e| format!("Cover-Task fehlgeschlagen: {e}"))?
}

#[tauri::command]
pub async fn load_remote_cover_preview(cover_url: String) -> Result<String, String> {
    let (bytes, mime) = download_and_prepare_cover(&cover_url).await?;
    Ok(to_data_url(&bytes, &mime))
}

#[tauri::command]
pub async fn apply_track_changes(
    app: AppHandle,
    requests: Vec<TrackSaveRequest>,
    options: SaveOptions,
    rules: RuleMatrixConfig,
) -> Result<(Vec<TrackSaveResult>, Vec<ScannedTrack>), String> {
    let total = requests.len();
    let mut results = Vec::with_capacity(total);
    let mut refreshed = Vec::new();

    for (idx, req) in requests.into_iter().enumerate() {
        let fp = req.file_path.clone();
        let _ = app.emit(
            "save-progress",
            BatchProgressEvent {
                completed: idx,
                total,
                file_path: fp.clone(),
                phase: "saving".to_string(),
            },
        );
        let res = save_track(req, options.clone()).await;
        if res.success {
            let p = PathBuf::from(&res.new_path);
            let rules_clone = rules.clone();
            let scanned = tokio::task::spawn_blocking(move || scan_single_mp3(&p, &rules_clone))
                .await
                .map_err(|e| format!("Rescan fehlgeschlagen: {e}"))?;
            refreshed.push(scanned);
        }
        results.push(res);
        let _ = app.emit(
            "save-progress",
            BatchProgressEvent {
                completed: idx + 1,
                total,
                file_path: fp,
                phase: "done".to_string(),
            },
        );
    }

    Ok((results, refreshed))
}

#[tauri::command]
pub fn get_default_dropbox_dir() -> Option<String> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let dropbox = PathBuf::from(home).join("Dropbox");
    if dropbox.is_dir() {
        Some(dropbox.to_string_lossy().to_string())
    } else {
        None
    }
}

#[tauri::command]
pub async fn check_for_updates_cmd() -> Result<UpdateCheckResult, String> {
    check_for_updates().await
}

#[tauri::command]
pub async fn install_update_cmd(
    app: AppHandle,
    expected_version: String,
) -> Result<(), String> {
    download_and_launch_update(&app, &expected_version).await
}

#[tauri::command]
pub fn exit_app_cmd(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn read_audio_for_preview(file_path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(&file_path);
    if !path.is_file()
        || !path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("mp3"))
            .unwrap_or(false)
    {
        return Err("Ungültige MP3-Datei".to_string());
    }

    let meta = fs::metadata(&path).map_err(|e| format!("Dateifehler: {e}"))?;
    if meta.len() > MAX_PREVIEW_AUDIO_BYTES {
        return Err("Audiodatei ist größer als 120 MB und wird zum Schutz des Arbeitsspeichers nicht gepuffert".to_string());
    }

    let bytes = tokio::task::spawn_blocking(move || fs::read(&path).map_err(|e| format!("Lesefehler: {e}")))
        .await
        .map_err(|e| format!("Audio-Lesetask fehlgeschlagen: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}
