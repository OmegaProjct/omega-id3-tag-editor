import { useState } from 'react';
import { X } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { AppSettings, Language } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;
  const tr = getTranslations(draft.language);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr.settingsTitle}>
      <div className="modal-card" style={{ width: 'min(540px, 95vw)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{tr.settingsTitle}</h2>
          <button className="btn" onClick={onClose} aria-label={tr.close}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontWeight: 600 }}>{tr.languageLabel}</span>
            <select
              className="input"
              value={draft.language}
              onChange={(e) => setDraft({ ...draft, language: e.target.value as Language })}
            >
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.audioFirst}
              onChange={(e) => setDraft({ ...draft, audioFirst: e.target.checked })}
              style={{ marginTop: 3 }}
            />
            <span>{tr.audioFirstLabel}</span>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontWeight: 600 }}>
              {tr.confidenceLabel}: {Math.round(draft.minConfidence * 100)}%
            </span>
            <input
              type="range"
              min={0.5}
              max={0.95}
              step={0.05}
              value={draft.minConfidence}
              onChange={(e) => setDraft({ ...draft, minConfidence: Number(e.target.value) })}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontWeight: 600 }}>{tr.acoustidKeyLabel}</span>
            <input
              type="password"
              className="input"
              value={draft.acoustidApiKey}
              onChange={(e) => setDraft({ ...draft, acoustidApiKey: e.target.value })}
              placeholder="AcoustID Client Key"
            />
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{tr.acoustidKeyHint}</span>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontWeight: 600 }}>{tr.vpsProxyLabel}</span>
            <input
              type="url"
              className="input"
              value={draft.vpsProxyUrl}
              onChange={(e) => setDraft({ ...draft, vpsProxyUrl: e.target.value })}
              placeholder="https://id3tag.omegaprojects.de"
            />
          </label>

          {error && (
            <div className="badge badge-minimal" style={{ padding: '8px 10px' }}>
              {error}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button className="btn" onClick={onClose} type="button">
            {tr.close}
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving} type="button">
            {tr.saveSettings}
          </button>
        </div>
      </div>
    </div>
  );
}
