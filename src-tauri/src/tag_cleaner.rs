use regex::Regex;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, Default)]
pub struct MusicHint {
    pub artist: String,
    pub title: String,
    pub album: String,
    pub duration_s: Option<f64>,
    pub isrc: String,
}

const PROTECTED_VARIANTS: &[&str] = &[
    "remix",
    "live",
    "acoustic",
    "radio edit",
    "hard techno",
    "techno mix",
    "mix",
    "edit",
    "version",
    "sped up",
    "slowed",
    "nightcore",
    "cover",
    "karaoke",
    "instrumental",
    "bootleg",
    "dub",
    "orchestral",
    "unplugged",
    "rework",
    "re-recorded",
    "vip",
];

const UNWANTED_BRACKET_PATTERNS: &[&str] = &[
    r"official\s+(?:music\s+)?video(?:\s+(?:hd|4k|hq))?",
    r"official\s+audio",
    r"official\s+lyric(?:s)?(?:\s+video)?",
    r"lyric(?:s)?(?:\s+video)?",
    r"lyrics?",
    r"visualizer(?:\s+video)?",
    r"official\s+visualizer",
    r"music\s+video(?:\s+(?:hd|4k|hq))?",
    r"video\s+clip",
    r"clip\s+officiel",
    r"video\s+oficial",
    r"official\s+video\s+clip",
    r"audio(?:\s+(?:hd|hq))?",
    r"hd",
    r"4k",
    r"8k",
    r"hq",
    r"explicit",
    r"clean",
    r"official",
    r"full\s+video",
    r"premiere",
];

const COMMON_STOPWORDS: &[&str] = &[
    "the", "and", "for", "with", "from", "you", "your", "this", "that", "feat", "live", "edit", "mix",
    "remix", "audio", "video", "official", "lyric", "lyrics", "cover", "version", "part", "out", "now",
];

fn is_emoji_or_symbol(ch: char) -> bool {
    let code = ch as u32;
    if ch.is_alphanumeric() {
        return false;
    }
    (0x1F300..=0x1F9FF).contains(&code)
        || (0x1FA00..=0x1FAFF).contains(&code)
        || (0x2600..=0x27BF).contains(&code)
        || (0x2300..=0x23FF).contains(&code)
        || (0x2B50..=0x2B55).contains(&code)
        || (0xFE00..=0xFE0F).contains(&code)
        || (0x1F000..=0x1F02F).contains(&code)
}

fn is_edge_junk(ch: char) -> bool {
    is_emoji_or_symbol(ch) || matches!(ch, ' ' | '\t' | '\r' | '\n' | '-' | '_' | '|' | '•' | '·' | '~' | '#')
}

/// Cleans YouTube/social video suffixes while preserving music variants (Remix, Live, Acoustic, etc.).
pub fn clean_music_title(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    static RE_WS: OnceLock<Regex> = OnceLock::new();
    static RE_PIPE: OnceLock<Regex> = OnceLock::new();
    static RE_BRACKET: OnceLock<Regex> = OnceLock::new();
    static RE_PROD: OnceLock<Regex> = OnceLock::new();
    static RE_FEAT: OnceLock<Regex> = OnceLock::new();
    static RE_END_PIPE: OnceLock<Regex> = OnceLock::new();

    let re_ws = RE_WS.get_or_init(|| Regex::new(r"[\r\n\t\s]+").unwrap());
    let re_pipe = RE_PIPE.get_or_init(|| {
        Regex::new(
            r"(?i)\s*\|\s*(?:official\s+(?:music\s+)?video|official\s+audio|official\s+lyric(?:s)?\s+video|lyric(?:s)?\s+video|lyrics?|visualizer|official\s+visualizer|music\s+video|video\s+clip|audio|hd|4k|8k|hq|explicit|clean)\s*$",
        )
        .unwrap()
    });
    let re_bracket = RE_BRACKET.get_or_init(|| Regex::new(r"[\(\[]([^\(\)\[\]]+)[\)\]]").unwrap());
    let re_prod = RE_PROD.get_or_init(|| Regex::new(r"(?i)^(?:prod(?:\.|uction)?\s+by|produced\s+by)\b").unwrap());
    let re_feat = RE_FEAT.get_or_init(|| Regex::new(r"(?i)\s*\b(?:featuring|feat|ft)\b(?:\.)?\s*").unwrap());
    let re_end_pipe = RE_END_PIPE.get_or_init(|| Regex::new(r"\s*\|\s*$").unwrap());

    let mut text = re_ws.replace_all(trimmed, " ").to_string();

    loop {
        let next = re_pipe.replace(&text, "").trim().to_string();
        if next == text {
            break;
        }
        text = next;
    }

    for _ in 0..5 {
        let next = re_bracket
            .replace_all(&text, |caps: &regex::Captures| {
                let full = caps.get(0).map(|m| m.as_str()).unwrap_or("");
                let content = caps.get(1).map(|m| m.as_str()).unwrap_or("").trim();
                let lower = content.to_lowercase();

                for pv in PROTECTED_VARIANTS {
                    if let Ok(re_pv) = Regex::new(&format!(r"\b{}\b", regex::escape(pv))) {
                        if re_pv.is_match(&lower) {
                            return full.to_string();
                        }
                    }
                }
                if re_prod.is_match(&lower) {
                    return String::new();
                }
                for pat in UNWANTED_BRACKET_PATTERNS {
                    if let Ok(re_u) = Regex::new(&format!(r"(?i)^(?:{pat})$")) {
                        if re_u.is_match(&lower) {
                            return String::new();
                        }
                    }
                }
                full.to_string()
            })
            .to_string();
        let normalized = re_ws.replace_all(&next, " ").trim().to_string();
        if normalized == text {
            break;
        }
        text = normalized;
    }

    text = re_end_pipe.replace(&text, "").trim().to_string();
    text = re_feat.replace_all(&text, " feat. ").to_string();

    let chars: Vec<char> = text.chars().collect();
    let mut start = 0;
    while start < chars.len() && is_edge_junk(chars[start]) {
        start += 1;
    }
    let mut end = chars.len();
    while end > start && is_edge_junk(chars[end - 1]) {
        end -= 1;
    }

    let sliced: String = chars[start..end].iter().collect();
    re_ws.replace_all(&sliced, " ").trim().to_string()
}

/// Normalizes text for fuzzy matching (NFKD, accents stripped, lowercase alnum).
pub fn normalize_text(text: &str) -> String {
    if text.trim().is_empty() {
        return String::new();
    }
    let without_accents: String = text
        .nfkd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .collect();
    let lower = without_accents.to_lowercase();
    let cleaned: String = lower
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Extracts search hints from existing ID3 tags or filename (`Artist - Title`, stripping VEVO / - Topic).
pub fn build_music_hint_from_track(
    existing_title: &str,
    existing_artist: &str,
    existing_album: &str,
    existing_isrc: &str,
    file_name: &str,
    duration_s: Option<f64>,
) -> MusicHint {
    static RE_SPLIT: OnceLock<Regex> = OnceLock::new();
    static RE_TOPIC: OnceLock<Regex> = OnceLock::new();
    static RE_VEVO: OnceLock<Regex> = OnceLock::new();
    static RE_TRACK_NUM_PREFIX: OnceLock<Regex> = OnceLock::new();

    let re_split = RE_SPLIT.get_or_init(|| Regex::new(r"\s+[-–—]\s+").unwrap());
    let re_topic = RE_TOPIC.get_or_init(|| Regex::new(r"(?i)\s*-\s*topic$").unwrap());
    let re_vevo = RE_VEVO.get_or_init(|| Regex::new(r"VEVO$").unwrap());
    let re_track_prefix = RE_TRACK_NUM_PREFIX.get_or_init(|| Regex::new(r"^\d{1,3}[\.\s_-]+").unwrap());

    let stem = file_name
        .strip_suffix(".mp3")
        .or_else(|| file_name.strip_suffix(".MP3"))
        .unwrap_or(file_name)
        .trim();

    let mut title = clean_music_title(existing_title);
    let mut artist = existing_artist.trim().to_string();

    if title.is_empty() || artist.is_empty() {
        let clean_stem = re_track_prefix.replace(stem, "").to_string();
        let parts: Vec<&str> = re_split.splitn(&clean_stem, 2).collect();
        if parts.len() == 2 && !parts[0].trim().is_empty() && !parts[1].trim().is_empty() {
            if artist.is_empty() {
                artist = parts[0].trim().to_string();
            }
            if title.is_empty() {
                title = clean_music_title(parts[1].trim());
            }
        } else if title.is_empty() {
            title = clean_music_title(&clean_stem);
        }
    }

    artist = re_topic.replace(&artist, "").trim().to_string();
    if artist.ends_with("VEVO") && artist.len() > 4 {
        artist = re_vevo.replace(&artist, "").trim().to_string();
    }

    MusicHint {
        artist,
        title,
        album: existing_album.trim().to_string(),
        duration_s,
        isrc: existing_isrc.trim().to_string(),
    }
}

/// Checks if a word in one title represents an acronym of consecutive words in the other.
pub fn has_acronym_match(a: &str, b: &str) -> bool {
    check_acronym_one_way(a, b) || check_acronym_one_way(b, a)
}

fn check_acronym_one_way(short_source: &str, long_source: &str) -> bool {
    static RE_WORD_DOT: OnceLock<Regex> = OnceLock::new();
    static RE_WORD: OnceLock<Regex> = OnceLock::new();
    let re_word_dot = RE_WORD_DOT.get_or_init(|| Regex::new(r"[A-Za-z0-9\.]+").unwrap());
    let re_word = RE_WORD.get_or_init(|| Regex::new(r"[a-zA-Z0-9]+").unwrap());

    let simplified = long_source.replace(['\'', '’'], "");
    let long_words: Vec<String> = re_word
        .find_iter(&simplified)
        .map(|m| m.as_str().to_lowercase())
        .collect();
    if long_words.is_empty() {
        return false;
    }

    for m in re_word_dot.find_iter(short_source) {
        let raw_w = m.as_str();
        let clean = raw_w.replace('.', "").to_lowercase();
        if clean.len() < 3 || clean.chars().all(|c| c.is_ascii_digit()) || COMMON_STOPWORDS.contains(&clean.as_str()) {
            continue;
        }
        let is_upper = raw_w.chars().any(|c| c.is_alphabetic()) && raw_w == raw_w.to_uppercase();
        if is_upper || raw_w.contains('.') || clean.len() >= 4 {
            if long_words.len() >= clean.len() {
                for i in 0..=(long_words.len() - clean.len()) {
                    let initials: String = long_words[i..i + clean.len()]
                        .iter()
                        .filter_map(|w| w.chars().next())
                        .collect();
                    if initials == clean {
                        return true;
                    }
                }
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_video_junk_but_preserves_remix_and_live() {
        assert_eq!(clean_music_title("Song Name (Official Video) [4K]"), "Song Name");
        assert_eq!(
            clean_music_title("Song Name (Club Remix) [Official Audio]"),
            "Song Name (Club Remix)"
        );
        assert_eq!(
            clean_music_title("Artist Track (Live) | Lyrics"),
            "Artist Track (Live)"
        );
        assert_eq!(
            clean_music_title("🔥 Track feat. Guest (prod. by Beatmaker) 🔥"),
            "Track feat. Guest"
        );
    }

    #[test]
    fn extracts_hint_from_filename_and_strips_vevo_topic() {
        let hint = build_music_hint_from_track(
            "",
            "ArtistVEVO",
            "",
            "",
            "01 - Daft Punk - Around the World (Official Video).mp3",
            Some(429.0),
        );
        assert_eq!(hint.artist, "Artist");
        assert_eq!(hint.title, "Around the World");

        let hint2 = build_music_hint_from_track(
            "",
            "",
            "",
            "",
            "Daft Punk - Around the World (Official Video).mp3",
            Some(429.0),
        );
        assert_eq!(hint2.artist, "Daft Punk");
        assert_eq!(hint2.title, "Around the World");
    }

    #[test]
    fn acronym_matching_detects_dhmnv() {
        assert!(has_acronym_match("DHMNV", "Du Hast Mich Nicht Verdient"));
        assert!(!has_acronym_match("Live", "Lions In Velvet"));
    }
}
