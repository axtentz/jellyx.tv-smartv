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

  it('populates tracks from source mediaStreams (+ external subtitles) and merges live runtime stats into telemetry', async () => {
    const video = createBareVideoElement();
    Object.assign(video, {
      videoWidth: 1920,
      videoHeight: 1080,
      getVideoPlaybackQuality: () => ({ droppedVideoFrames: 3, totalVideoFrames: 240 }),
    });

    let capturedInit: MseDriverInitOptions | null = null;
    const driver: MseDriver = {
      load: vi.fn(),
      destroy: vi.fn(),
      getRuntimeStats: () => ({
        bandwidthEstimateBps: 8_500_000,
        liveLatencySec: 4.2,
        currentLevelBitrateBps: 6_000_000,
        videoCodec: 'avc1.640028',
        audioCodec: 'mp4a.40.2',
        width: 1920,
        height: 1080,
        fps: 29.97,
      }),
    };

    const sourceWithTracks: JellyxSource = {
      id: 'ch-tracks',
      name: 'HBO Live',
      type: 'REMOTE',
      container: 'ts',
      path: 'https://threadfin.local/live/hbo.m3u8',
      size: 0,
      liveStreamId: 'ls-hbo',
      mediaStreams: [
        { type: 'VIDEO', codec: 'h264', width: 1280, height: 720, index: 0 },
        { type: 'AUDIO', codec: 'aac', language: 'spa', title: 'Español', channels: 2, index: 1 },
        { type: 'SUBTITLE', codec: 'vtt', language: 'eng', title: 'English', index: 2 },
      ],
    };

    const engine = new MseLiveEngine({
      videoElement: video,
      driverFactory: (opts) => {
        capturedInit = opts;
        return driver;
      },
    });

    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: sourceWithTracks.path,
      source: sourceWithTracks,
      startPositionMs: 0,
      isLiveTv: true,
      externalSubtitles: [
        {
          id: 'subtitle:ext:99',
          index: 99,
          type: 'subtitle',
          language: 'spa',
          title: 'Español Ext',
          codec: 'srt',
          isExternal: true,
          url: 'https://example.com/sub.srt',
          isDefault: false,
          isForced: false,
        },
      ],
    });

    capturedInit!.callbacks.onManifestLoaded?.();

    const tracks = engine.getTracks();
    expect(tracks.some((t) => t.type === 'audio' && t.codec === 'aac')).toBe(true);
    expect(tracks.some((t) => t.id === 'subtitle:ext:99')).toBe(true);
    expect(events.some((e) => e.type === 'tracksChange')).toBe(true);

    const tel = engine.getTelemetry();
    expect(tel.resolution).toBe('1920x1080');
    expect(tel.decodedFrames).toBe(240);
    expect(tel.droppedFrames).toBe(3);
    expect(tel.bandwidthEstimateBps).toBe(8_500_000);
    expect(tel.liveLatencySec).toBe(4.2);
    expect(tel.videoBitrateBps).toBe(6_000_000);
    expect(tel.codec).toBe('avc1.640028');
    expect(tel.audioCodec).toBe('mp4a.40.2');
    expect(tel.audioChannels).toBe(2);
    expect(tel.fps).toBe(29.97);
    expect(tel.container).toBe('ts');

    await engine.destroy();
  });

  it('jumps past buffered.start(0) = 0.09 and calls play() once canplay fires after wantPlay = true', async () => {
    const listeners = new Map<string, Set<(e?: unknown) => void>>();
    const emit = (type: string) => {
      listeners.get(type)?.forEach((fn) => fn());
    };
    const playSpy = vi.fn(async () => {
      if (state.buffered.length > 0 && state.currentTime >= state.buffered.start(0)) {
        state.paused = false;
      }
    });
    const state = {
      src: '',
      srcObject: null as unknown,
      currentTime: 0,
      duration: Infinity,
      paused: true,
      ended: false,
      readyState: 0,
      buffered: { length: 0, start: (_i: number) => 0, end: (_i: number) => 0 },
      load: vi.fn(),
      play: playSpy,
      pause: vi.fn(() => {
        state.paused = true;
      }),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      addEventListener: (type: string, fn: (e?: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (e?: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };

    const engine = new MseLiveEngine({
      videoElement: state,
      driverFactory: () => ({
        load: vi.fn(),
        destroy: vi.fn(),
      }),
    });

    await engine.load({
      url: LIVE_SOURCE.path,
      source: LIVE_SOURCE,
      startPositionMs: 0,
      isLiveTv: true,
    });

    // User initiates playback before any media is buffered
    await engine.play();
    expect(state.paused).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // First segment arrives with non-zero start PTS = 0.09s
    state.readyState = 3;
    state.buffered = { length: 1, start: () => 0.09, end: () => 4.09 };
    emit('canplay');
    await Promise.resolve();

    expect(state.currentTime).toBeCloseTo(0.14, 2);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(state.paused).toBe(false);

    await engine.destroy();
  });
});
