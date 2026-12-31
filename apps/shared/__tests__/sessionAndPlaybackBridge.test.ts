import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  JellyfinClient,
  JellyfinHttpError,
  NetworkBandwidthEstimator,
  type HttpFetchFn,
} from '@jellyx/jellyfin';
import type { DeviceCapabilities } from '@jellyx/core';
import { bootstrapApp } from '../appBootstrap';
import {
  PlaybackBlockedError,
  createUiPlayerBridge,
} from '../playerBridge';

const CAPS: DeviceCapabilities = {
  supportsDolbyVision: false,
  supportsHdr10Plus: false,
  supportsHdr10: true,
  supports4kHevcHw: true,
  isLowRamDevice: false,
  totalRamMb: 2048,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

class MockSocket {
  readonly url: string;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  sent: string[] = [];

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: true });
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
}

class MemoryStorageMock implements Storage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('appBootstrap session wiring & playerBridge enforcement', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('calls postCapabilities() on returning-user auto-login and on ws.onopen, and emits SessionRevoked on 401', async () => {
    const sockets: MockSocket[] = [];
    const ls = new MemoryStorageMock();
    ls.setItem(
      'jellyx-browser:jellyx:setup:currentServerId',
      JSON.stringify({ v: 'srv-1', exp: null }),
    );
    ls.setItem(
      'jellyx-browser:jellyx:setup:servers',
      JSON.stringify({
        v: JSON.stringify([
          {
            serverId: 'srv-1',
            name: 'Jellyx Server',
            addresses: ['https://tv.jellyx.test'],
            activeAddress: 'https://tv.jellyx.test',
            isOfflinePlaceholder: false,
            user: {
              id: 'usr-1',
              name: 'Axel',
              accessToken: 'tok-saved',
            },
          },
        ]),
        exp: null,
      }),
    );

    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor(url: string) {
          const sock = new MockSocket(url);
          sockets.push(sock);
          return sock as unknown as WebSocket;
        }
      },
    );

    const calls: string[] = [];
    let return401 = false;
    const fetchFn: HttpFetchFn = async (url) => {
      calls.push(url);
      if (return401) {
        return new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      }
      return new Response(null, { status: 204 });
    };

    const boot = await bootstrapApp({
      platform: 'browser',
      preset: 'samsung-hdr10',
      fetchFn,
      skipDefaultSeed: true,
      env: { remoteBundleEnabled: false },
    });

    expect(boot.initialRoute).toEqual({ name: 'home' });
    // Auto-login immediately registers capabilities
    expect(calls.filter((u) => u.endsWith('/Sessions/Capabilities/Full'))).toHaveLength(1);
    expect(sockets).toHaveLength(1);

    // ws.onopen re-registers capabilities
    sockets[0]!.triggerOpen();
    expect(calls.filter((u) => u.endsWith('/Sessions/Capabilities/Full'))).toHaveLength(2);

    // 401 on any JellyfinClient request triggers SessionRevoked alert
    const alerts: unknown[] = [];
    boot.services.session?.onAlert((a) => alerts.push(a));
    return401 = true;
    await expect(boot.services.jellyfin.getViews()).rejects.toBeInstanceOf(JellyfinHttpError);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'SessionRevoked' });

    boot.dispose();
  });

  it('preserves PlaySessionId for reporting, throws & blocks on PlaybackInfo.ErrorCode and 403, and rethrows 401', async () => {
    const reported: Array<{ url: string; body: Record<string, unknown> }> = [];
    let mode: 'ok' | 'errorCode' | 'http403' | 'http401' = 'ok';

    const fetchFn: HttpFetchFn = async (url, init) => {
      if (url.includes('/PlaybackInfo')) {
        if (mode === 'errorCode') {
          return jsonResponse({
            MediaSources: [],
            PlaySessionId: 'ps-err',
            ErrorCode: 'RateLimitExceeded',
          });
        }
        if (mode === 'http403') {
          return new Response('Forbidden', { status: 403, statusText: 'Forbidden' });
        }
        if (mode === 'http401') {
          return new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' });
        }
        return jsonResponse({
          PlaySessionId: 'ps-live-777',
          MediaSources: [
            {
              Id: 'ms-777',
              Container: 'mp4',
              DirectStreamUrl: 'https://tv.jellyx.test/Videos/item-1/stream.mp4',
              MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080 }],
            },
          ],
        });
      }
      if (url.includes('/Sessions/Playing')) {
        reported.push({
          url,
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ Items: [] });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-1',
      userId: 'usr-1',
      deviceName: 'Test TV',
      deviceId: 'dev-1',
      fetchFn,
    });

    const bridge = createUiPlayerBridge({
      platformId: 'browser',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
    });

    const videoListeners = new Map<string, Set<() => void>>();
    const mockVideo = {
      src: '',
      srcObject: null,
      currentTime: 0,
      duration: 120,
      paused: false,
      ended: false,
      readyState: 4,
      volume: 1,
      muted: false,
      buffered: { length: 1, start: () => 0, end: () => 30 },
      load: vi.fn(),
      play: vi.fn(async () => {
        videoListeners.get('playing')?.forEach((fn) => fn());
      }),
      pause: vi.fn(() => {
        videoListeners.get('pause')?.forEach((fn) => fn());
      }),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: (type: string, fn: () => void) => {
        if (!videoListeners.has(type)) videoListeners.set(type, new Set());
        videoListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        videoListeners.get(type)?.delete(fn);
      },
    };
    bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);

    await bridge.load({
      itemId: 'item-1',
      itemKind: 'Movie',
      title: 'Matrix',
      sourceUrl: 'https://fallback.local/movie.mp4',
      isLiveTv: false,
    });

    expect(reported.some((r) => r.url.endsWith('/Sessions/Playing'))).toBe(true);
    const startCall = reported.find((r) => r.url.endsWith('/Sessions/Playing'));
    expect(startCall?.body).toMatchObject({
      ItemId: 'item-1',
      MediaSourceId: 'ms-777',
      PlaySessionId: 'ps-live-777',
      IsPaused: false,
    });

    await bridge.stop();
    const stopCall = reported.find((r) => r.url.endsWith('/Sessions/Playing/Stopped'));
    expect(stopCall?.body).toMatchObject({
      ItemId: 'item-1',
      MediaSourceId: 'ms-777',
      PlaySessionId: 'ps-live-777',
    });

    // PlaybackInfo.ErrorCode throws PlaybackBlockedError and blocks controller
    mode = 'errorCode';
    await expect(
      bridge.load({
        itemId: 'item-2',
        itemKind: 'Movie',
        title: 'Blocked Movie',
        sourceUrl: 'https://fallback.local/movie2.mp4',
        isLiveTv: false,
      }),
    ).rejects.toBeInstanceOf(PlaybackBlockedError);
    expect(bridge.getSnapshot().isBlockedByConcurrentLimit).toBe(true);

    // Reset block and test HTTP 403 rethrow + block
    bridge.resetConcurrentBlock?.();
    expect(bridge.getSnapshot().isBlockedByConcurrentLimit).toBe(false);
    mode = 'http403';
    await expect(
      bridge.load({
        itemId: 'item-3',
        itemKind: 'Movie',
        title: '403 Movie',
        sourceUrl: 'https://fallback.local/movie3.mp4',
        isLiveTv: false,
      }),
    ).rejects.toBeInstanceOf(JellyfinHttpError);
    expect(bridge.getSnapshot().isBlockedByConcurrentLimit).toBe(true);

    // Reset block and test HTTP 401 rethrow
    bridge.resetConcurrentBlock?.();
    mode = 'http401';
    await expect(
      bridge.load({
        itemId: 'item-4',
        itemKind: 'Movie',
        title: '401 Movie',
        sourceUrl: 'https://fallback.local/movie4.mp4',
        isLiveTv: false,
      }),
    ).rejects.toBeInstanceOf(JellyfinHttpError);

    await bridge.dispose();
  });

  it('forwards hls.js HTTP 403 status code in createWebMseDriver() to block concurrent Live TV stream', async () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const MockHls = class {
      static isSupported(): boolean {
        return true;
      }
      static Events = {
        MANIFEST_PARSED: 'hlsManifestParsed',
        ERROR: 'hlsError',
      };
      loadSource = vi.fn();
      attachMedia = vi.fn();
      destroy = vi.fn();
      on(event: string, cb: (...args: unknown[]) => void): void {
        handlers.set(event, cb);
      }
    };
    vi.stubGlobal('Hls', MockHls);

    const fetchFn: HttpFetchFn = async (url) => {
      if (url.includes('/PlaybackInfo')) {
        return jsonResponse({
          PlaySessionId: 'ps-ch-1',
          MediaSources: [
            {
              Id: 'live-src-1',
              DirectStreamUrl: 'https://tv.jellyx.test/live/101.m3u8',
              LiveStreamId: 'ls-101',
              MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080 }],
            },
          ],
        });
      }
      return new Response(null, { status: 204 });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-1',
      userId: 'usr-1',
      deviceName: 'Test TV',
      deviceId: 'dev-1',
      fetchFn,
    });

    const onConcurrentLimitBlocked = vi.fn();
    const bridge = createUiPlayerBridge({
      platformId: 'browser',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
      onConcurrentLimitBlocked,
    });

    const mockVideo = {
      src: '',
      srcObject: null,
      currentTime: 0,
      duration: Infinity,
      paused: false,
      ended: false,
      readyState: 4,
      volume: 1,
      muted: false,
      buffered: { length: 0, start: () => 0, end: () => 0 },
      load: vi.fn(),
      play: vi.fn(async () => undefined),
      pause: vi.fn(),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);

    await bridge.load({
      itemId: 'ch-101',
      itemKind: 'TvChannel',
      title: 'Live 101',
      sourceUrl: 'https://tv.jellyx.test/live/101.m3u8',
      isLiveTv: true,
    });

    // Simulate hls.js HTTP 403 stream rejection
    const errorCb = handlers.get('hlsError');
    expect(errorCb).toBeDefined();
    errorCb!('hlsError', {
      type: 'networkError',
      fatal: true,
      details: 'manifestLoadError',
      response: { code: 403 },
    });

    await vi.waitFor(() => {
      expect(bridge.getSnapshot().isBlockedByConcurrentLimit).toBe(true);
    });
    expect(onConcurrentLimitBlocked).toHaveBeenCalledTimes(1);

    await bridge.dispose();
  });

  it('resolves relative MediaSource/DeliveryUrl paths, ignores local dto.Path, appends api_key, reflects isDirectPlay, and wires external subtitles + controls', async () => {
    const playbackInfoBodies: Array<Record<string, unknown>> = [];
    const subtitleUrlRequested: string[] = [];

    const srtPayload = [
      '1',
      '00:00:05,000 --> 00:00:10,000',
      'External SRT line',
    ].join('\n');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        subtitleUrlRequested.push(input);
        return new Response(srtPayload, { status: 200 });
      }),
    );

    const fetchFn: HttpFetchFn = async (url, init) => {
      if (url.includes('/PlaybackInfo')) {
        playbackInfoBodies.push(
          init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        );
        return jsonResponse({
          PlaySessionId: 'ps-rel-1',
          MediaSources: [
            {
              Id: 'ms-rel-1',
              Container: 'mkv',
              Path: '/media/movies/local-only.mkv',
              SupportsDirectPlay: false,
              TranscodingUrl: '/Videos/item-rel/master.m3u8?MediaSourceId=ms-rel-1',
              MediaStreams: [
                { Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080 },
                {
                  Type: 'Subtitle',
                  Index: 3,
                  Codec: 'srt',
                  Language: 'spa',
                  Title: 'Español Ext',
                  IsExternal: true,
                  DeliveryUrl: '/Videos/item-rel/ms-rel-1/Subtitles/3/0/Stream.srt',
                },
              ],
            },
          ],
        });
      }
      return new Response(null, { status: 204 });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-secret',
      userId: 'usr-1',
      deviceName: 'Test TV',
      deviceId: 'dev-1',
      fetchFn,
    });

    const bridge = createUiPlayerBridge({
      platformId: 'browser',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
    });

    const videoListeners = new Map<string, Set<() => void>>();
    const mockVideo = {
      src: '',
      srcObject: null,
      currentTime: 0,
      duration: 600,
      paused: false,
      ended: false,
      readyState: 4,
      volume: 1,
      muted: false,
      playbackRate: 1,
      buffered: { length: 1, start: () => 0, end: () => 30 },
      load: vi.fn(),
      play: vi.fn(async () => {
        videoListeners.get('playing')?.forEach((fn) => fn());
      }),
      pause: vi.fn(),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: (type: string, fn: () => void) => {
        if (!videoListeners.has(type)) videoListeners.set(type, new Set());
        videoListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        videoListeners.get(type)?.delete(fn);
      },
    };
    const mockCanvas = {
      width: 1920,
      height: 1080,
      getContext: vi.fn(() => ({ clearRect: vi.fn() })),
    };

    bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);
    bridge.attachSubtitleCanvas?.(mockCanvas as unknown as HTMLCanvasElement);

    await bridge.load({
      itemId: 'item-rel',
      itemKind: 'Movie',
      title: 'Relative URL Movie',
      sourceUrl: 'https://fallback.local/movie.mp4',
      isLiveTv: false,
      segments: [{ type: 'INTRO', startMs: 1000, endMs: 25000 }],
    });

    // Relative TranscodingUrl resolved + api_key appended; local /media/... Path ignored
    expect(mockVideo.src).toBe(
      'https://tv.jellyx.test/Videos/item-rel/master.m3u8?MediaSourceId=ms-rel-1&api_key=tok-secret',
    );
    expect(bridge.getSnapshot().telemetry.isDirectPlay).toBe(false);

    // Subtitle deliveryUrl resolved + api_key appended
    const subTrack = bridge.getSnapshot().subtitleTracks.find((t) => t.index === 3);
    expect(subTrack?.deliveryUrl).toBe(
      'https://tv.jellyx.test/Videos/item-rel/ms-rel-1/Subtitles/3/0/Stream.srt?api_key=tok-secret',
    );

    // Selecting external subtitle fetches, parses, and syncs activeSubtitleCue
    await bridge.selectSubtitleTrack(3);
    expect(subtitleUrlRequested).toContain(
      'https://tv.jellyx.test/Videos/item-rel/ms-rel-1/Subtitles/3/0/Stream.srt?api_key=tok-secret',
    );

    mockVideo.currentTime = 7;
    videoListeners.get('timeupdate')?.forEach((fn) => fn());
    expect(bridge.getSnapshot().activeSubtitleCue).toEqual({
      text: 'External SRT line',
      startMs: 5000,
      endMs: 10000,
    });

    // setPlaybackRate updates video element and snapshot
    bridge.setPlaybackRate?.(1.5);
    expect(mockVideo.playbackRate).toBe(1.5);
    expect(bridge.getSnapshot().playbackRate).toBe(1.5);

    // skipActiveSegment skips INTRO
    expect(bridge.getSnapshot().activeSegment?.type).toBe('INTRO');
    await bridge.skipActiveSegment?.();
    expect(mockVideo.currentTime).toBe(25);

    // suspend stops cleanly
    await bridge.suspend?.();
    expect(bridge.getSnapshot().state).toBe('IDLE');

    await bridge.dispose();
  });

  it('falls back to jellyfin.getDirectStreamUrl when dto.Path is server-local, wires Hls recovery methods, and passes autoOpenLiveStream for Live TV', async () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const startLoadSpy = vi.fn();
    const recoverMediaErrorSpy = vi.fn();
    const swapAudioCodecSpy = vi.fn();
    const playbackInfoBodies: Array<Record<string, unknown>> = [];

    const MockHls = class {
      static isSupported(): boolean {
        return true;
      }
      static Events = {
        MANIFEST_PARSED: 'hlsManifestParsed',
        ERROR: 'hlsError',
      };
      loadSource = vi.fn();
      attachMedia = vi.fn();
      startLoad = startLoadSpy;
      recoverMediaError = recoverMediaErrorSpy;
      swapAudioCodec = swapAudioCodecSpy;
      destroy = vi.fn();
      on(event: string, cb: (...args: unknown[]) => void): void {
        handlers.set(event, cb);
      }
    };
    vi.stubGlobal('Hls', MockHls);

    const fetchFn: HttpFetchFn = async (url, init) => {
      if (url.includes('/PlaybackInfo')) {
        playbackInfoBodies.push(
          init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        );
        return jsonResponse({
          PlaySessionId: 'ps-live-2',
          MediaSources: [
            {
              Id: 'ms-live-2',
              Container: 'ts',
              Path: '/media/live/local-path-should-be-ignored.ts',
              LiveStreamId: 'ls-202',
              MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080 }],
            },
          ],
        });
      }
      return new Response(null, { status: 204 });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-live',
      userId: 'usr-1',
      deviceName: 'Test TV',
      deviceId: 'dev-1',
      fetchFn,
    });

    const bridge = createUiPlayerBridge({
      platformId: 'browser',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
    });

    const mockVideo = {
      src: '',
      srcObject: null,
      currentTime: 0,
      duration: Infinity,
      paused: false,
      ended: false,
      readyState: 4,
      volume: 1,
      muted: false,
      buffered: { length: 0, start: () => 0, end: () => 0 },
      load: vi.fn(),
      play: vi.fn(async () => undefined),
      pause: vi.fn(),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);

    await bridge.load({
      itemId: 'ch-202',
      itemKind: 'TvChannel',
      title: 'Live 202',
      sourceUrl: 'https://fallback.local/live.m3u8',
      isLiveTv: true,
    });

    expect(playbackInfoBodies[0]?.AutoOpenLiveStream).toBe(true);
    expect(bridge.getSnapshot().telemetry.isDirectPlay).toBe(true);

    // Trigger fatal networkError + 2 mediaErrors -> exercises startLoad, recoverMediaError, swapAudioCodec
    const errorCb = handlers.get('hlsError')!;
    errorCb('hlsError', { type: 'networkError', fatal: true, details: 'fragLoadError' });
    expect(startLoadSpy).toHaveBeenCalledWith(-1);

    errorCb('hlsError', { type: 'mediaError', fatal: true, details: 'bufferStalledError' });
    errorCb('hlsError', { type: 'mediaError', fatal: true, details: 'bufferAppendError' });
    expect(recoverMediaErrorSpy).toHaveBeenCalledTimes(2);
    expect(swapAudioCodecSpy).toHaveBeenCalledTimes(1);

    await bridge.dispose();
  });

  it('passes displayRect to AvPlayEngine on Tizen and sanitizes ASS tags in raw cues', async () => {
    let capturedListener: { onsubtitlechange?: (d: number, t: string) => void } = {};
    const setDisplayRectSpy = vi.fn();
    const setDisplayMethodSpy = vi.fn();
    const mockAvPlay = {
      open: vi.fn(),
      setStreamingProperty: vi.fn(),
      setDisplayRect: setDisplayRectSpy,
      setDisplayMethod: setDisplayMethodSpy,
      setListener: vi.fn((l) => {
        capturedListener = l;
      }),
      prepareAsync: vi.fn((ok: () => void) => ok()),
      play: vi.fn(),
      pause: vi.fn(),
      stop: vi.fn(),
      close: vi.fn(),
      seekTo: vi.fn((_ms: number, ok?: () => void) => ok?.()),
      getCurrentTime: vi.fn(() => 1000),
      getDuration: vi.fn(() => 600_000),
      getState: vi.fn(() => 'PLAYING'),
      getTotalTrackInfo: vi.fn(() => []),
      getCurrentStreamInfo: vi.fn(() => []),
      setSelectTrack: vi.fn(),
      setSilentSubtitle: vi.fn(),
    };
    vi.stubGlobal('webapis', { avplay: mockAvPlay });
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720 });

    const fetchFn: HttpFetchFn = async (url) => {
      if (url.includes('/PlaybackInfo')) {
        return jsonResponse({
          PlaySessionId: 'ps-tizen-1',
          MediaSources: [
            {
              Id: 'ms-tizen-1',
              Container: 'mp4',
              DirectStreamUrl: '/Videos/item-tizen/stream.mp4',
              MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Width: 1280, Height: 720 }],
            },
          ],
        });
      }
      return new Response(null, { status: 204 });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-tizen',
      userId: 'usr-1',
      deviceName: 'Samsung TV',
      deviceId: 'dev-tizen',
      fetchFn,
    });

    const bridge = createUiPlayerBridge({
      platformId: 'tizen',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
    });

    await bridge.load({
      itemId: 'item-tizen',
      itemKind: 'Movie',
      title: 'Tizen Movie',
      sourceUrl: 'https://fallback.local/tizen.mp4',
      isLiveTv: false,
    });

    expect(setDisplayRectSpy).toHaveBeenCalledWith(0, 0, 1280, 720);
    expect(setDisplayMethodSpy).toHaveBeenCalledWith('PLAYER_DISPLAY_MODE_LETTER_BOX');

    capturedListener.onsubtitlechange?.(2000, '{\\an8\\pos(640,80)}Hola\\NMundo');
    expect(bridge.getSnapshot().activeSubtitleCue).toMatchObject({
      text: 'Hola\nMundo',
    });

    // Vector drawing cues are suppressed
    capturedListener.onsubtitlechange?.(1000, '{\\p1}m 0 0 l 100 100{\\p0}');
    expect(bridge.getSnapshot().activeSubtitleCue).toBeNull();

    await bridge.dispose();
  });

  it('reports subtitleRenderMode as VTT_LITE instead of JASSUB and uses full H.264/AAC HLS transcode fallback on browser', async () => {
    const fetchFn: HttpFetchFn = async (url) => {
      if (url.includes('/PlaybackInfo')) {
        return jsonResponse({
          PlaySessionId: 'ps-br-1',
          MediaSources: [
            {
              Id: 'ms-hevc-mkv',
              Container: 'mkv',
              SupportsDirectPlay: false,
              DirectStreamUrl: '/Videos/mov-hevc/stream.mkv',
              MediaStreams: [
                { Type: 'Video', Index: 0, Codec: 'hevc', Width: 3840, Height: 2160, VideoRangeType: 'HDR10' },
                { Type: 'Audio', Index: 1, Codec: 'truehd', Language: 'eng' },
                { Type: 'Subtitle', Index: 2, Codec: 'ass', Language: 'spa', IsExternal: true, DeliveryUrl: '/Videos/mov-hevc/ms-hevc-mkv/Subtitles/2/0/Stream.ass' },
              ],
            },
          ],
        });
      }
      return new Response(null, { status: 204 });
    };

    const jellyfin = new JellyfinClient({
      baseUrl: 'https://tv.jellyx.test',
      accessToken: 'tok-br',
      userId: 'usr-1',
      deviceName: 'Chrome',
      deviceId: 'dev-br',
      fetchFn,
    });

    const bridge = createUiPlayerBridge({
      platformId: 'browser',
      capabilities: CAPS,
      jellyfin,
      bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
    });

    const mockVideo = {
      src: '',
      srcObject: null,
      currentTime: 0,
      duration: 600,
      paused: false,
      ended: false,
      readyState: 4,
      volume: 1,
      muted: false,
      buffered: { length: 1, start: () => 0, end: () => 30 },
      load: vi.fn(),
      play: vi.fn(async () => undefined),
      pause: vi.fn(),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);

    await bridge.load({
      itemId: 'mov-hevc',
      itemKind: 'Movie',
      title: 'HEVC MKV Movie',
      sourceUrl: 'https://fallback.local/hevc.mkv',
      isLiveTv: false,
    });

    // Browser must transcode HEVC/MKV to H.264/AAC HLS instead of VideoCodec=copy
    expect(mockVideo.src).toContain('/Videos/mov-hevc/master.m3u8?');
    expect(mockVideo.src).toContain('VideoCodec=h264');
    expect(mockVideo.src).toContain('AudioCodec=aac');
    expect(mockVideo.src).not.toContain('VideoCodec=copy');

    // Without JASSUB mounted, subtitleRenderMode reports VTT_LITE honestly
    expect(bridge.getSnapshot().telemetry.subtitleRenderMode).toBe('VTT_LITE');
    expect(bridge.getSnapshot().telemetry.reconnectCount).toBe(0);

    await bridge.dispose();
  });

  it('wires hls.js LEVEL_SWITCHED, runtime stats, codecAudio fallback, and 1s telemetry refresh interval', async () => {
    vi.useFakeTimers();
    try {
      const handlers = new Map<string, (...args: unknown[]) => void>();
      let capturedConfig: Record<string, unknown> | undefined;
      let totalFrames = 10;
      let droppedFrames = 0;

      const MockHls = class {
        static isSupported(): boolean {
          return true;
        }
        static Events = {
          MANIFEST_PARSED: 'hlsManifestParsed',
          LEVEL_SWITCHED: 'hlsLevelSwitched',
          ERROR: 'hlsError',
        };
        bandwidthEstimate = 12_000_000;
        latency = 6.4;
        currentLevel = 0;
        levels = [
          {
            bitrate: 5_000_000,
            width: 1920,
            height: 1080,
            videoCodec: 'avc1.640028',
            audioCodec: 'mp4a.40.2',
            frameRate: 30,
          },
        ];
        constructor(config?: Record<string, unknown>) {
          capturedConfig = config;
        }
        loadSource = vi.fn();
        attachMedia = vi.fn();
        destroy = vi.fn();
        on(event: string, cb: (...args: unknown[]) => void): void {
          handlers.set(event, cb);
        }
      };
      vi.stubGlobal('Hls', MockHls);

      const fetchFn: HttpFetchFn = async (url) => {
        if (url.includes('/PlaybackInfo')) {
          return jsonResponse({
            PlaySessionId: 'ps-stats-1',
            MediaSources: [
              {
                Id: 'ms-stats-1',
                DirectStreamUrl: 'https://tv.jellyx.test/live/stats.m3u8',
                LiveStreamId: 'ls-stats-1',
                MediaStreams: [
                  { Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080 },
                  { Type: 'Audio', Index: 1, Codec: 'aac', Language: 'spa', Channels: 2 },
                ],
              },
            ],
          });
        }
        return new Response(null, { status: 204 });
      };

      const jellyfin = new JellyfinClient({
        baseUrl: 'https://tv.jellyx.test',
        accessToken: 'tok-stats',
        userId: 'usr-1',
        deviceName: 'Test TV',
        deviceId: 'dev-1',
        fetchFn,
      });

      const bridge = createUiPlayerBridge({
        platformId: 'browser',
        capabilities: CAPS,
        jellyfin,
        bandwidthEstimator: new NetworkBandwidthEstimator({ fetchFn }),
      });

      const videoListeners = new Map<string, Set<() => void>>();
      const mockVideo = {
        src: '',
        srcObject: null,
        currentTime: 5,
        duration: Infinity,
        paused: false,
        ended: false,
        readyState: 4,
        volume: 1,
        muted: false,
        videoWidth: 1920,
        videoHeight: 1080,
        buffered: { length: 1, start: () => 0, end: () => 12 },
        load: vi.fn(),
        play: vi.fn(async () => {
          videoListeners.get('playing')?.forEach((fn) => fn());
        }),
        pause: vi.fn(),
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        addEventListener: (type: string, fn: () => void) => {
          if (!videoListeners.has(type)) videoListeners.set(type, new Set());
          videoListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
          videoListeners.get(type)?.delete(fn);
        },
        getVideoPlaybackQuality: () => ({
          totalVideoFrames: totalFrames,
          droppedVideoFrames: droppedFrames,
        }),
      };
      bridge.attachSurface?.(mockVideo as unknown as HTMLVideoElement);

      await bridge.load({
        itemId: 'ch-stats',
        itemKind: 'TvChannel',
        title: 'Stats Channel',
        sourceUrl: 'https://tv.jellyx.test/live/stats.m3u8',
        isLiveTv: true,
      });

      expect(capturedConfig).toMatchObject({
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        enableWorker: true,
      });

      handlers.get('hlsLevelSwitched')?.('hlsLevelSwitched', { level: 0 });
      const initialTel = bridge.getSnapshot().telemetry;
      expect(initialTel.codecAudio).toBe('aac');
      expect(initialTel.bandwidthEstimateBps).toBe(12_000_000);
      expect(initialTel.liveLatencySec).toBe(6.4);
      expect(initialTel.decodedFrames).toBe(10);

      // Advance 1s timer while PLAYING -> telemetry ticks without timeUpdate
      totalFrames = 40;
      droppedFrames = 2;
      await vi.advanceTimersByTimeAsync(1000);
      expect(bridge.getSnapshot().telemetry.decodedFrames).toBe(40);
      expect(bridge.getSnapshot().telemetry.droppedFrames).toBe(2);

      // Pause clears the refresh interval
      await bridge.pause();
      totalFrames = 99;
      await vi.advanceTimersByTimeAsync(2000);
      expect(bridge.getSnapshot().telemetry.decodedFrames).toBe(40);

      await bridge.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
