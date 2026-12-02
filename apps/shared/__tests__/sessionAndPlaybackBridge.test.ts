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
});
