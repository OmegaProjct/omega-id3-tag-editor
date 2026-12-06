use crate::models::TagCandidate;
use crate::tag_cleaner::{clean_music_title, has_acronym_match, normalize_text, MusicHint};
use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

const VARIANT_WORDS: &[&str] = &[
    "remix",
    "live",
    "acoustic",
    "instrumental",
    "karaoke",
    "sped up",
    "slowed",
    "nightcore",
    "cover",
];

/// Python-difflib-compatible Ratcliff/Obershelp sequence similarity in [0.0, 1.0].
pub fn sequence_ratio(a: &str, b: &str) -> f64 {
    let ca: Vec<char> = a.chars().collect();
    let cb: Vec<char> = b.chars().collect();
    let total = ca.len() + cb.len();
    if total == 0 {
        return 1.0;
    }
    let matches = lcs_block_sum(&ca, &cb);
    (2.0 * matches as f64) / (total as f64)
}

fn lcs_block_sum(a: &[char], b: &[char]) -> usize {
    if a.is_empty() || b.is_empty() {
        return 0;
    }
    let mut best_len = 0usize;
    let mut best_i = 0usize;
    let mut best_j = 0usize;

    let mut dp = vec![0usize; b.len() + 1];
    for i in 0..a.len() {
        let mut prev = 0usize;
        for j in 0..b.len() {
            let saved = dp[j + 1];
            if a[i] == b[j] {
                dp[j + 1] = prev + 1;
                if dp[j + 1] > best_len {
                    best_len = dp[j + 1];
                    best_i = i + 1 - best_len;
                    best_j = j + 1 - best_len;
                }
            } else {
                dp[j + 1] = 0;
            }
            prev = saved;
        }
    }

    if best_len == 0 {
        return 0;
    }
    best_len
        + lcs_block_sum(&a[..best_i], &b[..best_j])
        + lcs_block_sum(&a[best_i + best_len..], &b[best_j + best_len..])
}

fn split_sub_artists(artist: &str) -> Vec<String> {
    static RE_ARTIST_SPLIT: OnceLock<Regex> = OnceLock::new();
    let re = RE_ARTIST_SPLIT.get_or_init(|| Regex::new(r"(?i)[,&/]|\b(?:feat\.?|ft\.?|vs\.?)\b").unwrap());
    re.split(artist)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn extract_variants(text: &str) -> HashSet<&'static str> {
    let low = text.to_lowercase();
    let mut found = HashSet::new();
    for &vw in VARIANT_WORDS {
        if let Ok(re) = Regex::new(&format!(r"\b{}\b", regex::escape(vw))) {
            if re.is_match(&low) {
                found.insert(vw);
            }
        }
    }
    found
}

/// Scores a candidate match against the local hint (0.0 to 1.0), matching Downloader Core rules.
pub fn score_candidate(hint: &MusicHint, candidate: &TagCandidate) -> f64 {
    let isrc_match = !hint.isrc.trim().is_empty()
        && !candidate.isrc.trim().is_empty()
        && hint.isrc.trim().eq_ignore_ascii_case(candidate.isrc.trim());

    let t1 = normalize_text(&clean_music_title(&hint.title));
    let t2 = normalize_text(&clean_music_title(&candidate.title));
    let mut title_sim = if !t1.is_empty() && !t2.is_empty() {
        sequence_ratio(&t1, &t2)
    } else {
        0.0
    };
    if has_acronym_match(&hint.title, &candidate.title) {
        title_sim = title_sim.max(0.90);
    }

    let a1 = normalize_text(&hint.artist);
    let a2 = normalize_text(&candidate.artist);
    let has_hint_artist = !a1.is_empty();

    let mut score = if has_hint_artist {
        let mut sim = if !a2.is_empty() { sequence_ratio(&a1, &a2) } else { 0.0 };
        let cand_subs = split_sub_artists(&candidate.artist);
        let hint_subs = split_sub_artists(&hint.artist);

        for sa in &cand_subs {
            sim = sim.max(sequence_ratio(&a1, &normalize_text(sa)));
        }
        for ha in &hint_subs {
            let nha = normalize_text(ha);
            for sa in &cand_subs {
                sim = sim.max(sequence_ratio(&nha, &normalize_text(sa)));
            }
        }
        0.60 * title_sim + 0.40 * sim
    } else {
        title_sim
    };

    let vars1 = extract_variants(&hint.title);
    let vars2 = extract_variants(&candidate.title);
    let has_disjoint_variants = (vars1.is_empty() != vars2.is_empty())
        || (!vars1.is_empty() && !vars2.is_empty() && vars1.is_disjoint(&vars2));
    if has_disjoint_variants {
        score -= 0.22;
    }

    if let (Some(h_dur), Some(c_dur)) = (hint.duration_s, candidate.duration_s) {
        if h_dur > 0.0 && c_dur > 0.0 {
            let diff = (h_dur - c_dur).abs();
            if diff <= 3.0 {
                score += 0.05;
            } else if diff <= 10.0 {
                // neutral
            } else if diff <= 20.0 {
                score -= 0.10;
            } else {
                score -= 0.30;
            }
        }
    }

    if !has_hint_artist {
        score = score.min(0.78);
    }
    if isrc_match {
        score = score.max(0.98);
    }

    score.clamp(0.0, 1.0)
}

/// Flags when an audio-fingerprint result strongly diverges from a meaningful filename/tag hint.
pub fn is_name_mismatch(hint: &MusicHint, candidate: &TagCandidate) -> bool {
    let t1 = normalize_text(&clean_music_title(&hint.title));
    let a1 = normalize_text(&hint.artist);
    // Generic filenames like "track 01" or empty hints are missing info, not a mismatch
    if t1.is_empty() || t1.starts_with("track ") || t1 == "audio" || t1 == "unknown" {
        return false;
    }
    let t2 = normalize_text(&clean_music_title(&candidate.title));
    let title_sim = sequence_ratio(&t1, &t2);
    if !a1.is_empty() {
        let a2 = normalize_text(&candidate.artist);
        let artist_sim = sequence_ratio(&a1, &a2);
        title_sim < 0.45 && artist_sim < 0.45
    } else {
        title_sim < 0.40
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(artist: &str, title: &str, dur: Option<f64>) -> TagCandidate {
        TagCandidate {
            title: title.into(),
            artist: artist.into(),
            album: String::new(),
            album_artist: String::new(),
            year: String::new(),
            track_number: String::new(),
            genre: String::new(),
            isrc: String::new(),
            cover_url: String::new(),
            duration_s: dur,
            source: "deezer".into(),
            confidence: 0.0,
            name_mismatch: false,
        }
    }

    #[test]
    fn protects_remix_against_original_and_rewards_duration() {
        let hint = MusicHint {
            artist: "Daft Punk".into(),
            title: "One More Time (Club Remix)".into(),
            duration_s: Some(320.0),
            ..Default::default()
        };
        let remix = cand("Daft Punk", "One More Time (Club Remix)", Some(321.0));
        let original = cand("Daft Punk", "One More Time", Some(320.0));
        assert!(score_candidate(&hint, &remix) > score_candidate(&hint, &original));
        assert!(score_candidate(&hint, &remix) >= 0.90);
        assert!(score_candidate(&hint, &original) < 0.78);
    }

    #[test]
    fn detects_mislabeled_filename_against_fingerprint_match() {
        let hint = MusicHint {
            artist: "Wrong Artist".into(),
            title: "Completely Different Song".into(),
            ..Default::default()
        };
        let matched = cand("Daft Punk", "Around the World", Some(429.0));
        assert!(is_name_mismatch(&hint, &matched));
    }
}
