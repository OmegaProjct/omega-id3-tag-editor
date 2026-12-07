export type AttributeKey =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'trackNumber'
  | 'genre'
  | 'cover'
  | 'isrc';

export const ATTRIBUTE_KEYS: AttributeKey[] = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'trackNumber',
  'genre',
  'cover',
  'isrc',
];

export type RuleCondition = 'required' | 'missing' | 'ignore';
export type BucketId = 'complete' | 'partial' | 'minimal' | 'unassigned';
export type Language = 'de' | 'en';

export interface BucketRule {
  conditions: Record<AttributeKey, RuleCondition>;
  minPresent: number | null;
  maxPresent: number | null;
}

export interface RuleMatrixConfig {
  presetName: string;
  complete: BucketRule;
  partial: BucketRule;
  minimal: BucketRule;
  evaluationOrder: BucketId[];
}

export interface TrackMetadata {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year: string;
  trackNumber: string;
  genre: string;
  isrc: string;
  coverUrl: string;
  coverDataUrl?: string | null;
  coverMime?: string | null;
  coverWidth?: number | null;
  coverHeight?: number | null;
  coverBytes?: number | null;
}

export interface ScannedTrack {
  id: string;
  filePath: string;
  fileName: string;
  fileSize: number;
  durationS: number | null;
  tags: TrackMetadata;
  hasCover: boolean;
  bucket: BucketId;
  presentCount: number;
  scanError: string | null;
}

export interface TagCandidate {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year: string;
  trackNumber: string;
  genre: string;
  isrc: string;
  coverUrl: string;
  durationS: number | null;
  source: string;
  confidence: number;
  nameMismatch: boolean;
}

export interface LookupOutcome {
  filePath: string;
  best: TagCandidate | null;
  candidates: TagCandidate[];
  usedAudioFingerprint: boolean;
  fingerprintMatched: boolean;
  fallbackToText: boolean;
  nameMismatch: boolean;
  error: string | null;
}

export interface TrackDraft {
  fileNameStem?: string;
  metadata: TrackMetadata;
  candidates: TagCandidate[];
  customCoverPath?: string | null;
  customCoverBase64?: string | null;
  removeCover?: boolean;
  nameMismatch?: boolean;
  source?: string;
  confidence?: number;
}

export interface SaveOptions {
  overwriteExisting: boolean;
  renameFiles: boolean;
}

export interface TrackSaveResult {
  oldPath: string;
  newPath: string;
  success: boolean;
  error: string | null;
}

export interface AppSettings {
  language: Language;
  acoustidApiKey: string;
  vpsProxyUrl: string;
  minConfidence: number;
  providers: string[];
  audioFirst: boolean;
}

export interface BatchProgressEvent {
  completed: number;
  total: number;
  filePath: string;
  phase: 'fingerprint' | 'lookup' | 'saving' | 'done';
}

export type TrackWorkState = 'queued' | 'fingerprint' | 'lookup' | 'saving' | 'done';

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  assetName: string | null;
  assetSize: number | null;
  downloadUrl: string | null;
  releaseUrl: string;
  notes: string;
}

export interface UpdateProgressEvent {
  downloadedBytes: number;
  totalBytes: number | null;
}
