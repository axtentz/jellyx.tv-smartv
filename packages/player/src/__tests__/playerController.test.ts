import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceCapabilities, JellyxSource } from '@jellyx/core';
import { PlayerController } from '../playerController';
import type {
  EngineLoadRequest,
  PlaybackRequest,
  PlaybackTrack,
  PlayerEngineAdapter,
  PlayerEngineError,
  PlayerEngineEvent,
  PlayerEngineEventListener,
  PlayerEngineId,
  PlayerState,
  PlayerTelemetry,
} from '../types';

class FakeEngine implements PlayerEngineAdapter {
  readonly engineId: PlayerEngineId;
  readonly listeners = new Set<PlayerEngineEventListener>();
  readonly loadedRequests: EngineLoadRequest[] = [];
  readonly selectedAudioIds: string[] = [];
  readonly selectedSubtitleIds: Array<string | null> = [];
  playCalls = 0;
  pauseCalls = 0;
  stopCalls = 0;
  destroyCalls = 0;
  seekCalls: number[] = [];
  tracks: PlaybackTrack[] = [];
  bufferedAheadMs = 0;
  currentTimeMs = 0;
  state: PlayerState = 'IDLE';

  constructor(engineId: PlayerEngineId) {
    this.engineId = engineId;
  }

  async load(request: EngineLoadRequest): Promise<void> {
    this.loadedRequests.push(request);
    this.currentTimeMs = request.startPositionMs;
    this.state = 'LOADING';
  }

  play(): void {
    this.playCalls += 1;
  }

  pause(): void {
    this.pauseCalls += 1;
    this.emit({ type: 'stateChange', state: 'PAUSED' });
  }

  stop(): void {
    this.stopCalls += 1;
    this.state = 'IDLE';
  }

  seekTo(positionMs: number): void {
    this.seekCalls.push(positionMs);
    this.currentTimeMs = positionMs;
  }

  selectAudioTrack(trackId: string): void {
    this.selectedAudioIds.push(trackId);
  }

  selectSubtitleTrack(trackId: string | null): void {
    this.selectedSubtitleIds.push(trackId);
  }

  getTracks(): PlaybackTrack[] {
    return this.tracks;
  }

  getCurrentTimeMs(): number {
    return this.currentTimeMs;
  }

  getBufferedAheadMs(): number {
    return this.bufferedAheadMs;
  }

  getTelemetry(): PlayerTelemetry {
    return {
      engine: this.engineId,
      selectionReason: 'TEST',
      fallbackReason: null,
      sourceId: this.loadedRequests[0]?.source.id ?? null,
      resolution: null,
      codec: null,
      isHdr: false,
      videoBitrateBps: null,
      audioBitrateBps: null,
      bufferAheadSec: this.bufferedAheadMs / 1000,
      droppedFrames: 0,
      isLiveTv: Boolean(this.loadedRequests[0]?.isLiveTv),
    };
  }

  onEvent(listener: PlayerEngineEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.destroyCalls += 1;
    this.listeners.clear();
  }

  emit(event: PlayerEngineEvent): void {
    if (event.type === 'stateChange') {
      this.state = event.state;
    }
    if (event.type === 'tracksChange') {
      this.tracks = event.tracks;
    }
    if (event.type === 'timeUpdate') {
      this.currentTimeMs = event.positionMs;
    }
    this.listeners.forEach((fn) => fn(event));
  }

  emitReadyWithTracks(tracks: PlaybackTrack[] = []): void {
    if (tracks.length > 0) {
      this.emit({ type: 'tracksChange', tracks });
    }
    this.bufferedAheadMs = 10_000;
    this.emit({ type: 'stateChange', state: 'READY' });
    this.emit({ type: 'stateChange', state: 'PLAYING' });
  }

  emitError(error: PlayerEngineError): void {
    this.emit({ type: 'error', error });
  }
}

const HIGH_END_CAPS: DeviceCapabilities = {
  supportsDolbyVision: true,
  supportsHdr10Plus: true,
  supportsHdr10: true,
  supports4kHevcHw: true,
  isLowRamDevice: false,
  totalRamMb: 4096,
  supportsTrueHd: false,
  supportsDts: false,
  supportsAtmos: true,
};

const SOURCE_4K_HDR: JellyxSource = {
  id: 'src-4k',
  name: '4K HDR',
  type: 'REMOTE',
  path: 'https://jf.local/Videos/ep1/4k.mkv',
  size: 10_000_000_000,
  bitrate: 35_000_000,
  container: 'mkv',
  mediaStreams: [
    { type: 'VIDEO', codec: 'hevc', width: 3840, height: 2160, videoRangeType: 'HDR10', bitRate: 34_000_000 },
    { type: 'AUDIO', codec: 'eac3', language: 'eng', title: 'English 5.1', index: 1 },
    { type: 'AUDIO', codec: 'eac3', language: 'spa', title: 'Español Latino', index: 2 },
    { type: 'SUBTITLE', codec: 'ass', language: 'spa', title: 'Español (ASS)', index: 3 },
  ],
};

const SOURCE_1080P_SDR: JellyxSource = {
  id: 'src-1080p',
  name: '1080p SDR',
  type: 'REMOTE',
  path: 'https://jf.local/Videos/ep1/1080p.mp4',
  size: 2_000_000_000,
  bitrate: 8_000_000,
  container: 'mp4',
  mediaStreams: [
    { type: 'VIDEO', codec: 'h264', width: 1920, height: 1080, videoRangeType: 'SDR', bitRate: 7_500_000 },
    { type: 'AUDIO', codec: 'aac', language: 'eng', title: 'English', index: 1 },
    { type: 'AUDIO', codec: 'aac', language: 'spa', title: 'Español Latino', index: 2 },
    { type: 'SUBTITLE', codec: 'srt', language: 'spa', title: 'Español', index: 3 },
  ],
};

const LIVE_SOURCE_1: JellyxSource = {
  id: 'live-1',
  name: 'Canal 101',
  type: 'REMOTE',
  path: 'https://threadfin.local/live/101.m3u8',
  size: 0,
  liveStreamId: 'stream-101',
  mediaStreams: [{ type: 'VIDEO', codec: 'h264', width: 1920, height: 1080 }],
};

const LIVE_SOURCE_2: JellyxSource = {
  id: 'live-2',
  name: 'Canal 102',
  type: 'REMOTE',
  path: 'https://threadfin.local/live/102.m3u8',
  size: 0,
  liveStreamId: 'stream-102',
  mediaStreams: [{ type: 'VIDEO', codec: 'h264', width: 1920, height: 1080 }],
};

describe('PlayerController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('performs single HTTP retry with URL refresh and resumes at the same position', async () => {
    const engines: FakeEngine[] = [];
    const refreshSourceUrl = vi.fn(async () => ({
      ...SOURCE_1080P_SDR,
      path: 'https://jf.local/Videos/ep1/1080p.mp4?token=refreshed',
    }));

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
      refreshSourceUrl,
    });

    await controller.load({
      itemId: 'ep-1',
      itemType: 'episode',
      title: 'S01E01',
      sources: [SOURCE_1080P_SDR],
      resumePositionMs: 120_000,
    });

    engines[0]!.emitReadyWithTracks();
    engines[0]!.emit({ type: 'timeUpdate', positionMs: 145_000, durationMs: 1800_000 });

    // Recoverable HTTP error -> triggers single retry at 145_000 ms
    engines[0]!.emitError({
      code: 'HTTP_403',
      message: 'Token expired',
      category: 'http',
      recoverable: true,
      httpStatus: 403,
    });

    await vi.runAllTimersAsync();

    expect(refreshSourceUrl).toHaveBeenCalledTimes(1);
    expect(engines).toHaveLength(2);
    expect(engines[1]!.loadedRequests[0]!.url).toContain('token=refreshed');
    expect(engines[1]!.loadedRequests[0]!.startPositionMs).toBe(145_000);

    // Second HTTP error on same itemId does not loop endlessly
    engines[1]!.emitError({
      code: 'HTTP_403',
      message: 'Still expired',
      category: 'http',
      recoverable: true,
    });
    await vi.runAllTimersAsync();
    expect(refreshSourceUrl).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().state).toBe('ERROR');
  });

  it('handles Live TV 3-attempt backoff reconnect [1000, 2500, 5000]ms and MSE_LIVE_TV <-> NATIVE_VIDEO failover', async () => {
    const mseEngines: FakeEngine[] = [];
    const nativeEngines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        mseLive: () => {
          const eng = new FakeEngine('MSE_LIVE_TV');
          mseEngines.push(eng);
          return eng;
        },
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          nativeEngines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ch-101',
      itemType: 'channel',
      title: 'ESPN',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });

    expect(mseEngines).toHaveLength(1);
    expect(controller.getReconnectCount()).toBe(0);
    expect(controller.getSnapshot().telemetry?.engine).toBe('MSE_LIVE_TV');

    // Attempt 1: 1000 ms backoff
    mseEngines[0]!.emitError({
      code: 'MSE_NETWORK_ERROR',
      message: 'Segment 504 #1',
      category: 'network',
      recoverable: true,
    });
    expect(controller.getSnapshot().state).toBe('RECONNECTING');
    expect(controller.getReconnectCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(mseEngines).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mseEngines).toHaveLength(2);

    // Attempt 2: 2500 ms backoff
    mseEngines[1]!.emitError({
      code: 'MSE_NETWORK_ERROR',
      message: 'Segment 504 #2',
      category: 'network',
      recoverable: true,
    });
    expect(controller.getReconnectCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(2499);
    expect(mseEngines).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(mseEngines).toHaveLength(3);

    // Attempt 3: 5000 ms backoff
    mseEngines[2]!.emitError({
      code: 'MSE_NETWORK_ERROR',
      message: 'Segment 504 #3',
      category: 'network',
      recoverable: true,
    });
    expect(controller.getReconnectCount()).toBe(3);
    await vi.advanceTimersByTimeAsync(4999);
    expect(mseEngines).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(mseEngines).toHaveLength(4);

    // Attempt 4 -> retries exhausted -> failover MSE_LIVE_TV -> NATIVE_VIDEO
    mseEngines[3]!.emitError({
      code: 'MSE_NETWORK_ERROR',
      message: 'Segment 504 #4',
      category: 'network',
      recoverable: true,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(nativeEngines).toHaveLength(1);
    expect(controller.getSnapshot().telemetry?.engine).toBe('NATIVE_VIDEO');
    expect(controller.getSnapshot().telemetry?.fallbackReason).toBe('MSE_NETWORK_ERROR');
  });

  it('downgrades VOD 4K HDR to 1080p SDR on stall while preserving sessionAudioPref and sessionSubtitlePref', async () => {
    const engines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      estimateBandwidthBps: async () => 100_000_000,
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ep-1',
      itemType: 'episode',
      title: 'S01E01',
      sources: [SOURCE_4K_HDR, SOURCE_1080P_SDR],
      resumePositionMs: 60_000,
    });

    expect(controller.getSnapshot().telemetry?.sourceId).toBe('src-4k');
    expect(controller.getSnapshot().isHdrActive).toBe(true);
    expect(controller.getSnapshot().subtitleRenderMode).toBe('JASSUB');

    engines[0]!.emitReadyWithTracks([
      {
        id: 'audio:1',
        index: 1,
        type: 'audio',
        language: 'eng',
        title: 'English 5.1',
        codec: 'eac3',
        isExternal: false,
        url: null,
        isDefault: true,
        isForced: false,
      },
      {
        id: 'audio:2',
        index: 2,
        type: 'audio',
        language: 'spa',
        title: 'Español Latino',
        codec: 'eac3',
        isExternal: false,
        url: null,
        isDefault: false,
        isForced: false,
      },
      {
        id: 'subtitle:3',
        index: 3,
        type: 'subtitle',
        language: 'spa',
        title: 'Español (ASS)',
        codec: 'ass',
        isExternal: false,
        url: null,
        isDefault: false,
        isForced: false,
      },
    ]);

    // User picks Spanish audio & Spanish subtitles
    await controller.selectAudioTrack('audio:2');
    await controller.selectSubtitleTrack('subtitle:3');
    engines[0]!.emit({ type: 'timeUpdate', positionMs: 95_000, durationMs: 2400_000 });

    // Trigger buffering stall -> 18s VOD stall downgrades to 1080p SDR
    engines[0]!.bufferedAheadMs = 0;
    engines[0]!.emit({ type: 'stateChange', state: 'BUFFERING' });
    await vi.advanceTimersByTimeAsync(18_000);

    expect(engines).toHaveLength(2);
    expect(controller.getSnapshot().telemetry?.sourceId).toBe('src-1080p');
    expect(controller.getSnapshot().telemetry?.fallbackReason).toBe('VOD_STALL_18S');
    expect(controller.getSnapshot().isHdrActive).toBe(false);
    expect(engines[1]!.loadedRequests[0]!.startPositionMs).toBe(95_000);

    // New 1080p engine emits its tracks -> controller automatically reapplies session prefs!
    engines[1]!.emitReadyWithTracks([
      {
        id: 'audio:10',
        index: 1,
        type: 'audio',
        language: 'eng',
        title: 'English',
        codec: 'aac',
        isExternal: false,
        url: null,
        isDefault: true,
        isForced: false,
      },
      {
        id: 'audio:20',
        index: 2,
        type: 'audio',
        language: 'spa',
        title: 'Español Latino',
        codec: 'aac',
        isExternal: false,
        url: null,
        isDefault: false,
        isForced: false,
      },
      {
        id: 'subtitle:30',
        index: 3,
        type: 'subtitle',
        language: 'spa',
        title: 'Español',
        codec: 'srt',
        isExternal: false,
        url: null,
        isDefault: false,
        isForced: false,
      },
    ]);

    expect(engines[1]!.selectedAudioIds).toContain('audio:20');
    expect(engines[1]!.selectedSubtitleIds).toContain('subtitle:30');
    expect(controller.getSnapshot().activeAudioTrackId).toBe('audio:20');
    expect(controller.getSnapshot().activeSubtitleTrackId).toBe('subtitle:30');
  });

  it('enforces blockByConcurrentLimit(): pauses, stops, closes liveStreamId, and rejects play()', async () => {
    const engines: FakeEngine[] = [];
    const closeLiveStream = vi.fn(async () => undefined);

    const controller = new PlayerController({
      platformId: 'tizen',
      capabilities: HIGH_END_CAPS,
      jellyfinClient: { closeLiveStream },
      engineFactories: {
        avplay: () => {
          const eng = new FakeEngine('AVPLAY_TIZEN');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ch-101',
      itemType: 'channel',
      title: 'HBO',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });
    engines[0]!.emitReadyWithTracks();

    await controller.blockByConcurrentLimit('Límite de 1 pantalla alcanzado');

    expect(engines[0]!.pauseCalls).toBe(1);
    expect(engines[0]!.stopCalls).toBe(1);
    expect(closeLiveStream).toHaveBeenCalledWith('stream-101');
    expect(controller.getSnapshot().isBlockedByConcurrentLimit).toBe(true);
    expect(controller.getSnapshot().liveStreamId).toBeNull();

    await expect(controller.play()).rejects.toThrow(/concurrent screen limit/i);
    await expect(
      controller.load({
        itemId: 'vod-2',
        itemType: 'movie',
        title: 'Movie',
        sources: [SOURCE_1080P_SDR],
      }),
    ).rejects.toThrow(/concurrent screen limit/i);
  });

  it('defers onReadyForAdjacentPreload strictly until READY/PLAYING and computes 10s fallback countdown', async () => {
    const engines: FakeEngine[] = [];
    const onReadyForAdjacentPreload = vi.fn();

    const controller = new PlayerController({
      platformId: 'browser',
      capabilities: HIGH_END_CAPS,
      onReadyForAdjacentPreload,
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    const req: PlaybackRequest = {
      itemId: 'ep-5',
      itemType: 'episode',
      title: 'Episode 5',
      durationMs: 1_200_000,
      sources: [SOURCE_1080P_SDR],
      segments: [{ type: 'INTRO', startMs: 10_000, endMs: 45_000 }],
    };

    await controller.load(req);
    // Must NOT fire during LOADING before READY/PLAYING
    expect(onReadyForAdjacentPreload).not.toHaveBeenCalled();

    engines[0]!.emitReadyWithTracks();
    expect(onReadyForAdjacentPreload).toHaveBeenCalledTimes(1);
    expect(onReadyForAdjacentPreload).toHaveBeenCalledWith('ep-5');

    // Inside INTRO segment -> activeSegment set, countdown null
    engines[0]!.emit({ type: 'timeUpdate', positionMs: 20_000, durationMs: 1_200_000 });
    expect(controller.getSnapshot().activeSegment?.type).toBe('INTRO');
    expect(controller.getSnapshot().nextEpisodeCountdownSec).toBeNull();

    // Skip Intro
    await controller.skipActiveSegment();
    expect(engines[0]!.seekCalls).toContain(45_000);

    // No OUTRO segment -> automatic 10 s countdown at end of episode
    engines[0]!.emit({ type: 'timeUpdate', positionMs: 1_170_500, durationMs: 1_200_000 });
    expect(controller.getSnapshot().nextEpisodeCountdownSec).toBeNull();

    engines[0]!.emit({ type: 'timeUpdate', positionMs: 1_190_500, durationMs: 1_200_000 });
    expect(controller.getSnapshot().nextEpisodeCountdownSec).toBe(10);

    engines[0]!.emit({ type: 'timeUpdate', positionMs: 1_195_200, durationMs: 1_200_000 });
    expect(controller.getSnapshot().nextEpisodeCountdownSec).toBe(5);
  });

  it('closes liveStreamId cleanly on switchChannel (CH+/CH-) and suspend (Quick Start+)', async () => {
    const closeLiveStream = vi.fn(async () => undefined);
    const engines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      jellyfinClient: { closeLiveStream },
      engineFactories: {
        mseLive: () => {
          const eng = new FakeEngine('MSE_LIVE_TV');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ch-101',
      itemType: 'channel',
      title: 'Canal 101',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });
    expect(controller.getSnapshot().liveStreamId).toBe('stream-101');

    // Channel switch (CH+) closes previous stream-101 before opening stream-102
    await controller.switchChannel({
      itemId: 'ch-102',
      itemType: 'channel',
      title: 'Canal 102',
      sources: [LIVE_SOURCE_2],
    });
    expect(closeLiveStream).toHaveBeenCalledWith('stream-101');
    expect(controller.getSnapshot().liveStreamId).toBe('stream-102');

    // Quick Start+ suspend closes stream-102
    await controller.suspend();
    expect(closeLiveStream).toHaveBeenCalledWith('stream-102');
    expect(closeLiveStream).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().liveStreamId).toBeNull();
    expect(controller.getSnapshot().state).toBe('IDLE');
  });

  it('uses DirectStream audio transcode or DV MKV remux HLS when required by device capabilities', async () => {
    const engines: FakeEngine[] = [];
    const doviMkvSource: JellyxSource = {
      id: 'src-dv',
      name: '4K DoVi MKV TrueHD',
      type: 'REMOTE',
      path: 'https://jf.local/Videos/dv/stream.mkv',
      size: 12_000_000_000,
      container: 'mkv',
      mediaStreams: [
        { type: 'VIDEO', codec: 'hevc', width: 3840, height: 2160, videoRangeType: 'DOVI' },
        { type: 'AUDIO', codec: 'truehd', language: 'eng' },
      ],
    };

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      buildRemuxHlsUrl: () => 'https://jf.local/Videos/dv/master.m3u8?Container=mp4',
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'mov-dv',
      itemType: 'movie',
      title: 'DV Movie',
      sources: [doviMkvSource],
    });

    expect(controller.getCurrentUrl()).toBe('https://jf.local/Videos/dv/master.m3u8?Container=mp4');
    expect(controller.getSnapshot().telemetry?.fallbackReason).toBe('DV_MKV_REMUX_HLS');
  });

  it('reports playback start, 10s periodic progress, pause/resume/seek progress, and stopped on stop/ended/block', async () => {
    const engines: FakeEngine[] = [];
    const reportPlaybackStart = vi.fn(async () => undefined);
    const reportPlaybackProgress = vi.fn(async () => undefined);
    const reportPlaybackStopped = vi.fn(async () => undefined);

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      jellyfinClient: {
        reportPlaybackStart,
        reportPlaybackProgress,
        reportPlaybackStopped,
      },
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'mov-report-1',
      itemType: 'movie',
      title: 'Test Movie',
      playSessionId: 'ps-999',
      sources: [SOURCE_1080P_SDR],
      resumePositionMs: 12_000,
    });

    engines[0]!.emitReadyWithTracks();
    expect(reportPlaybackStart).toHaveBeenCalledTimes(1);
    expect(reportPlaybackStart).toHaveBeenCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 120_000_000,
      IsPaused: false,
    });

    // Advance 10s while playing -> periodic progress
    engines[0]!.emit({ type: 'timeUpdate', positionMs: 22_000, durationMs: 600_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reportPlaybackProgress).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 220_000_000,
      IsPaused: false,
    });

    // Pause -> progress with IsPaused: true
    await controller.pause();
    expect(reportPlaybackProgress).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 220_000_000,
      IsPaused: true,
    });

    // Seek while paused -> progress with new PositionTicks and IsPaused: true
    await controller.seekTo(50_000);
    expect(reportPlaybackProgress).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 500_000_000,
      IsPaused: true,
    });

    // Resume -> progress with IsPaused: false
    await controller.play();
    expect(reportPlaybackProgress).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 500_000_000,
      IsPaused: false,
    });

    // Ended -> reportPlaybackStopped once (and subsequent stop() does not duplicate)
    engines[0]!.emit({ type: 'ended' });
    expect(reportPlaybackStopped).toHaveBeenCalledTimes(1);
    expect(reportPlaybackStopped).toHaveBeenCalledWith({
      ItemId: 'mov-report-1',
      MediaSourceId: 'src-1080p',
      PlaySessionId: 'ps-999',
      PositionTicks: 500_000_000,
    });

    await controller.stop();
    expect(reportPlaybackStopped).toHaveBeenCalledTimes(1);

    // Guards against missing optional PlaySessionId / LiveStreamId
    await controller.load({
      itemId: 'mov-report-2',
      itemType: 'movie',
      title: 'No Session Movie',
      sources: [SOURCE_1080P_SDR],
    });
    engines[1]!.emitReadyWithTracks();
    expect(reportPlaybackStart).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-2',
      MediaSourceId: 'src-1080p',
      PositionTicks: 0,
      IsPaused: false,
    });
    await controller.blockByConcurrentLimit('Limit reached');
    expect(reportPlaybackStopped).toHaveBeenCalledTimes(2);
    expect(reportPlaybackStopped).toHaveBeenLastCalledWith({
      ItemId: 'mov-report-2',
      MediaSourceId: 'src-1080p',
      PositionTicks: 0,
    });
  });

  it('aborts stale load() if blocked during async awaits, blocks on 403 without retrying, and resets only via resetConcurrentBlock()', async () => {
    const engines: FakeEngine[] = [];
    const onConcurrentLimitBlocked = vi.fn();
    let resolveProbe!: (bps: number) => void;
    let markProbeStarted!: () => void;
    const probeStarted = new Promise<void>((resolve) => {
      markProbeStarted = resolve;
    });

    const controller = new PlayerController({
      platformId: 'webos',
      capabilities: HIGH_END_CAPS,
      onConcurrentLimitBlocked,
      estimateBandwidthBps: () =>
        new Promise<number>((resolve) => {
          resolveProbe = resolve;
          markProbeStarted();
        }),
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
        mseLive: () => {
          const eng = new FakeEngine('MSE_LIVE_TV');
          engines.push(eng);
          return eng;
        },
      },
    });

    // Start load with 2 sources so estimateBandwidthBps awaits
    const loadPromise = controller.load({
      itemId: 'mov-race',
      itemType: 'movie',
      title: 'Race Movie',
      sources: [SOURCE_4K_HDR, SOURCE_1080P_SDR],
    });

    await probeStarted;

    // Block while load is awaiting bandwidth probe
    await controller.blockByConcurrentLimit('Límite alcanzado');
    expect(onConcurrentLimitBlocked).toHaveBeenCalledTimes(1);

    resolveProbe(50_000_000);
    await loadPromise;

    // Stale load must NOT mount any engine
    expect(engines).toHaveLength(0);
    expect(controller.getSnapshot().isBlockedByConcurrentLimit).toBe(true);

    // Reset concurrent block -> playback allowed again
    controller.resetConcurrentBlock();
    expect(controller.getSnapshot().isBlockedByConcurrentLimit).toBe(false);

    // HTTP 403 on Live TV / without refreshSourceUrl triggers blockByConcurrentLimit instead of retrying
    await controller.load({
      itemId: 'ch-403',
      itemType: 'channel',
      title: 'Live 403',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });
    expect(engines).toHaveLength(1);
    engines[0]!.emitError({
      code: 'MSE_NETWORK_ERROR',
      message: 'Forbidden stream',
      category: 'network',
      recoverable: false,
      httpStatus: 403,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().isBlockedByConcurrentLimit).toBe(true);
    expect(onConcurrentLimitBlocked).toHaveBeenCalledTimes(2);
  });

  it('fails over VOD from AVPLAY_TIZEN to NATIVE_VIDEO on fatal codec error', async () => {
    const avplayEngines: FakeEngine[] = [];
    const nativeEngines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'tizen',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        avplay: () => {
          const eng = new FakeEngine('AVPLAY_TIZEN');
          avplayEngines.push(eng);
          return eng;
        },
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          nativeEngines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'mov-tizen-codec',
      itemType: 'movie',
      title: 'Codec Failover Movie',
      sources: [SOURCE_1080P_SDR],
      resumePositionMs: 30_000,
    });

    expect(avplayEngines).toHaveLength(1);
    expect(controller.getSnapshot().telemetry?.engine).toBe('AVPLAY_TIZEN');

    avplayEngines[0]!.emit({ type: 'timeUpdate', positionMs: 45_000, durationMs: 1_800_000 });
    avplayEngines[0]!.emitError({
      code: 'AVPLAY_PLAYER_ERROR_NOT_SUPPORTED_FORMAT',
      message: 'Unsupported codec',
      category: 'codec',
      recoverable: false,
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(nativeEngines).toHaveLength(1);
    expect(controller.getSnapshot().telemetry?.engine).toBe('NATIVE_VIDEO');
    expect(controller.getSnapshot().telemetry?.fallbackReason).toBe(
      'AVPLAY_PLAYER_ERROR_NOT_SUPPORTED_FORMAT',
    );
    expect(nativeEngines[0]!.loadedRequests[0]!.startPositionMs).toBe(45_000);
  });

  it('auto-initializes activeAudioTrackId from default audio track (or first audio track) on tracksChange', async () => {
    const engines: FakeEngine[] = [];
    const controller = new PlayerController({
      platformId: 'browser',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'mov-audio-default',
      itemType: 'movie',
      title: 'Audio Default Movie',
      sources: [SOURCE_1080P_SDR],
    });

    expect(controller.getSnapshot().activeAudioTrackId).toBeNull();
    engines[0]!.emit({
      type: 'tracksChange',
      tracks: [
        {
          id: 'audio:1',
          index: 1,
          type: 'audio',
          language: 'eng',
          title: 'English',
          codec: 'aac',
          isExternal: false,
          url: null,
          isDefault: false,
          isForced: false,
        },
        {
          id: 'audio:2',
          index: 2,
          type: 'audio',
          language: 'spa',
          title: 'Español',
          codec: 'aac',
          isExternal: false,
          url: null,
          isDefault: true,
          isForced: false,
        },
      ],
    });

    expect(controller.getSnapshot().activeAudioTrackId).toBe('audio:2');

    // Also verifies fallback to first audio track when none is marked isDefault
    await controller.load({
      itemId: 'mov-audio-first',
      itemType: 'movie',
      title: 'Audio First Movie',
      sources: [SOURCE_1080P_SDR],
    });
    engines[1]!.emit({
      type: 'tracksChange',
      tracks: [
        {
          id: 'audio:10',
          index: 1,
          type: 'audio',
          language: 'jpn',
          title: 'Japanese',
          codec: 'aac',
          isExternal: false,
          url: null,
          isDefault: false,
          isForced: false,
        },
        {
          id: 'audio:11',
          index: 2,
          type: 'audio',
          language: 'eng',
          title: 'English',
          codec: 'aac',
          isExternal: false,
          url: null,
          isDefault: false,
          isForced: false,
        },
      ],
    });
    expect(controller.getSnapshot().activeAudioTrackId).toBe('audio:10');
  });

  it('seeds and preserves audioCodec, audioChannels, and container defaults across stateChange and timeUpdate', async () => {
    const engines: FakeEngine[] = [];
    const controller = new PlayerController({
      platformId: 'browser',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          engines.push(eng);
          return eng;
        },
      },
    });

    const sourceWithAudioMeta: JellyxSource = {
      ...SOURCE_1080P_SDR,
      container: 'mkv',
      mediaStreams: [
        { type: 'VIDEO', codec: 'h264', width: 1920, height: 1080, bitRate: 7_500_000 },
        { type: 'AUDIO', codec: 'eac3', channels: 6, language: 'spa', title: 'Español 5.1', index: 1 },
      ],
    };

    await controller.load({
      itemId: 'mov-meta',
      itemType: 'movie',
      title: 'Meta Movie',
      sources: [sourceWithAudioMeta],
    });

    expect(controller.getSnapshot().telemetry).toMatchObject({
      audioCodec: 'eac3',
      audioChannels: 6,
      container: 'mkv',
    });

    engines[0]!.emitReadyWithTracks();
    expect(controller.getSnapshot().telemetry).toMatchObject({
      audioCodec: 'eac3',
      audioChannels: 6,
      container: 'mkv',
    });

    engines[0]!.emit({ type: 'timeUpdate', positionMs: 5000, durationMs: 120_000 });
    expect(controller.getSnapshot().telemetry).toMatchObject({
      audioCodec: 'eac3',
      audioChannels: 6,
      container: 'mkv',
    });
  });

  it('ignores NotAllowedError on engine.play() without triggering error handling, teardown, or reconnect loops', async () => {
    const engines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'browser',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        mseLive: () => {
          const eng = new FakeEngine('MSE_LIVE_TV');
          eng.play = () => {
            eng.playCalls += 1;
            const err = new Error('play() failed because the user didn\'t interact with the document first');
            err.name = 'NotAllowedError';
            return Promise.reject(err);
          };
          engines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ch-autoplay',
      itemType: 'channel',
      title: 'Live Channel',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });

    await vi.advanceTimersByTimeAsync(10_000);

    expect(engines).toHaveLength(1);
    expect(engines[0]!.playCalls).toBe(1);
    expect(engines[0]!.stopCalls).toBe(0);
    expect(engines[0]!.destroyCalls).toBe(0);
    expect(controller.getReconnectCount()).toBe(0);
    expect(controller.getSnapshot().state).not.toBe('ERROR');
    expect(controller.getSnapshot().state).not.toBe('RECONNECTING');
    expect(controller.getSnapshot().errorMessage).toBeNull();
  });

  it('does not fail over MSE_LIVE_TV to NATIVE_VIDEO on browser and reports origin error on exhausted HTTP 500', async () => {
    const mseEngines: FakeEngine[] = [];
    const nativeEngines: FakeEngine[] = [];

    const controller = new PlayerController({
      platformId: 'browser',
      capabilities: HIGH_END_CAPS,
      engineFactories: {
        mseLive: () => {
          const eng = new FakeEngine('MSE_LIVE_TV');
          mseEngines.push(eng);
          return eng;
        },
        nativeVideo: () => {
          const eng = new FakeEngine('NATIVE_VIDEO');
          nativeEngines.push(eng);
          return eng;
        },
      },
    });

    await controller.load({
      itemId: 'ch-browser-500',
      itemType: 'channel',
      title: 'Live 500',
      isLiveTv: true,
      sources: [LIVE_SOURCE_1],
    });

    for (let i = 0; i < 4; i += 1) {
      mseEngines[i]!.emitError({
        code: 'MSE_NETWORK_ERROR',
        message: 'manifestLoadError',
        category: 'network',
        recoverable: true,
        httpStatus: 500,
      });
      if (i < 3) {
        await vi.advanceTimersByTimeAsync(5_000);
      }
    }

    expect(nativeEngines).toHaveLength(0);
    expect(controller.getSnapshot().telemetry?.engine).toBe('MSE_LIVE_TV');
    expect(controller.getSnapshot().state).toBe('ERROR');
    expect(controller.getSnapshot().errorMessage).toBe(
      'El canal no tiene señal disponible en este momento (error del origen).',
    );
  });
});
