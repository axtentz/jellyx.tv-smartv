import { describe, expect, it, vi } from 'vitest';
import { getPerformanceBudget, type JellyxSource } from '@jellyx/core';
import {
  MseLiveEngine,
  type MseDriver,
  type MseDriverInitOptions,
} from '../engines/mseLiveEngine';
import type { VideoElementLike } from '../engines/nativeVideoEngine';
import type { PlayerEngineEvent } from '../types';

function createBareVideoElement(): VideoElementLike {
  const listeners = new Map<string, Set<(e?: unknown) => void>>();
  return {
    src: '',
    srcObject: null,
    currentTime: 10,
    duration: Infinity,
    paused: false,
    ended: false,
    readyState: 4,
    buffered: { length: 1, start: () => 0, end: () => 16 },
    load: vi.fn(),
    play: vi.fn(async () => undefined),
    pause: vi.fn(),
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: (type, fn) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn);
    },
    getVideoPlaybackQuality: () => ({ droppedVideoFrames: 2 }),
  };
}

const LIVE_SOURCE: JellyxSource = {
  id: 'ch-1',
  name: 'ESPN Live',
  type: 'REMOTE',
  path: 'https://threadfin.local/live/101.m3u8',
  size: 0,
  liveStreamId: 'ls-101',
  mediaStreams: [{ type: 'VIDEO', codec: 'h264', width: 1280, height: 720 }],
};

describe('MseLiveEngine', () => {
  it('passes PerformanceBudget MSE limits to lazy driverFactory and handles discontinuities', async () => {
    const video = createBareVideoElement();
    let capturedInit: MseDriverInitOptions | null = null;
    const driver: MseDriver = {
      load: vi.fn(),
      startLoad: vi.fn(),
      recoverMediaError: vi.fn(),
      swapAudioCodec: vi.fn(),
      destroy: vi.fn(),
    };

    const lowBudget = getPerformanceBudget('LOW');
    const engine = new MseLiveEngine({
      videoElement: video,
      ramTier: 'LOW',
      driverFactory: (opts) => {
        capturedInit = opts;
        return driver;
      },
    });

    await engine.load({
      url: LIVE_SOURCE.path,
      source: LIVE_SOURCE,
      startPositionMs: 0,
      isLiveTv: true,
    });

    expect(capturedInit).not.toBeNull();
    expect(capturedInit!.maxBufferMb).toBe(lowBudget.mseMaxBufferMb);
    expect(capturedInit!.maxBufferSec).toBe(lowBudget.mseMaxBufferSec);
    expect(capturedInit!.isLiveTv).toBe(true);

    capturedInit!.callbacks.onManifestLoaded?.();
    capturedInit!.callbacks.onDiscontinuity?.({ seq: 42 });
    capturedInit!.callbacks.onDiscontinuity?.({ seq: 43 });
    expect(engine.getDiscontinuityCount()).toBe(2);

    const telemetry = engine.getTelemetry();
    expect(telemetry.isLiveTv).toBe(true);
    expect(telemetry.bufferAheadSec).toBe(6);
    expect(telemetry.droppedFrames).toBe(2);

    await engine.destroy();
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    expect(video.pause).toHaveBeenCalled();
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.load).toHaveBeenCalled();
  });

  it('auto-recovers bounded network & media errors before emitting fatal error', async () => {
    const video = createBareVideoElement();
    let capturedInit: MseDriverInitOptions | null = null;
    const driver: MseDriver = {
      load: vi.fn(),
      startLoad: vi.fn(),
      recoverMediaError: vi.fn(),
      swapAudioCodec: vi.fn(),
      destroy: vi.fn(),
    };

    const engine = new MseLiveEngine({
      videoElement: video,
      driverFactory: (opts) => {
        capturedInit = opts;
        return driver;
      },
      maxNetworkRetries: 1,
      maxMediaRetries: 2,
    });

    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: LIVE_SOURCE.path,
      source: LIVE_SOURCE,
      startPositionMs: 0,
      isLiveTv: true,
    });

    // 1st fatal network error -> auto startLoad()
    capturedInit!.callbacks.onError({
      type: 'network',
      fatal: true,
      details: 'fragLoadError',
      httpStatus: 503,
    });
    expect(driver.startLoad).toHaveBeenCalledWith(-1);
    expect(events.some((e) => e.type === 'error')).toBe(false);

    // 1st & 2nd fatal media errors -> recoverMediaError + swapAudioCodec on 2nd
    capturedInit!.callbacks.onError({
      type: 'media',
      fatal: true,
      details: 'bufferStalledError',
    });
    capturedInit!.callbacks.onError({
      type: 'media',
      fatal: true,
      details: 'bufferAppendError',
    });
    expect(driver.recoverMediaError).toHaveBeenCalledTimes(2);
    expect(driver.swapAudioCodec).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'error')).toBe(false);

    // 3rd fatal media error -> exceeds maxMediaRetries, emits fatal error
    capturedInit!.callbacks.onError({
      type: 'media',
      fatal: true,
      details: 'fatalMediaDecode',
    });
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });

  it('does not retry HTTP 403/401 network errors and emits non-recoverable error with httpStatus', async () => {
    const video = createBareVideoElement();
    let capturedInit: MseDriverInitOptions | null = null;
    const driver: MseDriver = {
      load: vi.fn(),
      startLoad: vi.fn(),
      destroy: vi.fn(),
    };

    const engine = new MseLiveEngine({
      videoElement: video,
      driverFactory: (opts) => {
        capturedInit = opts;
        return driver;
      },
      maxNetworkRetries: 2,
    });

    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: LIVE_SOURCE.path,
      source: LIVE_SOURCE,
      startPositionMs: 0,
      isLiveTv: true,
    });

    capturedInit!.callbacks.onError({
      type: 'network',
      fatal: true,
      details: 'manifestLoadError',
      httpStatus: 403,
    });

    expect(driver.startLoad).not.toHaveBeenCalled();
    const errEvt = events.find((e) => e.type === 'error');
    expect(errEvt).toMatchObject({
      type: 'error',
      error: {
        httpStatus: 403,
        recoverable: false,
      },
    });
  });
});
