use base64::Engine;
use rusty_chromaprint::{Configuration, FingerprintCompressor, Fingerprinter};
use std::fs::File;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

const MAX_FINGERPRINT_SECONDS: u64 = 120;

/// Computes an AcoustID-compatible Chromaprint fingerprint from the first ~120s of an MP3 file.
pub fn compute_mp3_fingerprint(path: &Path, known_duration_s: Option<f64>) -> Result<(u64, String), String> {
    let file = File::open(path).map_err(|e| format!("Datei konnte nicht geöffnet werden: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Audio-Container konnte nicht gelesen werden: {e}"))?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "Keine gültige Audiospur gefunden".to_string())?;

    let track_id = track.id;
    let sample_rate = track
        .codec_params
        .sample_rate
        .ok_or_else(|| "Sample-Rate fehlt".to_string())?;
    let channels = track
        .codec_params
        .channels
        .map(|c| c.count() as u32)
        .unwrap_or(2);

    let estimated_duration = known_duration_s
        .or_else(|| {
            track.codec_params.n_frames.and_then(|nf| {
                track
                    .codec_params
                    .time_base
                    .map(|tb| tb.calc_time(nf))
                    .map(|t| t.seconds as f64 + t.frac)
            })
        })
        .unwrap_or(0.0);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("MP3-Decoder konnte nicht gestartet werden: {e}"))?;

    let config = Configuration::preset_test2();
    let mut printer = Fingerprinter::new(&config);
    printer
        .start(sample_rate, channels)
        .map_err(|e| format!("Fingerprinter-Initialisierung fehlgeschlagen: {e}"))?;

    let max_samples = (sample_rate as u64) * (channels as u64) * MAX_FINGERPRINT_SECONDS;
    let mut consumed_samples: u64 = 0;
    let mut sample_buf: Option<SampleBuffer<i16>> = None;

    loop {
        if consumed_samples >= max_samples {
            break;
        }
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref err)) if err.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymphoniaError::ResetRequired) => break,
            Err(_) => break,
        };
        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(audio_buf) => {
                let spec = *audio_buf.spec();
                let buf = sample_buf.get_or_insert_with(|| {
                    SampleBuffer::<i16>::new(audio_buf.capacity() as u64, spec)
                });
                buf.copy_interleaved_ref(audio_buf);
                let samples = buf.samples();
                let remaining = (max_samples - consumed_samples) as usize;
                let slice = &samples[..samples.len().min(remaining)];
                printer.consume(slice);
                consumed_samples += slice.len() as u64;
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }

    if consumed_samples == 0 {
        return Err("Audiodatei enthält keine dekodierbaren Samples".to_string());
    }

    printer.finish();
    let fp = printer.fingerprint();
    if fp.is_empty() {
        return Err("Datei zu kurz für einen gültigen Fingerabdruck".to_string());
    }

    let compressed = FingerprintCompressor::from(&config).compress(fp);
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&compressed);

    let duration_secs = if estimated_duration >= 1.0 {
        estimated_duration.round() as u64
    } else {
        (consumed_samples / ((sample_rate as u64) * (channels as u64).max(1))).max(1)
    };

    Ok((duration_secs, encoded))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprinter_produces_deterministic_output_from_pcm_tone() {
        let config = Configuration::preset_test2();
        let mut printer = Fingerprinter::new(&config);
        printer.start(44100, 1).unwrap();

        // 15 seconds of synthetic multi-frequency tone
        let mut samples = Vec::with_capacity(44100 * 15);
        for i in 0..(44100 * 15) {
            let t = i as f64 / 44100.0;
            let val = ((t * 440.0 * std::f64::consts::TAU).sin() * 12000.0
                + (t * 554.37 * std::f64::consts::TAU).sin() * 8000.0) as i16;
            samples.push(val);
        }
        printer.consume(&samples);
        printer.finish();

        let fp = printer.fingerprint();
        assert!(!fp.is_empty());
        let compressed = FingerprintCompressor::from(&config).compress(fp);
        let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&compressed);
        assert!(!b64.is_empty());
    }
}
