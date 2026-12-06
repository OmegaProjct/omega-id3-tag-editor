import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Image as ImageIcon, Play, Search, Trash2, AlertTriangle, Check } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { Language, ScannedTrack, TagCandidate, TrackDraft, TrackMetadata } from '../types';

interface InspectorPaneProps {
  lang: Language;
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
  const [manualResults, setManualResults] = useState<TagCandidate[]>([]);

  // Batch edit fields
  const [batchFields, setBatchFields] = useState<Partial<TrackMetadata>>({});
  const [batchCoverB64, setBatchCoverB64] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setEmbeddedCover(null);
    setRemoteCoverPreview(null);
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
    };
  }, [single?.filePath]);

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
      <aside className="inspector-pane">
        <div style={{ color: 'var(--text-secondary)', marginTop: 24, textAlign: 'center' }}>
          {tr.inspectorEmpty}
        </div>
      </aside>
    );
  }

  const pickImageAsDataUrl = async (): Promise<string | null> => {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: 'Cover', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (!selected || typeof selected !== 'string') return null;
    // Load via backend as remote/local or FileReader? Wait: we can use customCoverPath directly, or let's read via <input type="file">!
    return selected;
  };

  if (!single) {
    return (
      <aside className="inspector-pane">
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
          <label className="btn" style={{ justifyContent: 'center' }}>
            <ImageIcon size={14} /> {tr.chooseCover}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => setBatchCoverB64(typeof reader.result === 'string' ? reader.result : null);
                reader.readAsDataURL(file);
              }}
            />
          </label>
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
    setSearching(true);
    try {
      const res = await invoke<TagCandidate[]>('search_online_candidates', {
        artist: searchArtist,
        title: searchTitle,
      });
      setManualResults(res);
    } finally {
      setSearching(false);
    }
  };

  const allCandidates = manualResults.length > 0 ? manualResults : singleDraft?.candidates ?? [];

  return (
    <aside className="inspector-pane">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{tr.inspectorSingle}</h3>
          <div
            style={{
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={single.fileName}
          >
            {single.fileName}
          </div>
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
          <label className="btn" style={{ justifyContent: 'center', fontSize: 12 }}>
            <ImageIcon size={13} /> {tr.chooseCover}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  const dataUrl = typeof reader.result === 'string' ? reader.result : null;
                  if (!dataUrl) return;
                  onUpdateSingleDraft(single.filePath, (cur) => ({
                    ...ensureDraft(cur),
                    customCoverBase64: dataUrl,
                    customCoverPath: null,
                    removeCover: false,
                  }));
                };
                reader.readAsDataURL(file);
              }}
            />
          </label>
          <button
            className="btn"
            type="button"
            style={{ justifyContent: 'center', fontSize: 12 }}
            onClick={async () => {
              const chosen = await pickImageAsDataUrl();
              if (!chosen) return;
              onUpdateSingleDraft(single.filePath, (cur) => ({
                ...ensureDraft(cur),
                customCoverPath: chosen,
                customCoverBase64: null,
                removeCover: false,
              }));
            }}
          >
            {tr.chooseCover} (PC)
          </button>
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
