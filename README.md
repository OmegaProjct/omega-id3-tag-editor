# Omega ID3 Tag Editor

Windows desktop MP3 ID3 tag editor built with **Rust**, **Tauri v2**, and **React**.

- **Website:** https://id3tag.omegaprojects.de
- **Direct Windows Installer:** https://id3tag.omegaprojects.de/download/latest
- **Contact:** info.omegaprojects@gmail.com

## Features

- **Folder Pre-Scan & Attribute Table:** Recursively scan folders or drag & drop MP3s to inspect `Title`, `Artist`, `Album`, `Album Artist`, `Year`, `Track #`, `Genre`, `Cover`, `ISRC`, and `Duration`.
- **Configurable 3-Tier Rule Matrix:** Filter tracks into **Complete**, **Partial**, and **Empty / Minimal** using custom per-attribute conditions (`Required`, `Must be missing`, `Ignore`) and min/max field counts.
- **Audio-First Recognition & Catalog Cascade:** Computes local Chromaprint fingerprints in pure Rust (`symphonia` + `rusty-chromaprint`), queries AcoustID (via relay or custom key), enriches metadata and high-res covers via **Deezer**, **Apple/iTunes**, and **MusicBrainz**, flags filename mismatches, and falls back to filename/tag lookup automatically.
- **Draft Preview & Write Protection:** Matched tags stage as drafts first. Existing tags and covers stay protected unless overwrite is explicitly enabled, with optional `Artist - Title.mp3` renaming.
- **Built-in Preview Player:** Play, pause, scrub, and skip tracks without holding OS file locks on Windows.
- **Bilingual UI:** Switch seamlessly between German and English.

## Development

```powershell
npm install
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Build Windows installer:

```powershell
npm run tauri build
```
