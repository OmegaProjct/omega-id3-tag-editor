use base64::Engine;
use image::ImageFormat;
use reqwest::redirect::Policy;
use std::io::Cursor;
use std::net::{IpAddr, ToSocketAddrs};
use std::time::Duration;
use url::Url;

const MAX_COVER_BYTES: usize = 8 * 1024 * 1024;
const MAX_REDIRECTS: usize = 4;

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0xC0) == 64) // CGNAT 100.64/10
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || ((v6.segments()[0] & 0xfe00) == 0xfc00) // ULA fc00::/7
                || ((v6.segments()[0] & 0xffc0) == 0xfe80) // link-local fe80::/10
        }
    }
}

/// Validates HTTPS cover URLs against SSRF (no non-HTTPS, no private/loopback/link-local IPs).
pub fn validate_cover_url(raw_url: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "Ungültige Cover-URL".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Nur HTTPS-Cover-URLs erlaubt".to_string());
    }
    let host = parsed.host_str().ok_or_else(|| "Fehlender Host in Cover-URL".to_string())?;
    if host.eq_ignore_ascii_case("localhost") {
        return Err("Lokale Hosts blockiert".to_string());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err("Private/lokale IP blockiert".to_string());
        }
        return Ok(parsed);
    }

    let port = parsed.port_or_known_default().unwrap_or(443);
    let addrs = (host, port)
        .to_socket_addrs()
        .map_err(|_| "DNS-Auflösung für Cover fehlgeschlagen".to_string())?;

    let mut resolved_any = false;
    for addr in addrs {
        resolved_any = true;
        if is_disallowed_ip(addr.ip()) {
            return Err("Ziel-IP des Hosts ist nicht erlaubt".to_string());
        }
    }
    if !resolved_any {
        return Err("Keine gültige Zieladresse gefunden".to_string());
    }
    Ok(parsed)
}

/// Safely downloads a cover image (SSRF-checked hops, 8 MB limit, image MIME validation) and normalizes to <= 1200px JPEG.
pub async fn download_and_prepare_cover(raw_url: &str) -> Result<(Vec<u8>, String), String> {
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(10))
        .user_agent("OmegaID3TagEditor/0.1 (+https://id3tag.omegaprojects.de)")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let mut current = validate_cover_url(raw_url)?;

    for _ in 0..=MAX_REDIRECTS {
        let mut resp = client
            .get(current.clone())
            .header("Accept", "image/*")
            .send()
            .await
            .map_err(|e| format!("Cover-Download fehlgeschlagen: {e}"))?;

        if resp.status().is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "Redirect ohne Location-Header".to_string())?;
            let joined = current
                .join(loc)
                .map_err(|_| "Ungültige Redirect-URL".to_string())?;
            current = validate_cover_url(joined.as_str())?;
            continue;
        }

        if !resp.status().is_success() {
            return Err(format!("Cover-HTTP-Status {}", resp.status()));
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        if !content_type.starts_with("image/") {
            return Err("Antwort ist kein gültiges Bild".to_string());
        }

        if let Some(len) = resp.content_length() {
            if len as usize > MAX_COVER_BYTES {
                return Err("Cover überschreitet 8-MB-Limit".to_string());
            }
        }

        let mut bytes = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Fehler beim Lesen des Covers: {e}"))? {
            if chunk.len() > MAX_COVER_BYTES - bytes.len() {
                return Err("Cover überschreitet 8-MB-Limit".to_string());
            }
            bytes.extend_from_slice(&chunk);
        }

        return normalize_cover_bytes(&bytes);
    }

    Err("Zu viele Redirects beim Cover-Download".to_string())
}

/// Scales cover to max 1200x1200 and encodes as clean JPEG bytes.
pub fn normalize_cover_bytes(raw: &[u8]) -> Result<(Vec<u8>, String), String> {
    let img = image::load_from_memory(raw).map_err(|e| format!("Bild-Dekodierung fehlgeschlagen: {e}"))?;
    let resized = if img.width() > 1200 || img.height() > 1200 {
        img.resize(1200, 1200, image::imageops::FilterType::Lanczos3)
    } else {
        img
    };

    let mut out = Cursor::new(Vec::new());
    resized
        .to_rgb8()
        .write_to(&mut out, ImageFormat::Jpeg)
        .map_err(|e| format!("JPEG-Kodierung fehlgeschlagen: {e}"))?;
    Ok((out.into_inner(), "image/jpeg".to_string()))
}

/// Decodes a `data:image/...;base64,...` string and normalizes it for ID3 embedding.
pub fn decode_cover_data_url(data_url: &str) -> Result<(Vec<u8>, String), String> {
    let (_, b64) = data_url
        .split_once(",")
        .ok_or_else(|| "Ungültige Cover-Daten-URL".to_string())?;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("Base64-Dekodierung fehlgeschlagen: {e}"))?;
    if raw.len() > MAX_COVER_BYTES {
        return Err("Cover überschreitet 8-MB-Limit".to_string());
    }
    normalize_cover_bytes(&raw)
}

pub fn to_data_url(bytes: &[u8], mime: &str) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_ssrf_urls() {
        assert!(validate_cover_url("http://example.com/a.jpg").is_err());
        assert!(validate_cover_url("https://127.0.0.1/a.jpg").is_err());
        assert!(validate_cover_url("https://192.168.1.5/a.jpg").is_err());
        assert!(validate_cover_url("https://169.254.169.254/latest").is_err());
        assert!(validate_cover_url("https://localhost/a.jpg").is_err());
        assert!(validate_cover_url("https://[::1]/a.jpg").is_err());
    }
}
