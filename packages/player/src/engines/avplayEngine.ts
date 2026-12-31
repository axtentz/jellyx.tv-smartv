import type {
  EngineLoadRequest,
  PlaybackTrack,
  PlayerEngineAdapter,
  PlayerEngineError,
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

export interface AvPlayTrackInfo {
  type: 'VIDEO' | 'AUDIO' | 'TEXT' | string;
  index: number;
  extra_info?: string;
}

export interface AvPlayStreamInfo {
  type: 'VIDEO' | 'AUDIO' | 'TEXT' | string;
  extra_info?: string;
}

export interface AvPlayListener {
  onbufferingstart?: () => void;
  onbufferingprogress?: (percent: number) => void;
  onbufferingcomplete?: () => void;
  oncurrentplaytime?: (currentTimeMs: number) => void;
  onstreamcompleted?: () => void;
  onevent?: (eventType: string, eventData: string) => void;
  onerror?: (eventType: string) => void;
  onsubtitlechange?: (
    duration: number,
    text: string,
    data3?: unknown,
    data4?: unknown,
  ) => void;
}

export interface AvPlayNativeApi {
  open(url: string): void;
  prepareAsync(
    successCallback: () => void,
    errorCallback?: (err: unknown) => void,
  ): void;
  prepare?: () => void;
  play(): void;
  pause(): void;
  stop(): void;
  close(): void;
  seekTo(
    milliseconds: number,
    successCallback?: () => void,
    errorCallback?: (err: unknown) => void,
  ): void;
  setListener(listener: AvPlayListener): void;
  setStreamingProperty?: (propertyType: string, propertyParam: string) => void;
  setDisplayRect?: (x: number, y: number, width: number, height: number) => void;
  setDisplayMethod?: (mode: string) => void;
  getTotalTrackInfo?: () => AvPlayTrackInfo[];
  setSelectTrack?: (type: 'AUDIO' | 'TEXT' | 'VIDEO' | string, index: number) => void;
  setSilentSubtitle?: (silent: boolean) => void;
  getCurrentStreamInfo?: () => AvPlayStreamInfo[];
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getState?: () => string;
}

export interface AvPlayDisplayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AvPlayEngineOptions {
  avplay?: AvPlayNativeApi;
  userAgent?: string;
  adaptiveInfo?: string;
  displayRect?: AvPlayDisplayRect;
  displayMethod?: string;
}

function getGlobalAvPlay(): AvPlayNativeApi | undefined {
  const g = globalThis as unknown as {
    webapis?: { avplay?: AvPlayNativeApi };
  };
  return g.webapis?.avplay;
}

function parseExtraInfo(raw?: string): Record<string, unknown> {
  if (!raw || raw.trim().length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function readStringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function readNumberField(
  record: Record<string, unknown>,
  keys: readonly string[],
): number | null {
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
      return Number(val.trim());
    }
  }
  return null;
}

function classifyAvPlayError(eventType: string): PlayerEngineError {
  const upper = eventType.toUpperCase();
  const isNetwork =
    upper.indexOf('NETWORK') >= 0 ||
    upper.indexOf('CONNECTION') >= 0 ||
    upper.indexOf('HTTP') >= 0 ||
    upper.indexOf('SOCKET') >= 0 ||
    upper.indexOf('TIMEOUT') >= 0;
  const isCodec =
    upper.indexOf('CODEC') >= 0 ||
    upper.indexOf('NOT_SUPPORTED') >= 0 ||
    upper.indexOf('FORMAT') >= 0;

  return createEngineError(
    `AVPLAY_${upper || 'ERROR'}`,
    `Samsung AVPlay error: ${eventType}`,
    isNetwork ? 'network' : isCodec ? 'codec' : 'media',
    isNetwork || upper.indexOf('PLAYER_ERROR_INVALID_URI') < 0,
  );
}

/**
 * Samsung Tizen `webapis.avplay` adapter implementing `PlayerEngineAdapter`.
 */
export class AvPlayEngine implements PlayerEngineAdapter {
  readonly engineId: PlayerEngineId = 'AVPLAY_TIZEN';

  private readonly bus = new EngineEventBus();
  private readonly injectedAvplay?: AvPlayNativeApi;
  private readonly defaultUserAgent?: string;
  private readonly defaultAdaptiveInfo?: string;
  private readonly displayRect?: AvPlayDisplayRect;
  private readonly displayMethod?: string;

  private state: PlayerState = 'IDLE';
  private isOpen = false;
  private isBuffering = false;
  private bufferingProgressPercent = 0;
  private currentTimeMs = 0;
  private durationMs = 0;
  private tracks: PlaybackTrack[] = [];
  private currentRequest: EngineLoadRequest | null = null;
  private telemetry: PlayerTelemetry = buildBaseTelemetry('AVPLAY_TIZEN', null);
  private pendingAudioTrackId: string | null = null;
  private pendingInitialSeekMs = 0;
  private destroyed = false;

  constructor(options: AvPlayEngineOptions = {}) {
    this.injectedAvplay = options.avplay;
    this.defaultUserAgent = options.userAgent;
    this.defaultAdaptiveInfo = options.adaptiveInfo;
    this.displayRect = options.displayRect;
    this.displayMethod = options.displayMethod;
  }

  private requireAvPlay(): AvPlayNativeApi {
    const api = this.injectedAvplay ?? getGlobalAvPlay();
    if (!api) {
      throw new Error('Samsung webapis.avplay API is not available');
    }
    return api;
  }

  private setState(nextState: PlayerState): void {
    if (this.state === nextState) return;
    this.state = nextState;
    this.bus.emit({ type: 'stateChange', state: nextState });
  }

  private closeActiveSession(): void {
    const api = this.injectedAvplay ?? getGlobalAvPlay();
    if (!api || !this.isOpen) return;
    try {
      const nativeState = api.getState ? api.getState() : '';
      if (nativeState !== 'NONE' && nativeState !== 'IDLE') {
        api.stop();
      }
    } catch {
      // Ignore stop errors during cleanup
    }
    try {
      api.close();
    } catch {
      // Ignore close errors during cleanup
    }
    this.isOpen = false;
  }

  private syncTracksAndStreamInfo(api: AvPlayNativeApi): void {
    const mapped: PlaybackTrack[] = [];
    if (typeof api.getTotalTrackInfo === 'function') {
      try {
        const rawTracks = api.getTotalTrackInfo() ?? [];
        for (let i = 0; i < rawTracks.length; i += 1) {
          const entry = rawTracks[i];
          if (!entry) continue;
          const extra = parseExtraInfo(entry.extra_info);
          const upperType = entry.type.toUpperCase();
          const type: PlaybackTrack['type'] =
            upperType === 'AUDIO'
              ? 'audio'
              : upperType === 'TEXT' || upperType === 'SUBTITLE'
                ? 'subtitle'
                : 'video';
          mapped.push({
            id: `${type}:${entry.index}`,
            index: entry.index,
            type,
            language: readStringField(extra, ['language', 'Language', 'lang']),
            title: readStringField(extra, ['title', 'Title', 'track_name', 'name']),
            codec: readStringField(extra, ['codec', 'Codec', 'fourCC']),
            isExternal: false,
            url: null,
            isDefault: false,
            isForced: false,
          });
        }
      } catch {
        // Ignore getTotalTrackInfo errors on malformed streams
      }
    }

    if (mapped.length === 0 && this.currentRequest?.source) {
      const fromSource = mapJellyxStreamsToTracks(this.currentRequest.source);
      for (let i = 0; i < fromSource.length; i += 1) {
        mapped.push(fromSource[i]!);
      }
    }

    if (this.currentRequest?.externalSubtitles) {
      for (let i = 0; i < this.currentRequest.externalSubtitles.length; i += 1) {
        const ext = this.currentRequest.externalSubtitles[i]!;
        const exists = mapped.some(
          (t) => t.type === 'subtitle' && t.isExternal && t.index === ext.index,
        );
        if (!exists) {
          mapped.push(ext);
        }
      }
    }

    this.tracks = mapped;
    this.bus.emit({ type: 'tracksChange', tracks: mapped });

    if (typeof api.getCurrentStreamInfo === 'function') {
      try {
        const streamInfos = api.getCurrentStreamInfo() ?? [];
        for (let i = 0; i < streamInfos.length; i += 1) {
          const info = streamInfos[i];
          if (!info) continue;
          const extra = parseExtraInfo(info.extra_info);
          const upper = info.type.toUpperCase();
          if (upper === 'VIDEO') {
            const width = readNumberField(extra, ['Width', 'width']);
            const height = readNumberField(extra, ['Height', 'height']);
            if (width && height) {
              this.telemetry.resolution = `${width}x${height}`;
            }
            const codec = readStringField(extra, ['codec', 'Codec', 'fourCC']);
            if (codec) {
              this.telemetry.codec = codec;
            }
            const bitRate = readNumberField(extra, ['Bit_rate', 'bitRate', 'bitrate']);
            if (bitRate !== null) {
              this.telemetry.videoBitrateBps = bitRate;
            }
          } else if (upper === 'AUDIO') {
            const bitRate = readNumberField(extra, ['Bit_rate', 'bitRate', 'bitrate']);
            if (bitRate !== null) {
              this.telemetry.audioBitrateBps = bitRate;
            }
          }
        }
      } catch {
        // Ignore getCurrentStreamInfo errors
      }
    }

    if (typeof api.getDuration === 'function') {
      try {
        const d = api.getDuration();
        if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
          this.durationMs = d;
        }
      } catch {
        // Ignore duration read error
      }
    }
  }

  async load(request: EngineLoadRequest): Promise<void> {
    if (this.destroyed) {
      throw new Error('AvPlayEngine has been destroyed');
    }

    const api = this.requireAvPlay();
    this.closeActiveSession();

    this.currentRequest = request;
    this.currentTimeMs = Math.max(0, request.startPositionMs);
    this.durationMs = 0;
    this.isBuffering = false;
    this.bufferingProgressPercent = 0;
    this.tracks = [];
    this.pendingAudioTrackId = null;
    this.pendingInitialSeekMs =
      request.startPositionMs > 0 ? Math.round(request.startPositionMs) : 0;
    this.telemetry = buildBaseTelemetry('AVPLAY_TIZEN', request);
    this.setState('LOADING');

    api.open(request.url);
    this.isOpen = true;

    const rect = this.displayRect ?? {
      x: 0,
      y: 0,
      width: (typeof window !== 'undefined' && window.innerWidth) || 1920,
      height: (typeof window !== 'undefined' && window.innerHeight) || 1080,
    };
    if (typeof api.setDisplayRect === 'function') {
      api.setDisplayRect(rect.x, rect.y, rect.width, rect.height);
    }
    const displayMethod = this.displayMethod ?? 'PLAYER_DISPLAY_MODE_LETTER_BOX';
    if (typeof api.setDisplayMethod === 'function') {
      api.setDisplayMethod(displayMethod);
    }

    const userAgent = request.userAgent ?? this.defaultUserAgent;
    if (userAgent && typeof api.setStreamingProperty === 'function') {
      api.setStreamingProperty('USER_AGENT', userAgent);
    }

    const adaptiveInfo =
      this.defaultAdaptiveInfo ??
      (request.url.toLowerCase().indexOf('.m3u8') >= 0 ||
      request.url.toLowerCase().indexOf('.mpd') >= 0
        ? 'STARTBITRATE=HIGHEST'
        : undefined);
    if (adaptiveInfo && typeof api.setStreamingProperty === 'function') {
      api.setStreamingProperty('ADAPTIVE_INFO', adaptiveInfo);
    }

    api.setListener({
      onbufferingstart: () => {
        this.isBuffering = true;
        this.bufferingProgressPercent = 0;
        this.setState('BUFFERING');
        this.bus.emit({ type: 'buffering', isBuffering: true, progressPercent: 0 });
      },
      onbufferingprogress: (percent: number) => {
        this.isBuffering = true;
        this.bufferingProgressPercent = Math.max(0, Math.min(100, percent));
        this.bus.emit({
          type: 'buffering',
          isBuffering: true,
          progressPercent: this.bufferingProgressPercent,
        });
      },
      onbufferingcomplete: () => {
        this.isBuffering = false;
        this.bufferingProgressPercent = 100;
        this.bus.emit({ type: 'buffering', isBuffering: false, progressPercent: 100 });
        if (this.state === 'BUFFERING') {
          this.setState('PLAYING');
          this.flushPendingSeekAndAudio(api);
        }
      },
      oncurrentplaytime: (currentTimeMs: number) => {
        if (typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs)) {
          this.currentTimeMs = Math.max(0, currentTimeMs);
        }
        this.bus.emit({
          type: 'timeUpdate',
          positionMs: this.currentTimeMs,
          durationMs: this.durationMs > 0 ? this.durationMs : null,
          bufferedAheadMs: this.getBufferedAheadMs(),
        });
      },
      onstreamcompleted: () => {
        this.isBuffering = false;
        this.setState('ENDED');
        this.bus.emit({ type: 'ended' });
      },
      onerror: (eventType: string) => {
        this.isBuffering = false;
        this.setState('ERROR');
        this.bus.emit({
          type: 'error',
          error: classifyAvPlayError(eventType),
        });
      },
      onsubtitlechange: (duration: number, text: string) => {
        const cleanText = text && text.length > 0 ? text : null;
        this.bus.emit({
          type: 'subtitleCue',
          text: cleanText,
          startMs: this.currentTimeMs,
          endMs: this.currentTimeMs + Math.max(0, duration || 0),
        });
      },
    });

    await new Promise<void>((resolve, reject) => {
      const onPrepared = () => {
        this.syncTracksAndStreamInfo(api);
        this.setState('READY');
        resolve();
      };

      const onPrepareError = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err ?? 'prepareAsync failed');
        const engineErr = classifyAvPlayError(msg);
        this.setState('ERROR');
        this.bus.emit({ type: 'error', error: engineErr });
        reject(new Error(engineErr.message));
      };

      if (typeof api.prepareAsync === 'function') {
        api.prepareAsync(onPrepared, onPrepareError);
      } else if (typeof api.prepare === 'function') {
        try {
          api.prepare();
          onPrepared();
        } catch (err) {
          onPrepareError(err);
        }
      } else {
        onPrepareError('prepareAsync/prepare not supported');
      }
    });
  }

  private flushPendingAudioTrack(api: AvPlayNativeApi): void {
    if (
      this.pendingAudioTrackId !== null &&
      (this.state === 'PLAYING' || this.state === 'PAUSED')
    ) {
      const trackId = this.pendingAudioTrackId;
      this.pendingAudioTrackId = null;
      const track = this.tracks.find((t) => t.id === trackId && t.type === 'audio');
      if (track && typeof api.setSelectTrack === 'function') {
        try {
          api.setSelectTrack('AUDIO', track.index);
        } catch {
          // Ignore transient native audio track selection errors
        }
      }
    }
  }

  private flushPendingSeekAndAudio(api: AvPlayNativeApi): void {
    if (
      this.pendingInitialSeekMs > 0 &&
      (this.state === 'PLAYING' || this.state === 'PAUSED')
    ) {
      const targetMs = this.pendingInitialSeekMs;
      this.pendingInitialSeekMs = 0;
      try {
        api.seekTo(
          targetMs,
          () => {
            this.currentTimeMs = targetMs;
          },
          () => {
            // Ignore deferred initial seek errors
          },
        );
      } catch {
        // Best-effort deferred initial seek
      }
    }
    this.flushPendingAudioTrack(api);
  }

  play(): void {
    const api = this.requireAvPlay();
    api.play();
    this.setState('PLAYING');
    this.flushPendingSeekAndAudio(api);
  }

  pause(): void {
    const api = this.requireAvPlay();
    api.pause();
    this.setState('PAUSED');
    this.flushPendingAudioTrack(api);
  }

  stop(): void {
    const api = this.injectedAvplay ?? getGlobalAvPlay();
    if (api && this.isOpen) {
      try {
        api.stop();
      } catch {
        // Ignore stop errors
      }
    }
    this.isBuffering = false;
    this.setState('IDLE');
  }

  async seekTo(positionMs: number): Promise<void> {
    const api = this.requireAvPlay();
    const clamped = Math.max(0, Math.round(positionMs));
    this.pendingInitialSeekMs = 0;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this.currentTimeMs = clamped;
        resolve();
      };
      try {
        api.seekTo(
          clamped,
          done,
          (err) => {
            if (settled) return;
            settled = true;
            reject(err instanceof Error ? err : new Error(String(err)));
          },
        );
        // Handle synchronous mocks that don't invoke callbacks
        if (api.seekTo.length < 2) {
          done();
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });
  }

  selectAudioTrack(trackId: string): void {
    const api = this.requireAvPlay();
    const track = this.tracks.find((t) => t.id === trackId && t.type === 'audio');
    if (!track || typeof api.setSelectTrack !== 'function') return;
    if (this.state !== 'PLAYING' && this.state !== 'PAUSED') {
      this.pendingAudioTrackId = trackId;
      return;
    }
    this.pendingAudioTrackId = null;
    api.setSelectTrack('AUDIO', track.index);
  }

  selectSubtitleTrack(trackId: string | null): void {
    const api = this.requireAvPlay();
    if (trackId === null) {
      if (typeof api.setSilentSubtitle === 'function') {
        api.setSilentSubtitle(true);
      }
      this.bus.emit({ type: 'subtitleCue', text: null });
      return;
    }

    const track = this.tracks.find((t) => t.id === trackId && t.type === 'subtitle');
    if (!track) return;
    if (typeof api.setSilentSubtitle === 'function') {
      api.setSilentSubtitle(false);
    }
    if (!track.isExternal && typeof api.setSelectTrack === 'function') {
      api.setSelectTrack('TEXT', track.index);
    }
  }

  getTracks(): PlaybackTrack[] {
    return this.tracks.slice();
  }

  getCurrentTimeMs(): number {
    const api = this.injectedAvplay ?? getGlobalAvPlay();
    if (api && this.isOpen && typeof api.getCurrentTime === 'function') {
      try {
        const ms = api.getCurrentTime();
        if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
          this.currentTimeMs = ms;
        }
      } catch {
        // Return cached position on transient native read error
      }
    }
    return this.currentTimeMs;
  }

  getBufferedAheadMs(): number {
    if (this.state === 'LOADING') {
      return this.bufferingProgressPercent * 20;
    }
    if (this.isBuffering) {
      return this.bufferingProgressPercent * 20;
    }
    if (this.state === 'READY' || this.state === 'PLAYING' || this.state === 'PAUSED') {
      return 10_000;
    }
    return 0;
  }

  getTelemetry(): PlayerTelemetry {
    return {
      ...this.telemetry,
      bufferAheadSec: Math.round((this.getBufferedAheadMs() / 1000) * 10) / 10,
    };
  }

  onEvent(listener: PlayerEngineEventListener): () => void {
    return this.bus.subscribe(listener);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.closeActiveSession();
    this.bus.clear();
    this.tracks = [];
    this.state = 'IDLE';
  }
}
