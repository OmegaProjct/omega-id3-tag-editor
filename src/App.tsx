import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FileAudio,
  FolderOpen,
  Play,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { InspectorPane } from './components/InspectorPane';
import { MenuBar } from './components/MenuBar';
import { MiniPlayer } from './components/MiniPlayer';
import { RuleMatrixModal } from './components/RuleMatrixModal';
import { SettingsModal } from './components/SettingsModal';
import { UpdateModal } from './components/UpdateModal';
import { getTranslations } from './i18n';
import type {
  AppSettings,
  BatchProgressEvent,
  BucketId,
  Language,
  LookupOutcome,
  RuleMatrixConfig,
  ScannedTrack,
  TrackDraft,
  TrackMetadata,
  TrackSaveResult,
  TrackWorkState,
  UpdateCheckResult,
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
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [dropboxDir, setDropboxDir] = useState<string | null>(null);
  const lastClickedIdxRef = useRef<number | null>(null);

  const [recursive, setRecursive] = useState(true);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [renameFiles, setRenameFiles] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [lookupProgress, setLookupProgress] = useState<BatchProgressEvent | null>(null);
  const [saveProgress, setSaveProgress] = useState<BatchProgressEvent | null>(null);
  const [trackWorkStates, setTrackWorkStates] = useState<Record<string, TrackWorkState>>({});
  const [statusBanner, setStatusBanner] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);

  const [playerTrackPath, setPlayerTrackPath] = useState<string | null>(null);
  const [autoPlayTrigger, setAutoPlayTrigger] = useState(0);

  const tr = getTranslations(settings.language);
  const operationRef = useRef(false);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const overwriteRef = useRef(overwriteExisting);
  overwriteRef.current = overwriteExisting;

  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  useEffect(() => {
    invoke<AppSettings>('get_settings').then(setSettings).catch(() => {});
    invoke<RuleMatrixConfig[]>('get_rule_presets')
      .then((presets) => {
        if (presets.length > 0) setRules(presets[0]);
      })
      .catch(() => {});
    invoke<string | null>('get_default_dropbox_dir').then(setDropboxDir).catch(() => {});
    // Silent startup update check
    invoke<UpdateCheckResult>('check_for_updates_cmd').then(setUpdateInfo).catch(() => {});
  }, []);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  useEffect(() => {
    const unlistenLookup = listen<BatchProgressEvent>('lookup-progress', (ev) => {
      setLookupProgress(ev.payload);
      if (ev.payload.filePath) {
        setTrackWorkStates((prev) => ({
          ...prev,
          [ev.payload.filePath]: ev.payload.phase,
        }));
      }
    });

    const unlistenResult = listen<LookupOutcome>('track-lookup-result', (ev) => {
      const out = ev.payload;
      const baseTrack = tracksRef.current.find((t) => t.filePath === out.filePath);
      if (!baseTrack) return;
      const ow = overwriteRef.current;
      setDrafts((prev) => {
        const draft = prev[out.filePath];
        const existingMeta = draft?.metadata ?? baseTrack.tags;
        if (out.best) {
          const b = out.best;
          return {
            ...prev,
            [out.filePath]: {
              ...draft,
              metadata: {
                ...existingMeta,
                title: ow || !existingMeta.title ? b.title || existingMeta.title : existingMeta.title,
                artist: ow || !existingMeta.artist ? b.artist || existingMeta.artist : existingMeta.artist,
                album: ow || !existingMeta.album ? b.album || existingMeta.album : existingMeta.album,
                albumArtist:
                  ow || !existingMeta.albumArtist
                    ? b.albumArtist || existingMeta.albumArtist
                    : existingMeta.albumArtist,
                year: ow || !existingMeta.year ? b.year || existingMeta.year : existingMeta.year,
                trackNumber:
                  ow || !existingMeta.trackNumber
                    ? b.trackNumber || existingMeta.trackNumber
                    : existingMeta.trackNumber,
                genre: ow || !existingMeta.genre ? b.genre || existingMeta.genre : existingMeta.genre,
                isrc: ow || !existingMeta.isrc ? b.isrc || existingMeta.isrc : existingMeta.isrc,
                coverUrl: ow || !baseTrack.hasCover ? b.coverUrl || existingMeta.coverUrl : existingMeta.coverUrl,
              },
              candidates: out.candidates,
              nameMismatch: out.nameMismatch,
              source: b.source,
              confidence: b.confidence,
            },
          };
        }
        if (out.candidates.length > 0) {
          return {
            ...prev,
            [out.filePath]: {
              ...draft,
              metadata: existingMeta,
              candidates: out.candidates,
            },
          };
        }
        return prev;
      });
    });

    const unlistenSave = listen<BatchProgressEvent>('save-progress', (ev) => {
      setSaveProgress(ev.payload);
      if (ev.payload.filePath) {
        setTrackWorkStates((prev) => ({
          ...prev,
          [ev.payload.filePath]: ev.payload.phase,
        }));
      }
    });

    return () => {
      void unlistenLookup.then((u) => u());
      void unlistenResult.then((u) => u());
      void unlistenSave.then((u) => u());
    };
  }, []);

  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const recursiveRef = useRef(recursive);
  recursiveRef.current = recursive;

  const ingestPaths = async (paths: string[], trackFolders = false) => {
    if (paths.length === 0 || operationRef.current) return;
    operationRef.current = true;
    if (trackFolders) {
      setRecentFolders((prev) => Array.from(new Set([...prev, ...paths])));
    }
    setScanning(true);
    setStatusBanner(null);
    try {
      const scanned = await invoke<ScannedTrack[]>('scan_folders', {
        inputs: paths,
        recursive: recursiveRef.current,
        rules: rulesRef.current,
      });
      if (scanned.length === 0) setStatusBanner({ kind: 'info', text: getTranslations(document.documentElement.lang === 'en' ? 'en' : 'de').noMp3 });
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
      operationRef.current = false;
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
        void ingestPaths(event.payload.paths, true);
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
      const draft = drafts[t.filePath];
      const d = draft?.metadata ?? t.tags;
      return (
        t.fileName.toLowerCase().includes(q) ||
        Boolean(draft?.fileNameStem?.toLowerCase().includes(q)) ||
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

  const selectedPathSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const visiblePathSet = useMemo(() => new Set(visibleTracks.map((t) => t.filePath)), [visibleTracks]);
  const allVisibleSelected = visiblePathSet.size > 0 && visibleTracks.every((t) => selectedPathSet.has(t.filePath));

  const playerTrack = useMemo(
    () => tracks.find((t) => t.filePath === playerTrackPath) ?? null,
    [tracks, playerTrackPath],
  );

  const playingVisibleIndex = useMemo(
    () => visibleTracks.findIndex((t) => t.filePath === playerTrackPath),
    [visibleTracks, playerTrackPath],
  );

  const pickMusic = async (directory: boolean, defaultPath?: string) => {
    if (operationRef.current) return;
    setAddMenuOpen(false);
    try {
      const result = await openDialog({
        directory,
        multiple: true,
        defaultPath: defaultPath ?? dropboxDir ?? undefined,
        filters: directory ? undefined : [{ name: 'MP3 Audio', extensions: ['mp3'] }],
      });
      if (result) await ingestPaths(Array.isArray(result) ? result : [result], directory);
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    }
  };

  const handleSaveRules = async (nextRules: RuleMatrixConfig) => {
    if (operationRef.current) return;
    operationRef.current = true;
    try {
      await invoke('save_rule_presets_cmd', { presets: [nextRules] });
      const updated = await invoke<ScannedTrack[]>('reclassify_tracks', { tracks, rules: nextRules });
      rulesRef.current = nextRules;
      setRules(nextRules);
      setTracks(updated);
      setStatusBanner(null);
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    } finally {
      operationRef.current = false;
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await invoke<AppSettings>('save_settings_cmd', { settings: next });
    setSettings(saved);
  };

  const setLanguage = (lang: Language) => {
    void handleSaveSettings({ ...settings, language: lang }).catch((err) => {
      setStatusBanner({ kind: 'error', text: String(err) });
    });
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
      // Cue clicked track in bottom player immediately so Play works right away
      setPlayerTrackPath(path);
      lastClickedIdxRef.current = idx;
    }
  };

  const toggleCheckbox = (path: string, idx: number) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
    lastClickedIdxRef.current = idx;
  };

  const runBatchLookup = async (targetTracks: ScannedTrack[]) => {
    if (targetTracks.length === 0 || operationRef.current) return;
    operationRef.current = true;
    setStatusBanner(null);
    const queuedMap: Record<string, TrackWorkState> = {};
    for (const t of targetTracks) {
      queuedMap[t.filePath] = 'queued';
    }
    setTrackWorkStates(queuedMap);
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

      const matchedCount = outcomes.filter((o) => Boolean(o.best)).length;
      setStatusBanner({
        kind: 'info',
        text: `${matchedCount}/${targetTracks.length} ${tr.lookupMatched}`,
      });
    } catch (err) {
      setStatusBanner({ kind: 'error', text: String(err) });
    } finally {
      operationRef.current = false;
      setLookupProgress(null);
      setTrackWorkStates({});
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
    if (targetPaths.length === 0 || operationRef.current) return;
    operationRef.current = true;

    setStatusBanner(null);
    const queuedMap: Record<string, TrackWorkState> = {};
    for (const p of targetPaths) queuedMap[p] = 'queued';
    setTrackWorkStates(queuedMap);
    setSaveProgress({ completed: 0, total: targetPaths.length, filePath: '', phase: 'saving' });

    try {
      const tagsByPath = new Map(tracks.map((t) => [t.filePath, t.tags]));
      const requests = targetPaths.map((filePath) => {
        const d = drafts[filePath];
        const tags = tagsByPath.get(filePath);
        const renameOnly = d.fileNameStem !== undefined && tags !== undefined
          && !d.removeCover && !d.customCoverPath && !d.customCoverBase64
          && Object.entries(d.metadata).every(([key, value]) => tags[key as keyof TrackMetadata] === value);
        return {
          filePath,
          fileNameStem: d.fileNameStem ?? null,
          renameOnly,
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

      const refreshedByPath = new Map(refreshed.map((track) => [track.filePath, track]));
      results.forEach((res) => {
        if (res.success) {
          const updated = refreshedByPath.get(res.newPath);
          if (updated) refreshedByOldPath.set(res.oldPath, updated);
        } else {
          failedSet.add(res.oldPath);
          if (res.error) errors.push(res.error);
        }
      });

      setTracks((prev) => prev.map((t) => refreshedByOldPath.get(t.filePath) ?? t));
      setSelectedPaths((prev) => prev.map((p) => refreshedByOldPath.get(p)?.filePath ?? p));
      if (playerTrackPath && refreshedByOldPath.has(playerTrackPath)) {
        setPlayerTrackPath(refreshedByOldPath.get(playerTrackPath)!.filePath);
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
      operationRef.current = false;
      setSaveProgress(null);
      setTrackWorkStates({});
    }
  };

  const discardDrafts = () => {
    if (!operationRef.current && window.confirm(tr.discardConfirm)) setDrafts({});
  };

  const startAutoPlay = (t: ScannedTrack) => {
    setPlayerTrackPath(t.filePath);
    setAutoPlayTrigger((n) => n + 1);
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

  const renderRowWorkProgress = (filePath: string) => {
    const st = trackWorkStates[filePath];
    if (!st) return null;
    if (st === 'queued') {
      return <span className="badge badge-unassigned">{tr.queuedBadge}</span>;
    }
    if (st === 'done') return null;
    const pct = st === 'fingerprint' ? 45 : st === 'saving' ? 65 : 82;
    return (
      <div className="progress-mini-track" title={st}>
        <div className="progress-mini-fill" style={{ width: `${pct}%` }} />
      </div>
    );
  };

  const incompleteTracks = useMemo(
    () => tracks.filter((t) => t.bucket !== 'complete'),
    [tracks],
  );

  const activeBatch = lookupProgress || saveProgress;
  const busy = scanning || Boolean(activeBatch);
  const activeBatchPct =
    activeBatch && activeBatch.total > 0
      ? Math.round((activeBatch.completed / activeBatch.total) * 100)
      : 0;
  const activeBatchFileName = activeBatch?.filePath
    ? activeBatch.filePath.split(/[/\\]/).pop() ?? ''
    : '';

  return (
    <div className="app-shell">
      {isDragging && <div className="drop-overlay">{tr.emptyTitle}</div>}

      {/* Classic Windows Menu Bar */}
      <MenuBar
        lang={settings.language}
        recursive={recursive}
        overwriteExisting={overwriteExisting}
        renameFiles={renameFiles}
        hasDrafts={!busy && counts.drafts > 0}
        hasTracks={tracks.length > 0}
        hasPreviousFolders={recentFolders.length > 0}
        hasDropbox={Boolean(dropboxDir)}
        updateInfo={updateInfo}
        onScanFolders={() => void pickMusic(true)}
        onAddFiles={() => void pickMusic(false)}
        onOpenDropboxFolder={() => void pickMusic(true, dropboxDir ?? undefined)}
        onRescanFolders={() => void ingestPaths(recentFolders, false)}
        onSaveDrafts={() => void handleSaveDrafts()}
        onDiscardDrafts={discardDrafts}
        onExit={() => void invoke('exit_app_cmd')}
        onOpenRules={() => { if (!operationRef.current) setRulesModalOpen(true); }}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onSelectAll={() => setSelectedPaths(visibleTracks.map((t) => t.filePath))}
        onClearSelection={() => setSelectedPaths([])}
        onToggleRecursive={() => setRecursive((v) => !v)}
        onToggleOverwrite={() => setOverwriteExisting((v) => !v)}
        onToggleRename={() => setRenameFiles((v) => !v)}
        onSetLanguage={setLanguage}
        onCheckUpdates={() => setUpdateModalOpen(true)}
        onOpenWebsite={() => void openUrl('https://id3tag.omegaprojects.de')}
        onOpenGitHub={() => void openUrl('https://github.com/OmegaProjct/omega-id3-tag-editor')}
      />

      {/* Smart Action & Filter Toolbar */}
      <div className="toolbar">
        <div ref={addMenuRef} className="add-split-wrap">
          <button
            className="btn btn-primary add-split-main"
            type="button"
            disabled={busy}
            onClick={() => void pickMusic(true)}
          >
            <FolderOpen size={15} /> {tr.addMusic}
          </button>
          <button
            className="btn btn-primary add-split-caret"
            type="button"
            disabled={busy}
            aria-expanded={addMenuOpen}
            aria-label={tr.addOptions}
            onClick={() => setAddMenuOpen((o) => !o)}
          >
            <ChevronDown size={14} />
          </button>
          {addMenuOpen && (
            <div className="menu-dropdown" style={{ top: 'calc(100% + 4px)', minWidth: 230 }}>
              <button type="button" className="menu-dropdown-item" onClick={() => void pickMusic(true)}>
                <FolderOpen size={14} /> <span>{tr.addFolders}</span>
              </button>
              <button type="button" className="menu-dropdown-item" onClick={() => void pickMusic(false)}>
                <FileAudio size={14} /> <span>{tr.addFiles}</span>
              </button>
              {dropboxDir && (
                <button
                  type="button"
                  className="menu-dropdown-item"
                  onClick={() => void pickMusic(true, dropboxDir)}
                >
                  <FolderOpen size={14} /> <span>{tr.openDropbox}</span>
                </button>
              )}
              {recentFolders.length > 0 && (
                <button
                  type="button"
                  className="menu-dropdown-item"
                  onClick={() => {
                    setAddMenuOpen(false);
                    void ingestPaths(recentFolders, false);
                  }}
                >
                  <RefreshCw size={14} /> <span>{tr.rescanFolders}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <button className="btn" type="button" disabled={busy} onClick={() => setRulesModalOpen(true)}>
          <SlidersHorizontal size={15} /> {tr.ruleMatrix}
        </button>

        <div className="filter-tabs" role="group" aria-label={tr.filterTracks}>
          {(
            [
              ['all', tr.all, counts.all],
              ['complete', tr.complete, counts.complete],
              ['partial', tr.partial, counts.partial],
              ['minimal', tr.minimal, counts.minimal],
              ...(counts.unassigned > 0 || filterTab === 'unassigned'
                ? [['unassigned', tr.unassigned, counts.unassigned]]
                : []),
              ['drafts', tr.pendingChanges, counts.drafts],
            ] as Array<[FilterTab, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filterTab === id}
              className={`filter-tab ${filterTab === id ? 'active' : ''}`}
              onClick={() => setFilterTab(id)}
            >
              <span>{label}</span>
              <span className="pill-count">{count}</span>
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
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
            aria-label={tr.searchPlaceholder}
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
                disabled={selectedTracks.length === 0 || busy}
                onClick={() => void runBatchLookup(selectedTracks)}
              >
                <Sparkles size={14} /> {tr.autoTagSelected} ({selectedTracks.length})
              </button>
              <button
                className="btn"
                type="button"
                disabled={incompleteTracks.length === 0 || busy}
                onClick={() => void runBatchLookup(incompleteTracks)}
              >
                <Sparkles size={14} /> {tr.autoTagMissing} ({incompleteTracks.length})
              </button>
            </>
          )}

          {counts.drafts > 0 && (
            <>
              <button className="btn btn-success" type="button" disabled={busy} onClick={() => void handleSaveDrafts()}>
                <Save size={14} /> {saveProgress ? tr.phaseSaving : `${tr.saveSelected} (${counts.drafts})`}
              </button>
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={discardDrafts}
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
        <section className="table-pane" aria-label={tr.trackList}>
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
                    allVisibleSelected ? selectedPaths.filter((p) => !visiblePathSet.has(p))
                      : [...new Set([...selectedPaths, ...visiblePathSet])],
                  )
                }
              >
                {allVisibleSelected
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
              {statusBanner && (
                <span role={statusBanner.kind === 'error' ? 'alert' : 'status'} className={`badge ${statusBanner.kind === 'error' ? 'badge-minimal' : 'badge-complete'}`}>
                  {statusBanner.text}
                </span>
              )}
            </div>
          </div>

          {/* Global Rainbow Progress Bar for Scanning / Lookup / Saving */}
          {(scanning || activeBatch) && (
            <div
              style={{
                padding: '7px 12px',
                background: '#111521',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <span>
                  {scanning
                    ? tr.scanning
                    : activeBatch?.phase === 'fingerprint'
                      ? `${tr.phaseFingerprint}: ${activeBatchFileName}`
                      : activeBatch?.phase === 'saving'
                        ? `${tr.phaseSaving}: ${activeBatchFileName}`
                        : `${tr.phaseLookup}: ${activeBatchFileName}`}
                </span>
                {activeBatch && (
                  <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {activeBatch.completed}/{activeBatch.total} ({activeBatchPct}%)
                  </span>
                )}
              </div>
              <div className="progress-bar-track" role="progressbar" aria-label={tr.progress} aria-valuenow={scanning ? undefined : activeBatchPct}>
                <div
                  className={`progress-bar-fill ${scanning ? 'indeterminate' : ''}`}
                  style={!scanning ? { width: `${activeBatchPct}%` } : undefined}
                />
              </div>
            </div>
          )}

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
              <div className="empty-icon"><FileAudio size={25} aria-hidden="true" /></div>
              <h2 className="empty-heading">{tr.emptyTitle}</h2>
              <p style={{ margin: 0, maxWidth: 480, color: 'var(--text-secondary)' }}>{tr.emptyHint}</p>
              <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button className="btn btn-primary" type="button" onClick={() => void pickMusic(true)}>
                  <FolderOpen size={15} /> {tr.addFolders}
                </button>
                <button className="btn" type="button" onClick={() => void pickMusic(false)}>
                  <FileAudio size={15} /> {tr.addFiles}
                </button>

              </div>
            </div>
          ) : visibleTracks.length === 0 ? (
            <div className="empty-results">
              <h2 className="empty-heading">{tr.noResults}</h2>
              <button type="button" className="btn" onClick={() => { setSearchQuery(''); setFilterTab('all'); }}>
                {tr.resetFilters}
              </button>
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
                    const isSelected = selectedPathSet.has(t.filePath);
                    const isPlayerTrack = playerTrackPath === t.filePath;
                    const draft = drafts[t.filePath];
                    const draftName = draft?.fileNameStem ? `${draft.fileNameStem}.mp3` : null;
                    const hasDraftCover = Boolean(
                      draft && !draft.removeCover && (draft.customCoverBase64 || draft.customCoverPath || draft.metadata.coverUrl),
                    );
                    const showCover = draft?.removeCover ? false : hasDraftCover || t.hasCover;
                    const rowProgress = renderRowWorkProgress(t.filePath);

                    return (
                      <tr
                        key={t.filePath}
                        className={`${isSelected ? 'selected' : ''} ${isPlayerTrack ? 'playing' : ''}`}
                        onClick={(e) => handleRowClick(idx, t.filePath, e)}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={t.fileName}
                            checked={isSelected}
                            onChange={() => toggleCheckbox(t.filePath, idx)}
                          />
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '3px 6px' }}
                            title={tr.playerPlay}
                            aria-label={`${tr.playerPlay}: ${t.fileName}`}
                            onClick={() => startAutoPlay(t)}
                          >
                            <Play size={12} />
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {rowProgress ?? bucketBadge(t.bucket)}
                            {draft && <span className="badge badge-draft">{tr.draftBadge}</span>}
                            {t.scanError && (
                              <span className="badge badge-minimal" title={t.scanError}>{tr.scanReadError}</span>
                            )}
                            {draft?.nameMismatch && (
                              <span className="badge badge-mismatch" title={tr.nameMismatchBadge}>
                                <AlertTriangle size={11} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td title={t.filePath} className={draftName ? 'cell-draft' : undefined}>{draftName ?? t.fileName}</td>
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
          busy={Boolean(saveProgress)}
          selectedTracks={selectedTracks}
          drafts={drafts}
          playingPath={playerTrackPath}
          onUpdateSingleDraft={updateSingleDraft}
          onApplyBatchDraft={applyBatchDraft}
          onPlayTrack={startAutoPlay}
        />
      </main>

      <MiniPlayer
        lang={settings.language}
        track={playerTrack}
        autoPlayTrigger={autoPlayTrigger}
        hasPrev={playingVisibleIndex > 0}
        hasNext={playingVisibleIndex >= 0 && playingVisibleIndex < visibleTracks.length - 1}
        onPrev={() => {
          if (playingVisibleIndex > 0) startAutoPlay(visibleTracks[playingVisibleIndex - 1]);
        }}
        onNext={() => {
          if (playingVisibleIndex >= 0 && playingVisibleIndex < visibleTracks.length - 1) {
            startAutoPlay(visibleTracks[playingVisibleIndex + 1]);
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

      {updateModalOpen && (
        <UpdateModal
          open={updateModalOpen}
          lang={settings.language}
          initialInfo={updateInfo}
          onClose={() => setUpdateModalOpen(false)}
          onUpdatedInfo={setUpdateInfo}
        />
      )}
    </div>
  );
}
export default App;
