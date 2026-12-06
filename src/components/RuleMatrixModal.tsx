import { useMemo, useState } from 'react';
import { X, RotateCcw } from 'lucide-react';
import { getTranslations } from '../i18n';
import {
  ATTRIBUTE_KEYS,
  type AttributeKey,
  type BucketId,
  type Language,
  type RuleCondition,
  type RuleMatrixConfig,
  type ScannedTrack,
} from '../types';

interface RuleMatrixModalProps {
  open: boolean;
  lang: Language;
  config: RuleMatrixConfig;
  tracks: ScannedTrack[];
  onClose: () => void;
  onSave: (next: RuleMatrixConfig) => void;
}

function makeDefaultConfig(): RuleMatrixConfig {
  const base = (): Record<AttributeKey, RuleCondition> => ({
    title: 'ignore',
    artist: 'ignore',
    album: 'ignore',
    albumArtist: 'ignore',
    year: 'ignore',
    trackNumber: 'ignore',
    genre: 'ignore',
    cover: 'ignore',
    isrc: 'ignore',
  });
  const completeConds = base();
  completeConds.title = 'required';
  completeConds.artist = 'required';
  completeConds.album = 'required';
  completeConds.year = 'required';
  completeConds.cover = 'required';

  return {
    presetName: 'Standard',
    complete: { conditions: completeConds, minPresent: null, maxPresent: null },
    minimal: { conditions: base(), minPresent: null, maxPresent: 1 },
    partial: { conditions: base(), minPresent: 1, maxPresent: null },
    evaluationOrder: ['complete', 'minimal', 'partial'],
  };
}

function isAttrPresentLocal(t: ScannedTrack, key: AttributeKey): boolean {
  switch (key) {
    case 'title':
      return t.tags.title.trim().length > 0;
    case 'artist':
      return t.tags.artist.trim().length > 0;
    case 'album':
      return t.tags.album.trim().length > 0;
    case 'albumArtist':
      return t.tags.albumArtist.trim().length > 0;
    case 'year':
      return t.tags.year.trim().length > 0;
    case 'trackNumber':
      return t.tags.trackNumber.trim().length > 0;
    case 'genre':
      return t.tags.genre.trim().length > 0;
    case 'cover':
      return t.hasCover;
    case 'isrc':
      return t.tags.isrc.trim().length > 0;
  }
}

function previewClassify(cfg: RuleMatrixConfig, t: ScannedTrack): BucketId {
  const presentCount = ATTRIBUTE_KEYS.filter((k) => isAttrPresentLocal(t, k)).length;
  const checkRule = (rule: RuleMatrixConfig['complete']) => {
    if (rule.minPresent !== null && presentCount < rule.minPresent) return false;
    if (rule.maxPresent !== null && presentCount > rule.maxPresent) return false;
    for (const key of ATTRIBUTE_KEYS) {
      const cond = rule.conditions[key] ?? 'ignore';
      const has = isAttrPresentLocal(t, key);
      if (cond === 'required' && !has) return false;
      if (cond === 'missing' && has) return false;
    }
    return true;
  };
  for (const b of cfg.evaluationOrder) {
    if (b === 'complete' && checkRule(cfg.complete)) return 'complete';
    if (b === 'minimal' && checkRule(cfg.minimal)) return 'minimal';
    if (b === 'partial' && checkRule(cfg.partial)) return 'partial';
  }
  return 'unassigned';
}

export function RuleMatrixModal({ open, lang, config, tracks, onClose, onSave }: RuleMatrixModalProps) {
  const tr = getTranslations(lang);
  const [draft, setDraft] = useState<RuleMatrixConfig>(() => structuredClone(config));

  const previewCounts = useMemo(() => {
    const counts: Record<BucketId, number> = {
      complete: 0,
      partial: 0,
      minimal: 0,
      unassigned: 0,
    };
    for (const track of tracks) {
      counts[previewClassify(draft, track)] += 1;
    }
    return counts;
  }, [draft, tracks]);

  if (!open) return null;

  const setCondition = (bucket: 'complete' | 'partial' | 'minimal', key: AttributeKey, cond: RuleCondition) => {
    setDraft((prev) => ({
      ...prev,
      [bucket]: {
        ...prev[bucket],
        conditions: {
          ...prev[bucket].conditions,
          [key]: cond,
        },
      },
    }));
  };

  const setBound = (bucket: 'complete' | 'partial' | 'minimal', field: 'minPresent' | 'maxPresent', val: string) => {
    const parsed = val.trim() === '' ? null : Math.max(0, Math.min(9, Number(val)));
    setDraft((prev) => ({
      ...prev,
      [bucket]: {
        ...prev[bucket],
        [field]: Number.isFinite(parsed) ? parsed : null,
      },
    }));
  };

  const bucketKeys: Array<'complete' | 'partial' | 'minimal'> = ['complete', 'partial', 'minimal'];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr.ruleMatrix}>
      <div className="modal-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>{tr.ruleMatrix}</h2>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 12 }}>{tr.rulesHint}</p>
          </div>
          <button className="btn" onClick={onClose} aria-label={tr.close}>
            <X size={16} />
          </button>
        </div>

        {tracks.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            <span className="badge badge-complete">
              {tr.complete}: {previewCounts.complete}
            </span>
            <span className="badge badge-partial">
              {tr.partial}: {previewCounts.partial}
            </span>
            <span className="badge badge-minimal">
              {tr.minimal}: {previewCounts.minimal}
            </span>
            {previewCounts.unassigned > 0 && (
              <span className="badge badge-unassigned">
                {tr.unassigned}: {previewCounts.unassigned}
              </span>
            )}
          </div>
        )}

        <table className="track-table" style={{ border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
          <thead>
            <tr>
              <th>{tr.columns.status}</th>
              {bucketKeys.map((bk) => (
                <th key={bk}>{tr.buckets[bk]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ATTRIBUTE_KEYS.map((attr) => (
              <tr key={attr} style={{ cursor: 'default' }}>
                <td style={{ fontWeight: 600 }}>{tr.attributes[attr]}</td>
                {bucketKeys.map((bk) => {
                  const current = draft[bk].conditions[attr] ?? 'ignore';
                  return (
                    <td key={bk}>
                      <select
                        className="input"
                        value={current}
                        onChange={(e) => setCondition(bk, attr, e.target.value as RuleCondition)}
                        style={{
                          padding: '4px 8px',
                          borderColor:
                            current === 'required'
                              ? 'rgba(16, 185, 129, 0.55)'
                              : current === 'missing'
                                ? 'rgba(244, 63, 94, 0.55)'
                                : 'var(--border-subtle)',
                        }}
                      >
                        <option value="ignore">{tr.conditions.ignore}</option>
                        <option value="required">{tr.conditions.required}</option>
                        <option value="missing">{tr.conditions.missing}</option>
                      </select>
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr style={{ cursor: 'default', background: '#0e1119' }}>
              <td style={{ fontWeight: 600 }}>{tr.minPresent} / {tr.maxPresent}</td>
              {bucketKeys.map((bk) => (
                <td key={bk}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="number"
                      min={0}
                      max={9}
                      className="input"
                      placeholder={tr.minPresent}
                      value={draft[bk].minPresent ?? ''}
                      onChange={(e) => setBound(bk, 'minPresent', e.target.value)}
                      style={{ width: 78, padding: '4px 6px' }}
                    />
                    <input
                      type="number"
                      min={0}
                      max={9}
                      className="input"
                      placeholder={tr.maxPresent}
                      value={draft[bk].maxPresent ?? ''}
                      onChange={(e) => setBound(bk, 'maxPresent', e.target.value)}
                      style={{ width: 78, padding: '4px 6px' }}
                    />
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, gap: 10 }}>
          <button
            className="btn"
            onClick={() => setDraft(makeDefaultConfig())}
            type="button"
          >
            <RotateCcw size={14} /> {tr.resetRules}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={onClose} type="button">
              {tr.close}
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
            >
              {tr.saveRules}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
