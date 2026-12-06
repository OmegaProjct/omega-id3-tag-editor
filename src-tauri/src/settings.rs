use crate::models::AppSettings;
use std::fs;
use std::path::Path;

pub fn load_settings(app_data_dir: &Path) -> AppSettings {
    let path = app_data_dir.join("settings.json");
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            if parsed.language != "de" && parsed.language != "en" {
                parsed.language = "de".to_string();
            }
            if !parsed.vps_proxy_url.trim().is_empty() && !parsed.vps_proxy_url.starts_with("https://") {
                parsed.vps_proxy_url = AppSettings::default().vps_proxy_url;
            }
            if parsed.providers.is_empty() {
                parsed.providers = AppSettings::default().providers;
            }
            parsed.min_confidence = parsed.min_confidence.clamp(0.3, 0.99);
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn save_settings(app_data_dir: &Path, mut settings: AppSettings) -> Result<AppSettings, String> {
    if settings.language != "de" && settings.language != "en" {
        settings.language = "de".to_string();
    }
    let trimmed_proxy = settings.vps_proxy_url.trim().trim_end_matches('/').to_string();
    if !trimmed_proxy.is_empty() && !trimmed_proxy.starts_with("https://") {
        return Err("Die Server-Vermittler-URL muss mit https:// beginnen".to_string());
    }
    settings.vps_proxy_url = trimmed_proxy;
    settings.min_confidence = settings.min_confidence.clamp(0.3, 0.99);
    settings.acoustid_api_key = settings.acoustid_api_key.trim().to_string();

    fs::create_dir_all(app_data_dir).map_err(|e| format!("Verzeichnis-Fehler: {e}"))?;
    let path = app_data_dir.join("settings.json");
    let tmp = app_data_dir.join("settings.json.tmp");
    let json = serde_json::to_string_pretty(&settings).map_err(|e| format!("JSON-Fehler: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Schreibfehler: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Umbenennungsfehler: {e}"))?;
    Ok(settings)
}
