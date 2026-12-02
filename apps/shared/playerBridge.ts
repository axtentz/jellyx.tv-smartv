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
  MseDriver,
  MseDriverInitOptions,
  PlaybackRequest as CorePlaybackRequest,
  PlaybackTrack as CorePlaybackTrack,
  PlayerController as CorePlayerController,
  PlayerControllerSnapshot as CorePlayerControllerSnapshot,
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

function mapMediaStream(dto: MediaStreamDto): JellyxMediaStream | null {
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
    path: dto.DeliveryUrl ?? null,
  };
}

function mapMediaStreams(dtos?: MediaStreamDto[]): JellyxMediaStream[] {
  if (!dtos) return [];
  const out: JellyxMediaStream[] = [];
  for (let i = 0; i < dtos.length; i += 1) {
    const mapped = mapMediaStream(dtos[i]!);
    if (mapped) out.push(mapped);
  }
  return out;
}

function mapMediaSource(
  dto: MediaSourceDto,
  fallbackUrl: string,
): JellyxSource {
  return {
    id: dto.Id,
    name: dto.Name ?? dto.Id,
    type: 'REMOTE',
    container: dto.Container ?? null,
    bitrate: dto.Bitrate ?? null,
    size: dto.Size ?? 0,
    path: dto.DirectStreamUrl ?? dto.TranscodingUrl ?? dto.Path ?? fallbackUrl,
    mediaStreams: mapMediaStreams(dto.MediaStreams),
    liveStreamId: dto.LiveStreamId ?? null,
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
  if (mode === 'VTT_LITE') return 'VTT_LITE';
  if (mode === 'JASSUB') return 'JASSUB';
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

function createWebMseDriver(options: MseDriverInitOptions): MseDriver {
  const g = typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {};
  const HlsCtor = g.Hls as
    | (new (config?: Record<string, unknown>) => {
        loadSource(url: string): void;
        attachMedia(el: unknown): void;
        destroy(): void;
        on(event: string, cb: (...args: unknown[]) => void): void;
      }) & { isSupported?: () => boolean; Events?: Record<string, string> }
    | undefined;

  if (HlsCtor && typeof HlsCtor.isSupported === 'function' && HlsCtor.isSupported()) {
    const hls = new HlsCtor({
      maxBufferLength: options.maxBufferSec,
      maxMaxBufferLength: options.maxMaxBufferSec,
      maxBufferSize: options.maxBufferMb * 1024 * 1024,
      lowLatencyMode: options.isLiveTv,
    });
    const events = HlsCtor.Events ?? {};
    if (events.MANIFEST_PARSED) {
      hls.on(events.MANIFEST_PARSED, () => {
        options.callbacks.onManifestLoaded?.();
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
  let coreUnsubscribe: (() => void) | null = null;
  let attachedVideoEl: HTMLVideoElement | HTMLElement | null = null;
  let attachedCanvasEl: HTMLCanvasElement | null = null;
  let volume = 1;
  let isMuted = false;
  let subtitlePref: SubtitleRenderPreference = 'auto';

  const emitSnapshot = (): void => {
    listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // Ignore subscriber UI errors
      }
    });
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
      playbackRate: 1,
      activeAudioTrackIndex: activeAudio ? activeAudio.index : null,
      activeSubtitleTrackIndex: activeSub ? activeSub.index : null,
      audioTracks,
      subtitleTracks,
      activeSubtitleCue: core.activeSubtitleText
        ? {
            text: core.activeSubtitleText,
            startMs: core.positionMs,
            endMs: core.positionMs + 4000,
          }
        : null,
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
        codecAudio: activeAudio?.codec ?? null,
        resolution: tel?.resolution ?? null,
        videoBitrateBps: tel?.videoBitrateBps ?? null,
        audioBitrateBps: tel?.audioBitrateBps ?? null,
        bandwidthEstimateBps: null,
        droppedFrames: tel?.droppedFrames ?? 0,
        decodedFrames: 0,
        bufferAheadSec: tel?.bufferAheadSec ?? 0,
        liveLatencySec: null,
        isDirectPlay: true,
        subtitleRenderMode: mapSubtitleRenderMode(core.subtitleRenderMode),
        hdrMode: core.isHdrActive ? 'HDR' : null,
        ramTier,
        reconnectCount: 0,
      },
      errorMessage: core.errorMessage,
      isBlockedByConcurrentLimit: core.isBlockedByConcurrentLimit,
    };
  };

  const ensureController = async (): Promise<CorePlayerController> => {
    if (coreController) return coreController;
    if (coreControllerPromise) return coreControllerPromise;

    coreControllerPromise = (async () => {
      const playerMod = await import('@jellyx/player');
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
        engineFactories: {
          avplay: () => new playerMod.AvPlayEngine(),
          nativeVideo: () =>
            new playerMod.NativeVideoEngine({
              videoElement: getVideoLike(),
            }),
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
        snapshot = mapCoreSnapshot(next);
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
      void attachedCanvasEl;
    },

    async load(uiRequest: UiPlaybackRequest): Promise<void> {
      const controller = await ensureController();
      let sources: JellyxSource[] = [];
      let playSessionId: string | null = uiRequest.playSessionId ?? null;

      if (uiRequest.itemId && options.jellyfin.getBaseUrl()) {
        try {
          const info = await options.jellyfin.getPlaybackInfo(uiRequest.itemId, {
            mediaSourceId: uiRequest.mediaSourceId ?? undefined,
            liveStreamId: uiRequest.liveStreamId ?? undefined,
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
            sources = info.MediaSources.map((ms) =>
              mapMediaSource(ms, uiRequest.sourceUrl),
            );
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
        preferredEngine: uiRequest.preferredEngine ?? null,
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
      if (!coreController) return;
      await coreController.stop();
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
        await coreController.selectSubtitleTrack(null);
        return;
      }
      const track = coreController
        .getSnapshot()
        .tracks.find((t) => t.type === 'subtitle' && t.index === index);
      await coreController.selectSubtitleTrack(track ? track.id : null);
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
