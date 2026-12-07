import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { Language, UpdateCheckResult, UpdateProgressEvent } from '../types';

interface UpdateModalProps {
  open: boolean;
  lang: Language;
  initialInfo: UpdateCheckResult | null;
  onClose: () => void;
  onUpdatedInfo: (info: UpdateCheckResult) => void;
}

export function UpdateModal({ open, lang, initialInfo, onClose, onUpdatedInfo }: UpdateModalProps) {
  const tr = getTranslations(lang);
  const [info, setInfo] = useState<UpdateCheckResult | null>(initialInfo);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setInfo(initialInfo);
  }, [initialInfo]);

  useEffect(() => {
    const unlistenPromise = listen<UpdateProgressEvent>('update-progress', (ev) => {
      setProgress(ev.payload);
    });
    return () => {
      void unlistenPromise.then((u) => u());
    };
  }, []);

  const runCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const res = await invoke<UpdateCheckResult>('check_for_updates_cmd');
      setInfo(res);
      onUpdatedInfo(res);
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (open && !info) {
      void runCheck();
    }
  }, [open]);

  if (!open) return null;

  const startInstall = async () => {
    if (!info?.downloadUrl || !info?.assetName) return;
    setDownloading(true);
    setError(null);
    setProgress({ downloadedBytes: 0, totalBytes: info.assetSize });
    try {
      await invoke('install_update_cmd', {
        downloadUrl: info.downloadUrl,
        assetName: info.assetName,
      });
    } catch (err) {
      setError(String(err));
      setDownloading(false);
    }
  };

  const pct =
    progress && progress.totalBytes && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
      : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr.updateTitle}>
      <div className="modal-card" style={{ width: 'min(520px, 95vw)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{tr.updateTitle}</h2>
          <button className="btn" type="button" onClick={onClose} disabled={downloading} aria-label={tr.close}>
            <X size={16} />
          </button>
        </div>

        {checking && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 0' }}>
            <div>{tr.updateChecking}</div>
            <div className="rainbow-bar-track">
              <div className="rainbow-bar-fill indeterminate" />
            </div>
          </div>
        )}

        {!checking && info && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="badge badge-unassigned">
                {tr.currentVersion}: v{info.currentVersion}
              </span>
              <span className={`badge ${info.updateAvailable ? 'badge-complete' : 'badge-unassigned'}`}>
                {tr.latestVersion}: v{info.latestVersion}
              </span>
            </div>

            {info.updateAvailable ? (
              <div className="badge badge-complete" style={{ padding: '8px 10px' }}>
                {tr.updateReadyText}
              </div>
            ) : (
              <div style={{ color: 'var(--text-secondary)' }}>{tr.updateUpToDate}</div>
            )}

            {info.notes.trim() && (
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  borderRadius: 8,
                  background: '#0d1017',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                  fontSize: 12,
                  whiteSpace: 'pre-wrap',
                  maxHeight: 160,
                  overflowY: 'auto',
                  fontFamily: 'inherit',
                }}
              >
                {info.notes.trim()}
              </pre>
            )}

            {downloading && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {tr.updateDownloading} {pct !== null ? `${pct}%` : ''}
                </div>
                <div className="rainbow-bar-track">
                  <div
                    className={`rainbow-bar-fill ${pct === null ? 'indeterminate' : ''}`}
                    style={pct !== null ? { width: `${pct}%` } : undefined}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="badge badge-minimal" style={{ padding: '8px 10px', marginTop: 10 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 18 }}>
          <button className="btn" type="button" onClick={() => void runCheck()} disabled={checking || downloading}>
            <RefreshCw size={14} /> {tr.updateRecheck}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            {info?.releaseUrl && (
              <button
                className="btn"
                type="button"
                onClick={() => void openUrl(info.releaseUrl)}
              >
                <ExternalLink size={14} /> GitHub
              </button>
            )}
            {info?.updateAvailable && info.downloadUrl && (
              <button
                className="btn btn-primary"
                type="button"
                disabled={downloading}
                onClick={() => void startInstall()}
              >
                <Download size={14} /> {tr.updateInstallNow}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
