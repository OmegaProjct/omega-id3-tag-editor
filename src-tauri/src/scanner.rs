use crate::models::{RuleMatrixConfig, ScannedTrack, TrackMetadata};
use crate::rules::{classify_track, count_present_attributes};
use base64::Engine;
use id3::TagLike;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;
use walkdir::WalkDir;

fn is_mp3(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("mp3"))
            .unwrap_or(false)
}

fn collect_mp3_paths(inputs: &[String], recursive: bool) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for raw in inputs {
        let path = PathBuf::from(raw);
        if !path.exists() {
            continue;
        }
        if path.is_file() {
            if is_mp3(&path) {
                let key = path.to_string_lossy().to_lowercase();
                if seen.insert(key) {
                    results.push(path);
                }
            }
            continue;
        }

        let walker = if recursive {
            WalkDir::new(&path)
        } else {
            WalkDir::new(&path).max_depth(1)
        };

        for entry in walker.into_iter().filter_map(Result::ok) {
            let p = entry.path();
            if is_mp3(p) {
                let key = p.to_string_lossy().to_lowercase();
                if seen.insert(key) {
                    results.push(p.to_path_buf());
                }
            }
        }
    }

    results.sort_by(|a, b| a.to_string_lossy().to_lowercase().cmp(&b.to_string_lossy().to_lowercase()));
    results
}

fn extract_year(tag: &id3::Tag) -> String {
    if let Some(y) = tag.year() {
        return y.to_string();
    }
    if let Some(dr) = tag.date_recorded() {
        return dr.year.to_string();
    }
    if let Some(frame) = tag.get("TDRC").or_else(|| tag.get("TYER")) {
        if let Some(txt) = frame.content().text() {
            let trimmed: String = txt.chars().take(4).collect();
            if trimmed.len() == 4 && trimmed.chars().all(|c| c.is_ascii_digit()) {
                return trimmed;
            }
        }
    }
    String::new()
}

fn pick_front_picture(tag: &id3::Tag) -> Option<&id3::frame::Picture> {
    tag.pictures()
        .find(|p| p.picture_type == id3::frame::PictureType::CoverFront)
        .or_else(|| tag.pictures().next())
}

fn extract_isrc(tag: &id3::Tag) -> String {
    if let Some(frame) = tag.get("TSRC") {
        if let Some(txt) = frame.content().text() {
            return txt.trim().to_string();
        }
    }
    String::new()
}

/// Scans a single MP3 file's ID3 metadata and audio duration without buffering the whole file.
pub fn scan_single_mp3(path: &Path, rules: &RuleMatrixConfig) -> ScannedTrack {
    let file_path = path.to_string_lossy().to_string();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let file_size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);

    let duration_s = mp3_duration::from_path(path)
        .ok()
        .map(|d| d.as_secs_f64())
        .filter(|&d| d > 0.0);

    let mut meta = TrackMetadata::default();
    let mut has_cover = false;
    let mut scan_error = None;

    match id3::Tag::read_from_path(path) {
        Ok(tag) => {
            meta.title = tag.title().unwrap_or_default().trim().to_string();
            meta.artist = tag.artist().unwrap_or_default().trim().to_string();
            meta.album = tag.album().unwrap_or_default().trim().to_string();
            meta.album_artist = tag.album_artist().unwrap_or_default().trim().to_string();
            meta.year = extract_year(&tag);
            meta.track_number = tag
                .track()
                .map(|t| match tag.total_tracks() {
                    Some(total) if total > 0 => format!("{t}/{total}"),
                    _ => t.to_string(),
                })
                .unwrap_or_default();
            meta.genre = tag.genre().unwrap_or_default().trim().to_string();
            meta.isrc = extract_isrc(&tag);

            if let Some(pic) = pick_front_picture(&tag) {
                if !pic.data.is_empty() {
                    has_cover = true;
                    meta.cover_mime = Some(pic.mime_type.clone());
                    meta.cover_bytes = Some(pic.data.len());
                    if let Some((w, h)) = image::ImageReader::new(std::io::Cursor::new(&pic.data))
                        .with_guessed_format()
                        .ok()
                        .and_then(|reader| reader.into_dimensions().ok()) {
                        meta.cover_width = Some(w);
                        meta.cover_height = Some(h);
                    }
                }
            }
        }
        Err(err) => {
            if !matches!(err.kind, id3::ErrorKind::NoTag) {
                scan_error = Some(err.to_string());
            }
        }
    }

    let bucket = classify_track(rules, &meta, has_cover);
    let present_count = count_present_attributes(&meta, has_cover);

    ScannedTrack {
        id: Uuid::new_v4().to_string(),
        file_path,
        file_name,
        file_size,
        duration_s,
        tags: meta,
        has_cover,
        bucket,
        present_count,
        scan_error,
    }
}

/// Scans all MP3 files across the provided folders/files.
pub fn scan_paths(inputs: &[String], recursive: bool, rules: &RuleMatrixConfig) -> Vec<ScannedTrack> {
    let files = collect_mp3_paths(inputs, recursive);
    files.iter().map(|p| scan_single_mp3(p, rules)).collect()
}

/// Loads embedded front-cover bytes as a base64 data URL on demand for UI preview.
pub fn read_embedded_cover_data_url(path: &Path) -> Result<Option<String>, String> {
    let tag = match id3::Tag::read_from_path(path) {
        Ok(t) => t,
        Err(e) if matches!(e.kind, id3::ErrorKind::NoTag) => return Ok(None),
        Err(e) => return Err(format!("ID3-Lesefehler: {e}")),
    };
    if let Some(pic) = pick_front_picture(&tag) {
        if pic.data.is_empty() {
            return Ok(None);
        }
        let mime = if pic.mime_type.starts_with("image/") {
            pic.mime_type.as_str()
        } else {
            "image/jpeg"
        };
        let b64 = base64::engine::general_purpose::STANDARD.encode(&pic.data);
        return Ok(Some(format!("data:{mime};base64,{b64}")));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::BucketId;
    use id3::Version;

    #[test]
    fn scans_tagged_and_untagged_mp3_safely() {
        let dir = std::env::temp_dir().join(format!("omega_scan_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();

        // Write valid minimal ID3 tag to one file and empty bytes to another
        let tagged_path = dir.join("Artist - Track.mp3");
        fs::write(&tagged_path, [0xFF, 0xFB, 0x90, 0x64, 0x00, 0x00]).unwrap();
        let mut tag = id3::Tag::new();
        tag.set_title("Track");
        tag.set_artist("Artist");
        tag.set_album("Album");
        tag.set_year(2024);
        tag.add_frame(id3::frame::Picture {
            mime_type: "image/png".to_string(),
            picture_type: id3::frame::PictureType::CoverFront,
            description: "Cover".to_string(),
            data: vec![137, 80, 78, 71, 13, 10, 26, 10],
        });
        tag.write_to_path(&tagged_path, Version::Id3v23).unwrap();

        let empty_path = dir.join("untagged.mp3");
        fs::write(&empty_path, [0xFF, 0xFB, 0x90, 0x64]).unwrap();

        let results = scan_paths(&[dir.to_string_lossy().to_string()], false, &RuleMatrixConfig::default());
        assert_eq!(results.len(), 2);

        let t1 = results.iter().find(|r| r.file_name == "Artist - Track.mp3").unwrap();
        assert_eq!(t1.bucket, BucketId::Complete);
        assert_eq!(t1.tags.title, "Track");
        assert!(t1.has_cover);

        let t2 = results.iter().find(|r| r.file_name == "untagged.mp3").unwrap();
        assert_eq!(t2.bucket, BucketId::Minimal);
        assert!(t2.scan_error.is_none());

        let _ = fs::remove_dir_all(&dir);
    }
}
