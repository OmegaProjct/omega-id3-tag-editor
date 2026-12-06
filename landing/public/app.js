const COPY = {
  de: {
    heroTitle: 'MP3-Sammlungen sauber taggen. Ohne Rätselraten.',
    heroSub:
      'Kostenlose Windows-Desktop-App in Rust und Tauri: Ordner vorab scannen, per eigener Regel-Matrix sortieren, Songs über Klang-Fingerabdruck und Musikdatenbanken vervollständigen, probehören und kontrolliert speichern.',
    downloadCta: 'Für Windows herunterladen',
    githubCta: 'Auf GitHub ansehen',
    downloadNote: 'Direkter Setup-Download für Windows (x64) · Open Source',
    f1Title: 'Ordner-Vorabscan & Regel-Matrix',
    f1Body:
      'Alle MP3-Attribute in einer Tabelle prüfen und pro Gruppe („Hat alles“, „Hat manche“, „Hat nichts“) selbst festlegen, welche Felder Pflicht sind oder fehlen müssen.',
    f2Title: 'Klang-Erkennung & Katalog-Abgleich',
    f2Body:
      'Akustischer Fingerabdruck erkennt auch falsch benannte Dateien; Deezer, Apple/iTunes und MusicBrainz liefern Titel, Album, Jahr, Genre, ISRC und Cover – inklusive Remix-Schutz.',
    f3Title: 'Sichere Vorschau & Handbearbeitung',
    f3Body:
      'Alle Treffer landen zuerst als Entwurf. Vorhandene Tags bleiben standardmäßig geschützt; Einzel- und Sammelbearbeitung erlauben jederzeit manuelle Feinkorrekturen.',
    f4Title: 'Vorhör-Player & Dropbox-Ordner',
    f4Body:
      'Integrierter Player spielt direkt ohne Windows-Dateisperre – du kannst während des Hörens speichern, umbenennen und Änderungen automatisch über deinen Dropbox-Ordner synchronisieren.',
    imprint: 'Impressum',
    privacy: 'Datenschutz',
  },
  en: {
    heroTitle: 'Clean MP3 tagging at scale. Without guesswork.',
    heroSub:
      'Free Windows desktop app built with Rust and Tauri: pre-scan folders, classify tracks with your own rule matrix, identify songs by audio fingerprint and music catalogs, preview-play, and save safely.',
    downloadCta: 'Download for Windows',
    githubCta: 'View on GitHub',
    downloadNote: 'Direct Windows (x64) installer download · Open Source',
    f1Title: 'Folder Pre-Scan & Rule Matrix',
    f1Body:
      'Inspect every ID3 attribute in a spreadsheet view and define custom rules for Complete, Partial, and Empty/Minimal buckets.',
    f2Title: 'Audio Fingerprinting & Catalog Lookup',
    f2Body:
      'Acoustic fingerprints catch mislabeled files; Deezer, Apple/iTunes, and MusicBrainz enrich title, album, year, genre, ISRC, and high-res covers while protecting remixes.',
    f3Title: 'Draft Preview & Manual Editing',
    f3Body:
      'All matches stage as drafts first. Existing tags and covers remain protected by default, with single-track and batch editing anytime.',
    f4Title: 'Preview Player & Local Dropbox Ready',
    f4Body:
      'Built-in player buffers tracks without Windows file locks so you can save and rename files while listening, syncing seamlessly via your local Dropbox folder.',
    imprint: 'Imprint',
    privacy: 'Privacy',
  },
};

let currentLang = navigator.language?.toLowerCase().startsWith('de') ? 'de' : 'en';

function applyLang(lang) {
  currentLang = lang;
  document.documentElement.lang = lang;
  const dict = COPY[lang] || COPY.de;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key && dict[key]) {
      el.textContent = dict[key];
    }
  });
  const btn = document.getElementById('langToggle');
  if (btn) btn.textContent = lang === 'de' ? 'EN' : 'DE';
}

async function loadReleaseMeta() {
  const metaEl = document.getElementById('releaseMeta');
  const dlBtn = document.getElementById('downloadBtn');
  const ghBtn = document.getElementById('githubBtn');
  try {
    const resp = await fetch('/api/latest-release');
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.githubUrl && ghBtn) ghBtn.href = data.githubUrl;
    if (data.available && metaEl) {
      const mb = data.assetSizeBytes ? ` · ${(data.assetSizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';
      metaEl.textContent = `${data.version || ''}${mb}`;
    } else if (dlBtn && data.githubUrl) {
      dlBtn.setAttribute('aria-disabled', 'true');
    }
  } catch {
    // non-fatal
  }
}

document.getElementById('langToggle')?.addEventListener('click', () => {
  applyLang(currentLang === 'de' ? 'en' : 'de');
});

applyLang(currentLang);
void loadReleaseMeta();
