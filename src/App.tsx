import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  Check,
  FileAudio,
  FolderOpen,
  Languages,
  Play,
  Save,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { InspectorPane } from './components/InspectorPane';
import { MiniPlayer } from './components/MiniPlayer';
import { RuleMatrixModal } from './components/RuleMatrixModal';
import { SettingsModal } from './components/SettingsModal';
import { getTranslations } from './i18n';
import type {
  AppSettings,
  BatchProgressEvent,
  BucketId,
  LookupOutcome,
  RuleMatrixConfig,
  ScannedTrack,
  TrackDraft,
  TrackMetadata,
  TrackSaveResult,
} from './types';

type FilterTab = 'all' | BucketId | 'drafts';

const DEFAULT_SETTINGS: AppSettings = {
  language: 'de',
  acoustidApiKey: '',
  vpsProxyUrl: 'https://id3tag.omegaprojects.de',
  minConfidence: 0.75,
  providers: ['deezer', 'itunes', 'musicbrainz'],
  audioFirst: true,
};

const DEFAULT_RULES: RuleMatrixConfig = {
  presetName: 'Standard',
  complete: {
    conditions: {
      title: 'required',
      artist: 'required',
      album: 'required',
      albumArtist: 'ignore',
      year: 'required',
      trackNumber: 'ignore',
      genre: 'ignore',
      cover: 'required',
      isrc: 'ignore',
    },
    minPresent: null,
    maxPresent: null,
  },
  minimal: {
    conditions: {
      title: 'ignore',
      artist: 'ignore',
      album: 'ignore',
      albumArtist: 'ignore',
      year: 'ignore',
      trackNumber: 'ignore',
      genre: 'ignore',
      cover: 'ignore',
      isrc: 'ignore',
    },
    minPresent: null,
    maxPresent: 1,
  },
  partial: {
    conditions: {
      title: 'ignore',
      artist: 'ignore',
      album: 'ignore',
      albumArtist: 'ignore',
      year: 'ignore',
      trackNumber: 'ignore',
      genre: 'ignore',
      cover: 'ignore',
      isrc: 'ignore',
    },
    minPresent: 1,
    maxPresent: null,
  },
  evaluationOrder: ['complete', 'minimal', 'partial'],
};

function formatDuration(s: number | null): string {
  if (s === null || !Number.isFinite(s) || s <= 0) return '—';
  const total = Math.round(s);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [rules, setRules] = useState<RuleMatrixConfig>(DEFAULT_RULES);
  const [tracks, setTracks] = useState<ScannedTrack[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TrackDraft>>({});
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const lastClickedIdxRef = useRef<number | null>(null);

  const [recursive, setRecursive] = useState(true);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [renameFiles, setRenameFiles] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [lookupProgress, setLookupProgress] = useState<BatchProgressEvent | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const [playingPath, setPlayingPath] = useState<string | null>(null);
  const [playTrigger, setPlayTrigger] = useState(0);

  const tr = getTranslations(settings.language);

  // Load persisted settings & rule presets on startup
  useEffect(() => {
    invoke<AppSettings>('get_settings')
      .then(setSettings)
      .catch(() => {});
    invoke<RuleMatrixConfig[]>('get_rule_presets')
      .then((presets) => {
        if (presets.length > 0) setRules(presets[0]);
      })
      .catch(() => {});
  }, []);

  // Listen to lookup progress events
  useEffect(() => {
    const unlistenPromise = listen<BatchProgressEvent>('lookup-progress', (ev) => {
      setLookupProgress(ev.payload);
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  // Listen to native Tauri drag-drop events
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const recursiveRef = useRef(recursive);
  recursiveRef.current = recursive;

  const ingestPaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    setScanning(true);
    setStatusBanner(null);
    try {
      const scanned = await invoke<ScannedTrack[]>('scan_folders', {
        inputs: paths,
        recursive: recursiveRef.current,
        rules: rulesRef.current,
      });
      setTracks((prev) => {
        const byPath = new Map(prev.map((t) => [t.filePath.toLowerCase(), t]));
        for (const item of scanned) {
          byPath.set(item.filePath.toLowerCase(), item);
        }
        return Array.from(byPath.values());
      });
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    const unlistenPromise = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setIsDragging(true);
      } else if (event.payload.type === 'leave') {
        setIsDragging(false);
      } else if (event.payload.type === 'drop') {
        setIsDragging(false);
        void ingestPaths(event.payload.paths);
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  const counts = useMemo(() => {
    const res = { all: tracks.length, complete: 0, partial: 0, minimal: 0, unassigned: 0, drafts: 0 };
    for (const t of tracks) {
      res[t.bucket] += 1;
      if (drafts[t.filePath]) res.drafts += 1;
    }
    return res;
  }, [tracks, drafts]);

  const visibleTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tracks.filter((t) => {
      if (filterTab === 'drafts' && !drafts[t.filePath]) return false;
      if (filterTab !== 'all' && filterTab !== 'drafts' && t.bucket !== filterTab) return false;
      if (!q) return true;
      const d = drafts[t.filePath]?.metadata ?? t.tags;
      return (
        t.fileName.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        d.artist.toLowerCase().includes(q) ||
        d.album.toLowerCase().includes(q)
      );
    });
  }, [tracks, drafts, filterTab, searchQuery]);

  const selectedTracks = useMemo(() => {
    const set = new Set(selectedPaths);
    return tracks.filter((t) => set.has(t.filePath));
  }, [tracks, selectedPaths]);

  const playingTrack = useMemo(
    () => tracks.find((t) => t.filePath === playingPath) ?? null,
    [tracks, playingPath],
  );

  const playingVisibleIndex = useMemo(
    () => visibleTracks.findIndex((t) => t.filePath === playingPath),
    [visibleTracks, playingPath],
  );

  const handleScanFolders = async () => {
    const res = await openDialog({ directory: true, multiple: true });
    if (!res) return;
    const list = Array.isArray(res) ? res : [res];
    await ingestPaths(list);
  };

  const handleAddFiles = async () => {
    const res = await openDialog({
      multiple: true,
      filters: [{ name: 'MP3 Audio', extensions: ['mp3'] }],
    });
    if (!res) return;
    const list = Array.isArray(res) ? res : [res];
    await ingestPaths(list);
  };

  const handleSaveRules = async (nextRules: RuleMatrixConfig) => {
    setRules(nextRules);
    try {
      await invoke('save_rule_presets_cmd', { presets: [nextRules] });
    } catch {
      // non-fatal
    }
    if (tracks.length > 0) {
      const updated = await invoke<ScannedTrack[]>('reclassify_tracks', { tracks, rules: nextRules });
      setTracks(updated);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await invoke<AppSettings>('save_settings_cmd', { settings: next });
    setSettings(saved);
  };

  const toggleLanguage = () => {
    const nextLang = settings.language === 'de' ? 'en' : 'de';
    void handleSaveSettings({ ...settings, language: nextLang });
  };

  const handleRowClick = (idx: number, path: string, e: React.MouseEvent) => {
    if (e.shiftKey && lastClickedIdxRef.current !== null) {
      const start = Math.min(lastClickedIdxRef.current, idx);
      const end = Math.max(lastClickedIdxRef.current, idx);
      const range = visibleTracks.slice(start, end + 1).map((t) => t.filePath);
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...range])));
    } else if (e.ctrlKey || e.metaKey) {
      setSelectedPaths((prev) =>
        prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
      );
      lastClickedIdxRef.current = idx;
    } else {
      setSelectedPaths([path]);
      lastClickedIdxRef.current = idx;
    }
  };

  const toggleCheckbox = (path: string, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
    lastClickedIdxRef.current = idx;
  };

  const runBatchLookup = async (targetTracks: ScannedTrack[]) => {
    if (targetTracks.length === 0) return;
    setStatusBanner(null);
    setLookupProgress({ completed: 0, total: targetTracks.length, filePath: '', phase: 'fingerprint' });
    try {
      const payload = targetTracks.map((t) => ({
        filePath: t.filePath,
        fileName: t.fileName,
        durationS: t.durationS,
        title: t.tags.title,
        artist: t.tags.artist,
        album: t.tags.album,
        isrc: t.tags.isrc,
      }));
      const outcomes = await invoke<LookupOutcome[]>('lookup_batch_metadata', {
        tracks: payload,
        settings,
      });

      let matchedCount = 0;
      const trackMap = new Map(targetTracks.map((t) => [t.filePath, t]));

      setDrafts((prev) => {
        const next = { ...prev };
        for (const out of outcomes) {
          const baseTrack = trackMap.get(out.filePath);
          if (!baseTrack) continue;
          const existingMeta = next[out.filePath]?.metadata ?? { ...baseTrack.tags };
          if (out.best) {
            matchedCount += 1;
            const b = out.best;
            next[out.filePath] = {
              metadata: {
                ...existingMeta,
                title: overwriteExisting || !existingMeta.title ? b.title || existingMeta.title : existingMeta.title,
                artist: overwriteExisting || !existingMeta.artist ? b.artist || existingMeta.artist : existingMeta.artist,
                album: overwriteExisting || !existingMeta.album ? b.album || existingMeta.album : existingMeta.album,
                albumArtist:
                  overwriteExisting || !existingMeta.albumArtist
                    ? b.albumArtist || existingMeta.albumArtist
                    : existingMeta.albumArtist,
                year: overwriteExisting || !existingMeta.year ? b.year || existingMeta.year : existingMeta.year,
                trackNumber:
                  overwriteExisting || !existingMeta.trackNumber
                    ? b.trackNumber || existingMeta.trackNumber
                    : existingMeta.trackNumber,
                genre: overwriteExisting || !existingMeta.genre ? b.genre || existingMeta.genre : existingMeta.genre,
                isrc: overwriteExisting || !existingMeta.isrc ? b.isrc || existingMeta.isrc : existingMeta.isrc,
                coverUrl:
                  overwriteExisting || !baseTrack.hasCover
                    ? b.coverUrl || existingMeta.coverUrl
                    : existingMeta.coverUrl,
              },
              candidates: out.candidates,
              nameMismatch: out.nameMismatch,
              source: b.source,
              confidence: b.confidence,
            };
          } else if (out.candidates.length > 0) {
            next[out.filePath] = {
              metadata: existingMeta,
              candidates: out.candidates,
            };
          }
        }
        return next;
      });

      setStatusBanner({
        kind: 'info',
        text: `${matchedCount}/${outcomes.length} ${tr.tracksCount}`,
      });
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    } finally {
      setLookupProgress(null);
    }
  };

  const updateSingleDraft = (filePath: string, updater: (cur: TrackDraft) => TrackDraft) => {
    const baseTrack = tracks.find((t) => t.filePath === filePath);
    if (!baseTrack) return;
    setDrafts((prev) => {
      const current = prev[filePath] ?? { metadata: { ...baseTrack.tags }, candidates: [] };
      return { ...prev, [filePath]: updater(current) };
    });
  };

  const applyBatchDraft = (patch: Partial<TrackMetadata>, customCoverBase64?: string | null) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const t of selectedTracks) {
        const cur = next[t.filePath] ?? { metadata: { ...t.tags }, candidates: [] };
        const updatedMeta = { ...cur.metadata };
        if (patch.artist?.trim()) updatedMeta.artist = patch.artist.trim();
        if (patch.album?.trim()) updatedMeta.album = patch.album.trim();
        if (patch.albumArtist?.trim()) updatedMeta.albumArtist = patch.albumArtist.trim();
        if (patch.year?.trim()) updatedMeta.year = patch.year.trim();
        if (patch.genre?.trim()) updatedMeta.genre = patch.genre.trim();
        next[t.filePath] = {
          ...cur,
          metadata: updatedMeta,
          customCoverBase64: customCoverBase64 ?? cur.customCoverBase64,
          removeCover: customCoverBase64 ? false : cur.removeCover,
        };
      }
      return next;
    });
  };

  const handleSaveDrafts = async () => {
    const targetPaths = Object.keys(drafts);
    if (targetPaths.length === 0) return;

    setSaving(true);
    setStatusBanner(null);
    try {
      const requests = targetPaths.map((filePath) => {
        const d = drafts[filePath];
        return {
          filePath,
          metadata: d.metadata,
          customCoverPath: d.customCoverPath ?? null,
          customCoverBase64: d.customCoverBase64 ?? null,
          removeCover: Boolean(d.removeCover),
        };
      });

      const [results, refreshed] = await invoke<[TrackSaveResult[], ScannedTrack[]]>('apply_track_changes', {
        requests,
        options: { overwriteExisting, renameFiles },
        rules,
      });

      const refreshedByOldPath = new Map<string, ScannedTrack>();
      const failedSet = new Set<string>();
      const errors: string[] = [];

      results.forEach((res, i) => {
        if (res.success) {
          const updated = refreshed.find((r) => r.filePath === res.newPath) ?? refreshed[i];
          if (updated) refreshedByOldPath.set(res.oldPath, updated);
        } else {
          failedSet.add(res.oldPath);
          if (res.error) errors.push(res.error);
        }
      });

      setTracks((prev) =>
        prev.map((t) => refreshedByOldPath.get(t.filePath) ?? t),
      );

      setSelectedPaths((prev) =>
        prev.map((p) => {
          const r = refreshedByOldPath.get(p);
          return r ? r.filePath : p;
        }),
      );

      if (playingPath && refreshedByOldPath.has(playingPath)) {
        setPlayingPath(refreshedByOldPath.get(playingPath)!.filePath);
      }

      setDrafts((prev) => {
        const next: Record<string, TrackDraft> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (failedSet.has(k)) next[k] = v;
        }
        return next;
      });

      const okCount = results.filter((r) => r.success).length;
      if (errors.length > 0) {
        setStatusBanner({ kind: 'error', text: `${okCount}/${results.length} OK — ${errors[0]}` });
      } else {
        setStatusBanner({ kind: 'info', text: `${okCount}/${results.length} OK` });
      }
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    } finally {
      setSaving(false);
    }
  };

  const startPlay = (t: ScannedTrack) => {
    setPlayingPath(t.filePath);
    setPlayTrigger((n) => n + 1);
  };

  const renderCellValue = (track: ScannedTrack, field: keyof TrackMetadata, fallbackMissing = true) => {
    const draft = drafts[track.filePath];
    const current = String(track.tags[field] ?? '');
    const drafted = draft ? String(draft.metadata[field] ?? '') : current;
    const isChanged = draft && drafted !== current;

    if (!drafted.trim()) {
      return fallbackMissing ? <span className="cell-missing">—</span> : '—';
    }
    return <span className={isChanged ? 'cell-draft' : undefined}>{drafted}</span>;
  };

  const bucketBadge = (b: BucketId) => {
    const cls =
      b === 'complete'
        ? 'badge-complete'
        : b === 'partial'
          ? 'badge-partial'
          : b === 'minimal'
            ? 'badge-minimal'
            : 'badge-unassigned';
    return <span className={`badge ${cls}`}>{tr.buckets[b]}</span>;
  };

  const incompleteTracks = useMemo(
    () => tracks.filter((t) => t.bucket === 'partial' || t.bucket === 'minimal'),
    [tracks],
  );

  return (
    <div className="app-shell">
      {isDragging && <div className="drop-overlay">{tr.emptyTitle}</div>}

      {/* Top Header */}
      <header className="topbar">
        <div className="brand">
          <img src="/logo.png" alt="Omega ID3 Tag Editor" />
          <span className="brand-title">{tr.appTitle}</span>
          <span className="pill-count">{tracks.length} {tr.tracksCount}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" type="button" onClick={() => void handleScanFolders()} disabled={scanning}>
            <FolderOpen size={15} /> {tr.addFolders}
          </button>
          <button className="btn" type="button" onClick={() => void handleAddFiles()} disabled={scanning}>
            <FileAudio size={15} /> {tr.addFiles}
          </button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} />
            {tr.subfolders}
          </label>

          <button className="btn" type="button" onClick={() => setRulesModalOpen(true)}>
            <SlidersHorizontal size={15} /> {tr.ruleMatrix}
          </button>
          <button className="btn" type="button" onClick={toggleLanguage} title={tr.languageLabel}>
            <Languages size={15} /> {settings.language.toUpperCase()}
          </button>
          <button className="btn" type="button" onClick={() => setSettingsModalOpen(true)} title={tr.settings}>
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* Filter & Action Toolbar */}
      <div className="toolbar">
        <div className="filter-tabs" role="tablist">
          {(
            [
              ['all', tr.all, counts.all],
              ['complete', tr.complete, counts.complete],
              ['partial', tr.partial, counts.partial],
              ['minimal', tr.minimal, counts.minimal],
              ['drafts', tr.pendingChanges, counts.drafts],
            ] as Array<[FilterTab, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filterTab === id}
              className={`filter-tab ${filterTab === id ? 'active' : ''}`}
              onClick={() => setFilterTab(id)}
            >
              <span>{label}</span>
              <span className="pill-count">{count}</span>
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
          />
          <input
            className="input"
            style={{ paddingLeft: 30 }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tr.searchPlaceholder}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {lookupProgress ? (
            <button
              className="btn btn-danger"
              type="button"
              onClick={() => void invoke('cancel_batch_lookup')}
            >
              <Square size={13} /> {tr.cancelLookup} ({lookupProgress.completed}/{lookupProgress.total})
            </button>
          ) : (
            <>
              <button
                className="btn"
                type="button"
                disabled={selectedTracks.length === 0}
                onClick={() => void runBatchLookup(selectedTracks)}
              >
                <Sparkles size={14} /> {tr.autoTagSelected} ({selectedTracks.length})
              </button>
              <button
                className="btn"
                type="button"
                disabled={incompleteTracks.length === 0}
                onClick={() => void runBatchLookup(incompleteTracks)}
              >
                <Sparkles size={14} /> {tr.autoTagMissing} ({incompleteTracks.length})
              </button>
            </>
          )}

          {counts.drafts > 0 && (
            <>
              <button className="btn btn-success" type="button" disabled={saving} onClick={() => void handleSaveDrafts()}>
                <Save size={14} /> {saving ? tr.saving : `${tr.saveSelected} (${counts.drafts})`}
              </button>
              <button
                className="btn"
                type="button"
                disabled={saving}
                onClick={() => setDrafts({})}
                title={tr.discardDrafts}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Split Workspace */}
      <main className="workspace">
        <section className="table-pane">
          {/* Sub-bar with Save Options & Status */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '6px 12px',
              background: '#0d1018',
              borderBottom: '1px solid var(--border-subtle)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <button
                className="btn"
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                type="button"
                disabled={visibleTracks.length === 0}
                onClick={() =>
                  setSelectedPaths(
                    selectedPaths.length === visibleTracks.length ? [] : visibleTracks.map((t) => t.filePath),
                  )
                }
              >
                {selectedPaths.length === visibleTracks.length && visibleTracks.length > 0
                  ? tr.clearSelection
                  : tr.selectAll}
              </button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                />
                {tr.overwriteExisting}
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={renameFiles}
                  onChange={(e) => setRenameFiles(e.target.checked)}
                />
                {tr.renameFiles}
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {scanning && <span className="badge badge-draft">{tr.scanning}</span>}
              {lookupProgress && (
                <span className="badge badge-draft">
                  {lookupProgress.phase === 'fingerprint' ? tr.phaseFingerprint : tr.phaseLookup}:{' '}
                  {lookupProgress.completed}/{lookupProgress.total}
                </span>
              )}
              {statusBanner && (
                <span className={`badge ${statusBanner.kind === 'error' ? 'badge-minimal' : 'badge-complete'}`}>
                  {statusBanner.text}
                </span>
              )}
            </div>
          </div>

          {tracks.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                padding: 32,
                textAlign: 'center',
              }}
            >
              <img src="/logo.png" alt="" style={{ width: 84, height: 84, borderRadius: '50%', opacity: 0.9 }} />
              <h2 style={{ margin: 0, fontSize: 18 }}>{tr.emptyTitle}</h2>
              <p style={{ margin: 0, maxWidth: 480, color: 'var(--text-secondary)' }}>{tr.emptyHint}</p>
              <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                <button className="btn btn-primary" type="button" onClick={() => void handleScanFolders()}>
                  <FolderOpen size={15} /> {tr.addFolders}
                </button>
                <button className="btn" type="button" onClick={() => setRulesModalOpen(true)}>
                  <SlidersHorizontal size={15} /> {tr.ruleMatrix}
                </button>
              </div>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="track-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }} />
                    <th style={{ width: 34 }} />
                    <th>{tr.columns.status}</th>
                    <th>{tr.columns.fileName}</th>
                    <th>{tr.columns.duration}</th>
                    <th>{tr.columns.title}</th>
                    <th>{tr.columns.artist}</th>
                    <th>{tr.columns.album}</th>
                    <th>{tr.columns.albumArtist}</th>
                    <th>{tr.columns.year}</th>
                    <th>{tr.columns.trackNumber}</th>
                    <th>{tr.columns.genre}</th>
                    <th>{tr.columns.cover}</th>
                    <th>{tr.columns.isrc}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTracks.map((t, idx) => {
                    const isSelected = selectedPaths.includes(t.filePath);
                    const isPlaying = playingPath === t.filePath;
                    const draft = drafts[t.filePath];
                    const hasDraftCover = Boolean(
                      draft && !draft.removeCover && (draft.customCoverBase64 || draft.customCoverPath || draft.metadata.coverUrl),
                    );
                    const showCover = draft?.removeCover ? false : hasDraftCover || t.hasCover;

                    return (
                      <tr
                        key={t.filePath}
                        className={`${isSelected ? 'selected' : ''} ${isPlaying ? 'playing' : ''}`}
                        onClick={(e) => handleRowClick(idx, t.filePath, e)}
                      >
                        <td onClick={(e) => toggleCheckbox(t.filePath, idx, e)}>
                          <input type="checkbox" checked={isSelected} onChange={() => {}} />
                        </td>
                        <td
                          onClick={(e) => {
                            e.stopPropagation();
                            startPlay(t);
                          }}
                        >
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '3px 6px' }}
                            title={tr.playerPlay}
                          >
                            <Play size={12} />
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {bucketBadge(t.bucket)}
                            {draft && <span className="badge badge-draft">{tr.draftBadge}</span>}
                            {draft?.nameMismatch && (
                              <span className="badge badge-mismatch" title={tr.nameMismatchBadge}>
                                <AlertTriangle size={11} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td title={t.filePath}>{t.fileName}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>
                          {formatDuration(t.durationS)}
                        </td>
                        <td>{renderCellValue(t, 'title')}</td>
                        <td>{renderCellValue(t, 'artist')}</td>
                        <td>{renderCellValue(t, 'album')}</td>
                        <td>{renderCellValue(t, 'albumArtist')}</td>
                        <td>{renderCellValue(t, 'year')}</td>
                        <td>{renderCellValue(t, 'trackNumber')}</td>
                        <td>{renderCellValue(t, 'genre')}</td>
                        <td>
                          {showCover ? (
                            <span style={{ color: hasDraftCover ? '#7dd3fc' : '#34d399', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Check size={13} />
                              {t.tags.coverWidth ? `${t.tags.coverWidth}px` : tr.yes}
                            </span>
                          ) : (
                            <span className="cell-missing">{tr.no}</span>
                          )}
                        </td>
                        <td>{renderCellValue(t, 'isrc')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <InspectorPane
          lang={settings.language}
          selectedTracks={selectedTracks}
          drafts={drafts}
          playingPath={playingPath}
          onUpdateSingleDraft={updateSingleDraft}
          onApplyBatchDraft={applyBatchDraft}
          onPlayTrack={startPlay}
        />
      </main>

      <MiniPlayer
        lang={settings.language}
        track={playingTrack}
        playTrigger={playTrigger}
        hasPrev={playingVisibleIndex > 0}
        hasNext={playingVisibleIndex >= 0 && playingVisibleIndex < visibleTracks.length - 1}
        onPrev={() => {
          if (playingVisibleIndex > 0) startPlay(visibleTracks[playingVisibleIndex - 1]);
        }}
        onNext={() => {
          if (playingVisibleIndex >= 0 && playingVisibleIndex < visibleTracks.length - 1) {
            startPlay(visibleTracks[playingVisibleIndex + 1]);
          }
        }}
      />

      {rulesModalOpen && (
        <RuleMatrixModal
          open={rulesModalOpen}
          lang={settings.language}
          config={rules}
          tracks={tracks}
          onClose={() => setRulesModalOpen(false)}
          onSave={(next) => void handleSaveRules(next)}
        />
      )}

      {settingsModalOpen && (
        <SettingsModal
          open={settingsModalOpen}
          settings={settings}
          onClose={() => setSettingsModalOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
    </div>
  );
}
export default App;
