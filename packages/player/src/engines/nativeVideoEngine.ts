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

export interface MediaTimeRangesLike {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

export interface NativeAudioTrackLike {
  id?: string;
  language?: string;
  label?: string;
  kind?: string;
  enabled: boolean;
}

export interface NativeAudioTrackListLike {
  readonly length: number;
  [index: number]: NativeAudioTrackLike | undefined;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface NativeTextTrackCueLike {
  startTime?: number;
  endTime?: number;
  text?: string;
}

export interface NativeTextTrackLike {
  id?: string;
  language?: string;
  label?: string;
  kind?: string;
  mode: 'disabled' | 'hidden' | 'showing' | string;
  activeCues?: {
    readonly length: number;
    [index: number]: NativeTextTrackCueLike | undefined;
  } | null;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface NativeTextTrackListLike {
  readonly length: number;
  [index: number]: NativeTextTrackLike | undefined;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface VideoPlaybackQualityLike {
  droppedVideoFrames?: number;
  totalVideoFrames?: number;
}

export interface MediaErrorLike {
  code: number;
  message?: string;
}

export interface VideoElementLike {
  src: string;
  srcObject?: unknown;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly readyState: number;
  readonly buffered: MediaTimeRangesLike;
  readonly error?: MediaErrorLike | null;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
  readonly audioTracks?: NativeAudioTrackListLike;
  readonly textTracks?: NativeTextTrackListLike;
  readonly webkitDroppedFrameCount?: number;
  preload?: string;
  crossOrigin?: string | null;
  muted?: boolean;
  load(): void;
  play(): Promise<void> | void;
  pause(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: (event?: unknown) => void): void;
  removeEventListener(type: string, listener: (event?: unknown) => void): void;
  getVideoPlaybackQuality?: () => VideoPlaybackQualityLike;
}

export interface NativeVideoEngineOptions {
  videoElement?: VideoElementLike;
  engineId?: PlayerEngineId;
}

export function isPlayAutoplayOrAbortError(err: unknown): boolean {
  const rec = (err && typeof err === 'object' ? err : null) as
    | { name?: unknown; message?: unknown }
    | null;
  if (rec?.name === 'NotAllowedError' || rec?.name === 'AbortError') {
    return true;
  }
  return /notallowederror|user gesture|aborterror/i.test(
    String(rec?.message ?? err),
  );
}

export function isPlayAbortError(err: unknown): boolean {
  const rec = (err && typeof err === 'object' ? err : null) as
    | { name?: unknown; message?: unknown }
    | null;
  if (rec?.name === 'AbortError') return true;
  return /aborterror/i.test(String(rec?.message ?? err));
}

export function computeBufferedAheadMs(
  buffered: MediaTimeRangesLike | undefined | null,
  currentTimeSec: number,
): number {
  if (!buffered || buffered.length <= 0 || !Number.isFinite(currentTimeSec)) {
    return 0;
  }
  for (let i = 0; i < buffered.length; i += 1) {
    try {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (currentTimeSec >= start - 0.1 && currentTimeSec <= end) {
        return Math.max(0, Math.round((end - currentTimeSec) * 1000));
      }
    } catch {
      // Ignore out-of-range TimeRanges access
    }
  }
  return 0;
}

function classifyMediaError(error?: MediaErrorLike | null): PlayerEngineError {
  const code = error?.code ?? 0;
  const message = error?.message || `HTML5 video error (code ${code})`;
  // 1: ABORTED, 2: NETWORK, 3: DECODE, 4: SRC_NOT_SUPPORTED
  if (code === 2) {
    return createEngineError('MEDIA_ERR_NETWORK', message, 'network', true);
  }
  if (code === 3) {
    return createEngineError('MEDIA_ERR_DECODE', message, 'codec', true);
  }
  if (code === 4) {
    return createEngineError('MEDIA_ERR_SRC_NOT_SUPPORTED', message, 'codec', false);
  }
  if (code === 1) {
    return createEngineError('MEDIA_ERR_ABORTED', message, 'media', true);
  }
  return createEngineError('MEDIA_ERR_UNKNOWN', message, 'unknown', false);
}

/**
 * HTML5 `<video>` adapter for LG webOS Starfish, Hisense VIDAA, and Browser targets.
 */
export class NativeVideoEngine implements PlayerEngineAdapter {
  readonly engineId: PlayerEngineId;

  private readonly bus = new EngineEventBus();
  private readonly video: VideoElementLike;
  private state: PlayerState = 'IDLE';
  private tracks: PlaybackTrack[] = [];
  private currentRequest: EngineLoadRequest | null = null;
  private telemetry: PlayerTelemetry;
  private wantPlay = false;
  private destroyed = false;
  private boundListeners: Array<{ type: string; fn: (event?: unknown) => void }> = [];
  private cueCleanups: Array<() => void> = [];
  private pendingStartPositionSec = 0;

  constructor(options: NativeVideoEngineOptions = {}) {
    this.engineId = options.engineId ?? 'NATIVE_VIDEO';
    this.video = options.videoElement ?? this.createDefaultVideoElement();
    this.telemetry = buildBaseTelemetry(this.engineId, null);
    this.attachVideoEvents();
  }

  private createDefaultVideoElement(): VideoElementLike {
    const doc = (globalThis as unknown as { document?: { createElement?: (tag: string) => unknown } }).document;
    if (!doc || typeof doc.createElement !== 'function') {
      throw new Error('NativeVideoEngine requires a videoElement when document is unavailable');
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
    if (!this.wantPlay || this.destroyed || !this.video.paused) return;
    try {
      const result = this.video.play();
      if (result && typeof (result as Promise<void>).then === 'function') {
        await result;
      }
      this.setState('PLAYING');
    } catch (err) {
      if (!isPlayAutoplayOrAbortError(err) || isPlayAbortError(err)) {
        return;
      }
      try {
        this.video.muted = true;
        const mutedResult = this.video.play();
        if (mutedResult && typeof (mutedResult as Promise<void>).then === 'function') {
          await mutedResult;
        }
        this.setState('PLAYING');
      } catch (mutedErr) {
        if (isPlayAutoplayOrAbortError(mutedErr)) {
          this.setState('PAUSED');
        }
      }
    }
  }

  private attachVideoEvents(): void {
    this.addVideoListener('loadstart', () => {
      if (this.state !== 'LOADING') {
        this.setState('LOADING');
      }
    });

    this.addVideoListener('loadedmetadata', () => {
      if (this.pendingStartPositionSec > 0) {
        try {
          this.video.currentTime = this.pendingStartPositionSec;
        } catch {
          // Ignore seek errors before readyState allows seeking; retry on canplay
        }
        if (this.video.currentTime > 0) {
          this.pendingStartPositionSec = 0;
        }
      }
      this.refreshResolutionFromElement();
      this.syncTracks();
    });

    this.addVideoListener('loadeddata', () => {
      void this.ensurePlaybackStarted();
    });

    this.addVideoListener('canplay', () => {
      if (this.pendingStartPositionSec > 0) {
        if (this.video.currentTime === 0) {
          try {
            this.video.currentTime = this.pendingStartPositionSec;
          } catch {
            // Ignore seek errors
          }
        }
        this.pendingStartPositionSec = 0;
      }
      if (this.state === 'LOADING' || this.state === 'BUFFERING') {
        this.bus.emit({ type: 'buffering', isBuffering: false });
        this.setState(this.video.paused ? 'READY' : 'PLAYING');
      }
      void this.ensurePlaybackStarted();
    });

    this.addVideoListener('playing', () => {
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

    this.addVideoListener('stalled', () => {
      if (this.state === 'LOADING' || this.state === 'PLAYING' || this.state === 'BUFFERING') {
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

    this.addVideoListener('error', () => {
      const err = classifyMediaError(this.video.error);
      this.setState('ERROR');
      this.bus.emit({ type: 'error', error: err });
    });

    if (this.video.audioTracks && typeof this.video.audioTracks.addEventListener === 'function') {
      const onTracks = () => this.syncTracks();
      this.video.audioTracks.addEventListener('addtrack', onTracks);
      this.video.audioTracks.addEventListener('removetrack', onTracks);
      this.cueCleanups.push(() => {
        this.video.audioTracks?.removeEventListener?.('addtrack', onTracks);
        this.video.audioTracks?.removeEventListener?.('removetrack', onTracks);
      });
    }

    if (this.video.textTracks && typeof this.video.textTracks.addEventListener === 'function') {
      const onTextTracks = () => this.syncTracks();
      this.video.textTracks.addEventListener('addtrack', onTextTracks);
      this.video.textTracks.addEventListener('removetrack', onTextTracks);
      this.cueCleanups.push(() => {
        this.video.textTracks?.removeEventListener?.('addtrack', onTextTracks);
        this.video.textTracks?.removeEventListener?.('removetrack', onTextTracks);
      });
    }
  }

  private refreshResolutionFromElement(): void {
    const w = this.video.videoWidth ?? 0;
    const h = this.video.videoHeight ?? 0;
    if (w > 0 && h > 0) {
      this.telemetry.resolution = `${w}x${h}`;
    }
  }

  private detachTextTrackCueListeners(): void {
    for (let i = 0; i < this.cueCleanups.length; i += 1) {
      const fn = this.cueCleanups[i];
      if (fn) fn();
    }
    this.cueCleanups = [];
  }

  private syncTracks(): void {
    const collected: PlaybackTrack[] = [];

    const audioList = this.video.audioTracks;
    if (audioList && audioList.length > 0) {
      for (let i = 0; i < audioList.length; i += 1) {
        const t = audioList[i];
        if (!t) continue;
        collected.push({
          id: t.id && t.id.length > 0 ? `audio:${t.id}` : `audio:${i}`,
          index: i,
          type: 'audio',
          language: t.language ?? null,
          title: t.label ?? null,
          codec: null,
          isExternal: false,
          url: null,
          isDefault: Boolean(t.enabled),
          isForced: false,
        });
      }
    }

    const textList = this.video.textTracks;
    if (textList && textList.length > 0) {
      for (let i = 0; i < textList.length; i += 1) {
        const t = textList[i];
        if (!t) continue;
        collected.push({
          id: t.id && t.id.length > 0 ? `subtitle:${t.id}` : `subtitle:${i}`,
          index: i,
          type: 'subtitle',
          language: t.language ?? null,
          title: t.label ?? null,
          codec: null,
          isExternal: false,
          url: null,
          isDefault: t.mode === 'showing',
          isForced: t.kind === 'forced',
        });

        if (typeof t.addEventListener === 'function') {
          const onCueChange = () => {
            if (t.mode === 'disabled') return;
            const active = t.activeCues;
            if (!active || active.length === 0) {
              this.bus.emit({ type: 'subtitleCue', text: null });
              return;
            }
            const lines: string[] = [];
            let startMs: number | undefined;
            let endMs: number | undefined;
            for (let c = 0; c < active.length; c += 1) {
              const cue = active[c];
              if (cue && cue.text) {
                lines.push(cue.text);
                if (startMs === undefined && typeof cue.startTime === 'number') {
                  startMs = Math.round(cue.startTime * 1000);
                }
                if (typeof cue.endTime === 'number') {
                  endMs = Math.round(cue.endTime * 1000);
                }
              }
            }
            this.bus.emit({
              type: 'subtitleCue',
              text: lines.length > 0 ? lines.join('\n') : null,
              startMs,
              endMs,
            });
          };
          t.addEventListener('cuechange', onCueChange);
          this.cueCleanups.push(() => {
            t.removeEventListener?.('cuechange', onCueChange);
          });
        }
      }
    }

    if (collected.length === 0 && this.currentRequest?.source) {
      const fromSource = mapJellyxStreamsToTracks(this.currentRequest.source);
      for (let i = 0; i < fromSource.length; i += 1) {
        collected.push(fromSource[i]!);
      }
    } else if (this.currentRequest?.externalSubtitles) {
      for (let i = 0; i < this.currentRequest.externalSubtitles.length; i += 1) {
        collected.push(this.currentRequest.externalSubtitles[i]!);
      }
    }

    this.tracks = collected;
    this.bus.emit({ type: 'tracksChange', tracks: collected });
  }

  async load(request: EngineLoadRequest): Promise<void> {
    if (this.destroyed) {
      throw new Error('NativeVideoEngine has been destroyed');
    }
    this.currentRequest = request;
    this.telemetry = buildBaseTelemetry(this.engineId, request);
    this.pendingStartPositionSec =
      request.startPositionMs > 0 ? request.startPositionMs / 1000 : 0;

    this.setState('LOADING');
    this.video.src = request.url;
    this.video.load();
    this.syncTracks();
  }

  async play(): Promise<void> {
    if (this.destroyed) return;
    this.wantPlay = true;
    try {
      const result = this.video.play();
      if (result && typeof (result as Promise<void>).then === 'function') {
        await result;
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
        const mutedResult = this.video.play();
        if (mutedResult && typeof (mutedResult as Promise<void>).then === 'function') {
          await mutedResult;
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

  stop(): void {
    this.wantPlay = false;
    this.teardownVideoMedia();
    this.setState('IDLE');
  }

  seekTo(positionMs: number): void {
    const clampedSec = Math.max(0, positionMs / 1000);
    this.pendingStartPositionSec = 0;
    this.video.currentTime = clampedSec;
  }

  selectAudioTrack(trackId: string): void {
    const track = this.tracks.find((t) => t.id === trackId && t.type === 'audio');
    if (!track) return;
    const audioList = this.video.audioTracks;
    if (!audioList) return;
    for (let i = 0; i < audioList.length; i += 1) {
      const nativeTrack = audioList[i];
      if (nativeTrack) {
        nativeTrack.enabled = i === track.index;
      }
    }
  }

  selectSubtitleTrack(trackId: string | null): void {
    const textList = this.video.textTracks;
    if (!textList) {
      if (trackId === null) {
        this.bus.emit({ type: 'subtitleCue', text: null });
      }
      return;
    }

    if (trackId === null) {
      for (let i = 0; i < textList.length; i += 1) {
        const nativeTrack = textList[i];
        if (nativeTrack) {
          nativeTrack.mode = 'disabled';
        }
      }
      this.bus.emit({ type: 'subtitleCue', text: null });
      return;
    }

    const track = this.tracks.find((t) => t.id === trackId && t.type === 'subtitle');
    if (!track) return;
    for (let i = 0; i < textList.length; i += 1) {
      const nativeTrack = textList[i];
      if (nativeTrack) {
        nativeTrack.mode = i === track.index && !track.isExternal ? 'hidden' : 'disabled';
      }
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

  getDroppedFrames(): number {
    if (typeof this.video.getVideoPlaybackQuality === 'function') {
      try {
        const q = this.video.getVideoPlaybackQuality();
        if (q && typeof q.droppedVideoFrames === 'number' && Number.isFinite(q.droppedVideoFrames)) {
          return q.droppedVideoFrames;
        }
      } catch {
        // Fall through
      }
    }
    if (
      typeof this.video.webkitDroppedFrameCount === 'number' &&
      Number.isFinite(this.video.webkitDroppedFrameCount)
    ) {
      return this.video.webkitDroppedFrameCount;
    }
    return 0;
  }

  getTelemetry(): PlayerTelemetry {
    this.refreshResolutionFromElement();
    let decodedFrames = 0;
    if (typeof this.video.getVideoPlaybackQuality === 'function') {
      try {
        const q = this.video.getVideoPlaybackQuality();
        if (q && typeof q.totalVideoFrames === 'number' && Number.isFinite(q.totalVideoFrames)) {
          decodedFrames = q.totalVideoFrames;
        }
      } catch {
        decodedFrames = 0;
      }
    }
    const audioStream = this.currentRequest?.source?.mediaStreams?.find(
      (s) => s.type === 'AUDIO',
    );
    return {
      ...this.telemetry,
      audioCodec: this.telemetry.audioCodec ?? audioStream?.codec ?? null,
      audioChannels: this.telemetry.audioChannels ?? audioStream?.channels ?? null,
      bufferAheadSec: Math.round((this.getBufferedAheadMs() / 1000) * 10) / 10,
      droppedFrames: this.getDroppedFrames(),
      decodedFrames,
    };
  }

  onEvent(listener: PlayerEngineEventListener): () => void {
    return this.bus.subscribe(listener);
  }

  private teardownVideoMedia(): void {
    try {
      this.video.pause();
    } catch {
      // Ignore pause errors during teardown
    }
    try {
      this.video.srcObject = null;
    } catch {
      // Ignore srcObject clear errors
    }
    try {
      this.video.removeAttribute('src');
    } catch {
      this.video.src = '';
    }
    try {
      this.video.load();
    } catch {
      // Ignore load errors during teardown
    }
  }

  destroy(): void {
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
    this.detachTextTrackCueListeners();
    this.teardownVideoMedia();
    this.bus.clear();
    this.tracks = [];
    this.state = 'IDLE';
  }
}
