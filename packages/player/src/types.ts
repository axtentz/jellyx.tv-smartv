import type {
  JellyxChapter,
  JellyxSegment,
  JellyxSource,
  PerformanceBudget,
  SubtitleRenderMode,
  WebPlayerEngine,
} from '@jellyx/core';

export type { SubtitleRenderMode };

/**
 * Supported Smart TV & browser playback engines.
 */
export type PlayerEngineId = WebPlayerEngine;

/**
 * Unified finite-state machine states for the player controller.
 */
export type PlayerState =
  | 'IDLE'
  | 'LOADING'
  | 'READY'
  | 'PLAYING'
  | 'PAUSED'
  | 'BUFFERING'
  | 'RECONNECTING'
  | 'ENDED'
  | 'ERROR';

/**
 * Normalized media track descriptor across AVPlay, MSE, and HTML5 Video.
 */
export interface PlaybackTrack {
  id: string;
  index: number;
  type: 'audio' | 'subtitle' | 'video';
  language: string | null;
  title: string | null;
  codec: string | null;
  isExternal: boolean;
  url: string | null;
  isDefault: boolean;
  isForced: boolean;
}

/**
 * Timed plain-text subtitle cue produced by AssLiteParser or VTT/SRT parsers.
 */
export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

/**
 * Live playback diagnostics and engine selection telemetry.
 */
export interface PlayerTelemetry {
  engine: PlayerEngineId;
  selectionReason: string;
  fallbackReason: string | null;
  sourceId: string | null;
  resolution: string | null;
  codec: string | null;
  isHdr: boolean;
  videoBitrateBps: number | null;
  audioBitrateBps: number | null;
  bufferAheadSec: number;
  droppedFrames: number;
  isLiveTv: boolean;
  audioCodec?: string | null;
  audioChannels?: number | null;
  decodedFrames?: number;
  bandwidthEstimateBps?: number | null;
  liveLatencySec?: number | null;
  fps?: number | null;
  container?: string | null;
}

/**
 * High-level playback request passed to `PlayerController.load()`.
 */
export interface PlaybackRequest {
  itemId: string;
  itemType: 'movie' | 'episode' | 'channel';
  title: string;
  subtitleTitle?: string | null;
  sources: readonly JellyxSource[];
  chapters?: readonly JellyxChapter[];
  segments?: readonly JellyxSegment[];
  durationMs?: number | null;
  resumePositionMs?: number | null;
  isLiveTv?: boolean;
  liveStreamId?: string | null;
  playSessionId?: string | null;
  manualSourceIndex?: number | null;
  preferredEngine?: PlayerEngineId | null;
  forceVttLite?: boolean;
  externalAssUrl?: string | null;
  hasNextEpisode?: boolean;
  userAgent?: string | null;
  headers?: Readonly<Record<string, string>>;
}

/**
 * Low-level engine load payload constructed by `PlayerController`.
 */
export interface EngineLoadRequest {
  url: string;
  source: JellyxSource;
  startPositionMs: number;
  isLiveTv: boolean;
  mimeType?: string | null;
  userAgent?: string | null;
  headers?: Readonly<Record<string, string>>;
  performanceBudget?: PerformanceBudget;
  externalSubtitles?: readonly PlaybackTrack[];
}

export type PlayerErrorCategory = 'http' | 'network' | 'media' | 'codec' | 'timeout' | 'unknown';

export interface PlayerEngineError {
  code: string;
  message: string;
  category: PlayerErrorCategory;
  recoverable: boolean;
  httpStatus?: number;
}

export type PlayerEngineEvent =
  | { type: 'stateChange'; state: PlayerState }
  | {
      type: 'timeUpdate';
      positionMs: number;
      durationMs?: number | null;
      bufferedAheadMs?: number;
    }
  | { type: 'tracksChange'; tracks: PlaybackTrack[] }
  | { type: 'subtitleCue'; text: string | null; startMs?: number; endMs?: number }
  | { type: 'buffering'; isBuffering: boolean; progressPercent?: number }
  | { type: 'ended' }
  | { type: 'error'; error: PlayerEngineError };

export type PlayerEngineEventListener = (event: PlayerEngineEvent) => void;

/**
 * Common adapter contract implemented by AVPlay, MSE Live, and Native Video engines.
 */
export interface PlayerEngineAdapter {
  readonly engineId: PlayerEngineId;
  load(request: EngineLoadRequest): Promise<void>;
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  stop(): Promise<void> | void;
  seekTo(positionMs: number): Promise<void> | void;
  selectAudioTrack(trackId: string): Promise<void> | void;
  selectSubtitleTrack(trackId: string | null): Promise<void> | void;
  getTracks(): PlaybackTrack[];
  getCurrentTimeMs(): number;
  getBufferedAheadMs(): number;
  getTelemetry(): PlayerTelemetry;
  onEvent(listener: PlayerEngineEventListener): () => void;
  destroy(): Promise<void> | void;
}

/**
 * Observable controller state snapshot consumed by the Smart TV UI layer.
 */
export interface PlayerControllerSnapshot {
  state: PlayerState;
  title: string;
  subtitleTitle: string | null;
  positionMs: number;
  durationMs: number;
  bufferedAheadMs: number;
  tracks: PlaybackTrack[];
  activeAudioTrackId: string | null;
  activeSubtitleTrackId: string | null;
  activeSubtitleText: string | null;
  subtitleRenderMode: SubtitleRenderMode;
  isHdrActive: boolean;
  telemetry: PlayerTelemetry | null;
  activeSegment: JellyxSegment | null;
  nextEpisodeCountdownSec: number | null;
  isBlockedByConcurrentLimit: boolean;
  errorMessage: string | null;
  isLiveTv: boolean;
  liveStreamId: string | null;
}

/**
 * Persisted in-memory track preference across episode transitions and quality fallbacks.
 */
export interface SessionTrackPreference {
  disabled: boolean;
  language?: string | null;
  title?: string | null;
  fallbackIndex?: number | null;
}
