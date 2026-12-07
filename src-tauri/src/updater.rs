use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use url::Url;

const GITHUB_RELEASES_LATEST: &str =
    "https://api.github.com/repos/OmegaProjct/omega-id3-tag-editor/releases/latest";

const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub download_url: Option<String>,
    pub release_url: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
}

#[derive(Deserialize)]
struct GhRelease {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    #[serde(default)]
    name: String,
    size: Option<u64>,
    #[serde(default)]
    browser_download_url: String,
}

/// Parses a SemVer string like "v0.2.1" or "0.2.1" into (major, minor, patch).
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

pub fn is_allowed_update_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let low = host.to_ascii_lowercase();
    ALLOWED_UPDATE_HOSTS.iter().any(|allowed| low == *allowed)
}

fn is_project_release_asset(raw_url: &str) -> bool {
    Url::parse(raw_url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str() == Some("github.com")
            && url.port().is_none()
            && url.path().strip_prefix("/OmegaProjct/omega-id3-tag-editor/releases/download/")
                .and_then(|path| path.split_once('/'))
                .is_some_and(|(tag, asset)| !tag.is_empty() && !asset.contains('/') && asset.ends_with(".exe"))
    })
}

fn sanitize_installer_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    if clean.to_ascii_lowercase().ends_with(".exe") {
        clean
    } else {
        "OmegaID3TagEditor-setup.exe".to_string()
    }
}

pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("OmegaID3TagEditor-Updater/1.0 (+https://id3tag.omegaprojects.de)")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let resp = client
        .get(GITHUB_RELEASES_LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Update-Abfrage fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API Status {}", resp.status()));
    }

    let release: GhRelease = resp
        .json()
        .await
        .map_err(|e| format!("Ungültige Release-Antwort: {e}"))?;

    let latest = release.tag_name.trim().trim_start_matches('v').to_string();


    let exe_asset = release
        .assets
        .into_iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with(".exe") && is_project_release_asset(&a.browser_download_url));

    let update_available = exe_asset.is_some() && is_newer_version(&current, &latest);
    Ok(UpdateCheckResult {
        current_version: current,
        latest_version: if latest.is_empty() { "0.0.0".to_string() } else { latest },
        update_available,
        asset_name: exe_asset.as_ref().map(|a| sanitize_installer_name(&a.name)),
        asset_size: exe_asset.as_ref().and_then(|a| a.size),
        download_url: exe_asset.map(|a| a.browser_download_url),
        release_url: if release.html_url.starts_with("https://") {
            release.html_url
        } else {
            "https://github.com/OmegaProjct/omega-id3-tag-editor/releases".to_string()
        },
        notes: release.body,
    })
}

/// Downloads the verified Windows NSIS setup executable into temp and launches it, then exits the app.
pub async fn download_and_launch_update(
    app: &AppHandle,
    expected_version: &str,
) -> Result<(), String> {
    let release = check_for_updates().await?;
    if !release.update_available || release.latest_version != expected_version {
        return Err("Das Update hat sich geändert. Bitte suche erneut nach Updates.".to_string());
    }
    let download_url = release.download_url.as_deref().ok_or("Kein Installer verfügbar")?;
    let asset_name = release.asset_name.as_deref().ok_or("Kein Installer verfügbar")?;

    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(120))
        .user_agent("OmegaID3TagEditor-Updater/1.0 (+https://id3tag.omegaprojects.de)")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let mut current_url = Url::parse(download_url).map_err(|_| "Ungültige Update-URL".to_string())?;
    let mut final_resp = None;

    for _ in 0..=4 {
        if !is_allowed_update_url(current_url.as_str()) {
            return Err("Weiterleitung auf nicht erlaubten Host blockiert".to_string());
        }
        let resp = client
            .get(current_url.clone())
            .send()
            .await
            .map_err(|e| format!("Download fehlgeschlagen: {e}"))?;

        if resp.status().is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "Redirect ohne Zieladresse".to_string())?;
            current_url = current_url.join(loc).map_err(|_| "Ungültige Redirect-URL".to_string())?;
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("Installer-Download HTTP {}", resp.status()));
        }
        final_resp = Some(resp);
        break;
    }

    let mut resp = final_resp.ok_or_else(|| "Zu viele Redirects beim Update-Download".to_string())?;
    let total_bytes = resp.content_length();
    if let Some(len) = total_bytes {
        if len > 250 * 1024 * 1024 {
            return Err("Update-Datei überschreitet Sicherheitslimit".to_string());
        }
    }

    let safe_name = sanitize_installer_name(asset_name);
    let target_path: PathBuf = std::env::temp_dir().join(format!("omega_id3_update_{}_{safe_name}", uuid::Uuid::new_v4()));
    let mut file = File::create_new(&target_path).map_err(|e| format!("Temporäre Datei nicht schreibbar: {e}"))?;

    let mut downloaded: u64 = 0;
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Lesefehler: {e}"))? {
        downloaded += chunk.len() as u64;
        if downloaded > 250 * 1024 * 1024 {
            drop(file);
            let _ = std::fs::remove_file(&target_path);
            return Err("Update-Datei überschreitet Sicherheitslimit".to_string());
        }
        file.write_all(&chunk).map_err(|e| format!("Schreibfehler: {e}"))?;
        let _ = app.emit(
            "update-progress",
            UpdateProgressEvent {
                downloaded_bytes: downloaded,
                total_bytes,
            },
        );
    }
    if release.asset_size.is_some_and(|expected| expected != downloaded) {
        drop(file);
        let _ = std::fs::remove_file(&target_path);
        return Err("Der Installer wurde nicht vollständig geladen.".to_string());
    }
    file.flush().map_err(|e| format!("Flush-Fehler: {e}"))?;
    drop(file);

    Command::new(&target_path)
        .spawn()
        .map_err(|e| format!("Installer konnte nicht gestartet werden: {e}"))?;

    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.1.0", "0.1.1"));
        assert!(!is_newer_version("0.2.0", "v0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
    }

    #[test]
    fn installer_must_come_from_this_project() {
        assert!(is_project_release_asset("https://github.com/OmegaProjct/omega-id3-tag-editor/releases/download/v0.2.0/setup.exe"));
        assert!(!is_project_release_asset("https://github.com/example/other/releases/download/v1/setup.exe"));
        assert!(!is_project_release_asset("https://objects.githubusercontent.com/installer.exe"));
    }

    #[test]
    fn allows_only_https_github_release_hosts() {
        assert!(is_allowed_update_url(
            "https://github.com/OmegaProjct/omega-id3-tag-editor/releases/download/v0.2.0/setup.exe"
        ));
        assert!(is_allowed_update_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(!is_allowed_update_url("http://github.com/setup.exe"));
        assert!(!is_allowed_update_url("https://evil.example.com/setup.exe"));
    }
}
