/**
 * Structural playback contracts for `@jellyx/ui`.
 *
 * Designed to compile autonomously in parallel with `@jellyx/player` and connect
 * directly to `PlayerController` without requiring runtime coupling.
 */

export type PlayerEngineKind = 'AVPLAY_TIZEN' | 'MSE_LIVE_TV' | 'NATIVE_VIDEO' | 'LIBMPV_DESKTOP';

export type PlayerLifecycleState =
  | 'IDLE'
  | 'LOADING'
  | 'BUFFERING'
  | 'READY'
  | 'PLAYING'
  | 'PAUSED'
  | 'ENDED'
  | 'ERROR';

export type PlaybackTrackType = 'VIDEO' | 'AUDIO' | 'SUBTITLE';

export type SubtitleRenderPreference = 'auto' | 'vtt_lite';

export type ActiveSubtitleRenderMode = 'JASSUB' | 'VTT_LITE' | 'NATIVE_TEXT' | 'OFF';

export interface PlaybackTrack {
  readonly id: string;
  readonly index: number;
  readonly type: PlaybackTrackType;
  readonly label: string;
  readonly language?: string | null;
  readonly codec?: string | null;
  readonly isDefault?: boolean;
  readonly isForced?: boolean;
  readonly isExternal?: boolean;
  readonly channels?: number | null;
  readonly bitrate?: number | null;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly videoRangeType?: string | null;
  readonly deliveryUrl?: string | null;
}

export interface PlaybackSegmentMarker {
  readonly type: 'INTRO' | 'OUTRO';
  readonly startMs: number;
  readonly endMs: number;
}

export interface PlaybackChapterMarker {
  readonly startPositionMs: number;
  readonly name?: string | null;
}

export interface PlaybackRequest {
  readonly itemId: string;
  readonly itemKind: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly mediaSourceId?: string | null;
  readonly sourceUrl: string;
  readonly liveStreamId?: string | null;
  readonly playSessionId?: string | null;
  readonly isLiveTv: boolean;
  readonly startPositionMs?: number;
  readonly durationMs?: number;
  readonly audioTrackIndex?: number | null;
  readonly subtitleTrackIndex?: number | null;
  readonly preferredAudioLanguage?: string | null;
  readonly preferredSubtitleLanguage?: string | null;
  readonly preferredEngine?: PlayerEngineKind | null;
  readonly subtitleMode?: SubtitleRenderPreference;
  readonly seriesId?: string | null;
  readonly seasonId?: string | null;
  readonly nextEpisodeId?: string | null;
  readonly nextEpisodeTitle?: string | null;
  readonly backdropUrl?: string | null;
  readonly chapters?: readonly PlaybackChapterMarker[];
  readonly segments?: readonly PlaybackSegmentMarker[];
}

export interface PlayerSubtitleCue {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly isAssOverlay?: boolean;
}

export interface PlayerTelemetry {
  readonly engine: PlayerEngineKind;
  readonly codecVideo: string | null;
  readonly codecAudio: string | null;
  readonly resolution: string | null;
  readonly fps?: number | null;
  readonly audioChannels?: number | null;
  readonly container?: string | null;
  readonly videoBitrateBps: number | null;
  readonly audioBitrateBps: number | null;
  readonly bandwidthEstimateBps: number | null;
  readonly droppedFrames: number;
  readonly decodedFrames: number;
  readonly bufferAheadSec: number;
  readonly liveLatencySec: number | null;
  readonly isDirectPlay: boolean;
  readonly subtitleRenderMode: ActiveSubtitleRenderMode;
  readonly hdrMode: string | null;
  readonly ramTier: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly reconnectCount: number;
}

export interface PlayerControllerSnapshot {
  readonly state: PlayerLifecycleState;
  readonly isPlaying: boolean;
  readonly isBuffering: boolean;
  readonly isLiveTv: boolean;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly bufferedMs: number;
  readonly volume: number;
  readonly isMuted: boolean;
  readonly playbackRate: number;
  readonly activeAudioTrackIndex: number | null;
  readonly activeSubtitleTrackIndex: number | null;
  readonly audioTracks: readonly PlaybackTrack[];
  readonly subtitleTracks: readonly PlaybackTrack[];
  readonly activeSubtitleCue: PlayerSubtitleCue | null;
  readonly activeSegment: PlaybackSegmentMarker | null;
  readonly liveChannelEpg?: {
    readonly currentTitle?: string;
    readonly nextTitle?: string;
    readonly remainingMin?: number;
  } | null;
  readonly telemetry: PlayerTelemetry;
  readonly errorMessage: string | null;
  readonly isBlockedByConcurrentLimit?: boolean;
}

export interface PlayerController {
  getSnapshot(): PlayerControllerSnapshot;
  subscribe(listener: (snapshot: PlayerControllerSnapshot) => void): () => void;
  attachSurface?(element: HTMLElement | HTMLVideoElement | null): void | Promise<void>;
  attachSubtitleCanvas?(canvas: HTMLCanvasElement | null): void | Promise<void>;
  load(request: PlaybackRequest): Promise<void>;
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  togglePlayPause(): Promise<void> | void;
  stop(): Promise<void> | void;
  seekTo(positionMs: number): Promise<void> | void;
  seekBy(deltaMs: number): Promise<void> | void;
  selectAudioTrack(index: number): Promise<void> | void;
  selectSubtitleTrack(index: number | null): Promise<void> | void;
  setMuted?(muted: boolean): void;
  setVolume?(volume: number): void;
  setPlaybackRate?(rate: number): void;
  setZoomMode?(mode: 'contain' | 'fill' | 'zoom219'): Promise<void> | void;
  toggleFullscreen?(): Promise<void> | void;
  setSubtitleRenderPreference?(mode: SubtitleRenderPreference): void;
  skipActiveSegment?(): Promise<void> | void;
  suspend?(): Promise<void> | void;
  forceStop?(reason?: string): Promise<void> | void;
  resetConcurrentBlock?(): void;
  setOsdLayout?(mode: 'hidden' | 'docked' | 'collapsed', controlsHeight?: number): void;
  onSurfaceActivity?(listener: () => void): () => void;
  setFloatingMiniPlayer?(enabled: boolean): Promise<boolean> | void;
  isFloatingMiniPlayer?(): boolean;
  onFloatingMiniPlayerChange?(listener: (active: boolean) => void): () => void;
  startWindowDrag?(): void;
  dispose(): Promise<void> | void;
}
