import {
  getPerformanceBudget,
  isHighEndDevice,
  needsAudioTranscode,
  needsDolbyVisionContainerRemux,
  resolveRamProfile,
  resolveSegments,
  SEGMENT_CONSTANTS,
  selectSourceAsync,
  selectSubtitleRenderMode,
  selectWebPlayerEngine,
  WATCHDOG_CONSTANTS,
  type DeviceCapabilities,
  type JellyxSegment,
  type JellyxSource,
  type PerformanceBudget,
  type RamProfileTier,
  type SegmentProviders,
  type TvPlatformId,
} from '@jellyx/core';
import type { NetworkBandwidthEstimator } from '@jellyx/jellyfin';
import type {
  EngineLoadRequest,
  PlaybackRequest,
  PlaybackTrack,
  PlayerControllerSnapshot,
  PlayerEngineAdapter,
  PlayerEngineError,
  PlayerEngineId,
  PlayerState,
  PlayerTelemetry,
  SessionTrackPreference,
  SubtitleRenderMode,
} from './types';
import { isHdrStream } from './engines/baseEngine';
import { isPlayAutoplayOrAbortError } from './engines/nativeVideoEngine';
import {
  BufferingWatchdog,
  LIVE_RECONNECT_BACKOFF_MS,
  MAX_LIVE_RECONNECT_ATTEMPTS,
  type WatchdogTimeoutEvent,
} from './watchdog';

export class PlaybackBlockedError extends Error {
  readonly errorCode: string;
  readonly httpStatus?: number;

  constructor(errorCode: string, message?: string, httpStatus?: number) {
    super(
      message ??
        `Tu cuenta superó el límite de pantallas simultáneas autorizadas (${errorCode}).`,
    );
    this.name = 'PlaybackBlockedError';
    this.errorCode = errorCode;
    this.httpStatus = httpStatus;
  }
}

function isConcurrentBlockError(err: unknown): boolean {
  if (err instanceof PlaybackBlockedError) return true;
  if (!err || typeof err !== 'object') return false;
  const rec = err as {
    name?: unknown;
    errorCode?: unknown;
    ErrorCode?: unknown;
    status?: unknown;
    statusCode?: unknown;
    httpStatus?: unknown;
  };
  if (rec.name === 'PlaybackBlockedError') return true;
  if (typeof rec.errorCode === 'string' && rec.errorCode.trim().length > 0) return true;
  if (typeof rec.ErrorCode === 'string' && rec.ErrorCode.trim().length > 0) return true;
  if (rec.status === 403 || rec.statusCode === 403 || rec.httpStatus === 403) return true;
  return false;
}

export interface PlayerJellyfinBridge {
  closeLiveStream?: (liveStreamId: string) => Promise<void>;
  getMediaSegments?: (itemId: string) => Promise<Array<{ type: string; startMs: number; endMs: number }>>;
  getIntroSkipperTimestamps?: (itemId: string) => Promise<Array<{ type: string; startMs: number; endMs: number }>>;
  getDirectStreamUrl?: (
    itemId: string,
    mediaSourceId: string,
    options?: { container?: string; liveStreamId?: string },
  ) => string;
  reportPlaybackStart?: (info: {
    ItemId: string;
    MediaSourceId?: string;
    PlaySessionId?: string;
    LiveStreamId?: string;
    PositionTicks?: number;
    IsPaused?: boolean;
  }) => Promise<void>;
  reportPlaybackProgress?: (info: {
    ItemId: string;
    MediaSourceId?: string;
    PlaySessionId?: string;
    LiveStreamId?: string;
    PositionTicks: number;
    IsPaused?: boolean;
  }) => Promise<void>;
  reportPlaybackStopped?: (info: {
    ItemId: string;
    MediaSourceId?: string;
    PlaySessionId?: string;
    LiveStreamId?: string;
    PositionTicks?: number;
    Failed?: boolean;
  }) => Promise<void>;
}

export interface PlayerEngineFactories {
  avplay?: () => PlayerEngineAdapter;
  mseLive?: () => PlayerEngineAdapter;
  nativeVideo?: () => PlayerEngineAdapter;
}

export interface PlayerControllerConfig {
  platformId: TvPlatformId;
  capabilities: DeviceCapabilities;
  ramTier?: RamProfileTier;
  engineFactories: PlayerEngineFactories;
  bandwidthEstimator?: Pick<NetworkBandwidthEstimator, 'estimateBandwidthBps'>;
  estimateBandwidthBps?: (sourcePath: string) => Promise<number>;
  jellyfinClient?: PlayerJellyfinBridge;
  segmentProviders?: SegmentProviders;
  refreshSourceUrl?: (
    request: PlaybackRequest,
    source: JellyxSource,
    resumePositionMs: number,
  ) => Promise<JellyxSource | null>;
  buildDirectStreamAudioUrl?: (
    request: PlaybackRequest,
    source: JellyxSource,
    resumePositionMs: number,
  ) => Promise<string | null> | string | null;
  buildRemuxHlsUrl?: (
    request: PlaybackRequest,
    source: JellyxSource,
    resumePositionMs: number,
  ) => Promise<string | null> | string | null;
  onReadyForAdjacentPreload?: (itemId: string) => void | Promise<void>;
  onRequestNextEpisode?: (itemId: string) => void | Promise<void>;
  onNavigateBack?: () => void;
  onConcurrentLimitBlocked?: (reason: string) => void;
  onSnapshot?: (snapshot: PlayerControllerSnapshot) => void;
  watchdog?: BufferingWatchdog;
}

const UHD_OR_HDR_RANGES: ReadonlySet<string> = new Set([
  'HDR10',
  'HDR10_PLUS',
  'DOVI',
  'DOVI_WITH_HDR10',
  'DOVI_WITH_HDR10_PLUS',
  'HLG',
]);

function is4kOrHdrSource(source: JellyxSource): boolean {
  const video = source.mediaStreams.find((s) => s.type === 'VIDEO');
  if (!video) return false;
  if ((video.width ?? 0) >= 3800) return true;
  if (video.videoRangeType && UHD_OR_HDR_RANGES.has(video.videoRangeType)) return true;
  return Boolean(video.videoDoViTitle && video.videoDoViTitle.trim().length > 0);
}

function find1080pSdrFallbackSource(
  sources: readonly JellyxSource[],
  currentSourceId: string,
): JellyxSource | null {
  const candidates = sources.filter(
    (s) => s.id !== currentSourceId && !is4kOrHdrSource(s),
  );
  if (candidates.length === 0) return null;
  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const bestWidth = best.mediaStreams.find((s) => s.type === 'VIDEO')?.width ?? 0;
    const candWidth = candidate.mediaStreams.find((s) => s.type === 'VIDEO')?.width ?? 0;
    if (candWidth > bestWidth && candWidth <= 1920) {
      best = candidate;
    }
  }
  return best;
}

function findMatchingTrack(
  tracks: readonly PlaybackTrack[],
  trackType: 'audio' | 'subtitle',
  pref: SessionTrackPreference,
): PlaybackTrack | null {
  if (pref.disabled) return null;
  const typed = tracks.filter((t) => t.type === trackType);
  if (typed.length === 0) return null;

  const targetLang = (pref.language ?? '').trim().toLowerCase();
  const targetTitle = (pref.title ?? '').trim().toLowerCase();

  if (targetLang && targetTitle) {
    const exact = typed.find(
      (t) =>
        (t.language ?? '').trim().toLowerCase() === targetLang &&
        (t.title ?? '').trim().toLowerCase() === targetTitle,
    );
    if (exact) return exact;
  }

  if (targetTitle) {
    const byTitle = typed.find(
      (t) => (t.title ?? '').trim().toLowerCase() === targetTitle,
    );
    if (byTitle) return byTitle;
  }

  if (targetLang) {
    const byLang = typed.find(
      (t) => (t.language ?? '').trim().toLowerCase() === targetLang,
    );
    if (byLang) return byLang;
  }

  if (
    pref.fallbackIndex !== undefined &&
    pref.fallbackIndex !== null &&
    pref.fallbackIndex >= 0 &&
    pref.fallbackIndex < typed.length
  ) {
    return typed[pref.fallbackIndex] ?? null;
  }

  return null;
}

function hasAssExternalUrl(url?: string | null): boolean {
  if (!url) return false;
  const qIdx = url.indexOf('?');
  const clean = (qIdx >= 0 ? url.slice(0, qIdx) : url).toLowerCase();
  return clean.endsWith('.ass') || clean.endsWith('.ssa');
}

function mapRawSegments(
  segs: ReadonlyArray<{ type: string; startMs: number; endMs: number }>,
): JellyxSegment[] {
  const out: JellyxSegment[] = [];
  for (let i = 0; i < segs.length; i += 1) {
    const s = segs[i]!;
    const upper = s.type.toUpperCase();
    if (upper === 'INTRO' || upper === 'OUTRO') {
      out.push({ type: upper, startMs: s.startMs, endMs: s.endMs });
    }
  }
  return out;
}

function buildInitialSnapshot(): PlayerControllerSnapshot {
  return {
    state: 'IDLE',
    title: '',
    subtitleTitle: null,
    positionMs: 0,
    durationMs: 0,
    bufferedAheadMs: 0,
    tracks: [],
    activeAudioTrackId: null,
    activeSubtitleTrackId: null,
    activeSubtitleText: null,
    subtitleRenderMode: 'NATIVE_TEXT',
    isHdrActive: false,
    telemetry: null,
    activeSegment: null,
    nextEpisodeCountdownSec: null,
    isBlockedByConcurrentLimit: false,
    errorMessage: null,
    isLiveTv: false,
    liveStreamId: null,
  };
}

/**
 * Full Smart TV playback controller state machine mirroring Jellyx.tv `PlayerViewModel.kt`.
 */
export class PlayerController {
  private readonly config: PlayerControllerConfig;
  private readonly ramTier: RamProfileTier;
  private readonly budget: PerformanceBudget;
  private readonly watchdog: BufferingWatchdog;
  private readonly listeners = new Set<(snapshot: PlayerControllerSnapshot) => void>();

  private snapshot: PlayerControllerSnapshot = buildInitialSnapshot();
  private engine: PlayerEngineAdapter | null = null;
  private unbindEngineEvents: (() => void) | null = null;
  private currentRequest: PlaybackRequest | null = null;
  private currentSource: JellyxSource | null = null;
  private currentUrl: string | null = null;
  private segments: JellyxSegment[] = [];

  private sessionAudioPref: SessionTrackPreference | null = null;
  private sessionSubtitlePref: SessionTrackPreference | null = null;
  private appliedTrackSessionKey: string | null = null;

  private retriedHttpItemIds = new Set<string>();
  private triedAudioTranscode = false;
  private triedContainerRemux = false;
  private triedVodEngineFailover = false;
  private downgradedTo1080p = false;
  private liveReconnectAttempts = 0;
  private totalLiveReconnectCount = 0;
  private liveFailoverCount = 0;
  private liveReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private progressReportTimer: ReturnType<typeof setInterval> | null = null;
  private playbackStartedReported = false;
  private playbackStoppedReported = false;
  private preloadedForItemId: string | null = null;
  private loadGeneration = 0;
  private destroyed = false;

  constructor(config: PlayerControllerConfig) {
    this.config = config;
    this.ramTier =
      config.ramTier ??
      resolveRamProfile(
        config.capabilities.totalRamMb,
        config.capabilities.isLowRamDevice,
      );
    this.budget = getPerformanceBudget(this.ramTier);
    this.watchdog = config.watchdog ?? new BufferingWatchdog();
  }

  getSnapshot(): PlayerControllerSnapshot {
    return this.snapshot;
  }

  refreshTelemetry(): PlayerControllerSnapshot {
    if (!this.engine || this.destroyed) return this.snapshot;
    const engineTel = this.engine.getTelemetry();
    const prev = this.snapshot.telemetry;
    const audioStream = this.currentSource?.mediaStreams.find((s) => s.type === 'AUDIO');
    this.updateSnapshot({
      bufferedAheadMs: this.engine.getBufferedAheadMs(),
      telemetry: {
        ...engineTel,
        selectionReason: prev?.selectionReason ?? engineTel.selectionReason,
        fallbackReason: prev?.fallbackReason ?? engineTel.fallbackReason,
        audioCodec: engineTel.audioCodec ?? prev?.audioCodec ?? audioStream?.codec ?? null,
        audioChannels:
          engineTel.audioChannels ?? prev?.audioChannels ?? audioStream?.channels ?? null,
        container: engineTel.container ?? prev?.container ?? this.currentSource?.container ?? null,
      },
    });
    return this.snapshot;
  }

  getCurrentUrl(): string | null {
    return this.currentUrl;
  }

  getReconnectCount(): number {
    return this.totalLiveReconnectCount;
  }

  subscribe(
    listener: (snapshot: PlayerControllerSnapshot) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSessionAudioPreference(): SessionTrackPreference | null {
    return this.sessionAudioPref ? { ...this.sessionAudioPref } : null;
  }

  getSessionSubtitlePreference(): SessionTrackPreference | null {
    return this.sessionSubtitlePref ? { ...this.sessionSubtitlePref } : null;
  }

  private updateSnapshot(partial: Partial<PlayerControllerSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.config.onSnapshot?.(this.snapshot);
    const subs = Array.from(this.listeners);
    for (let i = 0; i < subs.length; i += 1) {
      const fn = subs[i];
      if (fn) fn(this.snapshot);
    }
  }

  private clearLiveReconnectTimer(): void {
    if (this.liveReconnectTimer !== null) {
      clearTimeout(this.liveReconnectTimer);
      this.liveReconnectTimer = null;
    }
  }

  private clearProgressReportTimer(): void {
    if (this.progressReportTimer !== null) {
      clearInterval(this.progressReportTimer);
      this.progressReportTimer = null;
    }
  }

  private startProgressReportTimer(): void {
    this.clearProgressReportTimer();
    if (!this.config.jellyfinClient?.reportPlaybackProgress) return;
    this.progressReportTimer = setInterval(() => {
      if (
        this.destroyed ||
        this.snapshot.isBlockedByConcurrentLimit ||
        this.snapshot.state !== 'PLAYING'
      ) {
        return;
      }
      this.reportPlaybackProgressNow(false);
    }, 10_000);
  }

  private buildPlaybackReportFields(): {
    ItemId: string;
    MediaSourceId?: string;
    PlaySessionId?: string;
    LiveStreamId?: string;
    PositionTicks: number;
  } | null {
    const itemId = this.currentRequest?.itemId;
    if (!itemId) return null;
    const posMs = Number.isFinite(this.snapshot.positionMs)
      ? Math.max(0, this.snapshot.positionMs)
      : 0;
    const payload: {
      ItemId: string;
      MediaSourceId?: string;
      PlaySessionId?: string;
      LiveStreamId?: string;
      PositionTicks: number;
    } = {
      ItemId: itemId,
      PositionTicks: Math.round(posMs * 10_000),
    };
    if (this.currentSource?.id) {
      payload.MediaSourceId = this.currentSource.id;
    }
    if (this.currentRequest?.playSessionId) {
      payload.PlaySessionId = this.currentRequest.playSessionId;
    }
    const liveStreamId =
      this.snapshot.liveStreamId ?? this.currentSource?.liveStreamId;
    if (liveStreamId) {
      payload.LiveStreamId = liveStreamId;
    }
    return payload;
  }

  private reportPlaybackStartNow(isPaused = false): void {
    const report = this.config.jellyfinClient?.reportPlaybackStart;
    if (!report) return;
    const base = this.buildPlaybackReportFields();
    if (!base) return;
    this.playbackStartedReported = true;
    this.playbackStoppedReported = false;
    try {
      const res = report({ ...base, IsPaused: isPaused });
      if (res && typeof res.catch === 'function') {
        res.catch(() => undefined);
      }
    } catch {
      // Best-effort playback reporting
    }
  }

  private reportPlaybackProgressNow(isPaused: boolean): void {
    const report = this.config.jellyfinClient?.reportPlaybackProgress;
    if (!report) return;
    const base = this.buildPlaybackReportFields();
    if (!base) return;
    try {
      const res = report({ ...base, IsPaused: isPaused });
      if (res && typeof res.catch === 'function') {
        res.catch(() => undefined);
      }
    } catch {
      // Best-effort playback reporting
    }
  }

  private reportPlaybackStoppedNow(): void {
    if (this.playbackStoppedReported) return;
    const base = this.buildPlaybackReportFields();
    if (!base) return;
    this.playbackStoppedReported = true;
    const report = this.config.jellyfinClient?.reportPlaybackStopped;
    if (!report) return;
    try {
      const res = report(base);
      if (res && typeof res.catch === 'function') {
        res.catch(() => undefined);
      }
    } catch {
      // Best-effort playback reporting
    }
  }

  private async closeActiveLiveStream(): Promise<void> {
    const liveStreamId = this.snapshot.liveStreamId;
    if (!liveStreamId) return;
    this.updateSnapshot({ liveStreamId: null });
    if (this.config.jellyfinClient?.closeLiveStream) {
      try {
        await this.config.jellyfinClient.closeLiveStream(liveStreamId);
      } catch {
        // Best-effort server cleanup
      }
    }
  }

  private async releaseCurrentEngine(): Promise<void> {
    this.watchdog.cancel();
    if (this.unbindEngineEvents) {
      this.unbindEngineEvents();
      this.unbindEngineEvents = null;
    }
    if (this.engine) {
      const old = this.engine;
      this.engine = null;
      try {
        await old.stop();
      } catch {
        // Ignore stop errors
      }
      try {
        await old.destroy();
      } catch {
        // Ignore destroy errors
      }
    }
  }

  private createEngine(engineId: PlayerEngineId): PlayerEngineAdapter {
    const factories = this.config.engineFactories;
    if (engineId === 'AVPLAY_TIZEN' && factories.avplay) {
      return factories.avplay();
    }
    if (engineId === 'MSE_LIVE_TV' && factories.mseLive) {
      return factories.mseLive();
    }
    if (engineId === 'NATIVE_VIDEO' && factories.nativeVideo) {
      return factories.nativeVideo();
    }
    // Fallback if preferred factory wasn't registered
    if (factories.nativeVideo) return factories.nativeVideo();
    if (factories.mseLive) return factories.mseLive();
    if (factories.avplay) return factories.avplay();
    throw new Error(`No engine factory registered for ${engineId}`);
  }

  private resolveSubtitleMode(
    request: PlaybackRequest,
    source: JellyxSource,
  ): SubtitleRenderMode {
    const mode = selectSubtitleRenderMode({
      streams: source.mediaStreams,
      ramTier: this.ramTier,
      forceVttLite: request.forceVttLite,
    });
    if (mode === 'NATIVE_TEXT' && hasAssExternalUrl(request.externalAssUrl)) {
      return request.forceVttLite || this.ramTier === 'LOW'
        ? 'VTT_LITE'
        : 'JASSUB';
    }
    return mode;
  }

  private async resolvePlaybackUrl(
    request: PlaybackRequest,
    source: JellyxSource,
    resumePositionMs: number,
  ): Promise<{ url: string; fallbackReason: string | null }> {
    if (!request.isLiveTv) {
      if (
        !this.triedContainerRemux &&
        needsDolbyVisionContainerRemux(source, this.config.platformId) &&
        this.config.buildRemuxHlsUrl
      ) {
        const remuxUrl = await this.config.buildRemuxHlsUrl(
          request,
          source,
          resumePositionMs,
        );
        if (remuxUrl) {
          this.triedContainerRemux = true;
          return { url: remuxUrl, fallbackReason: 'DV_MKV_REMUX_HLS' };
        }
      }

      if (
        !this.triedAudioTranscode &&
        needsAudioTranscode(source, this.config.capabilities) &&
        this.config.buildDirectStreamAudioUrl
      ) {
        const audioUrl = await this.config.buildDirectStreamAudioUrl(
          request,
          source,
          resumePositionMs,
        );
        if (audioUrl) {
          this.triedAudioTranscode = true;
          return {
            url: audioUrl,
            fallbackReason: 'AUDIO_TRANSCODE_DIRECT_STREAM',
          };
        }
      }
    }

    return { url: source.path, fallbackReason: null };
  }

  private startWatchdogForCurrentEngine(): void {
    const activeEngine = this.engine;
    const isLiveTv = this.snapshot.isLiveTv;
    if (!activeEngine) return;

    this.watchdog.start({
      isLiveTv,
      getBufferedAheadMs: () => activeEngine.getBufferedAheadMs(),
      onTimeout: (event) => {
        void this.handleWatchdogTimeout(event);
      },
    });
  }

  private async handleWatchdogTimeout(
    event: WatchdogTimeoutEvent,
  ): Promise<void> {
    if (this.snapshot.isBlockedByConcurrentLimit || this.destroyed) return;
    if (!this.currentRequest || !this.currentSource) return;

    if (event.isLiveTv) {
      await this.failoverLiveTvEngine(event.reason);
      return;
    }

    // VOD stall/slow-fill: attempt downgrade to 1080p SDR if available
    if (!this.downgradedTo1080p) {
      const sdr1080 = find1080pSdrFallbackSource(
        this.currentRequest.sources,
        this.currentSource.id,
      );
      if (sdr1080) {
        await this.downgradeVodToSource(sdr1080, event.reason);
        return;
      }
    }

    // Single-retry HTTP refresh if not yet attempted
    if (!this.retriedHttpItemIds.has(this.currentRequest.itemId)) {
      const retried = await this.attemptSingleHttpRetry(event.reason);
      if (retried) return;
    }

    this.updateSnapshot({
      state: 'ERROR',
      errorMessage: `Playback buffering timeout (${event.reason})`,
    });
  }

  private async attemptSingleHttpRetry(reason: string): Promise<boolean> {
    if (!this.currentRequest || !this.currentSource) return false;
    if (this.retriedHttpItemIds.has(this.currentRequest.itemId)) return false;

    this.retriedHttpItemIds.add(this.currentRequest.itemId);
    const resumePosMs =
      this.snapshot.positionMs > 0
        ? this.snapshot.positionMs
        : this.currentRequest.resumePositionMs ?? 0;

    let refreshedSource: JellyxSource | null = null;
    if (this.config.refreshSourceUrl) {
      try {
        refreshedSource = await this.config.refreshSourceUrl(
          this.currentRequest,
          this.currentSource,
          resumePosMs,
        );
      } catch {
        refreshedSource = null;
      }
    }

    const nextSource = refreshedSource ?? this.currentSource;
    await this.mountSourceOnEngine(
      this.currentRequest,
      nextSource,
      this.snapshot.telemetry?.engine ?? 'NATIVE_VIDEO',
      this.snapshot.telemetry?.selectionReason ?? 'HTTP_RETRY',
      reason,
      resumePosMs,
      nextSource.path,
    );
    return true;
  }

  private async failoverVodToNativeVideo(reason: string): Promise<boolean> {
    if (!this.currentRequest || !this.currentSource) return false;
    if (this.snapshot.isLiveTv || this.triedVodEngineFailover) return false;
    if (this.engine?.engineId !== 'AVPLAY_TIZEN') return false;
    if (!this.config.engineFactories.nativeVideo) return false;

    this.triedVodEngineFailover = true;
    const resumePosMs =
      this.snapshot.positionMs > 0
        ? this.snapshot.positionMs
        : this.currentRequest.resumePositionMs ?? 0;

    await this.mountSourceOnEngine(
      this.currentRequest,
      this.currentSource,
      'NATIVE_VIDEO',
      this.snapshot.telemetry?.selectionReason ?? 'VOD_ENGINE_FAILOVER',
      reason,
      resumePosMs,
      this.currentUrl ?? this.currentSource.path,
    );
    return true;
  }

  private async failoverLiveTvEngine(
    reason: string,
    httpStatus?: number,
  ): Promise<void> {
    if (!this.currentRequest || !this.currentSource) return;
    const currentEngineId = this.engine?.engineId ?? 'MSE_LIVE_TV';
    let targetEngineId: PlayerEngineId | null = null;

    if (
      currentEngineId === 'MSE_LIVE_TV' &&
      this.config.platformId === 'browser'
    ) {
      if (this.liveReconnectAttempts < MAX_LIVE_RECONNECT_ATTEMPTS) {
        this.scheduleLiveReconnect(reason);
        return;
      }
      this.updateSnapshot({
        state: 'ERROR',
        errorMessage:
          httpStatus === 500
            ? 'El canal no tiene señal disponible en este momento (error del origen).'
            : `Live TV failover exhausted (${reason})`,
      });
      return;
    }

    if (
      currentEngineId === 'MSE_LIVE_TV' &&
      this.config.engineFactories.nativeVideo
    ) {
      targetEngineId = 'NATIVE_VIDEO';
    } else if (
      currentEngineId === 'NATIVE_VIDEO' &&
      this.config.engineFactories.mseLive
    ) {
      targetEngineId = 'MSE_LIVE_TV';
    } else if (currentEngineId === 'AVPLAY_TIZEN') {
      targetEngineId = this.config.engineFactories.mseLive
        ? 'MSE_LIVE_TV'
        : this.config.engineFactories.nativeVideo
          ? 'NATIVE_VIDEO'
          : null;
    }

    if (!targetEngineId || this.liveFailoverCount >= 1) {
      this.updateSnapshot({
        state: 'ERROR',
        errorMessage:
          httpStatus === 500
            ? 'El canal no tiene señal disponible en este momento (error del origen).'
            : `Live TV failover exhausted (${reason})`,
      });
      return;
    }

    this.liveFailoverCount += 1;
    await this.mountSourceOnEngine(
      this.currentRequest,
      this.currentSource,
      targetEngineId,
      this.snapshot.telemetry?.selectionReason ?? 'LIVE_FAILOVER',
      reason,
      0,
      this.currentSource.path,
    );
  }

  private scheduleLiveReconnect(reason: string): void {
    if (!this.currentRequest || !this.currentSource) return;
    if (this.snapshot.isBlockedByConcurrentLimit || this.destroyed) return;

    this.clearLiveReconnectTimer();
    this.watchdog.cancel();
    const attemptIndex = this.liveReconnectAttempts;
    const delayMs =
      LIVE_RECONNECT_BACKOFF_MS[
        Math.min(attemptIndex, LIVE_RECONNECT_BACKOFF_MS.length - 1)
      ] ?? WATCHDOG_CONSTANTS.liveReconnectDelayMs;
    this.liveReconnectAttempts += 1;
    this.totalLiveReconnectCount += 1;
    this.updateSnapshot({
      state: 'RECONNECTING',
      errorMessage: null,
    });

    const gen = this.loadGeneration;
    this.liveReconnectTimer = setTimeout(() => {
      this.liveReconnectTimer = null;
      if (
        gen !== this.loadGeneration ||
        this.snapshot.isBlockedByConcurrentLimit ||
        this.destroyed ||
        !this.currentRequest ||
        !this.currentSource
      ) {
        return;
      }
      const engineId = this.engine?.engineId ?? 'MSE_LIVE_TV';
      void this.mountSourceOnEngine(
        this.currentRequest,
        this.currentSource,
        engineId,
        this.snapshot.telemetry?.selectionReason ?? 'LIVE_RECONNECT',
        reason,
        0,
        this.currentSource.path,
      );
    }, delayMs);
  }

  private async downgradeVodToSource(
    targetSource: JellyxSource,
    reason: string,
  ): Promise<void> {
    if (!this.currentRequest) return;
    this.downgradedTo1080p = true;
    const resumePosMs =
      this.snapshot.positionMs > 0
        ? this.snapshot.positionMs
        : this.currentRequest.resumePositionMs ?? 0;

    const engineId =
      this.engine?.engineId ??
      selectWebPlayerEngine({
        platform: this.config.platformId,
        isLiveTv: false,
        preferredBackend: this.currentRequest.preferredEngine,
      });

    await this.mountSourceOnEngine(
      this.currentRequest,
      targetSource,
      engineId,
      this.snapshot.telemetry?.selectionReason ?? 'FALLBACK_1080P_SDR',
      reason,
      resumePosMs,
      targetSource.path,
    );
  }

  private async handleEngineError(error: PlayerEngineError): Promise<void> {
    if (this.snapshot.isBlockedByConcurrentLimit || this.destroyed) return;

    if (
      error.httpStatus === 403 &&
      (!error.recoverable || this.snapshot.isLiveTv || !this.config.refreshSourceUrl)
    ) {
      await this.blockByConcurrentLimit(
        error.message ||
          'Tu cuenta superó el límite de pantallas simultáneas autorizadas. La reproducción se detuvo.',
      );
      return;
    }

    if (error.httpStatus === 401) {
      this.watchdog.cancel();
      this.clearProgressReportTimer();
      this.updateSnapshot({
        state: 'ERROR',
        errorMessage: error.message,
      });
      return;
    }

    if (!this.currentRequest || !this.currentSource) {
      this.clearProgressReportTimer();
      this.updateSnapshot({ state: 'ERROR', errorMessage: error.message });
      return;
    }

    if (this.snapshot.isLiveTv) {
      if (this.liveReconnectAttempts < MAX_LIVE_RECONNECT_ATTEMPTS) {
        this.scheduleLiveReconnect(error.code);
        return;
      }
      await this.failoverLiveTvEngine(error.code, error.httpStatus);
      return;
    }

    // VOD step 1: single HTTP retry with URL refresh on recoverable HTTP/network errors
    if (
      (error.category === 'http' || error.category === 'network') &&
      error.recoverable &&
      !this.retriedHttpItemIds.has(this.currentRequest.itemId)
    ) {
      const retried = await this.attemptSingleHttpRetry(error.code);
      if (retried) return;
    }

    // VOD engine failover (AVPLAY_TIZEN -> NATIVE_VIDEO) immediately on fatal codec error
    if (error.category === 'codec' && !error.recoverable) {
      const failedOver = await this.failoverVodToNativeVideo(error.code);
      if (failedOver) return;
    }

    // VOD step 2: codec/media fallback -> audio transcode or container remux
    if (error.category === 'codec' || error.category === 'media') {
      const resumePosMs = this.snapshot.positionMs;
      if (!this.triedAudioTranscode && this.config.buildDirectStreamAudioUrl) {
        const audioUrl = await this.config.buildDirectStreamAudioUrl(
          this.currentRequest,
          this.currentSource,
          resumePosMs,
        );
        if (audioUrl) {
          this.triedAudioTranscode = true;
          await this.mountSourceOnEngine(
            this.currentRequest,
            this.currentSource,
            this.engine?.engineId ?? 'NATIVE_VIDEO',
            this.snapshot.telemetry?.selectionReason ?? 'AUDIO_TRANSCODE',
            'AUDIO_TRANSCODE_DIRECT_STREAM',
            resumePosMs,
            audioUrl,
          );
          return;
        }
      }

      if (!this.triedContainerRemux && this.config.buildRemuxHlsUrl) {
        const remuxUrl = await this.config.buildRemuxHlsUrl(
          this.currentRequest,
          this.currentSource,
          resumePosMs,
        );
        if (remuxUrl) {
          this.triedContainerRemux = true;
          await this.mountSourceOnEngine(
            this.currentRequest,
            this.currentSource,
            this.engine?.engineId ?? 'NATIVE_VIDEO',
            this.snapshot.telemetry?.selectionReason ?? 'CONTAINER_REMUX',
            'REMUX_MKV_MP4_HLS',
            resumePosMs,
            remuxUrl,
          );
          return;
        }
      }

      if (error.category === 'codec') {
        const failedOver = await this.failoverVodToNativeVideo(error.code);
        if (failedOver) return;
      }
    }

    // VOD step 3: downgrade to 1080p SDR source if available
    if (!this.downgradedTo1080p) {
      const sdr1080 = find1080pSdrFallbackSource(
        this.currentRequest.sources,
        this.currentSource.id,
      );
      if (sdr1080) {
        await this.downgradeVodToSource(sdr1080, error.code);
        return;
      }
    }

    this.watchdog.cancel();
    this.clearProgressReportTimer();
    this.updateSnapshot({
      state: 'ERROR',
      errorMessage: error.message,
    });
  }

  private applySessionPreferencesIfNeeded(tracks: readonly PlaybackTrack[]): void {
    if (!this.engine || !this.currentRequest || !this.currentSource) return;
    if (tracks.length === 0) return;

    const sessionKey = `${this.loadGeneration}:${this.currentRequest.itemId}:${this.currentSource.id}`;
    if (this.appliedTrackSessionKey === sessionKey) return;
    this.appliedTrackSessionKey = sessionKey;

    if (this.sessionAudioPref) {
      const matchedAudio = findMatchingTrack(
        tracks,
        'audio',
        this.sessionAudioPref,
      );
      if (matchedAudio) {
        void this.engine.selectAudioTrack(matchedAudio.id);
        this.updateSnapshot({ activeAudioTrackId: matchedAudio.id });
      }
    } else if (this.snapshot.activeAudioTrackId === null) {
      const audioTracks = tracks.filter((t) => t.type === 'audio');
      const defaultAudio =
        audioTracks.find((t) => t.isDefault) ?? audioTracks[0] ?? null;
      if (defaultAudio) {
        this.updateSnapshot({ activeAudioTrackId: defaultAudio.id });
      }
    }

    if (this.sessionSubtitlePref) {
      if (this.sessionSubtitlePref.disabled) {
        void this.engine.selectSubtitleTrack(null);
        this.updateSnapshot({
          activeSubtitleTrackId: null,
          activeSubtitleText: null,
        });
      } else {
        const matchedSub = findMatchingTrack(
          tracks,
          'subtitle',
          this.sessionSubtitlePref,
        );
        if (matchedSub) {
          void this.engine.selectSubtitleTrack(matchedSub.id);
          this.updateSnapshot({ activeSubtitleTrackId: matchedSub.id });
        }
      }
    }
  }

  private triggerAdjacentPreloadIfReady(): void {
    if (!this.currentRequest || this.snapshot.isLiveTv) return;
    if (this.preloadedForItemId === this.currentRequest.itemId) return;
    this.preloadedForItemId = this.currentRequest.itemId;
    void this.config.onReadyForAdjacentPreload?.(this.currentRequest.itemId);
  }

  private updateSegmentsAndCountdown(positionMs: number): void {
    if (this.snapshot.isLiveTv || !this.currentRequest) {
      if (
        this.snapshot.activeSegment !== null ||
        this.snapshot.nextEpisodeCountdownSec !== null
      ) {
        this.updateSnapshot({
          activeSegment: null,
          nextEpisodeCountdownSec: null,
        });
      }
      return;
    }

    const activeSegment =
      this.segments.find(
        (seg) => positionMs >= seg.startMs && positionMs < seg.endMs - 100,
      ) ?? null;

    let nextEpisodeCountdownSec: number | null = null;
    const durationMs = this.snapshot.durationMs;
    const isEpisodeWithNext =
      this.currentRequest.itemType === 'episode' &&
      this.currentRequest.hasNextEpisode !== false &&
      durationMs > 0;

    if (isEpisodeWithNext) {
      const outro = this.segments.find((s) => s.type === 'OUTRO');
      if (outro) {
        if (positionMs >= outro.startMs && positionMs <= outro.endMs) {
          nextEpisodeCountdownSec = Math.max(
            0,
            Math.ceil((outro.endMs - positionMs) / 1000),
          );
        }
      } else {
        const remainingMs = durationMs - positionMs;
        const fallbackWindowMs =
          SEGMENT_CONSTANTS.tvNextEpisodeFallbackSec * 1000;
        if (remainingMs > 0 && remainingMs <= fallbackWindowMs) {
          nextEpisodeCountdownSec = Math.ceil(remainingMs / 1000);
        }
      }
    }

    if (
      activeSegment !== this.snapshot.activeSegment ||
      nextEpisodeCountdownSec !== this.snapshot.nextEpisodeCountdownSec
    ) {
      this.updateSnapshot({
        activeSegment,
        nextEpisodeCountdownSec,
      });
    }
  }

  private async resolveItemSegments(request: PlaybackRequest): Promise<void> {
    if (request.isLiveTv) {
      this.segments = [];
      return;
    }
    if (request.segments && request.segments.length > 0) {
      this.segments = request.segments.slice();
      return;
    }

    const gen = this.loadGeneration;
    const jf = this.config.jellyfinClient;
    const providers: SegmentProviders = {
      ...(this.config.segmentProviders ?? {}),
      chapters: request.chapters ?? this.config.segmentProviders?.chapters,
      durationMs: request.durationMs ?? this.config.segmentProviders?.durationMs,
      getOfficialSegments:
        this.config.segmentProviders?.getOfficialSegments ??
        (jf?.getMediaSegments
          ? async (id): Promise<JellyxSegment[]> =>
              mapRawSegments(await jf.getMediaSegments!(id))
          : undefined),
      getIntroSkipperSegments:
        this.config.segmentProviders?.getIntroSkipperSegments ??
        (jf?.getIntroSkipperTimestamps
          ? async (id): Promise<JellyxSegment[]> =>
              mapRawSegments(await jf.getIntroSkipperTimestamps!(id))
          : undefined),
    };

    try {
      const resolved = await resolveSegments(request.itemId, providers);
      if (gen === this.loadGeneration) {
        this.segments = resolved;
        this.updateSegmentsAndCountdown(this.snapshot.positionMs);
      }
    } catch {
      // Ignore segment resolution errors
    }
  }

  private async mountSourceOnEngine(
    request: PlaybackRequest,
    source: JellyxSource,
    engineId: PlayerEngineId,
    selectionReason: string,
    fallbackReason: string | null,
    startPositionMs: number,
    resolvedUrl: string,
  ): Promise<void> {
    const gen = this.loadGeneration;
    await this.releaseCurrentEngine();
    if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
      return;
    }
    const engine = this.createEngine(engineId);
    this.engine = engine;
    this.currentSource = source;
    this.currentUrl = resolvedUrl;
    this.appliedTrackSessionKey = null;

    const videoStream = source.mediaStreams.find((s) => s.type === 'VIDEO');
    const audioStream = source.mediaStreams.find((s) => s.type === 'AUDIO');
    const isHdrActive = isHdrStream(videoStream);
    const subtitleRenderMode = this.resolveSubtitleMode(request, source);

    const baseTelemetry: PlayerTelemetry = {
      ...engine.getTelemetry(),
      engine: engine.engineId,
      selectionReason,
      fallbackReason,
      sourceId: source.id,
      resolution:
        videoStream && videoStream.width && videoStream.height
          ? `${videoStream.width}x${videoStream.height}`
          : null,
      codec: videoStream?.codec ?? null,
      audioCodec: audioStream?.codec ?? null,
      audioChannels: audioStream?.channels ?? null,
      container: source.container ?? null,
      isHdr: isHdrActive,
      videoBitrateBps: videoStream?.bitRate ?? source.bitrate ?? null,
      audioBitrateBps: audioStream?.bitRate ?? null,
      isLiveTv: Boolean(request.isLiveTv),
    };

    this.updateSnapshot({
      state: 'LOADING',
      isHdrActive,
      subtitleRenderMode,
      telemetry: baseTelemetry,
      errorMessage: null,
      positionMs: startPositionMs,
    });

    this.unbindEngineEvents = engine.onEvent((event) => {
      if (gen !== this.loadGeneration || this.destroyed) return;
      switch (event.type) {
        case 'stateChange': {
          const prevState = this.snapshot.state;
          if (event.state === 'READY' || event.state === 'PLAYING') {
            this.watchdog.cancel();
            this.liveReconnectAttempts = 0;
            const engineTel = engine.getTelemetry();
            this.updateSnapshot({
              state: event.state,
              errorMessage: null,
              telemetry: {
                ...engineTel,
                selectionReason,
                fallbackReason,
                audioCodec: engineTel.audioCodec ?? baseTelemetry.audioCodec ?? null,
                audioChannels: engineTel.audioChannels ?? baseTelemetry.audioChannels ?? null,
                container: engineTel.container ?? baseTelemetry.container ?? null,
              },
            });
            this.applySessionPreferencesIfNeeded(engine.getTracks());
            this.triggerAdjacentPreloadIfReady();
            if (event.state === 'PLAYING') {
              if (!this.playbackStartedReported) {
                this.reportPlaybackStartNow(false);
              } else if (prevState === 'PAUSED') {
                this.reportPlaybackProgressNow(false);
              }
              this.startProgressReportTimer();
            }
          } else if (event.state === 'PAUSED') {
            this.clearProgressReportTimer();
            this.updateSnapshot({ state: 'PAUSED' });
            if (
              prevState !== 'PAUSED' &&
              this.playbackStartedReported &&
              !this.playbackStoppedReported
            ) {
              this.reportPlaybackProgressNow(true);
            }
          } else if (event.state === 'BUFFERING') {
            this.updateSnapshot({ state: 'BUFFERING' });
            this.startWatchdogForCurrentEngine();
          } else {
            if (
              event.state === 'ERROR' ||
              event.state === 'ENDED' ||
              event.state === 'IDLE'
            ) {
              this.clearProgressReportTimer();
            }
            this.updateSnapshot({ state: event.state });
          }
          break;
        }
        case 'timeUpdate': {
          const durationMs =
            event.durationMs && event.durationMs > 0
              ? event.durationMs
              : this.snapshot.durationMs;
          const bufferedAheadMs =
            event.bufferedAheadMs ?? engine.getBufferedAheadMs();
          const engineTel = engine.getTelemetry();
          this.updateSnapshot({
            positionMs: event.positionMs,
            durationMs,
            bufferedAheadMs,
            telemetry: {
              ...engineTel,
              selectionReason,
              fallbackReason,
              audioCodec: engineTel.audioCodec ?? baseTelemetry.audioCodec ?? null,
              audioChannels: engineTel.audioChannels ?? baseTelemetry.audioChannels ?? null,
              container: engineTel.container ?? baseTelemetry.container ?? null,
            },
          });
          this.updateSegmentsAndCountdown(event.positionMs);
          break;
        }
        case 'tracksChange': {
          this.updateSnapshot({ tracks: event.tracks });
          this.applySessionPreferencesIfNeeded(event.tracks);
          break;
        }
        case 'subtitleCue': {
          this.updateSnapshot({ activeSubtitleText: event.text });
          break;
        }
        case 'ended': {
          this.watchdog.cancel();
          this.clearProgressReportTimer();
          if (this.snapshot.isLiveTv) {
            if (this.liveReconnectAttempts < MAX_LIVE_RECONNECT_ATTEMPTS) {
              this.scheduleLiveReconnect('LIVE_UNEXPECTED_ENDED');
            } else {
              void this.failoverLiveTvEngine('LIVE_UNEXPECTED_ENDED');
            }
          } else {
            this.reportPlaybackStoppedNow();
            this.updateSnapshot({ state: 'ENDED' });
          }
          break;
        }
        case 'error': {
          void this.handleEngineError(event.error);
          break;
        }
        default:
          break;
      }
    });

    const externalSubtitles: PlaybackTrack[] = [];
    for (let i = 0; i < source.mediaStreams.length; i += 1) {
      const s = source.mediaStreams[i]!;
      if (s.type === 'SUBTITLE' && s.isExternal) {
        externalSubtitles.push({
          id: `subtitle:ext:${s.index ?? i}`,
          index: s.index ?? i,
          type: 'subtitle',
          language: s.language ?? null,
          title: s.displayTitle ?? s.title ?? null,
          codec: s.codec ?? null,
          isExternal: true,
          url: s.path ?? null,
          isDefault: false,
          isForced: false,
        });
      }
    }

    const loadPayload: EngineLoadRequest = {
      url: resolvedUrl,
      source,
      startPositionMs,
      isLiveTv: Boolean(request.isLiveTv),
      userAgent: request.userAgent,
      headers: request.headers,
      performanceBudget: this.budget,
      externalSubtitles,
    };

    this.startWatchdogForCurrentEngine();

    try {
      await engine.load(loadPayload);
      if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
        return;
      }
      await engine.play();
      if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
        return;
      }
    } catch (err) {
      if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
        return;
      }
      if (isConcurrentBlockError(err)) {
        const message = err instanceof Error ? err.message : String(err);
        await this.blockByConcurrentLimit(message);
        return;
      }
      if (isPlayAutoplayOrAbortError(err)) {
        this.watchdog.cancel();
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      await this.handleEngineError({
        code: 'ENGINE_LOAD_FAILED',
        message,
        category: 'network',
        recoverable: true,
      });
    }
  }

  async load(request: PlaybackRequest): Promise<void> {
    if (this.destroyed) {
      throw new Error('PlayerController has been destroyed');
    }
    if (this.snapshot.isBlockedByConcurrentLimit) {
      throw new Error('Playback blocked by concurrent screen limit');
    }
    if (request.sources.length === 0) {
      this.updateSnapshot({
        state: 'ERROR',
        errorMessage: 'No media sources available',
      });
      throw new Error('Media sources list must not be empty');
    }

    this.loadGeneration += 1;
    const gen = this.loadGeneration;
    this.clearLiveReconnectTimer();
    this.clearProgressReportTimer();
    this.watchdog.cancel();
    if (this.currentRequest && this.playbackStartedReported && !this.playbackStoppedReported) {
      this.reportPlaybackStoppedNow();
    }
    this.playbackStartedReported = false;
    this.playbackStoppedReported = false;
    await this.closeActiveLiveStream();
    if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
      return;
    }

    this.currentRequest = request;
    this.segments = [];
    this.triedAudioTranscode = false;
    this.triedContainerRemux = false;
    this.triedVodEngineFailover = false;
    this.downgradedTo1080p = false;
    this.liveReconnectAttempts = 0;
    this.totalLiveReconnectCount = 0;
    this.liveFailoverCount = 0;
    this.preloadedForItemId = null;

    const isLiveTv = Boolean(request.isLiveTv || request.itemType === 'channel');
    const estimator =
      this.config.estimateBandwidthBps ??
      (this.config.bandwidthEstimator
        ? (streamUrl: string) =>
            this.config.bandwidthEstimator!.estimateBandwidthBps({ streamUrl })
        : undefined);

    try {
      const selection = await selectSourceAsync({
        sources: request.sources,
        capabilities: this.config.capabilities,
        estimateBandwidthBps: estimator,
        manualSourceIndex: request.manualSourceIndex,
      });
      if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
        return;
      }

      const selectedSource = selection.source;
      const liveStreamId =
        request.liveStreamId ?? selectedSource.liveStreamId ?? null;
      const startPositionMs = isLiveTv
        ? 0
        : Math.max(0, request.resumePositionMs ?? 0);

      let selectionReason = 'DEFAULT';
      if (request.manualSourceIndex !== null && request.manualSourceIndex !== undefined) {
        selectionReason = 'MANUAL_SOURCE';
      } else if (selectedSource.type === 'LOCAL') {
        selectionReason = 'LOCAL_SOURCE';
      } else if (request.sources.length === 1) {
        selectionReason = 'SINGLE_SOURCE';
      } else if (!isHighEndDevice(this.config.capabilities)) {
        selectionReason = 'LOW_RAM_OR_SDR_DEVICE';
      } else if (selection.probeInvoked && is4kOrHdrSource(selectedSource)) {
        selectionReason = 'HIGH_END_BANDWIDTH_OK';
      } else {
        selectionReason = 'FALLBACK_1080P_SDR';
      }

      const engineId = selectWebPlayerEngine({
        platform: this.config.platformId,
        isLiveTv,
        preferredBackend: request.preferredEngine,
      });

      this.updateSnapshot({
        state: 'LOADING',
        title: request.title,
        subtitleTitle: request.subtitleTitle ?? null,
        positionMs: startPositionMs,
        durationMs: Math.max(0, request.durationMs ?? 0),
        bufferedAheadMs: 0,
        tracks: [],
        activeAudioTrackId: null,
        activeSubtitleTrackId: null,
        activeSubtitleText: null,
        activeSegment: null,
        nextEpisodeCountdownSec: null,
        errorMessage: null,
        isLiveTv,
        liveStreamId,
      });

      void this.resolveItemSegments(request);

      const { url, fallbackReason } = await this.resolvePlaybackUrl(
        request,
        selectedSource,
        startPositionMs,
      );
      if (gen !== this.loadGeneration || this.snapshot.isBlockedByConcurrentLimit || this.destroyed) {
        return;
      }

      await this.mountSourceOnEngine(
        { ...request, isLiveTv },
        selectedSource,
        engineId,
        selectionReason,
        fallbackReason,
        startPositionMs,
        url,
      );
    } catch (err) {
      if (isConcurrentBlockError(err)) {
        const message = err instanceof Error ? err.message : String(err);
        await this.blockByConcurrentLimit(message);
        return;
      }
      throw err;
    }
  }

  /**
   * Switches Live TV channel (`CH+` / `CH-`), closing the previous `liveStreamId` cleanly first.
   */
  async switchChannel(nextChannelRequest: PlaybackRequest): Promise<void> {
    await this.load({
      ...nextChannelRequest,
      itemType: 'channel',
      isLiveTv: true,
    });
  }

  async play(): Promise<void> {
    if (this.snapshot.isBlockedByConcurrentLimit) {
      throw new Error('Playback blocked by concurrent screen limit');
    }
    if (!this.engine) return;
    const prevState = this.snapshot.state;
    await this.engine.play();
    if (prevState === 'PAUSED' && this.snapshot.state === 'PAUSED') {
      this.updateSnapshot({ state: 'PLAYING' });
      if (this.playbackStartedReported && !this.playbackStoppedReported) {
        this.reportPlaybackProgressNow(false);
      }
      this.startProgressReportTimer();
    }
  }

  async pause(): Promise<void> {
    if (!this.engine) return;
    const prevState = this.snapshot.state;
    await this.engine.pause();
    this.clearProgressReportTimer();
    if (this.snapshot.state !== 'PAUSED') {
      this.updateSnapshot({ state: 'PAUSED' });
      if (
        prevState !== 'PAUSED' &&
        this.playbackStartedReported &&
        !this.playbackStoppedReported
      ) {
        this.reportPlaybackProgressNow(true);
      }
    }
  }

  async stop(): Promise<void> {
    this.loadGeneration += 1;
    this.clearLiveReconnectTimer();
    this.clearProgressReportTimer();
    this.watchdog.cancel();
    this.reportPlaybackStoppedNow();
    await this.releaseCurrentEngine();
    await this.closeActiveLiveStream();
    this.updateSnapshot({
      state: 'IDLE',
      activeSegment: null,
      nextEpisodeCountdownSec: null,
    });
  }

  /**
   * Handles platform suspend (`Quick Start+` / backgrounding): stops playback and closes `liveStreamId`.
   */
  async suspend(): Promise<void> {
    await this.stop();
  }

  async seekTo(positionMs: number): Promise<void> {
    if (this.snapshot.isBlockedByConcurrentLimit || !this.engine) return;
    const clamped = Math.max(0, positionMs);
    await this.engine.seekTo(clamped);
    this.updateSnapshot({ positionMs: clamped });
    this.updateSegmentsAndCountdown(clamped);
    if (this.playbackStartedReported && !this.playbackStoppedReported) {
      this.reportPlaybackProgressNow(this.snapshot.state === 'PAUSED');
    }
  }

  async selectAudioTrack(trackId: string): Promise<void> {
    const tracks = this.snapshot.tracks;
    const audioTracks = tracks.filter((t) => t.type === 'audio');
    const target = audioTracks.find((t) => t.id === trackId);
    const fallbackIndex = target ? audioTracks.indexOf(target) : null;

    this.sessionAudioPref = {
      disabled: false,
      language: target?.language ?? null,
      title: target?.title ?? null,
      fallbackIndex,
    };

    if (this.engine) {
      await this.engine.selectAudioTrack(trackId);
    }
    this.updateSnapshot({ activeAudioTrackId: trackId });
  }

  async selectSubtitleTrack(trackId: string | null): Promise<void> {
    if (trackId === null) {
      this.sessionSubtitlePref = { disabled: true };
      if (this.engine) {
        await this.engine.selectSubtitleTrack(null);
      }
      this.updateSnapshot({
        activeSubtitleTrackId: null,
        activeSubtitleText: null,
      });
      return;
    }

    const subTracks = this.snapshot.tracks.filter((t) => t.type === 'subtitle');
    const target = subTracks.find((t) => t.id === trackId);
    const fallbackIndex = target ? subTracks.indexOf(target) : null;

    this.sessionSubtitlePref = {
      disabled: false,
      language: target?.language ?? null,
      title: target?.title ?? null,
      fallbackIndex,
    };

    if (this.engine) {
      await this.engine.selectSubtitleTrack(trackId);
    }
    this.updateSnapshot({ activeSubtitleTrackId: trackId });
  }

  async skipActiveSegment(): Promise<boolean> {
    const seg = this.snapshot.activeSegment;
    if (!seg || !this.currentRequest) return false;

    if (
      seg.type === 'OUTRO' &&
      this.currentRequest.itemType === 'episode' &&
      this.currentRequest.hasNextEpisode !== false &&
      this.config.onRequestNextEpisode
    ) {
      await this.config.onRequestNextEpisode(this.currentRequest.itemId);
      return true;
    }

    await this.seekTo(seg.endMs);
    this.updateSnapshot({ activeSegment: null });
    return true;
  }

  /**
   * Enforces the 1-concurrent-screen block: pauses, stops, closes `liveStreamId`,
   * and blocks all future `play()`/`load()` attempts.
   */
  async blockByConcurrentLimit(
    reason = 'Tu cuenta permite 1 pantalla simultánea. La reproducción se detuvo.',
  ): Promise<void> {
    this.loadGeneration += 1;
    this.clearLiveReconnectTimer();
    this.clearProgressReportTimer();
    this.watchdog.cancel();
    this.reportPlaybackStoppedNow();

    if (this.engine) {
      try {
        await this.engine.pause();
      } catch {
        // Ignore pause error
      }
    }
    await this.releaseCurrentEngine();
    await this.closeActiveLiveStream();

    this.updateSnapshot({
      state: 'ERROR',
      isBlockedByConcurrentLimit: true,
      errorMessage: reason,
      activeSegment: null,
      nextEpisodeCountdownSec: null,
    });
    this.config.onConcurrentLimitBlocked?.(reason);
  }

  /**
   * Resets the concurrent-screen block flag ONLY after the user confirms the blocking
   * modal and exits PlayerScreen.
   */
  resetConcurrentBlock(): void {
    if (!this.snapshot.isBlockedByConcurrentLimit) return;
    this.updateSnapshot({
      state: 'IDLE',
      isBlockedByConcurrentLimit: false,
      errorMessage: null,
    });
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    await this.stop();
    this.listeners.clear();
  }
}
