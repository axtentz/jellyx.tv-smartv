import Hls from 'hls.js';
import {
  resolveRamProfile,
  resolveSegments,
  type DeviceCapabilities,
  type JellyxMediaStream,
  type JellyxSegment,
  type JellyxSource,
  type MediaStreamType,
  type RamProfileTier,
  type TvPlatformId,
  type VideoRangeType,
} from '@jellyx/core';
import {
  JellyfinHttpError,
  type JellyfinClient,
  type MediaSegment,
  type MediaSourceDto,
  type MediaStreamDto,
  type NetworkBandwidthEstimator,
} from '@jellyx/jellyfin';
import type {
  ActiveSubtitleRenderMode,
  PlaybackRequest as UiPlaybackRequest,
  PlaybackTrack as UiPlaybackTrack,
  PlayerController as UiPlayerController,
  PlayerControllerSnapshot as UiPlayerControllerSnapshot,
  PlayerEngineKind,
  PlayerLifecycleState,
  SubtitleRenderPreference,
} from '@jellyx/ui';
import type {
  EngineLoadRequest,
  MseDriver,
  MseDriverInitOptions,
  PlaybackRequest as CorePlaybackRequest,
  PlaybackTrack as CorePlaybackTrack,
  PlayerController as CorePlayerController,
  PlayerControllerSnapshot as CorePlayerControllerSnapshot,
  PlayerEngineAdapter,
  PlayerEngineEventListener,
  SubtitleCue,
  SubtitleFormat,
  SubtitleRenderMode,
  VideoElementLike,
} from '@jellyx/player';

export interface PlayerBridgeOptions {
  readonly platformId: TvPlatformId;
  readonly capabilities: DeviceCapabilities;
  readonly jellyfin: JellyfinClient;
  readonly bandwidthEstimator: NetworkBandwidthEstimator;
  readonly onNavigateBack?: () => void;
  readonly onRequestNextEpisode?: (itemId: string) => void | Promise<void>;
  readonly onConcurrentLimitBlocked?: (reason: string) => void;
}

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

function getHttpStatusFromError(err: unknown): number | undefined {
  if (err instanceof JellyfinHttpError) return err.status;
  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; statusCode?: unknown; httpStatus?: unknown };
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.statusCode === 'number') return rec.statusCode;
    if (typeof rec.httpStatus === 'number') return rec.httpStatus;
  }
  return undefined;
}

function normalizeVideoRangeType(raw?: string | null): VideoRangeType | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (
    upper === 'SDR' ||
    upper === 'HDR10' ||
    upper === 'HDR10_PLUS' ||
    upper === 'DOVI' ||
    upper === 'DOVI_WITH_HDR10' ||
    upper === 'DOVI_WITH_HDR10_PLUS' ||
    upper === 'HLG'
  ) {
    return upper;
  }
  return null;
}

function appendApiKeyIfMissing(url: string, accessToken?: string): string {
  if (!accessToken || !url) return url;
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) {
    return url;
  }
  if (/[?&]api_key=/i.test(url)) {
    return url;
  }
  const hashIdx = url.indexOf('#');
  const main = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const sep = main.includes('?') ? '&' : '?';
  return `${main}${sep}api_key=${encodeURIComponent(accessToken)}${hash}`;
}

function resolveJellyfinUrl(
  rawUrl: string | null | undefined,
  jellyfin: JellyfinClient,
  options: { requireHttpOrVideosPath?: boolean } = {},
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const isHttp = /^https?:\/\//i.test(trimmed);
  const isRootRelative = trimmed.startsWith('/');

  if (options.requireHttpOrVideosPath) {
    if (!isHttp && !(isRootRelative && trimmed.includes('/Videos/'))) {
      return null;
    }
  }

  let resolved = trimmed;
  if (isRootRelative) {
    const base = jellyfin.getBaseUrl().replace(/\/+$/, '');
    if (base) {
      resolved = `${base}${trimmed}`;
    }
  } else if (!isHttp) {
    return null;
  }

  return appendApiKeyIfMissing(resolved, jellyfin.getAccessToken());
}

function mapMediaStream(
  dto: MediaStreamDto,
  jellyfin: JellyfinClient,
): JellyxMediaStream | null {
  const typeUpper = (dto.Type ?? '').toUpperCase();
  const type: MediaStreamType | null =
    typeUpper === 'VIDEO'
      ? 'VIDEO'
      : typeUpper === 'AUDIO'
        ? 'AUDIO'
        : typeUpper === 'SUBTITLE'
          ? 'SUBTITLE'
          : null;
  if (!type) return null;

  return {
    type,
    index: dto.Index,
    codec: dto.Codec ?? '',
    language: dto.Language ?? undefined,
    title: dto.Title ?? undefined,
    displayTitle: dto.DisplayTitle ?? null,
    width: dto.Width ?? null,
    height: dto.Height ?? null,
    bitRate: dto.BitRate ?? null,
    channels: dto.Channels ?? null,
    videoRangeType: normalizeVideoRangeType(dto.VideoRangeType ?? dto.VideoRange),
    videoDoViTitle: dto.VideoDoViTitle ?? null,
    isExternal: Boolean(dto.IsExternal),
    path: resolveJellyfinUrl(dto.DeliveryUrl, jellyfin),
  };
}

function mapMediaStreams(
  dtos: MediaStreamDto[] | undefined,
  jellyfin: JellyfinClient,
): JellyxMediaStream[] {
  if (!dtos) return [];
  const out: JellyxMediaStream[] = [];
  for (let i = 0; i < dtos.length; i += 1) {
    const mapped = mapMediaStream(dtos[i]!, jellyfin);
    if (mapped) out.push(mapped);
  }
  return out;
}

function mapMediaSource(
  dto: MediaSourceDto,
  itemId: string,
  jellyfin: JellyfinClient,
  fallbackUrl: string,
  playSessionId?: string | null,
): { source: JellyxSource; isDirectPlay: boolean } {
  const directUrl = resolveJellyfinUrl(dto.DirectStreamUrl, jellyfin);
  const transcodingUrl = resolveJellyfinUrl(dto.TranscodingUrl, jellyfin);
  const validDtoPath = resolveJellyfinUrl(dto.Path, jellyfin, {
    requireHttpOrVideosPath: true,
  });

  let resolvedPath = directUrl ?? transcodingUrl ?? validDtoPath;
  const usedTranscodingUrl = !directUrl && Boolean(transcodingUrl);

  if (!resolvedPath && jellyfin.getBaseUrl()) {
    try {
      resolvedPath = jellyfin.getDirectStreamUrl(itemId, dto.Id, {
        container: dto.Container,
        liveStreamId: dto.LiveStreamId,
        playSessionId: playSessionId ?? undefined,
      });
    } catch {
      resolvedPath = null;
    }
  }

  const finalPath = resolvedPath ?? fallbackUrl;
  const isDirectPlay =
    dto.SupportsDirectPlay === false
      ? false
      : !usedTranscodingUrl && Boolean(resolvedPath);

  return {
    source: {
      id: dto.Id,
      name: dto.Name ?? dto.Id,
      type: 'REMOTE',
      container: dto.Container ?? null,
      bitrate: dto.Bitrate ?? null,
      size: dto.Size ?? 0,
      path: finalPath,
      mediaStreams: mapMediaStreams(dto.MediaStreams, jellyfin),
      liveStreamId: dto.LiveStreamId ?? null,
    },
    isDirectPlay,
  };
}

function mapMediaSegmentsToJellyx(segments: MediaSegment[]): JellyxSegment[] {
  const out: JellyxSegment[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.type === 'INTRO' || seg.type === 'OUTRO') {
      out.push({
        type: seg.type,
        startMs: seg.startMs,
        endMs: seg.endMs,
      });
    }
  }
  return out;
}

function mapEngineState(state: CorePlayerControllerSnapshot['state']): PlayerLifecycleState {
  if (state === 'RECONNECTING') return 'BUFFERING';
  return state;
}

function mapSubtitleRenderMode(mode: SubtitleRenderMode): ActiveSubtitleRenderMode {
  if (mode === 'VTT_LITE' || mode === 'JASSUB') return 'VTT_LITE';
  if (mode === 'NATIVE_TEXT') return 'NATIVE_TEXT';
  return 'OFF';
}

function mapTrackToUi(track: CorePlaybackTrack): UiPlaybackTrack {
  return {
    id: track.id,
    index: track.index,
    type:
      track.type === 'audio'
        ? 'AUDIO'
        : track.type === 'subtitle'
          ? 'SUBTITLE'
          : 'VIDEO',
    label:
      track.title ??
      (track.language ? `${track.language.toUpperCase()} (${track.codec ?? 'track'})` : `Track ${track.index}`),
    language: track.language,
    codec: track.codec,
    isDefault: track.isDefault,
    isForced: track.isForced,
    isExternal: track.isExternal,
    deliveryUrl: track.url,
  };
}

function createInitialSnapshot(
  platformId: TvPlatformId,
  ramTier: RamProfileTier,
): UiPlayerControllerSnapshot {
  const defaultEngine: PlayerEngineKind =
    platformId === 'tizen' ? 'AVPLAY_TIZEN' : 'NATIVE_VIDEO';
  return {
    state: 'IDLE',
    isPlaying: false,
    isBuffering: false,
    isLiveTv: false,
    positionMs: 0,
    durationMs: 0,
    bufferedMs: 0,
    volume: 1,
    isMuted: false,
    playbackRate: 1,
    activeAudioTrackIndex: null,
    activeSubtitleTrackIndex: null,
    audioTracks: [],
    subtitleTracks: [],
    activeSubtitleCue: null,
    activeSegment: null,
    telemetry: {
      engine: defaultEngine,
      codecVideo: null,
      codecAudio: null,
      resolution: null,
      videoBitrateBps: null,
      audioBitrateBps: null,
      bandwidthEstimateBps: null,
      droppedFrames: 0,
      decodedFrames: 0,
      bufferAheadSec: 0,
      liveLatencySec: null,
      isDirectPlay: true,
      subtitleRenderMode: 'OFF',
      hdrMode: null,
      ramTier,
      reconnectCount: 0,
    },
    errorMessage: null,
    isBlockedByConcurrentLimit: false,
  };
}

type HlsLikeInstance = {
  loadSource(url: string): void;
  attachMedia(el: unknown): void;
  startLoad?(startPosition?: number): void;
  recoverMediaError?(): void;
  swapAudioCodec?(): void;
  destroy(): void;
  on(event: string, cb: (...args: unknown[]) => void): void;
  bandwidthEstimate?: number;
  latency?: number;
  currentLevel?: number;
  levels?: Array<{
    bitrate?: number;
    width?: number;
    height?: number;
    videoCodec?: string;
    audioCodec?: string;
    frameRate?: number;
  }>;
};

type HlsLikeCtor = (new (config?: Record<string, unknown>) => HlsLikeInstance) & {
  isSupported?: () => boolean;
  Events?: Record<string, string>;
};

function resolveHlsCtor(): HlsLikeCtor | undefined {
  const g = typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {};
  const globalHls = g.Hls as HlsLikeCtor | undefined;
  if (globalHls) return globalHls;
  return Hls as unknown as HlsLikeCtor;
}

function isHlsUrl(url: string): boolean {
  return /\.m3u8($|[?#])/i.test(url);
}

function supportsNativeHls(videoElement: VideoElementLike | undefined): boolean {
  if (!videoElement) return false;
  const candidate = videoElement as unknown as {
    canPlayType?: (mimeType: string) => string;
  };
  if (typeof candidate.canPlayType !== 'function') return false;
  try {
    return candidate.canPlayType('application/vnd.apple.mpegurl') !== '';
  } catch {
    return false;
  }
}

function createWebMseDriver(options: MseDriverInitOptions): MseDriver {
  const HlsCtor = resolveHlsCtor();

  if (HlsCtor && typeof HlsCtor.isSupported === 'function' && HlsCtor.isSupported()) {
    const hls = new HlsCtor({
      maxBufferLength: options.maxBufferSec,
      maxMaxBufferLength: options.maxMaxBufferSec,
      maxBufferSize: options.maxBufferMb * 1024 * 1024,
      lowLatencyMode: false,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 10,
      enableWorker: true,
    });
    const events = HlsCtor.Events ?? {};
    const nudgePlayback = (): void => {
      const video = options.videoElement;
      if (!video || !video.paused || (video.readyState ?? 0) < 2) return;
      try {
        const playResult = video.play?.();
        if (playResult && typeof (playResult as Promise<void>).catch === 'function') {
          (playResult as Promise<void>).catch((err: unknown) => {
            const name = (err as { name?: unknown } | null)?.name;
            if (name === 'NotAllowedError') {
              try {
                video.muted = true;
                const mutedPlay = video.play?.();
                if (mutedPlay && typeof (mutedPlay as Promise<void>).catch === 'function') {
                  (mutedPlay as Promise<void>).catch(() => undefined);
                }
              } catch {
                // Ignore fallback autoplay error
              }
            }
          });
        }
      } catch {
        // Ignore synchronous play errors
      }
    };
    if (events.MANIFEST_PARSED) {
      hls.on(events.MANIFEST_PARSED, () => {
        options.callbacks.onManifestLoaded?.();
        nudgePlayback();
      });
    }
    if (events.FRAG_BUFFERED) {
      hls.on(events.FRAG_BUFFERED, () => {
        nudgePlayback();
      });
    }
    if (events.LEVEL_SWITCHED) {
      hls.on(events.LEVEL_SWITCHED, (_evt: unknown, data: unknown) => {
        const rec = (data ?? {}) as { level?: number };
        const lvlIdx =
          typeof rec.level === 'number'
            ? rec.level
            : typeof hls.currentLevel === 'number'
              ? hls.currentLevel
              : -1;
        const level = lvlIdx >= 0 ? hls.levels?.[lvlIdx] : undefined;
        if (level) {
          options.callbacks.onLevelSwitched?.({
            width: level.width,
            height: level.height,
            bitrateBps: level.bitrate,
            codec: level.videoCodec,
          });
        }
      });
    }
    if (events.ERROR) {
      hls.on(events.ERROR, (_evt: unknown, data: unknown) => {
        const rec = (data ?? {}) as {
          fatal?: boolean;
          type?: string;
          details?: string;
          response?: { code?: number };
        };
        const httpStatus =
          typeof rec.response?.code === 'number' ? rec.response.code : undefined;
        options.callbacks.onError({
          type: rec.type === 'networkError' ? 'network' : rec.type === 'mediaError' ? 'media' : 'other',
          fatal: Boolean(rec.fatal) || httpStatus === 403 || httpStatus === 401,
          details: rec.details ?? 'hls-error',
          httpStatus,
        });
      });
    }
    hls.attachMedia(options.videoElement);
    return {
      load(url: string): void {
        hls.loadSource(url);
      },
      startLoad(startPositionSec?: number): void {
        hls.startLoad?.(startPositionSec);
      },
      recoverMediaError(): void {
        hls.recoverMediaError?.();
      },
      swapAudioCodec(): void {
        hls.swapAudioCodec?.();
      },
      getRuntimeStats() {
        const levelIdx = typeof hls.currentLevel === 'number' ? hls.currentLevel : -1;
        const level = levelIdx >= 0 ? hls.levels?.[levelIdx] : undefined;
        const bw =
          typeof hls.bandwidthEstimate === 'number' && Number.isFinite(hls.bandwidthEstimate)
            ? hls.bandwidthEstimate
            : null;
        const latency =
          options.isLiveTv && typeof hls.latency === 'number' && Number.isFinite(hls.latency)
            ? Math.round(hls.latency * 10) / 10
            : null;
        return {
          bandwidthEstimateBps: bw,
          liveLatencySec: latency,
          currentLevelBitrateBps: level?.bitrate ?? null,
          videoCodec: level?.videoCodec ?? null,
          audioCodec: level?.audioCodec ?? null,
          width: level?.width ?? null,
          height: level?.height ?? null,
          fps: level?.frameRate ?? null,
        };
      },
      destroy(): void {
        hls.destroy();
      },
    };
  }

  // Fallback for native HLS (Safari, webOS, Tizen HTML5 video)
  return {
    load(url: string): void {
      options.videoElement.src = url;
      options.videoElement.load?.();
      options.callbacks.onManifestLoaded?.();
    },
    destroy(): void {
      options.videoElement.removeAttribute?.('src');
      options.videoElement.load?.();
    },
  };
}

/**
 * Lazy-loading bridge adapting `@jellyx/player` `PlayerController` into the
 * structural `UiPlayerController` contract expected by `@jellyx/ui`.
 */
export function createUiPlayerBridge(options: PlayerBridgeOptions): UiPlayerController {
  const ramTier = resolveRamProfile(
    options.capabilities.totalRamMb,
    options.capabilities.isLowRamDevice,
  );
  let snapshot = createInitialSnapshot(options.platformId, ramTier);
  const listeners = new Set<(snap: UiPlayerControllerSnapshot) => void>();

  let coreControllerPromise: Promise<CorePlayerController> | null = null;
  let coreController: CorePlayerController | null = null;
  let cachedPlayerMod: typeof import('@jellyx/player') | null = null;
  let coreUnsubscribe: (() => void) | null = null;
  let attachedVideoEl: HTMLVideoElement | HTMLElement | null = null;
  let attachedCanvasEl: HTMLCanvasElement | null = null;
  let volume = 1;
  let isMuted = false;
  let playbackRate = 1;
  let subtitlePref: SubtitleRenderPreference = 'auto';
  let externalCues: SubtitleCue[] = [];
  let activeExternalSubtitleTrackId: string | null = null;
  let externalSubFetchGen = 0;
  let telemetryRefreshTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const sourceDtoMap = new Map<string, MediaSourceDto>();
  const sourceDirectPlayMap = new Map<string, boolean>();

  const clearTelemetryRefreshTimer = (): void => {
    if (telemetryRefreshTimer !== null) {
      clearInterval(telemetryRefreshTimer);
      telemetryRefreshTimer = null;
    }
  };

  const syncTelemetryRefreshTimer = (state: PlayerLifecycleState): void => {
    if (state === 'PLAYING' || state === 'BUFFERING') {
      if (telemetryRefreshTimer === null && !disposed) {
        telemetryRefreshTimer = setInterval(() => {
          if (disposed || !coreController) {
            clearTelemetryRefreshTimer();
            return;
          }
          const coreSnap = coreController.getSnapshot();
          const mappedState = mapEngineState(coreSnap.state);
          if (mappedState !== 'PLAYING' && mappedState !== 'BUFFERING') {
            clearTelemetryRefreshTimer();
            return;
          }
          if (typeof coreController.refreshTelemetry === 'function') {
            coreController.refreshTelemetry();
          } else {
            snapshot = mapCoreSnapshot(coreSnap);
            emitSnapshot();
          }
        }, 1000);
      }
    } else {
      clearTelemetryRefreshTimer();
    }
  };

  const emitSnapshot = (): void => {
    listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // Ignore subscriber UI errors
      }
    });
  };

  const clearExternalSubtitles = (): void => {
    externalSubFetchGen += 1;
    externalCues = [];
    activeExternalSubtitleTrackId = null;
    if (attachedCanvasEl) {
      try {
        const ctx = attachedCanvasEl.getContext?.('2d');
        ctx?.clearRect?.(0, 0, attachedCanvasEl.width || 0, attachedCanvasEl.height || 0);
      } catch {
        // Ignore canvas clear errors in non-DOM environments
      }
    }
  };

  const detectSubtitleFormat = (track: CorePlaybackTrack): SubtitleFormat | undefined => {
    const codec = (track.codec ?? '').trim().toLowerCase();
    if (codec === 'srt' || codec === 'vtt' || codec === 'ass' || codec === 'ssa') {
      return codec;
    }
    if (codec === 'subrip') return 'srt';
    if (codec === 'webvtt') return 'vtt';
    const url = track.url ?? '';
    const clean = url.split('?')[0]?.toLowerCase() ?? '';
    if (clean.endsWith('.srt')) return 'srt';
    if (clean.endsWith('.vtt')) return 'vtt';
    if (clean.endsWith('.ass')) return 'ass';
    if (clean.endsWith('.ssa')) return 'ssa';
    return undefined;
  };

  const mapCoreSnapshot = (
    core: CorePlayerControllerSnapshot,
  ): UiPlayerControllerSnapshot => {
    const audioTracks = core.tracks
      .filter((t) => t.type === 'audio')
      .map(mapTrackToUi);
    const subtitleTracks = core.tracks
      .filter((t) => t.type === 'subtitle')
      .map(mapTrackToUi);

    const activeAudio = core.tracks.find((t) => t.id === core.activeAudioTrackId);
    const activeSub = core.tracks.find((t) => t.id === core.activeSubtitleTrackId);

    const state = mapEngineState(core.state);
    const tel = core.telemetry;

    let activeSubtitleCue: UiPlayerControllerSnapshot['activeSubtitleCue'] = null;
    if (
      activeSub &&
      activeSub.isExternal &&
      activeExternalSubtitleTrackId === activeSub.id &&
      externalCues.length > 0 &&
      cachedPlayerMod
    ) {
      const cues = cachedPlayerMod.findActiveCues(externalCues, core.positionMs);
      if (cues.length > 0) {
        activeSubtitleCue = {
          text: cues.map((c) => c.text).join('\n'),
          startMs: cues[0]!.startMs,
          endMs: cues[cues.length - 1]!.endMs,
        };
      }
    } else if (core.activeSubtitleText) {
      const sanitized = cachedPlayerMod
        ? cachedPlayerMod.stripAssOverrideTags(core.activeSubtitleText)
        : core.activeSubtitleText.replace(/\{\\[^}]*\}/g, '').trim();
      if (sanitized && sanitized.length > 0) {
        activeSubtitleCue = {
          text: sanitized,
          startMs: core.positionMs,
          endMs: core.positionMs + 4000,
        };
      }
    }

    const fallbackReason = tel?.fallbackReason ?? '';
    const isTranscodeFallback =
      fallbackReason === 'AUDIO_TRANSCODE_DIRECT_STREAM' ||
      fallbackReason === 'DV_MKV_REMUX_HLS' ||
      fallbackReason === 'REMUX_MKV_MP4_HLS';
    const sourceIsDirectPlay = tel?.sourceId
      ? (sourceDirectPlayMap.get(tel.sourceId) ?? true)
      : true;
    const isDirectPlay = !isTranscodeFallback && sourceIsDirectPlay;

    if (attachedVideoEl && 'muted' in attachedVideoEl) {
      isMuted = Boolean((attachedVideoEl as HTMLVideoElement).muted);
    }

    return {
      state,
      isPlaying: state === 'PLAYING',
      isBuffering: state === 'BUFFERING' || state === 'LOADING',
      isLiveTv: core.isLiveTv,
      positionMs: core.positionMs,
      durationMs: core.durationMs,
      bufferedMs: core.bufferedAheadMs,
      volume,
      isMuted,
      playbackRate,
      activeAudioTrackIndex: activeAudio ? activeAudio.index : null,
      activeSubtitleTrackIndex: activeSub ? activeSub.index : null,
      audioTracks,
      subtitleTracks,
      activeSubtitleCue,
      activeSegment: core.activeSegment
        ? {
            type: core.activeSegment.type,
            startMs: core.activeSegment.startMs,
            endMs: core.activeSegment.endMs,
          }
        : null,
      telemetry: {
        engine: tel?.engine ?? (options.platformId === 'tizen' ? 'AVPLAY_TIZEN' : 'NATIVE_VIDEO'),
        codecVideo: tel?.codec ?? null,
        codecAudio: activeAudio?.codec ?? tel?.audioCodec ?? audioTracks[0]?.codec ?? null,
        audioChannels: tel?.audioChannels ?? null,
        resolution: tel?.resolution ?? null,
        fps: tel?.fps ?? null,
        container: tel?.container ?? null,
        videoBitrateBps: tel?.videoBitrateBps ?? null,
        audioBitrateBps: tel?.audioBitrateBps ?? null,
        bandwidthEstimateBps: tel?.bandwidthEstimateBps ?? null,
        droppedFrames: tel?.droppedFrames ?? 0,
        decodedFrames: tel?.decodedFrames ?? 0,
        bufferAheadSec: tel?.bufferAheadSec ?? 0,
        liveLatencySec: tel?.liveLatencySec ?? null,
        isDirectPlay,
        subtitleRenderMode: mapSubtitleRenderMode(core.subtitleRenderMode),
        hdrMode: core.isHdrActive ? 'HDR' : null,
        ramTier,
        reconnectCount: coreController ? coreController.getReconnectCount() : 0,
      },
      errorMessage: core.errorMessage,
      isBlockedByConcurrentLimit: core.isBlockedByConcurrentLimit,
    };
  };

  const loadExternalSubtitleTrack = async (track: CorePlaybackTrack): Promise<void> => {
    if (!track.isExternal || !track.url) {
      clearExternalSubtitles();
      return;
    }
    if (activeExternalSubtitleTrackId === track.id && externalCues.length > 0) {
      return;
    }
    const gen = ++externalSubFetchGen;
    externalCues = [];
    activeExternalSubtitleTrackId = track.id;

    if (typeof fetch !== 'function') return;
    try {
      const res = await fetch(track.url);
      if (!res.ok) return;
      const payload = await res.text();
      if (disposed || gen !== externalSubFetchGen) return;

      const playerMod = cachedPlayerMod ?? (await import('@jellyx/player'));
      cachedPlayerMod = playerMod;
      if (disposed || gen !== externalSubFetchGen) return;

      externalCues = playerMod.parseSubtitles(payload, detectSubtitleFormat(track));
      if (coreController) {
        snapshot = mapCoreSnapshot(coreController.getSnapshot());
        emitSnapshot();
      }
    } catch {
      // Ignore transient external subtitle fetch/parse failure
    }
  };

  const buildJellyfinHlsUrl = (
    itemId: string,
    sourceId: string,
    playSessionId: string | null | undefined,
    resumePositionMs: number,
    extraParams: Record<string, string | number | undefined>,
  ): string | null => {
    const base = options.jellyfin.getBaseUrl().replace(/\/+$/, '');
    if (!base) return null;
    const params = new URLSearchParams();
    params.set('MediaSourceId', sourceId);
    for (const [key, value] of Object.entries(extraParams)) {
      if (value !== undefined && value !== null && String(value).length > 0) {
        params.set(key, String(value));
      }
    }
    if (playSessionId) {
      params.set('PlaySessionId', playSessionId);
    }
    if (resumePositionMs > 0) {
      params.set('StartTimeTicks', String(Math.round(resumePositionMs * 10_000)));
    }
    const token = options.jellyfin.getAccessToken();
    if (token) {
      params.set('api_key', token);
    }
    return `${base}/Videos/${encodeURIComponent(itemId)}/master.m3u8?${params.toString()}`;
  };

  const ensureController = async (): Promise<CorePlayerController> => {
    if (coreController) return coreController;
    if (coreControllerPromise) return coreControllerPromise;

    coreControllerPromise = (async () => {
      const playerMod = await import('@jellyx/player');
      cachedPlayerMod = playerMod;
      const getVideoLike = (): VideoElementLike | undefined => {
        if (attachedVideoEl && 'src' in attachedVideoEl) {
          return attachedVideoEl as unknown as VideoElementLike;
        }
        return undefined;
      };

      const controller = new playerMod.PlayerController({
        platformId: options.platformId,
        capabilities: options.capabilities,
        ramTier,
        bandwidthEstimator: options.bandwidthEstimator,
        jellyfinClient: {
          closeLiveStream: (liveStreamId) => options.jellyfin.closeLiveStream(liveStreamId),
          getMediaSegments: (itemId) => options.jellyfin.getMediaSegments(itemId),
          getIntroSkipperTimestamps: (itemId) =>
            options.jellyfin.getIntroSkipperTimestamps(itemId),
          getDirectStreamUrl: (itemId, mediaSourceId, opts) =>
            options.jellyfin.getDirectStreamUrl(itemId, mediaSourceId, opts),
          reportPlaybackStart: async (info) => {
            if (!options.jellyfin.getBaseUrl()) return;
            await options.jellyfin.reportPlaybackStart(info);
          },
          reportPlaybackProgress: async (info) => {
            if (!options.jellyfin.getBaseUrl()) return;
            await options.jellyfin.reportPlaybackProgress(info);
          },
          reportPlaybackStopped: async (info) => {
            if (!options.jellyfin.getBaseUrl()) return;
            await options.jellyfin.reportPlaybackStopped(info);
          },
        },
        segmentProviders: {
          getOfficialSegments: async (id) =>
            mapMediaSegmentsToJellyx(await options.jellyfin.getMediaSegments(id)),
          getIntroSkipperSegments: async (id) =>
            mapMediaSegmentsToJellyx(await options.jellyfin.getIntroSkipperTimestamps(id)),
        },
        refreshSourceUrl: async (request, source, resumePositionMs) => {
          if (!options.jellyfin.getBaseUrl()) return null;
          const info = await options.jellyfin.getPlaybackInfo(request.itemId, {
            mediaSourceId: source.id,
            liveStreamId: source.liveStreamId ?? request.liveStreamId ?? undefined,
            startTimeTicks:
              resumePositionMs > 0 ? Math.round(resumePositionMs * 10_000) : undefined,
            ...(request.isLiveTv ? { autoOpenLiveStream: true } : {}),
          });
          const dto =
            info.MediaSources?.find((ms) => ms.Id === source.id) ??
            info.MediaSources?.[0];
          if (!dto) return null;
          sourceDtoMap.set(dto.Id, dto);
          const mapped = mapMediaSource(
            dto,
            request.itemId,
            options.jellyfin,
            source.path,
            info.PlaySessionId ?? request.playSessionId,
          );
          sourceDirectPlayMap.set(dto.Id, mapped.isDirectPlay);
          return mapped.source;
        },
        buildDirectStreamAudioUrl: (request, source, resumePositionMs) => {
          if (!options.jellyfin.getBaseUrl()) return null;
          const dto = sourceDtoMap.get(source.id);
          if (dto?.TranscodingUrl) {
            const resolvedTranscode = resolveJellyfinUrl(
              dto.TranscodingUrl,
              options.jellyfin,
            );
            if (resolvedTranscode && resolvedTranscode !== source.path) {
              return resolvedTranscode;
            }
          }
          const videoCodec = (
            source.mediaStreams.find((s) => s.type === 'VIDEO')?.codec ?? ''
          ).toLowerCase();
          const container = (source.container ?? '').toLowerCase();
          const needsFullBrowserVideoTranscode =
            options.platformId === 'browser' &&
            ((videoCodec.length > 0 && videoCodec !== 'h264' && videoCodec !== 'av1') ||
              container === 'mkv');
          if (needsFullBrowserVideoTranscode) {
            return buildJellyfinHlsUrl(
              request.itemId,
              source.id,
              request.playSessionId,
              resumePositionMs,
              {
                VideoCodec: 'h264',
                AudioCodec: 'aac',
                MaxAudioChannels: 2,
                TranscodingMaxAudioChannels: 2,
                VideoBitrate: 12_000_000,
                AudioBitrate: 192_000,
                SegmentContainer: 'ts',
              },
            );
          }
          return buildJellyfinHlsUrl(
            request.itemId,
            source.id,
            request.playSessionId,
            resumePositionMs,
            {
              VideoCodec: 'copy',
              AudioCodec: 'aac',
              MaxAudioChannels: 6,
              TranscodingMaxAudioChannels: 6,
              AudioBitrate: 384000,
              SegmentContainer: 'ts',
            },
          );
        },
        buildRemuxHlsUrl: (request, source, resumePositionMs) => {
          if (!options.jellyfin.getBaseUrl()) return null;
          const dto = sourceDtoMap.get(source.id);
          if (dto?.TranscodingUrl) {
            const resolvedTranscode = resolveJellyfinUrl(
              dto.TranscodingUrl,
              options.jellyfin,
            );
            if (resolvedTranscode && resolvedTranscode !== source.path) {
              return resolvedTranscode;
            }
          }
          if (options.platformId === 'browser') {
            return buildJellyfinHlsUrl(
              request.itemId,
              source.id,
              request.playSessionId,
              resumePositionMs,
              {
                VideoCodec: 'h264',
                AudioCodec: 'aac',
                MaxAudioChannels: 2,
                TranscodingMaxAudioChannels: 2,
                VideoBitrate: 12_000_000,
                AudioBitrate: 192_000,
                SegmentContainer: 'ts',
              },
            );
          }
          return buildJellyfinHlsUrl(
            request.itemId,
            source.id,
            request.playSessionId,
            resumePositionMs,
            {
              VideoCodec: 'copy',
              AudioCodec: 'copy',
              Container: 'mp4',
              SegmentContainer: 'mp4',
            },
          );
        },
        engineFactories: {
          avplay: () =>
            new playerMod.AvPlayEngine({
              displayRect: {
                x: 0,
                y: 0,
                width: (typeof window !== 'undefined' && window.innerWidth) || 1920,
                height: (typeof window !== 'undefined' && window.innerHeight) || 1080,
              },
            }),
          nativeVideo: (): PlayerEngineAdapter => {
            const videoEl = getVideoLike();
            const eventListeners = new Set<PlayerEngineEventListener>();
            let activeAdapter: PlayerEngineAdapter | null = null;
            let activeUnsub: (() => void) | null = null;

            const mountAdapter = (adapter: PlayerEngineAdapter): PlayerEngineAdapter => {
              if (activeUnsub) {
                activeUnsub();
                activeUnsub = null;
              }
              activeAdapter = adapter;
              activeUnsub = adapter.onEvent((evt) => {
                eventListeners.forEach((listener) => listener(evt));
              });
              return adapter;
            };

            const defaultAdapter = mountAdapter(
              new playerMod.NativeVideoEngine({
                videoElement: videoEl,
              }),
            );

            return {
              get engineId() {
                return activeAdapter?.engineId ?? defaultAdapter.engineId;
              },
              onEvent(listener: PlayerEngineEventListener): () => void {
                eventListeners.add(listener);
                return () => {
                  eventListeners.delete(listener);
                };
              },
              async load(req: EngineLoadRequest): Promise<void> {
                const HlsCtor = resolveHlsCtor();
                const shouldUseHlsJs =
                  isHlsUrl(req.url) &&
                  !supportsNativeHls(videoEl) &&
                  Boolean(HlsCtor?.isSupported?.());
                if (shouldUseHlsJs && activeAdapter?.engineId !== 'MSE_LIVE_TV') {
                  await activeAdapter?.destroy();
                  mountAdapter(
                    new playerMod.MseLiveEngine({
                      videoElement: videoEl,
                      driverFactory: createWebMseDriver,
                      ramTier,
                    }),
                  );
                } else if (!shouldUseHlsJs && activeAdapter?.engineId === 'MSE_LIVE_TV') {
                  await activeAdapter?.destroy();
                  mountAdapter(
                    new playerMod.NativeVideoEngine({
                      videoElement: videoEl,
                    }),
                  );
                }
                await activeAdapter!.load(req);
              },
              play: () => activeAdapter!.play(),
              pause: () => activeAdapter!.pause(),
              stop: () => activeAdapter!.stop(),
              seekTo: (positionMs: number) => activeAdapter!.seekTo(positionMs),
              selectAudioTrack: (trackId: string) => activeAdapter!.selectAudioTrack(trackId),
              selectSubtitleTrack: (trackId: string | null) =>
                activeAdapter!.selectSubtitleTrack(trackId),
              getTracks: () => activeAdapter!.getTracks(),
              getCurrentTimeMs: () => activeAdapter!.getCurrentTimeMs(),
              getBufferedAheadMs: () => activeAdapter!.getBufferedAheadMs(),
              getTelemetry: () => activeAdapter!.getTelemetry(),
              async destroy(): Promise<void> {
                if (activeUnsub) {
                  activeUnsub();
                  activeUnsub = null;
                }
                eventListeners.clear();
                if (activeAdapter) {
                  await activeAdapter.destroy();
                  activeAdapter = null;
                }
              },
            };
          },
          mseLive: () =>
            new playerMod.MseLiveEngine({
              videoElement: getVideoLike(),
              driverFactory: createWebMseDriver,
              ramTier,
            }),
        },
        onNavigateBack: options.onNavigateBack,
        onRequestNextEpisode: options.onRequestNextEpisode,
        onConcurrentLimitBlocked: options.onConcurrentLimitBlocked,
      });

      coreController = controller;
      coreUnsubscribe = controller.subscribe((next) => {
        const activeSub = next.activeSubtitleTrackId
          ? next.tracks.find((t) => t.id === next.activeSubtitleTrackId)
          : undefined;
        if (
          activeSub &&
          activeSub.isExternal &&
          activeSub.url &&
          activeSub.id !== activeExternalSubtitleTrackId
        ) {
          void loadExternalSubtitleTrack(activeSub);
        } else if (
          (!activeSub || !activeSub.isExternal) &&
          activeExternalSubtitleTrackId !== null
        ) {
          clearExternalSubtitles();
        }
        snapshot = mapCoreSnapshot(next);
        syncTelemetryRefreshTimer(snapshot.state);
        emitSnapshot();
      });
      snapshot = mapCoreSnapshot(controller.getSnapshot());
      emitSnapshot();
      return controller;
    })();

    return coreControllerPromise;
  };

  const syncSurfaceAudioState = (): void => {
    if (attachedVideoEl && 'volume' in attachedVideoEl) {
      const video = attachedVideoEl as HTMLVideoElement;
      video.volume = volume;
      video.muted = isMuted;
      if ('playbackRate' in video) {
        video.playbackRate = playbackRate;
      }
    }
  };

  return {
    getSnapshot(): UiPlayerControllerSnapshot {
      return snapshot;
    },

    subscribe(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    attachSurface(element): void {
      attachedVideoEl = element;
      syncSurfaceAudioState();
    },

    attachSubtitleCanvas(canvas): void {
      attachedCanvasEl = canvas;
      if (canvas) {
        try {
          const ctx = canvas.getContext?.('2d');
          ctx?.clearRect?.(0, 0, canvas.width || 0, canvas.height || 0);
        } catch {
          // Ignore canvas errors
        }
      }
    },

    async load(uiRequest: UiPlaybackRequest): Promise<void> {
      const controller = await ensureController();
      clearExternalSubtitles();
      sourceDtoMap.clear();
      sourceDirectPlayMap.clear();
      playbackRate = 1;
      syncSurfaceAudioState();
      let sources: JellyxSource[] = [];
      let playSessionId: string | null = uiRequest.playSessionId ?? null;

      if (uiRequest.itemId && options.jellyfin.getBaseUrl()) {
        try {
          const info = await options.jellyfin.getPlaybackInfo(uiRequest.itemId, {
            mediaSourceId: uiRequest.mediaSourceId ?? undefined,
            liveStreamId: uiRequest.liveStreamId ?? undefined,
            ...(uiRequest.isLiveTv ? { autoOpenLiveStream: true } : {}),
          });
          if (info.PlaySessionId) {
            playSessionId = info.PlaySessionId;
          }
          if (info.ErrorCode && !info.MediaSources?.length) {
            throw new PlaybackBlockedError(
              info.ErrorCode,
              `Tu cuenta superó el límite de pantallas simultáneas autorizadas o la reproducción fue bloqueada (${info.ErrorCode}).`,
            );
          }
          if (info.MediaSources && info.MediaSources.length > 0) {
            sources = info.MediaSources.map((ms) => {
              sourceDtoMap.set(ms.Id, ms);
              const mapped = mapMediaSource(
                ms,
                uiRequest.itemId,
                options.jellyfin,
                uiRequest.sourceUrl,
                playSessionId,
              );
              sourceDirectPlayMap.set(ms.Id, mapped.isDirectPlay);
              return mapped.source;
            });
          }
        } catch (err) {
          if (err instanceof PlaybackBlockedError) {
            await controller.blockByConcurrentLimit(err.message);
            throw err;
          }
          const httpStatus = getHttpStatusFromError(err);
          if (httpStatus === 403) {
            await controller.blockByConcurrentLimit(
              'Tu cuenta superó el límite de pantallas simultáneas autorizadas. La reproducción se detuvo.',
            );
            throw err;
          }
          if (httpStatus === 401) {
            throw err;
          }
          // Offline / demo fallback uses sourceUrl directly
        }
      }

      if (sources.length === 0) {
        sources = [
          {
            id: uiRequest.mediaSourceId ?? uiRequest.itemId,
            name: uiRequest.title,
            type: 'REMOTE',
            container: null,
            bitrate: null,
            size: 0,
            path: uiRequest.sourceUrl,
            mediaStreams: [],
            liveStreamId: uiRequest.liveStreamId ?? null,
          },
        ];
      }

      const chapters = (uiRequest.chapters ?? []).map((c) => ({
        startPositionMs: c.startPositionMs,
        name: c.name ?? null,
      }));

      let segments = (uiRequest.segments ?? []).map((s) => ({
        type: s.type,
        startMs: s.startMs,
        endMs: s.endMs,
      }));

      if (segments.length === 0 && (chapters.length > 0 || uiRequest.durationMs)) {
        segments = await resolveSegments(uiRequest.itemId, {
          chapters,
          durationMs: uiRequest.durationMs ?? null,
        }).catch(() => []);
      }

      const coreRequest: CorePlaybackRequest = {
        itemId: uiRequest.itemId,
        itemType: uiRequest.isLiveTv
          ? 'channel'
          : uiRequest.itemKind === 'Episode'
            ? 'episode'
            : 'movie',
        title: uiRequest.title,
        subtitleTitle: uiRequest.subtitle ?? null,
        sources,
        chapters,
        segments,
        durationMs: uiRequest.durationMs ?? null,
        resumePositionMs: uiRequest.startPositionMs ?? null,
        isLiveTv: uiRequest.isLiveTv,
        liveStreamId: uiRequest.liveStreamId ?? null,
        playSessionId,
        preferredEngine:
          uiRequest.preferredEngine === 'LIBMPV_DESKTOP'
            ? null
            : (uiRequest.preferredEngine ?? null),
        forceVttLite: (uiRequest.subtitleMode ?? subtitlePref) === 'vtt_lite',
        hasNextEpisode: Boolean(uiRequest.nextEpisodeId),
      };

      await controller.load(coreRequest);
    },

    async play(): Promise<void> {
      const controller = await ensureController();
      await controller.play();
    },

    async pause(): Promise<void> {
      const controller = await ensureController();
      await controller.pause();
    },

    async togglePlayPause(): Promise<void> {
      const controller = await ensureController();
      if (snapshot.isPlaying) {
        await controller.pause();
      } else {
        await controller.play();
      }
    },

    async stop(): Promise<void> {
      clearTelemetryRefreshTimer();
      clearExternalSubtitles();
      if (!coreController) return;
      await coreController.stop();
    },

    async suspend(): Promise<void> {
      clearTelemetryRefreshTimer();
      clearExternalSubtitles();
      if (!coreController) return;
      await coreController.suspend();
    },

    async skipActiveSegment(): Promise<void> {
      if (!coreController) return;
      await coreController.skipActiveSegment();
    },

    async seekTo(positionMs: number): Promise<void> {
      if (!coreController) return;
      await coreController.seekTo(Math.max(0, positionMs));
    },

    async seekBy(deltaMs: number): Promise<void> {
      if (!coreController) return;
      await coreController.seekTo(Math.max(0, snapshot.positionMs + deltaMs));
    },

    async selectAudioTrack(index: number): Promise<void> {
      if (!coreController) return;
      const track = coreController
        .getSnapshot()
        .tracks.find((t) => t.type === 'audio' && t.index === index);
      if (track) {
        await coreController.selectAudioTrack(track.id);
      }
    },

    async selectSubtitleTrack(index: number | null): Promise<void> {
      if (!coreController) return;
      if (index === null) {
        clearExternalSubtitles();
        await coreController.selectSubtitleTrack(null);
        return;
      }
      const track = coreController
        .getSnapshot()
        .tracks.find((t) => t.type === 'subtitle' && t.index === index);
      if (!track) {
        clearExternalSubtitles();
        await coreController.selectSubtitleTrack(null);
        return;
      }
      if (track.isExternal && track.url) {
        await coreController.selectSubtitleTrack(track.id);
        await loadExternalSubtitleTrack(track);
      } else {
        clearExternalSubtitles();
        await coreController.selectSubtitleTrack(track.id);
      }
    },

    setMuted(muted: boolean): void {
      isMuted = muted;
      syncSurfaceAudioState();
      snapshot = { ...snapshot, isMuted };
      emitSnapshot();
    },

    setVolume(nextVolume: number): void {
      volume = Math.max(0, Math.min(1, nextVolume));
      syncSurfaceAudioState();
      snapshot = { ...snapshot, volume };
      emitSnapshot();
    },

    setPlaybackRate(rate: number): void {
      const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
      playbackRate = safeRate;
      syncSurfaceAudioState();
      snapshot = { ...snapshot, playbackRate: safeRate };
      emitSnapshot();
    },

    setSubtitleRenderPreference(mode: SubtitleRenderPreference): void {
      subtitlePref = mode;
    },

    async forceStop(reason?: string): Promise<void> {
      const controller = await ensureController();
      await controller.blockByConcurrentLimit(reason);
    },

    resetConcurrentBlock(): void {
      if (coreController) {
        coreController.resetConcurrentBlock();
      } else if (snapshot.isBlockedByConcurrentLimit) {
        snapshot = {
          ...snapshot,
          state: 'IDLE',
          isBlockedByConcurrentLimit: false,
          errorMessage: null,
        };
        emitSnapshot();
      }
    },

    async dispose(): Promise<void> {
      disposed = true;
      clearTelemetryRefreshTimer();
      clearExternalSubtitles();
      if (coreUnsubscribe) {
        coreUnsubscribe();
        coreUnsubscribe = null;
      }
      if (coreController) {
        await coreController.destroy();
        coreController = null;
        coreControllerPromise = null;
      }
    },
  };
}
