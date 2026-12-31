import { describe, expect, it, vi } from 'vitest';
import type { JellyxSource } from '@jellyx/core';
import {
  NativeVideoEngine,
  type NativeTextTrackLike,
  type VideoElementLike,
} from '../engines/nativeVideoEngine';
import type { PlayerEngineEvent } from '../types';

function createMockVideoElement() {
  const listeners = new Map<string, Set<(e?: unknown) => void>>();
  const textCueListeners = new Set<() => void>();

  const audioTrack0 = { id: 'a0', language: 'eng', label: 'English', enabled: true };
  const audioTrack1 = { id: 'a1', language: 'spa', label: 'Español', enabled: false };

  const textTrack0: NativeTextTrackLike = {
    id: 't0',
    language: 'spa',
    label: 'Español',
    kind: 'subtitles',
    mode: 'disabled',
    activeCues: {
      length: 1,
      0: { startTime: 10, endTime: 12.5, text: 'Hola Starfish' },
    },
    addEventListener: (_type, fn) => textCueListeners.add(fn),
    removeEventListener: (_type, fn) => textCueListeners.delete(fn),
  };

  const calls: string[] = [];

  const video: VideoElementLike = {
    src: '',
    srcObject: null,
    currentTime: 0,
    duration: 1800,
    paused: true,
    ended: false,
    readyState: 4,
    videoWidth: 1920,
    videoHeight: 1080,
    error: null,
    buffered: {
      length: 1,
      start: () => 0,
      end: () => 25.5,
    },
    audioTracks: {
      length: 2,
      0: audioTrack0,
      1: audioTrack1,
    },
    textTracks: {
      length: 1,
      0: textTrack0,
    },
    load: vi.fn(() => calls.push('load')),
    play: vi.fn(async () => {
      (video as { paused: boolean }).paused = false;
      calls.push('play');
    }),
    pause: vi.fn(() => {
      (video as { paused: boolean }).paused = true;
      calls.push('pause');
    }),
    setAttribute: vi.fn(),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') {
        video.src = '';
      }
      calls.push(`removeAttribute:${attr}`);
    }),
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
    getVideoPlaybackQuality: () => ({
      droppedVideoFrames: 7,
      totalVideoFrames: 1000,
    }),
  };

  return {
    video,
    audioTrack0,
    audioTrack1,
    textTrack0,
    calls,
    emit: (type: string) => {
      listeners.get(type)?.forEach((fn) => fn());
    },
    emitCueChange: () => {
      textCueListeners.forEach((fn) => fn());
    },
  };
}

const VOD_SOURCE: JellyxSource = {
  id: 'vod-1',
  name: '1080p SDR',
  type: 'REMOTE',
  path: 'https://jf.local/Videos/1/stream.mp4',
  size: 1_500_000_000,
  mediaStreams: [
    { type: 'VIDEO', codec: 'h264', width: 1920, height: 1080, videoRangeType: 'SDR' },
  ],
};

describe('NativeVideoEngine', () => {
  it('loads source, seeks on loadedmetadata, computes buffered ahead and droppedFrames', async () => {
    const mock = createMockVideoElement();
    const engine = new NativeVideoEngine({ videoElement: mock.video });
    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: VOD_SOURCE.path,
      source: VOD_SOURCE,
      startPositionMs: 15_000,
      isLiveTv: false,
    });

    expect(mock.video.src).toBe(VOD_SOURCE.path);
    mock.emit('loadedmetadata');
    expect(mock.video.currentTime).toBe(15);
    expect(engine.getCurrentTimeMs()).toBe(15_000);
    expect(engine.getBufferedAheadMs()).toBe(10_500);

    await engine.play();
    mock.emit('playing');

    const telemetry = engine.getTelemetry();
    expect(telemetry.droppedFrames).toBe(7);
    expect(telemetry.resolution).toBe('1920x1080');
    expect(telemetry.bufferAheadSec).toBe(10.5);
    expect(events.some((e) => e.type === 'stateChange' && e.state === 'PLAYING')).toBe(true);
  });

  it('switches audioTracks/textTracks and emits subtitleCue on cuechange', async () => {
    const mock = createMockVideoElement();
    const engine = new NativeVideoEngine({ videoElement: mock.video });
    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: VOD_SOURCE.path,
      source: VOD_SOURCE,
      startPositionMs: 0,
      isLiveTv: false,
    });

    engine.selectAudioTrack('audio:a1');
    expect(mock.audioTrack0.enabled).toBe(false);
    expect(mock.audioTrack1.enabled).toBe(true);

    engine.selectSubtitleTrack('subtitle:t0');
    expect(mock.textTrack0.mode).toBe('hidden');
    mock.emitCueChange();

    expect(events).toContainEqual({
      type: 'subtitleCue',
      text: 'Hola Starfish',
      startMs: 10_000,
      endMs: 12_500,
    });

    engine.selectSubtitleTrack(null);
    expect(mock.textTrack0.mode).toBe('disabled');
  });

  it('performs clean HTML5 teardown (pause + removeAttribute(src) + load) on destroy()', async () => {
    const mock = createMockVideoElement();
    const engine = new NativeVideoEngine({ videoElement: mock.video });

    await engine.load({
      url: VOD_SOURCE.path,
      source: VOD_SOURCE,
      startPositionMs: 0,
      isLiveTv: false,
    });
    mock.calls.length = 0;

    engine.destroy();

    expect(mock.calls).toEqual(['pause', 'removeAttribute:src', 'load']);
    expect(mock.video.src).toBe('');
  });

  it('retries initial currentTime seek on canplay if currentTime remained 0 after loadedmetadata', async () => {
    const mock = createMockVideoElement();
    let rawCurrentTime = 0;
    let blockSeekOnMetadata = true;
    Object.defineProperty(mock.video, 'currentTime', {
      get: () => rawCurrentTime,
      set: (val: number) => {
        if (!blockSeekOnMetadata) {
          rawCurrentTime = val;
        }
      },
      configurable: true,
    });

    const engine = new NativeVideoEngine({ videoElement: mock.video });
    await engine.load({
      url: VOD_SOURCE.path,
      source: VOD_SOURCE,
      startPositionMs: 42_000,
      isLiveTv: false,
    });

    // Seek during loadedmetadata fails to stick (stays 0)
    mock.emit('loadedmetadata');
    expect(mock.video.currentTime).toBe(0);

    // Once canplay fires, seeking succeeds -> engine retries initial seek to 42s
    blockSeekOnMetadata = false;
    mock.emit('canplay');
    expect(mock.video.currentTime).toBe(42);
    expect(engine.getCurrentTimeMs()).toBe(42_000);
  });
});
