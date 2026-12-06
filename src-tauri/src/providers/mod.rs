pub mod acoustid;
pub mod deezer;
pub mod itunes;
pub mod musicbrainz;

use crate::models::{AppSettings, LookupOutcome, TagCandidate};
use crate::scorer::{is_name_mismatch, score_candidate};
use crate::tag_cleaner::MusicHint;

/// Queries configured text metadata providers and returns scored candidates sorted by confidence.
pub async fn resolve_text_candidates(
    hint: &MusicHint,
    providers: &[String],
    min_confidence: f64,
    timeout_s: u64,
) -> (Option<TagCandidate>, Vec<TagCandidate>) {
    if hint.title.trim().is_empty() && hint.artist.trim().is_empty() {
        return (None, Vec::new());
    }

    let mut all_candidates = Vec::new();
    let mut best_early: Option<TagCandidate> = None;

    for provider in providers {
        let mut raw = match provider.as_str() {
            "deezer" => deezer::lookup(hint, timeout_s).await,
            "itunes" => itunes::lookup(hint, timeout_s).await,
            "musicbrainz" => musicbrainz::lookup(hint, timeout_s).await,
            _ => Vec::new(),
        };

        for cand in &mut raw {
            cand.confidence = score_candidate(hint, cand);
        }
        raw.sort_by(|a, b| b.confidence.total_cmp(&a.confidence));

        if best_early.is_none() {
            if let Some(top) = raw.first() {
                if top.confidence >= min_confidence {
                    best_early = Some(top.clone());
                }
            }
        }

        all_candidates.extend(raw);
        if best_early.is_some() {
            break;
        }
    }

    all_candidates.sort_by(|a, b| b.confidence.total_cmp(&a.confidence));
    let best = best_early.or_else(|| {
        all_candidates
            .first()
            .filter(|c| c.confidence >= min_confidence)
            .cloned()
    });
    (best, all_candidates)
}

/// Runs manual free-text search across all three keyless providers for the single-track inspector.
pub async fn search_all_providers(hint: &MusicHint, timeout_s: u64) -> Vec<TagCandidate> {
    let (dz, it, mb) = tokio::join!(
        deezer::lookup(hint, timeout_s),
        itunes::lookup(hint, timeout_s),
        musicbrainz::lookup(hint, timeout_s),
    );
    let mut combined = Vec::new();
    for mut cand in dz.into_iter().chain(it).chain(mb) {
        cand.confidence = score_candidate(hint, &cand);
        combined.push(cand);
    }
    combined.sort_by(|a, b| b.confidence.total_cmp(&a.confidence));
    combined.truncate(15);
    combined
}

/// Audio-first lookup pipeline:
/// 1) Fingerprint + AcoustID lookup (if fingerprint available and audio_first=true)
/// 2) Enrich fingerprint hit via Deezer/iTunes/MusicBrainz for cover, genre, year, ISRC
/// 3) Flag name mismatch when fingerprint diverges from local filename/tags
/// 4) Automatic fallback to text/filename lookup if AcoustID finds nothing or fails
pub async fn resolve_track_metadata(
    file_path: String,
    local_hint: &MusicHint,
    fingerprint_result: Option<Result<(u64, String), String>>,
    settings: &AppSettings,
) -> LookupOutcome {
    let mut used_audio_fingerprint = false;
    let mut audio_error: Option<String> = None;

    if settings.audio_first {
        if let Some(fp_res) = fingerprint_result {
            used_audio_fingerprint = true;
            match fp_res {
                Ok((dur_s, fp)) => {
                    match acoustid::lookup_fingerprint(
                        dur_s,
                        &fp,
                        &settings.acoustid_api_key,
                        &settings.vps_proxy_url,
                    )
                    .await
                    {
                        Ok(hits) if !hits.is_empty() => {
                            let top = &hits[0];
                            let enriched_hint = MusicHint {
                                artist: top.artist.clone(),
                                title: top.title.clone(),
                                album: top.album.clone(),
                                duration_s: top.duration_s.or(local_hint.duration_s),
                                isrc: String::new(),
                            };
                            let (mut best, mut candidates) = resolve_text_candidates(
                                &enriched_hint,
                                &settings.providers,
                                0.65,
                                5,
                            )
                            .await;

                            let acoustid_cand = TagCandidate::from(top);
                            if best.is_none() {
                                best = Some(acoustid_cand.clone());
                            }
                            if let Some(ref mut b) = best {
                                if b.cover_url.is_empty() && !acoustid_cand.cover_url.is_empty() {
                                    b.cover_url = acoustid_cand.cover_url.clone();
                                }
                                b.confidence = b.confidence.max(top.score);
                                b.name_mismatch = is_name_mismatch(local_hint, b);
                            }
                            candidates.push(acoustid_cand);
                            let mismatch = best.as_ref().map(|b| b.name_mismatch).unwrap_or(false);

                            return LookupOutcome {
                                file_path,
                                best,
                                candidates,
                                used_audio_fingerprint,
                                fingerprint_matched: true,
                                fallback_to_text: false,
                                name_mismatch: mismatch,
                                error: None,
                            };
                        }
                        Ok(_) => {}
                        Err(err) => {
                            audio_error = Some(err);
                        }
                    }
                }
                Err(err) => {
                    audio_error = Some(err);
                }
            }
        }
    }

    // Fallback to text/filename search
    let (best, candidates) = resolve_text_candidates(
        local_hint,
        &settings.providers,
        settings.min_confidence,
        5,
    )
    .await;

    let is_empty = candidates.is_empty();
    LookupOutcome {
        file_path,
        best,
        candidates,
        used_audio_fingerprint,
        fingerprint_matched: false,
        fallback_to_text: used_audio_fingerprint,
        name_mismatch: false,
        error: if is_empty { audio_error } else { None },
    }
}
