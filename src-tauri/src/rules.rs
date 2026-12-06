use crate::models::{AttributeKey, BucketId, BucketRule, RuleCondition, RuleMatrixConfig, TrackMetadata};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

/// Returns whether a given attribute is currently populated in track metadata.
pub fn is_attribute_present(meta: &TrackMetadata, has_cover: bool, key: AttributeKey) -> bool {
    match key {
        AttributeKey::Title => !meta.title.trim().is_empty(),
        AttributeKey::Artist => !meta.artist.trim().is_empty(),
        AttributeKey::Album => !meta.album.trim().is_empty(),
        AttributeKey::AlbumArtist => !meta.album_artist.trim().is_empty(),
        AttributeKey::Year => !meta.year.trim().is_empty(),
        AttributeKey::TrackNumber => !meta.track_number.trim().is_empty(),
        AttributeKey::Genre => !meta.genre.trim().is_empty(),
        AttributeKey::Cover => has_cover || !meta.cover_url.trim().is_empty() || meta.cover_data_url.is_some(),
        AttributeKey::Isrc => !meta.isrc.trim().is_empty(),
    }
}

/// Counts how many tracked attributes are populated on a track.
pub fn count_present_attributes(meta: &TrackMetadata, has_cover: bool) -> usize {
    AttributeKey::ALL
        .iter()
        .filter(|&&key| is_attribute_present(meta, has_cover, key))
        .count()
}

fn empty_conditions() -> HashMap<AttributeKey, RuleCondition> {
    AttributeKey::ALL
        .iter()
        .map(|&k| (k, RuleCondition::Ignore))
        .collect()
}

impl Default for RuleMatrixConfig {
    fn default() -> Self {
        let mut complete_conds = empty_conditions();
        complete_conds.insert(AttributeKey::Title, RuleCondition::Required);
        complete_conds.insert(AttributeKey::Artist, RuleCondition::Required);
        complete_conds.insert(AttributeKey::Album, RuleCondition::Required);
        complete_conds.insert(AttributeKey::Year, RuleCondition::Required);
        complete_conds.insert(AttributeKey::Cover, RuleCondition::Required);

        let minimal_conds = empty_conditions();
        let partial_conds = empty_conditions();

        Self {
            preset_name: "Standard".to_string(),
            complete: BucketRule {
                conditions: complete_conds,
                min_present: None,
                max_present: None,
            },
            minimal: BucketRule {
                conditions: minimal_conds,
                min_present: None,
                max_present: Some(1),
            },
            partial: BucketRule {
                conditions: partial_conds,
                min_present: Some(1),
                max_present: None,
            },
            evaluation_order: vec![BucketId::Complete, BucketId::Minimal, BucketId::Partial],
        }
    }
}

/// Evaluates whether a single bucket rule matches a track's metadata.
pub fn matches_bucket_rule(rule: &BucketRule, meta: &TrackMetadata, has_cover: bool) -> bool {
    let present_count = count_present_attributes(meta, has_cover);

    if let Some(min) = rule.min_present {
        if present_count < min {
            return false;
        }
    }
    if let Some(max) = rule.max_present {
        if present_count > max {
            return false;
        }
    }

    for (&attr, &cond) in &rule.conditions {
        let present = is_attribute_present(meta, has_cover, attr);
        match cond {
            RuleCondition::Required if !present => return false,
            RuleCondition::Missing if present => return false,
            _ => {}
        }
    }

    true
}

/// Classifies a track into one of the three user-configured buckets using evaluation_order.
pub fn classify_track(config: &RuleMatrixConfig, meta: &TrackMetadata, has_cover: bool) -> BucketId {
    for &bucket in &config.evaluation_order {
        let matched = match bucket {
            BucketId::Complete => matches_bucket_rule(&config.complete, meta, has_cover),
            BucketId::Partial => matches_bucket_rule(&config.partial, meta, has_cover),
            BucketId::Minimal => matches_bucket_rule(&config.minimal, meta, has_cover),
            BucketId::Unassigned => false,
        };
        if matched {
            return bucket;
        }
    }
    BucketId::Unassigned
}

/// Detects overlapping bucket rules on a track for diagnostic UI warnings.
pub fn matching_buckets(config: &RuleMatrixConfig, meta: &TrackMetadata, has_cover: bool) -> Vec<BucketId> {
    let mut out = Vec::new();
    if matches_bucket_rule(&config.complete, meta, has_cover) {
        out.push(BucketId::Complete);
    }
    if matches_bucket_rule(&config.partial, meta, has_cover) {
        out.push(BucketId::Partial);
    }
    if matches_bucket_rule(&config.minimal, meta, has_cover) {
        out.push(BucketId::Minimal);
    }
    out
}

pub fn load_rule_presets(app_data_dir: &Path) -> Vec<RuleMatrixConfig> {
    let file_path = app_data_dir.join("rule_presets.json");
    if let Ok(raw) = fs::read_to_string(&file_path) {
        if let Ok(parsed) = serde_json::from_str::<Vec<RuleMatrixConfig>>(&raw) {
            if !parsed.is_empty() {
                return parsed;
            }
        }
    }
    vec![RuleMatrixConfig::default()]
}

pub fn save_rule_presets(app_data_dir: &Path, presets: &[RuleMatrixConfig]) -> Result<(), String> {
    fs::create_dir_all(app_data_dir).map_err(|e| format!("Verzeichnis-Fehler: {e}"))?;
    let file_path = app_data_dir.join("rule_presets.json");
    let tmp_path = app_data_dir.join("rule_presets.json.tmp");
    let json = serde_json::to_string_pretty(presets).map_err(|e| format!("JSON-Fehler: {e}"))?;
    fs::write(&tmp_path, json).map_err(|e| format!("Schreibfehler: {e}"))?;
    fs::rename(&tmp_path, &file_path).map_err(|e| format!("Umbenennungsfehler: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_meta() -> TrackMetadata {
        TrackMetadata {
            title: "Track".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            year: "2024".into(),
            ..Default::default()
        }
    }

    #[test]
    fn default_rules_classify_complete_partial_minimal() {
        let cfg = RuleMatrixConfig::default();

        let complete = full_meta();
        assert_eq!(classify_track(&cfg, &complete, true), BucketId::Complete);

        let mut partial = TrackMetadata::default();
        partial.title = "Song".into();
        partial.artist = "Artist".into();
        assert_eq!(classify_track(&cfg, &partial, false), BucketId::Partial);

        let empty = TrackMetadata::default();
        assert_eq!(classify_track(&cfg, &empty, false), BucketId::Minimal);

        let one_field = TrackMetadata {
            title: "OnlyTitle".into(),
            ..Default::default()
        };
        assert_eq!(classify_track(&cfg, &one_field, false), BucketId::Minimal);
    }

    #[test]
    fn custom_missing_rule_works_per_attribute() {
        let mut cfg = RuleMatrixConfig::default();
        cfg.minimal.max_present = None;
        cfg.minimal
            .conditions
            .insert(AttributeKey::Title, RuleCondition::Missing);
        cfg.minimal
            .conditions
            .insert(AttributeKey::Cover, RuleCondition::Missing);

        let track = TrackMetadata {
            artist: "Known Artist".into(),
            album: "Known Album".into(),
            ..Default::default()
        };
        assert_eq!(classify_track(&cfg, &track, false), BucketId::Minimal);
        assert_eq!(classify_track(&cfg, &track, true), BucketId::Partial);
    }

    #[test]
    fn unassigned_returned_when_no_rule_matches() {
        let mut cfg = RuleMatrixConfig::default();
        cfg.partial.min_present = Some(9);
        cfg.minimal.max_present = Some(0);
        let one = TrackMetadata {
            title: "X".into(),
            ..Default::default()
        };
        assert_eq!(classify_track(&cfg, &one, false), BucketId::Unassigned);
    }
}
