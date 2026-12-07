use crate::cover::{decode_cover_data_url, download_and_prepare_cover, normalize_cover_bytes};
use crate::models::{SaveOptions, TrackMetadata, TrackSaveRequest, TrackSaveResult};
use id3::frame::{Content, Picture, PictureType};
use id3::{Frame, Tag, TagLike, Version};
use std::fs;
use std::path::{Path, PathBuf};

const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    "COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³",
];

/// Sanitizes a single filename component safely for Windows/Unix without path traversal.
pub fn sanitize_filename_component(raw: &str) -> String {
    let replaced: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|c| c == '.' || c == ' ').to_string();
    if trimmed.is_empty() {
        return "audio".to_string();
    }
    let upper = trimmed.split('.').next().unwrap_or_default().trim_end().to_uppercase();
    if WINDOWS_RESERVED.contains(&upper.as_str()) {
        return format!("_{trimmed}");
    }
    let mut units = 0;
    trimmed.chars().take_while(|c| {
        units += c.len_utf16();
        units <= 160
    }).collect::<String>().trim_end_matches(['.', ' ']).to_string()
}

fn validate_file_name_stem(stem: &str) -> Result<(), &'static str> {
    let device_name = stem.split('.').next().unwrap_or_default().trim_end().to_uppercase();
    if stem.trim().is_empty()
        || stem.ends_with(['.', ' '])
        || stem.encode_utf16().count() > 250
        || stem.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || WINDOWS_RESERVED.contains(&device_name.as_str())
    {
        return Err("Ungültiger Dateiname. Prüfe Länge, Sonderzeichen und reservierte Namen.");
    }
    Ok(())
}

#[cfg(windows)]
fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileW(from: *const u16, to: *const u16) -> i32;
    }

    let from: Vec<u16> = from.as_os_str().encode_wide().chain([0]).collect();
    let to: Vec<u16> = to.as_os_str().encode_wide().chain([0]).collect();
    // MoveFileW keeps an existing destination intact even if it appeared after validation.
    if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::hard_link(from, to)?;
    if let Err(error) = fs::remove_file(from) {
        let _ = fs::remove_file(to);
        return Err(error);
    }
    Ok(())
}

/// Builds a clean `{Artist} - {Title}.mp3` filename from metadata.
pub fn format_music_filename(meta: &TrackMetadata, fallback_stem: &str) -> String {
    let artist = meta.artist.trim();
    let title = meta.title.trim();

    let raw_name = if !artist.is_empty() && !title.is_empty() {
        let prefix = format!("{} - ", artist.to_lowercase());
        if title.to_lowercase().starts_with(&prefix) {
            title.to_string()
        } else {
            format!("{artist} - {title}")
        }
    } else if !title.is_empty() {
        title.to_string()
    } else if !artist.is_empty() {
        format!("{artist} - {fallback_stem}")
    } else {
        fallback_stem.to_string()
    };

    let safe = sanitize_filename_component(&raw_name);
    format!("{safe}.mp3")
}

fn parse_track_numbers(raw: &str) -> (Option<u32>, Option<u32>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    if let Some((a, b)) = trimmed.split_once('/') {
        let num = a.trim().parse::<u32>().ok();
        let total = b.trim().parse::<u32>().ok();
        (num, total)
    } else {
        (trimmed.parse::<u32>().ok(), None)
    }
}

fn resolve_unique_target(dir: &Path, desired_name: &str, current_path: &Path) -> PathBuf {
    let candidate = dir.join(desired_name);
    if candidate.to_string_lossy().eq_ignore_ascii_case(&current_path.to_string_lossy()) || !candidate.exists() {
        return candidate;
    }
    let stem = desired_name.strip_suffix(".mp3").unwrap_or(desired_name);
    for idx in 2..=9999 {
        let next = dir.join(format!("{stem} ({idx}).mp3"));
        if next.to_string_lossy().eq_ignore_ascii_case(&current_path.to_string_lossy()) || !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}_{}.mp3", uuid::Uuid::new_v4()))
}

fn should_write_field(existing: Option<&str>, incoming: &str, overwrite: bool) -> bool {
    let inc = incoming.trim();
    if inc.is_empty() {
        return false;
    }
    if overwrite {
        return true;
    }
    existing.map(|s| s.trim().is_empty()).unwrap_or(true)
}

fn finish_save(old_path: &Path, final_path: &Path, tags_changed: bool) -> TrackSaveResult {
    let old_name = old_path.to_string_lossy().into_owned();
    if final_path != old_path {
        if let Err(e) = rename_without_replacing(old_path, final_path) {
            let prefix = if tags_changed { "Tags gespeichert, aber Umbenennung fehlgeschlagen" } else { "Umbenennung fehlgeschlagen" };
            return TrackSaveResult {
                old_path: old_name.clone(),
                new_path: old_name,
                success: false,
                error: Some(format!("{prefix}: {e}")),
            };
        }
    }
    TrackSaveResult {
        old_path: old_name,
        new_path: final_path.to_string_lossy().into_owned(),
        success: true,
        error: None,
    }
}

/// Applies ID3v2.3 tags, cover art, overwrite protection, and optional filename rename to one MP3 file.
pub async fn save_track(req: TrackSaveRequest, options: SaveOptions) -> TrackSaveResult {
    let old_path = PathBuf::from(&req.file_path);
    if !old_path.is_file()
        || !old_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("mp3"))
            .unwrap_or(false)
    {
        return TrackSaveResult {
            old_path: req.file_path,
            new_path: String::new(),
            success: false,
            error: Some("Datei existiert nicht oder ist keine MP3-Datei".to_string()),
        };
    }

    let manual_target = if let Some(stem) = req.file_name_stem.as_deref() {
        let target = validate_file_name_stem(stem).and_then(|()| {
            let target = old_path.with_file_name(format!("{stem}.mp3"));
            if target.exists() && !target.to_string_lossy().eq_ignore_ascii_case(&old_path.to_string_lossy()) {
                return Err("Eine Datei mit diesem Namen ist bereits vorhanden.");
            }
            Ok(target)
        });
        match target {
            Ok(target) => Some(target),
            Err(error) => return TrackSaveResult {
                old_path: req.file_path,
                new_path: String::new(),
                success: false,
                error: Some(error.into()),
            },
        }
    } else {
        None
    };

    if req.rename_only {
        if let Some(target) = manual_target {
            return finish_save(&old_path, &target, false);
        }
    }

    let (mut tag, version) = match Tag::read_from_path(&old_path) {
        Ok(t) => {
            let version = if t.version() == Version::Id3v24 { Version::Id3v24 } else { Version::Id3v23 };
            (t, version)
        }
        Err(e) if matches!(e.kind, id3::ErrorKind::NoTag) => (Tag::new(), Version::Id3v23),
        Err(e) => {
            return TrackSaveResult {
                old_path: req.file_path,
                new_path: String::new(),
                success: false,
                error: Some(format!("ID3-Lesefehler: {e}")),
            };
        }
    };

    let original_tag = tag.clone();
    let overwrite = options.overwrite_existing;

    if should_write_field(tag.title(), &req.metadata.title, overwrite) {
        tag.set_title(req.metadata.title.trim());
    }
    if should_write_field(tag.artist(), &req.metadata.artist, overwrite) {
        tag.set_artist(req.metadata.artist.trim());
    }
    if should_write_field(tag.album(), &req.metadata.album, overwrite) {
        tag.set_album(req.metadata.album.trim());
    }
    if should_write_field(tag.album_artist(), &req.metadata.album_artist, overwrite) {
        tag.set_album_artist(req.metadata.album_artist.trim());
    }
    if should_write_field(tag.genre(), &req.metadata.genre, overwrite) {
        tag.set_genre(req.metadata.genre.trim());
    }

    let existing_year = tag.year().map(|y| y.to_string());
    if should_write_field(existing_year.as_deref(), &req.metadata.year, overwrite) {
        if let Ok(year_num) = req.metadata.year.trim().chars().take(4).collect::<String>().parse::<i32>() {
            tag.set_year(year_num);
        }
    }

    let existing_track = tag.track().map(|t| t.to_string());
    if should_write_field(existing_track.as_deref(), &req.metadata.track_number, overwrite) {
        let (num, total) = parse_track_numbers(&req.metadata.track_number);
        if let Some(n) = num {
            tag.set_track(n);
        }
        if let Some(tot) = total {
            tag.set_total_tracks(tot);
        }
    }

    let existing_isrc = tag.get("TSRC").and_then(|f| f.content().text()).map(str::to_string);
    if should_write_field(existing_isrc.as_deref(), &req.metadata.isrc, overwrite) {
        tag.add_frame(Frame::with_content(
            "TSRC",
            Content::Text(req.metadata.isrc.trim().to_string()),
        ));
    }

    let has_existing_cover = tag.pictures().next().is_some();
    if req.remove_cover {
        tag.remove_all_pictures();
    } else if overwrite || !has_existing_cover {
        let loaded_cover = if let Some(ref b64) = req.custom_cover_base64 {
            Some(decode_cover_data_url(b64))
        } else if let Some(ref custom_path) = req.custom_cover_path {
            Some(
                fs::read(custom_path)
                    .map_err(|e| format!("Cover-Datei unlesbar: {e}"))
                    .and_then(|raw| normalize_cover_bytes(&raw)),
            )
        } else if !req.metadata.cover_url.trim().is_empty() {
            Some(download_and_prepare_cover(&req.metadata.cover_url).await)
        } else {
            None
        };

        if let Some(cover_res) = loaded_cover {
            match cover_res {
                Ok((img_data, mime)) => {
                    tag.remove_all_pictures();
                    tag.add_frame(Picture {
                        mime_type: mime,
                        picture_type: PictureType::CoverFront,
                        description: "Cover".to_string(),
                        data: img_data,
                    });
                }
                Err(err) => {
                    return TrackSaveResult {
                        old_path: req.file_path,
                        new_path: String::new(),
                        success: false,
                        error: Some(err),
                    };
                }
            }
        }
    }

    let tags_changed = tag != original_tag;
    if tags_changed {
        if let Err(e) = tag.write_to_path(&old_path, version) {
            return TrackSaveResult {
                old_path: req.file_path,
                new_path: String::new(),
                success: false,
                error: Some(format!("ID3-Speichern fehlgeschlagen: {e}")),
            };
        }
    }

    let final_path = manual_target.unwrap_or_else(|| {
        if options.rename_files {
            if let Some(parent) = old_path.parent() {
                let fallback_stem = old_path.file_stem().and_then(|s| s.to_str()).unwrap_or("audio");
                let saved = TrackMetadata {
                    artist: tag.artist().unwrap_or_default().into(),
                    title: tag.title().unwrap_or_default().into(),
                    ..Default::default()
                };
                let desired = format_music_filename(&saved, fallback_stem);
                return resolve_unique_target(parent, &desired, &old_path);
            }
        }
        old_path.clone()
    });
    finish_save(&old_path, &final_path, tags_changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_renames_valid_on_windows() {
        assert_eq!(sanitize_filename_component("AUX.mix"), "_AUX.mix");
        assert!(sanitize_filename_component(&"🎵".repeat(150)).encode_utf16().count() <= 160);
    }

    #[tokio::test]
    async fn manual_rename_keeps_audio_and_existing_files() {
        let dir = std::env::temp_dir().join(format!("omega_rename_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let original = dir.join("old.mp3");
        let target = dir.join("new.mp3");
        let audio = [0xFF, 0xFB, 0x90, 0x64];
        fs::write(&original, audio).unwrap();
        fs::write(&target, b"existing").unwrap();

        let mut req = TrackSaveRequest {
            file_path: original.to_string_lossy().into(),
            file_name_stem: Some("new".into()),
            rename_only: true,
            metadata: TrackMetadata::default(),
            custom_cover_path: None,
            custom_cover_base64: None,
            remove_cover: false,
        };
        let options = SaveOptions { overwrite_existing: false, rename_files: false };
        assert!(!save_track(req.clone(), options.clone()).await.success);
        assert!(rename_without_replacing(&original, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"existing");
        req.file_name_stem = Some("../outside".into());
        assert!(!save_track(req.clone(), options.clone()).await.success);
        req.file_name_stem = Some("new name".into());
        let res = save_track(req, options).await;
        assert!(res.success, "{:?}", res.error);
        assert!(!original.exists());
        assert_eq!(fs::read(res.new_path).unwrap(), audio);
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn respects_write_protection_and_handles_rename_collisions() {
        let dir = std::env::temp_dir().join(format!("omega_write_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();

        let p1 = dir.join("raw.mp3");
        fs::write(&p1, [0xFF, 0xFB, 0x90, 0x64]).unwrap();

        // Pre-seed artist so write-protection keeps it when overwrite_existing=false
        let mut initial = Tag::new();
        initial.set_artist("Original Artist");
        initial.write_to_path(&p1, Version::Id3v24).unwrap();

        let req = TrackSaveRequest {
            file_path: p1.to_string_lossy().to_string(),
            file_name_stem: None,
            rename_only: false,
            metadata: TrackMetadata {
                title: "Track One".into(),
                artist: "New Artist".into(),
                album: "Album X".into(),
                year: "2025".into(),
                ..Default::default()
            },
            custom_cover_path: None,
            custom_cover_base64: None,
            remove_cover: false,
        };

        // Pre-create collision file
        let collision = dir.join("Original Artist - Track One.mp3");
        fs::write(&collision, [0xFF, 0xFB]).unwrap();

        let res = save_track(
            req,
            SaveOptions {
                overwrite_existing: false,
                rename_files: true,
            },
        )
        .await;
        assert!(res.success);
        assert!(Path::new(&res.new_path).exists());

        let saved_tag = Tag::read_from_path(&res.new_path).unwrap();
        assert_eq!(saved_tag.artist(), Some("Original Artist"));
        assert_eq!(saved_tag.title(), Some("Track One"));
        assert_eq!(saved_tag.album(), Some("Album X"));
        assert_eq!(saved_tag.version(), Version::Id3v24);
        assert!(res.new_path.ends_with("Original Artist - Track One (2).mp3"));
        assert_eq!(fs::read(collision).unwrap(), [0xFF, 0xFB]);

        let _ = fs::remove_dir_all(&dir);
    }
}
