import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Music, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { Language, ScannedTrack } from '../types';

interface MiniPlayerProps {
  lang: Language;
  track: ScannedTrack | null;
  playTrigger: number;
  onPrev: () => void;
  onNext: () => void;
  hasPrev: boolean;
  hasNext: boolean;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function MiniPlayer({ lang, track, playTrigger, onPrev, onNext, hasPrev, hasNext }: MiniPlayerProps) {
  const tr = getTranslations(lang);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(null);

  // Clean up blob URLs whenever track changes or component unmounts (no Windows OS file locks!)
  useEffect(() => {
    let active = true;
    const revokeCurrent = () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };

    if (!track) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
      }
      revokeCurrent();
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setCoverDataUrl(null);
      return;
    }

    setError(null);
    setCurrentTime(0);
    setDuration(track.durationS ?? 0);
    setCoverDataUrl(null);

    if (track.hasCover) {
      invoke<string | null>('load_cover_preview', { filePath: track.filePath })
        .then((res) => {
          if (active) setCoverDataUrl(res);
        })
        .catch(() => {});
    }

    invoke<number[]>('read_audio_for_preview', { filePath: track.filePath })
      .then((bytes) => {
        if (!active) return;
        revokeCurrent();
        const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/mpeg' });
        const url = URL.createObjectURL(blob);
        blobUrlRef.current = url;
        if (audioRef.current) {
          audioRef.current.src = url;
          audioRef.current.volume = muted ? 0 : volume;
          void audioRef.current.play().then(() => {
            if (active) setIsPlaying(true);
          }).catch(() => {
            if (active) setIsPlaying(false);
          });
        }
      })
      .catch((err) => {
        if (active) {
          setError(`${tr.playerError}: ${String(err)}`);
          setIsPlaying(false);
        }
      });

    return () => {
      active = false;
      revokeCurrent();
    };
  }, [track?.filePath, playTrigger]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !track) return;
    if (audio.paused) {
      void audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  // Spacebar shortcut outside inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      if (!track) return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <footer className="player-bar">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (hasNext) onNext();
        }}
      />

      {/* Left: Track Info */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <div
          style={{
            width: 38,
            height: 38,
            borderRadius: 6,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {coverDataUrl ? (
            <img src={coverDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Music size={16} color="var(--text-muted)" />
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          {track ? (
            <>
              <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {track.tags.title || track.fileName}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {error || track.tags.artist || '—'}
              </div>
            </>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{tr.playerNoTrack}</div>
          )}
        </div>
      </div>

      {/* Center: Controls & Seek */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn" style={{ padding: '5px 8px' }} onClick={onPrev} disabled={!hasPrev} title={tr.playerPrev}>
            <SkipBack size={14} />
          </button>
          <button
            className="btn btn-primary"
            style={{ padding: '6px 14px', borderRadius: 999 }}
            onClick={togglePlay}
            disabled={!track}
            title={isPlaying ? tr.playerPause : tr.playerPlay}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button className="btn" style={{ padding: '5px 8px' }} onClick={onNext} disabled={!hasNext} title={tr.playerNext}>
            <SkipForward size={14} />
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', maxWidth: 460 }}>
          <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', width: 36, textAlign: 'right' }}>
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(duration, 1)}
            step={0.5}
            value={Math.min(currentTime, Math.max(duration, 1))}
            disabled={!track}
            onChange={(e) => {
              const next = Number(e.target.value);
              setCurrentTime(next);
              if (audioRef.current) audioRef.current.currentTime = next;
            }}
            style={{ flex: 1, accentColor: 'var(--accent-cyan)' }}
          />
          <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', width: 36 }}>
            {formatTime(duration)}
          </span>
        </div>
      </div>

      {/* Right: Volume */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button className="btn" style={{ padding: '5px 7px' }} onClick={() => setMuted((m) => !m)} type="button">
          {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={muted ? 0 : volume}
          onChange={(e) => {
            setVolume(Number(e.target.value));
            if (muted) setMuted(false);
          }}
          style={{ width: 88, accentColor: 'var(--accent-cyan)' }}
        />
      </div>
    </footer>
  );
}
