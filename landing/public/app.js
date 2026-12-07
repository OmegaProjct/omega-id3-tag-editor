const COPY = {
  de: {
    heroTitle: 'MP3-Tags bearbeiten und verwalten.',
    heroSub: 'MP3-Dateien durchsuchen, fehlende Angaben ergänzen und Änderungen vor dem Speichern prüfen.',
    downloadCta: 'Für Windows herunterladen',
    githubCta: 'Auf GitHub ansehen',
    downloadNote: 'Für Windows 10 und 11 (64-Bit)',
    f1Title: 'Ordner scannen und sortieren',
    f1Body: 'MP3-Dateien und ihre Angaben in einer Tabelle anzeigen. Eigene Regeln ordnen die Dateien nach vorhandenen oder fehlenden Feldern.',
    f2Title: 'Musik erkennen',
    f2Body: 'Titel anhand ihres Klangs erkennen und Angaben wie Interpret, Album und Cover aus Musikdatenbanken ergänzen.',
    f3Title: 'Prüfen und bearbeiten',
    f3Body: 'Gefundene Angaben vor dem Speichern prüfen und einzelne Dateien oder mehrere gleichzeitig bearbeiten. Vorhandene Tags bleiben standardmäßig geschützt.',
    f4Title: 'Musik vorhören',
    f4Body: 'Dateien direkt in der App abspielen und währenddessen bearbeiten, speichern oder umbenennen.',
    imprint: 'Impressum',
    privacy: 'Datenschutz',
  },
  en: {
    heroTitle: 'Edit and manage MP3 tags.',
    heroSub: 'Browse MP3 files, fill in missing information, and review changes before saving.',
    downloadCta: 'Download for Windows',
    githubCta: 'View on GitHub',
    downloadNote: 'For Windows 10 and 11 (64-bit)',
    f1Title: 'Scan and sort folders',
    f1Body: 'View MP3 files and their details in a table. Set your own rules to group files by existing or missing fields.',
    f2Title: 'Identify music',
    f2Body: 'Identify tracks by their audio and add details such as artist, album, and cover art from music databases.',
    f3Title: 'Review and edit',
    f3Body: 'Review matches before saving and edit individual files or multiple files at once. Existing tags are protected by default.',
    f4Title: 'Preview music',
    f4Body: 'Play files in the app while editing, saving, or renaming them.',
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
  try {
    const resp = await fetch('/api/latest-release');
    if (!resp.ok) return;
    const data = await resp.json();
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
