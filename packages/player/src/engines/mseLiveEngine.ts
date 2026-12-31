import { getPerformanceBudget, type PerformanceBudget, type RamProfileTier } from '@jellyx/core';
import type {
  EngineLoadRequest,
  PlaybackTrack,
  PlayerEngineAdapter,
  PlayerEngineEventListener,
  PlayerEngineId,
  PlayerState,
  PlayerTelemetry,
} from '../types';
import {
  buildBaseTelemetry,
  createEngineError,
  EngineEventBus,
  mapJellyxStreamsToTracks,
} from './baseEngine';
import {
  computeBufferedAheadMs,
  isPlayAbortError,
  isPlayAutoplayOrAbortError,
  type VideoElementLike,
} from './nativeVideoEngine';

export interface MseDiscontinuityInfo {
  seq?: number;
  ptsMs?: number;
}

export interface MseLevelInfo {
  width?: number;
  height?: number;
  bitrateBps?: number;
  codec?: string;
}

export interface MseDriverErrorEvent {
  type: 'network' | 'media' | 'other';
  fatal: boolean;
  details: string;
  httpStatus?: number;
}

export interface MseDriverCallbacks {
  onManifestLoaded?: (tracks?: PlaybackTrack[]) => void;
  onTracksUpdated?: (tracks: PlaybackTrack[]) => void;
  onDiscontinuity?: (info?: MseDiscontinuityInfo) => void;
  onLevelSwitched?: (info: MseLevelInfo) => void;
  onError: (error: MseDriverErrorEvent) => void;
}

export interface MseDriverInitOptions {
  videoElement: VideoElementLike;
  url: string;
  isLiveTv: boolean;
  maxBufferMb: number;
  maxBufferSec: number;
  maxMaxBufferSec: number;
  userAgent?: string | null;
  headers?: Readonly<Record<string, string>>;
  callbacks: MseDriverCallbacks;
}

/**
 * Minimal MSE driver interface compatible with lazy-loaded `hls.js` or `Shaka Player`.
 */
export interface MseDriver {
  load(url: string): Promise<void> | void;
  startLoad?(startPositionSec?: number): void;
  recoverMediaError?(): void;
  swapAudioCodec?(): void;
  selectAudioTrack?(trackIndex: number): void;
  selectSubtitleTrack?(trackIndex: number): void;
  getRuntimeStats?: () => {
    bandwidthEstimateBps?: number | null;
    liveLatencySec?: number | null;
    currentLevelBitrateBps?: number | null;
    videoCodec?: string | null;
    audioCodec?: string | null;
    width?: number | null;
    height?: number | null;
    fps?: number | null;
  };
  destroy(): Promise<void> | void;
}

export type MseDriverFactory = (
  options: MseDriverInitOptions,
) => Promise<MseDriver> | MseDriver;

export interface MseLiveEngineOptions {
  videoElement?: VideoElementLike;
  driverFactory: MseDriverFactory;
  ramTier?: RamProfileTier;
  performanceBudget?: PerformanceBudget;
  maxNetworkRetries?: number;
  maxMediaRetries?: number;
}

/**
 * MSE Live TV playback engine for Threadfin HLS `.m3u8` streams.
 * Uses a lazy/injectable `MseDriverFactory` so heavy MSE libraries stay out of the core bundle.
 */
export class MseLiveEngine implements PlayerEngineAdapter {
  readonly engineId: PlayerEngineId = 'MSE_LIVE_TV';

  private readonly bus = new EngineEventBus();
  private readonly video: VideoElementLike;
  private readonly driverFactory: MseDriverFactory;
  private readonly defaultBudget: PerformanceBudget;
  private readonly maxNetworkRetries: number;
  private readonly maxMediaRetries: number;

  private driver: MseDriver | null = null;
  private state: PlayerState = 'IDLE';
  private tracks: PlaybackTrack[] = [];
  private currentRequest: EngineLoadRequest | null = null;
  private telemetry: PlayerTelemetry = buildBaseTelemetry('MSE_LIVE_TV', null);
  private networkRecoveryAttempts = 0;
  private mediaRecoveryAttempts = 0;
  private discontinuityCount = 0;
  private wantPlay = false;
  private destroyed = false;
  private boundListeners: Array<{ type: string; fn: (event?: unknown) => void }> = [];

  constructor(options: MseLiveEngineOptions) {
    this.video = options.videoElement ?? this.createDefaultVideoElement();
    this.driverFactory = options.driverFactory;
    this.defaultBudget =
      options.performanceBudget ?? getPerformanceBudget(options.ramTier ?? 'LOW');
    this.maxNetworkRetries = options.maxNetworkRetries ?? 2;
    this.maxMediaRetries = options.maxMediaRetries ?? 2;
    this.attachVideoEvents();
  }

  private createDefaultVideoElement(): VideoElementLike {
    const doc = (globalThis as unknown as { document?: { createElement?: (tag: string) => unknown } }).document;
    if (!doc || typeof doc.createElement !== 'function') {
      throw new Error('MseLiveEngine requires a videoElement when document is unavailable');
    }
    return doc.createElement('video') as VideoElementLike;
  }

  private setState(next: PlayerState): void {
    if (this.state === next) return;
    this.state = next;
    this.bus.emit({ type: 'stateChange', state: next });
  }

  private addVideoListener(type: string, fn: (event?: unknown) => void): void {
    this.video.addEventListener(type, fn);
    this.boundListeners.push({ type, fn });
  }

  private async ensurePlaybackStarted(): Promise<void> {
    if (!this.wantPlay || this.destroyed) return;
    if (this.video.buffered && this.video.buffered.length > 0) {
      try {
        const bufStart = this.video.buffered.start(0);
        const bufEnd = this.video.buffered.end(this.video.buffered.length - 1);
        if (
          Number.isFinite(bufStart) &&
          Number.isFinite(bufEnd) &&
          this.video.currentTime < bufStart
        ) {
          this.video.currentTime = Math.min(bufEnd, bufStart + 0.05);
        }
      } catch {
        // Ignore out-of-range TimeRanges access
      }
    }
    if (this.video.paused) {
      try {
        const res = this.video.play();
        if (res && typeof (res as Promise<void>).then === 'function') {
          await res;
        }
        this.setState('PLAYING');
      } catch (err) {
        if (!isPlayAutoplayOrAbortError(err)) {
          throw err;
        }
        if (isPlayAbortError(err)) {
          return;
        }
        try {
          this.video.muted = true;
          const mutedRes = this.video.play();
          if (mutedRes && typeof (mutedRes as Promise<void>).then === 'function') {
            await mutedRes;
          }
          this.setState('PLAYING');
        } catch (mutedErr) {
          if (isPlayAutoplayOrAbortError(mutedErr)) {
            this.setState('PAUSED');
            return;
          }
          throw mutedErr;
        }
      }
    }
  }

  private attachVideoEvents(): void {
    this.addVideoListener('loadedmetadata', () => {
      void this.ensurePlaybackStarted();
    });

    this.addVideoListener('loadeddata', () => {
      void this.ensurePlaybackStarted();
    });

    this.addVideoListener('canplay', () => {
      if (this.state === 'LOADING' || this.state === 'BUFFERING') {
        this.bus.emit({ type: 'buffering', isBuffering: false });
        this.setState(this.video.paused ? 'READY' : 'PLAYING');
      }
      void this.ensurePlaybackStarted();
    });

    this.addVideoListener('playing', () => {
      this.networkRecoveryAttempts = 0;
      this.mediaRecoveryAttempts = 0;
      this.bus.emit({ type: 'buffering', isBuffering: false });
      this.setState('PLAYING');
    });

    this.addVideoListener('pause', () => {
      if (!this.video.ended && this.state !== 'IDLE' && this.state !== 'ENDED') {
        this.setState('PAUSED');
      }
    });

    this.addVideoListener('waiting', () => {
      if (this.state !== 'IDLE' && this.state !== 'ENDED') {
        this.setState('BUFFERING');
        this.bus.emit({ type: 'buffering', isBuffering: true });
      }
    });

    this.addVideoListener('timeupdate', () => {
      const durationMs =
        Number.isFinite(this.video.duration) && this.video.duration > 0
          ? Math.round(this.video.duration * 1000)
          : null;
      this.bus.emit({
        type: 'timeUpdate',
        positionMs: this.getCurrentTimeMs(),
        durationMs,
        bufferedAheadMs: this.getBufferedAheadMs(),
      });
    });

    this.addVideoListener('ended', () => {
      this.setState('ENDED');
      this.bus.emit({ type: 'ended' });
    });
  }

  private handleDriverError(err: MseDriverErrorEvent): void {
    if (!err.fatal) {
      return;
    }

    const isAuthOrBlockHttp = err.httpStatus === 403 || err.httpStatus === 401;

    if (
      !isAuthOrBlockHttp &&
      err.type === 'network' &&
      this.networkRecoveryAttempts < this.maxNetworkRetries &&
      this.driver
    ) {
      this.networkRecoveryAttempts += 1;
      this.setState('BUFFERING');
      this.bus.emit({ type: 'buffering', isBuffering: true });
      if (typeof this.driver.startLoad === 'function') {
        this.driver.startLoad(-1);
        return;
      }
    }

    if (
      !isAuthOrBlockHttp &&
      err.type === 'media' &&
      this.mediaRecoveryAttempts < this.maxMediaRetries &&
      this.driver
    ) {
      this.mediaRecoveryAttempts += 1;
      this.setState('BUFFERING');
      this.bus.emit({ type: 'buffering', isBuffering: true });
      if (this.mediaRecoveryAttempts === 2 && typeof this.driver.swapAudioCodec === 'function') {
        this.driver.swapAudioCodec();
      }
      if (typeof this.driver.recoverMediaError === 'function') {
        this.driver.recoverMediaError();
        return;
      }
    }

    this.setState('ERROR');
    this.bus.emit({
      type: 'error',
      error: createEngineError(
        `MSE_${err.type.toUpperCase()}_ERROR`,
        err.details || 'MSE Live TV playback error',
        err.type === 'network' ? 'network' : err.type === 'media' ? 'media' : 'unknown',
        isAuthOrBlockHttp ? false : err.type === 'network' || err.type === 'media',
        err.httpStatus,
      ),
    });
  }

  private async destroyDriver(): Promise<void> {
    if (!this.driver) return;
    const current = this.driver;
    this.driver = null;
    try {
      await current.destroy();
    } catch {
      // Ignore driver destroy errors
    }
  }

  private populateTracksFromSourceIfEmpty(): void {
    if (this.tracks.length > 0 || !this.currentRequest?.source) return;
    const mapped = mapJellyxStreamsToTracks(this.currentRequest.source);
    const externalSubtitles = this.currentRequest.externalSubtitles;
    if (externalSubtitles && externalSubtitles.length > 0) {
      for (let i = 0; i < externalSubtitles.length; i += 1) {
        const ext = externalSubtitles[i]!;
        if (!mapped.some((t) => t.id === ext.id)) {
          mapped.push(ext);
        }
      }
    }
    if (mapped.length > 0) {
      this.tracks = mapped;
      this.bus.emit({ type: 'tracksChange', tracks: this.tracks.slice() });
    }
  }

  getDiscontinuityCount(): number {
    return this.discontinuityCount;
  }

  async load(request: EngineLoadRequest): Promise<void> {
    if (this.destroyed) {
      throw new Error('MseLiveEngine has been destroyed');
    }

    await this.destroyDriver();

    this.currentRequest = request;
    this.networkRecoveryAttempts = 0;
    this.mediaRecoveryAttempts = 0;
    this.discontinuityCount = 0;
    this.tracks = [];
    this.telemetry = buildBaseTelemetry('MSE_LIVE_TV', request);
    this.setState('LOADING');

    const budget = request.performanceBudget ?? this.defaultBudget;

    const driver = await this.driverFactory({
      videoElement: this.video,
      url: request.url,
      isLiveTv: request.isLiveTv,
      maxBufferMb: budget.mseMaxBufferMb,
      maxBufferSec: budget.mseMaxBufferSec,
      maxMaxBufferSec: Math.max(budget.mseMaxBufferSec * 2, budget.mseMaxBufferSec + 10),
      userAgent: request.userAgent,
      headers: request.headers,
      callbacks: {
        onManifestLoaded: (tracks) => {
          if (tracks && tracks.length > 0) {
            this.tracks = tracks.slice();
            this.bus.emit({ type: 'tracksChange', tracks: this.tracks });
          } else {
            this.populateTracksFromSourceIfEmpty();
          }
          if (this.state === 'LOADING') {
            this.setState('READY');
          }
          void this.ensurePlaybackStarted();
        },
        onTracksUpdated: (tracks) => {
          this.tracks = tracks.slice();
          this.bus.emit({ type: 'tracksChange', tracks: this.tracks });
        },
        onDiscontinuity: () => {
          this.discontinuityCount += 1;
          // Keep playback flowing smoothly across Threadfin HLS #EXT-X-DISCONTINUITY boundaries
        },
        onLevelSwitched: (info) => {
          if (info.width && info.height) {
            this.telemetry.resolution = `${info.width}x${info.height}`;
          }
          if (info.bitrateBps !== undefined) {
            this.telemetry.videoBitrateBps = info.bitrateBps;
          }
          if (info.codec) {
            this.telemetry.codec = info.codec;
          }
        },
        onError: (err) => this.handleDriverError(err),
      },
    });

    this.driver = driver;
    this.populateTracksFromSourceIfEmpty();
    await driver.load(request.url);
    this.populateTracksFromSourceIfEmpty();
    if (!request.isLiveTv && request.startPositionMs > 0) {
      this.video.currentTime = request.startPositionMs / 1000;
    }
  }

  async play(): Promise<void> {
    if (this.destroyed) return;
    this.wantPlay = true;
    try {
      const res = this.video.play();
      if (res && typeof (res as Promise<void>).then === 'function') {
        await res;
      }
      this.setState('PLAYING');
    } catch (err) {
      if (!isPlayAutoplayOrAbortError(err)) {
        throw err;
      }
      if (isPlayAbortError(err)) {
        return;
      }
      try {
        this.video.muted = true;
        const mutedRes = this.video.play();
        if (mutedRes && typeof (mutedRes as Promise<void>).then === 'function') {
          await mutedRes;
        }
        this.setState('PLAYING');
      } catch (mutedErr) {
        if (isPlayAutoplayOrAbortError(mutedErr)) {
          this.setState('PAUSED');
          return;
        }
        throw mutedErr;
      }
    }
  }

  pause(): void {
    this.wantPlay = false;
    this.video.pause();
    this.setState('PAUSED');
  }

  async stop(): Promise<void> {
    this.wantPlay = false;
    await this.destroyDriver();
    this.teardownVideo();
    this.setState('IDLE');
  }

  seekTo(positionMs: number): void {
    this.video.currentTime = Math.max(0, positionMs / 1000);
  }

  selectAudioTrack(trackId: string): void {
    const track = this.tracks.find((t) => t.id === trackId && t.type === 'audio');
    if (!track) return;
    if (this.driver && typeof this.driver.selectAudioTrack === 'function') {
      this.driver.selectAudioTrack(track.index);
    }
  }

  selectSubtitleTrack(trackId: string | null): void {
    if (!this.driver || typeof this.driver.selectSubtitleTrack !== 'function') {
      if (trackId === null) {
        this.bus.emit({ type: 'subtitleCue', text: null });
      }
      return;
    }
    if (trackId === null) {
      this.driver.selectSubtitleTrack(-1);
      this.bus.emit({ type: 'subtitleCue', text: null });
      return;
    }
    const track = this.tracks.find((t) => t.id === trackId && t.type === 'subtitle');
    if (track) {
      this.driver.selectSubtitleTrack(track.index);
    }
  }

  getTracks(): PlaybackTrack[] {
    return this.tracks.slice();
  }

  getCurrentTimeMs(): number {
    const sec = this.video.currentTime;
    if (!Number.isFinite(sec) || sec < 0) return 0;
    return Math.round(sec * 1000);
  }

  getBufferedAheadMs(): number {
    return computeBufferedAheadMs(this.video.buffered, this.video.currentTime);
  }

  getTelemetry(): PlayerTelemetry {
    const w = this.video.videoWidth ?? 0;
    const h = this.video.videoHeight ?? 0;
    if (w > 0 && h > 0) {
      this.telemetry.resolution = `${w}x${h}`;
    }

    let droppedFrames = 0;
    let decodedFrames = 0;
    if (typeof this.video.getVideoPlaybackQuality === 'function') {
      try {
        const quality = this.video.getVideoPlaybackQuality();
        droppedFrames = quality?.droppedVideoFrames ?? 0;
        decodedFrames = quality?.totalVideoFrames ?? 0;
      } catch {
        droppedFrames = 0;
        decodedFrames = 0;
      }
    }

    const stats = this.driver?.getRuntimeStats?.();
    const audioStream = this.currentRequest?.source?.mediaStreams?.find(
      (s) => s.type === 'AUDIO',
    );

    const resolution =
      w > 0 && h > 0
        ? `${w}x${h}`
        : stats?.width && stats?.height
          ? `${stats.width}x${stats.height}`
          : this.telemetry.resolution;

    return {
      ...this.telemetry,
      resolution,
      codec: stats?.videoCodec ?? this.telemetry.codec,
      audioCodec:
        stats?.audioCodec ?? this.telemetry.audioCodec ?? audioStream?.codec ?? null,
      audioChannels:
        this.telemetry.audioChannels ?? audioStream?.channels ?? null,
      container:
        this.telemetry.container ?? this.currentRequest?.source?.container ?? null,
      videoBitrateBps:
        stats?.currentLevelBitrateBps ?? this.telemetry.videoBitrateBps,
      bandwidthEstimateBps:
        stats?.bandwidthEstimateBps ?? this.telemetry.bandwidthEstimateBps ?? null,
      liveLatencySec:
        stats?.liveLatencySec ?? this.telemetry.liveLatencySec ?? null,
      fps: stats?.fps ?? this.telemetry.fps ?? null,
      bufferAheadSec: Math.round((this.getBufferedAheadMs() / 1000) * 10) / 10,
      droppedFrames,
      decodedFrames,
    };
  }

  onEvent(listener: PlayerEngineEventListener): () => void {
    return this.bus.subscribe(listener);
  }

  private teardownVideo(): void {
    try {
      this.video.pause();
    } catch {
      // Ignore
    }
    try {
      this.video.srcObject = null;
    } catch {
      // Ignore
    }
    try {
      this.video.removeAttribute('src');
    } catch {
      this.video.src = '';
    }
    try {
      this.video.load();
    } catch {
      // Ignore
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.wantPlay = false;
    this.destroyed = true;
    for (let i = 0; i < this.boundListeners.length; i += 1) {
      const entry = this.boundListeners[i];
      if (entry) {
        this.video.removeEventListener(entry.type, entry.fn);
      }
    }
    this.boundListeners = [];
    await this.destroyDriver();
    this.teardownVideo();
    this.bus.clear();
    this.tracks = [];
    this.state = 'IDLE';
  }
}
