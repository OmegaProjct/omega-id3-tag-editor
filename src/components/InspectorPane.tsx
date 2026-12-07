import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Image as ImageIcon, Play, Search, Trash2, AlertTriangle, Check } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { Language, ScannedTrack, TagCandidate, TrackDraft, TrackMetadata } from '../types';

interface InspectorPaneProps {
  lang: Language;
  busy: boolean;
  selectedTracks: ScannedTrack[];
  drafts: Record<string, TrackDraft>;
  playingPath: string | null;
  onUpdateSingleDraft: (filePath: string, updater: (cur: TrackDraft) => TrackDraft) => void;
  onApplyBatchDraft: (patch: Partial<TrackMetadata>, customCoverBase64?: string | null) => void;
  onPlayTrack: (track: ScannedTrack) => void;
}

const EMPTY_META: TrackMetadata = {
  title: '',
  artist: '',
  album: '',
  albumArtist: '',
  year: '',
  trackNumber: '',
  genre: '',
  isrc: '',
  coverUrl: '',
};

export function InspectorPane({
  lang,
  busy,
  selectedTracks,
  drafts,
  playingPath,
  onUpdateSingleDraft,
  onApplyBatchDraft,
  onPlayTrack,
}: InspectorPaneProps) {
  const tr = getTranslations(lang);
  const single = selectedTracks.length === 1 ? selectedTracks[0] : null;
  const singleDraft = single ? drafts[single.filePath] : undefined;

  const [embeddedCover, setEmbeddedCover] = useState<string | null>(null);
  const [remoteCoverPreview, setRemoteCoverPreview] = useState<string | null>(null);
  const [searchArtist, setSearchArtist] = useState('');
  const [searchTitle, setSearchTitle] = useState('');
  const [searching, setSearching] = useState(false);
  const searchRequest = useRef(0);
  const coverRequest = useRef(0);
  const [searchError, setSearchError] = useState(false);
  const [manualResults, setManualResults] = useState<TagCandidate[]>([]);

  // Batch edit fields
  const [batchFields, setBatchFields] = useState<Partial<TrackMetadata>>({});
  const [coverError, setCoverError] = useState(false);
  const [batchCoverB64, setBatchCoverB64] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setEmbeddedCover(null);
    coverRequest.current += 1;
    setCoverError(false);
    setRemoteCoverPreview(null);
    searchRequest.current += 1;
    setSearching(false);
    setSearchError(false);
    setManualResults([]);

    if (!single) return;

    const currentMeta = singleDraft?.metadata ?? single.tags;
    setSearchArtist(currentMeta.artist || '');
    setSearchTitle(currentMeta.title || single.fileName.replace(/\.mp3$/i, ''));

    if (single.hasCover) {
      invoke<string | null>('load_cover_preview', { filePath: single.filePath })
        .then((res) => {
          if (active) setEmbeddedCover(res);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      searchRequest.current += 1;
    };
  }, [single?.filePath, single?.id]);

  const draftCoverUrl = singleDraft?.metadata.coverUrl || '';
  useEffect(() => {
    let active = true;
    if (!draftCoverUrl || singleDraft?.customCoverBase64 || singleDraft?.removeCover) {
      setRemoteCoverPreview(null);
      return;
    }
    invoke<string>('load_remote_cover_preview', { coverUrl: draftCoverUrl })
      .then((dataUrl) => {
        if (active) setRemoteCoverPreview(dataUrl);
      })
      .catch(() => {
        if (active) setRemoteCoverPreview(null);
      });
    return () => {
      active = false;
    };
  }, [draftCoverUrl, singleDraft?.customCoverBase64, singleDraft?.removeCover]);

  if (selectedTracks.length === 0) {
    return (
      <aside className="inspector-pane" inert={busy}>
        <div style={{ color: 'var(--text-secondary)', marginTop: 24, textAlign: 'center' }}>
          {tr.inspectorEmpty}
        </div>
      </aside>
    );
  }

  const coverPicker = (onLoad: (dataUrl: string) => void) => (
    <label className="btn cover-picker">
      <ImageIcon size={14} aria-hidden="true" /> {tr.chooseCover}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          const request = ++coverRequest.current;
          setCoverError(file.size > 8 * 1024 * 1024);
          if (file.size > 8 * 1024 * 1024) return;
          const reader = new FileReader();
          reader.onerror = () => { if (request === coverRequest.current) setCoverError(true); };
          reader.onload = () => {
            if (request === coverRequest.current && typeof reader.result === 'string') onLoad(reader.result);
          };
          reader.readAsDataURL(file);
        }}
      />
    </label>
  );

  if (!single) {
    return (
      <aside className="inspector-pane" inert={busy}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            {tr.inspectorBatch} ({selectedTracks.length})
          </h3>
        </div>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>{tr.clearBatchHint}</p>

        {(['artist', 'album', 'albumArtist', 'year', 'genre'] as const).map((field) => (
          <label key={field} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontWeight: 600 }}>
              {tr.attributes[field]}
            </span>
            <input
              className="input"
              value={batchFields[field] ?? ''}
              onChange={(e) => setBatchFields((prev) => ({ ...prev, [field]: e.target.value }))}
            />
          </label>
        ))}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontWeight: 600 }}>Cover</span>
          {batchCoverB64 && (
            <img
              src={batchCoverB64}
              alt="Batch Cover"
              style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border-strong)' }}
            />
          )}
          {coverPicker(setBatchCoverB64)}
          {coverError && <p className="cover-error" role="alert">{tr.coverReadError}</p>}
        </div>

        <button
          className="btn btn-primary"
          type="button"
          onClick={() => {
            onApplyBatchDraft(batchFields, batchCoverB64);
            setBatchFields({});
            setBatchCoverB64(null);
          }}
        >
          <Check size={15} /> {tr.applyBatch}
        </button>
      </aside>
    );
  }

  const originalStem = single.fileName.replace(/\.mp3$/i, '');
  const activeMeta: TrackMetadata = singleDraft?.metadata ?? single.tags;
  const activeCover = singleDraft?.removeCover
    ? null
    : singleDraft?.customCoverBase64 || remoteCoverPreview || embeddedCover;

  const ensureDraft = (cur: TrackDraft | undefined): TrackDraft =>
    cur ?? {
      metadata: { ...single.tags },
      candidates: [],
    };

  const setField = (field: keyof TrackMetadata, val: string) => {
    onUpdateSingleDraft(single.filePath, (cur) => {
      const base = ensureDraft(cur);
      return {
        ...base,
        metadata: { ...base.metadata, [field]: val },
      };
    });
  };

  const applyCandidate = (cand: TagCandidate) => {
    onUpdateSingleDraft(single.filePath, (cur) => {
      const base = ensureDraft(cur);
      return {
        ...base,
        nameMismatch: cand.nameMismatch,
        source: cand.source,
        confidence: cand.confidence,
        removeCover: false,
        customCoverBase64: null,
        customCoverPath: null,
        metadata: {
          ...base.metadata,
          title: cand.title || base.metadata.title,
          artist: cand.artist || base.metadata.artist,
          album: cand.album || base.metadata.album,
          albumArtist: cand.albumArtist || base.metadata.albumArtist,
          year: cand.year || base.metadata.year,
          trackNumber: cand.trackNumber || base.metadata.trackNumber,
          genre: cand.genre || base.metadata.genre,
          isrc: cand.isrc || base.metadata.isrc,
          coverUrl: cand.coverUrl || base.metadata.coverUrl,
        },
      };
    });
  };

  const runManualSearch = async () => {
    const request = ++searchRequest.current;
    setSearching(true);
    setSearchError(false);
    setManualResults([]);
    try {
      const res = await invoke<TagCandidate[]>('search_online_candidates', {
        artist: searchArtist,
        title: searchTitle,
      });
      if (request === searchRequest.current) setManualResults(res);
    } catch {
      if (request === searchRequest.current) setSearchError(true);
    } finally {
      if (request === searchRequest.current) setSearching(false);
    }
  };

  const allCandidates = manualResults.length > 0 ? manualResults : singleDraft?.candidates ?? [];

  return (
    <aside className="inspector-pane" inert={busy}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{tr.inspectorSingle}</h3>

        </div>
        <button
          className="btn"
          type="button"
          onClick={() => onPlayTrack(single)}
          title={tr.playerPlay}
          style={{
            borderColor: playingPath === single.filePath ? 'var(--accent-cyan)' : undefined,
          }}
        >
          <Play size={14} />
        </button>
      </div>

      <label className="file-name-field">
        <span>{tr.fileNameLabel}</span>
        <span className="file-name-input">
          <input
            className="input"
            value={singleDraft?.fileNameStem ?? originalStem}
            title={single.filePath}
            maxLength={250}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onUpdateSingleDraft(single.filePath, (draft) => ({
                ...draft,
                fileNameStem: value === originalStem ? undefined : value,
              }));
            }}
            onBlur={(event) => {
              const value = event.currentTarget.value.replace(/\.mp3$/i, '');
              if (value !== event.currentTarget.value) {
                onUpdateSingleDraft(single.filePath, (draft) => ({
                  ...draft,
                  fileNameStem: value === originalStem ? undefined : value,
                }));
              }
            }}
          />
          <span aria-hidden="true">.mp3</span>
        </span>
      </label>

      {singleDraft?.nameMismatch && (
        <div className="badge badge-mismatch" style={{ padding: '7px 10px', justifyContent: 'flex-start' }}>
          <AlertTriangle size={14} />
          <span>{tr.nameMismatchBadge}</span>
        </div>
      )}

      {/* Cover Box */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <div
          style={{
            width: 96,
            height: 96,
            borderRadius: 8,
            border: '1px solid var(--border-strong)',
            background: '#0c0f16',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {activeCover ? (
            <img src={activeCover} alt="Cover" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <ImageIcon size={28} color="var(--text-muted)" />
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
          {coverPicker((dataUrl) => {
            onUpdateSingleDraft(single.filePath, (cur) => ({
              ...ensureDraft(cur),
              customCoverBase64: dataUrl,
              customCoverPath: null,
              removeCover: false,
            }));
          })}
          {coverError && <p className="cover-error" role="alert">{tr.coverReadError}</p>}
          {(activeCover || single.hasCover) && (
            <button
              className="btn btn-danger"
              type="button"
              style={{ justifyContent: 'center', fontSize: 12 }}
              onClick={() =>
                onUpdateSingleDraft(single.filePath, (cur) => ({
                  ...ensureDraft(cur),
                  removeCover: true,
                  customCoverBase64: null,
                  customCoverPath: null,
                  metadata: { ...ensureDraft(cur).metadata, coverUrl: '' },
                }))
              }
            >
              <Trash2 size={13} /> {tr.removeCover}
            </button>
          )}
        </div>
      </div>

      {/* Editable Tag Fields */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {(
          [
            ['title', 2],
            ['artist', 2],
            ['album', 2],
            ['albumArtist', 2],
            ['year', 1],
            ['trackNumber', 1],
            ['genre', 1],
            ['isrc', 1],
          ] as Array<[keyof TrackMetadata, number]>
        ).map(([field, span]) => (
          <label
            key={field}
            style={{
              gridColumn: span === 2 ? 'span 2' : 'span 1',
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
              {tr.attributes[field as keyof typeof tr.attributes] ?? field}
            </span>
            <input
              className="input"
              value={(activeMeta[field] as string) ?? EMPTY_META[field] ?? ''}
              onChange={(e) => setField(field, e.target.value)}
            />
          </label>
        ))}
      </div>

      {/* Manual Online Search */}
      <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{tr.onlineSearchTitle}</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input"
            placeholder={tr.attributes.artist}
            value={searchArtist}
            onChange={(e) => setSearchArtist(e.target.value)}
          />
          <input
            className="input"
            placeholder={tr.attributes.title}
            value={searchTitle}
            onChange={(e) => setSearchTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runManualSearch();
            }}
          />
          <button className="btn btn-primary" type="button" onClick={() => void runManualSearch()} disabled={searching}>
            <Search size={14} />
          </button>
        </div>

        {searchError && <p role="alert">{tr.searchFailed}</p>}
      {allCandidates.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{tr.candidatesTitle}</div>
            {allCandidates.map((cand, idx) => (
              <div
                key={`${cand.source}-${cand.title}-${idx}`}
                style={{
                  padding: '8px 10px',
                  borderRadius: 7,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {cand.artist} — {cand.title}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    {cand.album || '—'} {cand.year ? `(${cand.year})` : ''} · {cand.source} ·{' '}
                    {Math.round(cand.confidence * 100)}%
                  </div>
                </div>
                <button className="btn" type="button" style={{ padding: '4px 8px', fontSize: 11.5 }} onClick={() => applyCandidate(cand)}>
                  {tr.applyCandidate}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
