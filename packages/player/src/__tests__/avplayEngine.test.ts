import { describe, expect, it, vi } from 'vitest';
import type { JellyxSource } from '@jellyx/core';
import {
  AvPlayEngine,
  type AvPlayListener,
  type AvPlayNativeApi,
} from '../engines/avplayEngine';
import type { PlayerEngineEvent } from '../types';

function createMockAvPlay() {
  let capturedListener: AvPlayListener = {};
  let currentTimeMs = 0;
  let state = 'NONE';

  const api: AvPlayNativeApi = {
    open: vi.fn(() => {
      state = 'IDLE';
    }),
    setStreamingProperty: vi.fn(),
    setDisplayRect: vi.fn(),
    setDisplayMethod: vi.fn(),
    setListener: vi.fn((listener) => {
      capturedListener = listener;
    }),
    prepareAsync: vi.fn((onSuccess) => {
      state = 'READY';
      onSuccess();
    }),
    play: vi.fn(() => {
      state = 'PLAYING';
    }),
    pause: vi.fn(() => {
      state = 'PAUSED';
    }),
    stop: vi.fn(() => {
      state = 'IDLE';
    }),
    close: vi.fn(() => {
      state = 'NONE';
    }),
    seekTo: vi.fn((ms, onSuccess) => {
      currentTimeMs = ms;
      onSuccess?.();
    }),
    getCurrentTime: vi.fn(() => currentTimeMs),
    getDuration: vi.fn(() => 3600_000),
    getState: vi.fn(() => state),
    getTotalTrackInfo: vi.fn(() => [
      {
        type: 'VIDEO',
        index: 0,
        extra_info: JSON.stringify({ codec: 'hevc', Width: 3840, Height: 2160 }),
      },
      {
        type: 'AUDIO',
        index: 1,
        extra_info: JSON.stringify({ language: 'spa', title: 'Español', codec: 'eac3' }),
      },
      {
        type: 'TEXT',
        index: 2,
        extra_info: JSON.stringify({ language: 'eng', title: 'English' }),
      },
    ]),
    getCurrentStreamInfo: vi.fn(() => [
      {
        type: 'VIDEO',
        extra_info: JSON.stringify({ Width: 3840, Height: 2160, codec: 'hevc', Bit_rate: 18000000 }),
      },
      {
        type: 'AUDIO',
        extra_info: JSON.stringify({ Bit_rate: 640000 }),
      },
    ]),
    setSelectTrack: vi.fn(),
    setSilentSubtitle: vi.fn(),
  };

  return {
    api,
    getListener: () => capturedListener,
    setNativeTimeMs: (ms: number) => {
      currentTimeMs = ms;
    },
  };
}

const SAMPLE_SOURCE: JellyxSource = {
  id: 'src-1',
  name: '4K HDR',
  type: 'REMOTE',
  path: 'https://jf.local/Videos/1/master.m3u8',
  size: 4_000_000_000,
  bitrate: 20_000_000,
  mediaStreams: [
    { type: 'VIDEO', codec: 'hevc', width: 3840, height: 2160, videoRangeType: 'HDR10' },
  ],
};

describe('AvPlayEngine', () => {
  it('opens stream, configures USER_AGENT and ADAPTIVE_INFO, prepares, and maps tracks/stream info', async () => {
    const mock = createMockAvPlay();
    const engine = new AvPlayEngine({
      avplay: mock.api,
      userAgent: 'Jellyx-Tizen/0.1.7',
      adaptiveInfo: 'STARTBITRATE=HIGHEST',
      displayRect: { x: 0, y: 0, width: 1920, height: 1080 },
    });

    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: SAMPLE_SOURCE.path,
      source: SAMPLE_SOURCE,
      startPositionMs: 12_000,
      isLiveTv: false,
    });

    expect(mock.api.open).toHaveBeenCalledWith(SAMPLE_SOURCE.path);
    expect(mock.api.setStreamingProperty).toHaveBeenCalledWith('USER_AGENT', 'Jellyx-Tizen/0.1.7');
    expect(mock.api.setStreamingProperty).toHaveBeenCalledWith('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST');
    expect(mock.api.setDisplayRect).toHaveBeenCalledWith(0, 0, 1920, 1080);
    expect(mock.api.setDisplayMethod).toHaveBeenCalledWith('PLAYER_DISPLAY_MODE_LETTER_BOX');
    expect(mock.api.seekTo).not.toHaveBeenCalled();

    engine.play();
    expect(mock.api.seekTo).toHaveBeenCalledWith(
      12_000,
      expect.any(Function),
      expect.any(Function),
    );

    const tracks = engine.getTracks();
    expect(tracks).toHaveLength(3);
    expect(tracks[1]).toMatchObject({ id: 'audio:1', type: 'audio', language: 'spa', title: 'Español' });
    expect(tracks[2]).toMatchObject({ id: 'subtitle:2', type: 'subtitle', language: 'eng' });

    const telemetry = engine.getTelemetry();
    expect(telemetry.resolution).toBe('3840x2160');
    expect(telemetry.videoBitrateBps).toBe(18_000_000);
    expect(telemetry.audioBitrateBps).toBe(640_000);
    expect(telemetry.isHdr).toBe(true);

    expect(events.some((e) => e.type === 'stateChange' && e.state === 'READY')).toBe(true);
  });

  it('forwards buffering, playtime, subtitle, completion, and error listeners', async () => {
    const mock = createMockAvPlay();
    const engine = new AvPlayEngine({ avplay: mock.api });
    const events: PlayerEngineEvent[] = [];
    engine.onEvent((e) => events.push(e));

    await engine.load({
      url: 'https://jf.local/movie.mp4',
      source: SAMPLE_SOURCE,
      startPositionMs: 0,
      isLiveTv: false,
    });
    engine.play();

    const listener = mock.getListener();
    listener.onbufferingstart?.();
    expect(engine.getBufferedAheadMs()).toBe(0);

    listener.onbufferingprogress?.(60);
    expect(engine.getBufferedAheadMs()).toBe(1200);

    listener.onbufferingcomplete?.();
    expect(engine.getBufferedAheadMs()).toBe(10_000);

    mock.setNativeTimeMs(45_000);
    expect(engine.getCurrentTimeMs()).toBe(45_000);

    listener.oncurrentplaytime?.(46_500);
    listener.onsubtitlechange?.(2000, 'Hola mundo');
    listener.onstreamcompleted?.();

    expect(events).toContainEqual({
      type: 'subtitleCue',
      text: 'Hola mundo',
      startMs: 46_500,
      endMs: 48_500,
    });
    expect(events).toContainEqual({ type: 'ended' });

    listener.onerror?.('PLAYER_ERROR_CONNECTION_FAILED');
    expect(events).toContainEqual({
      type: 'error',
      error: expect.objectContaining({
        code: 'AVPLAY_PLAYER_ERROR_CONNECTION_FAILED',
        category: 'network',
        recoverable: true,
      }),
    });
  });

  it('selects audio/subtitle tracks, silences subtitles on null, and closes on destroy', async () => {
    const mock = createMockAvPlay();
    const engine = new AvPlayEngine({ avplay: mock.api });
    await engine.load({
      url: 'https://jf.local/movie.mp4',
      source: SAMPLE_SOURCE,
      startPositionMs: 0,
      isLiveTv: false,
    });

    // Calling selectAudioTrack in READY state defers setSelectTrack until PLAYING/PAUSED
    engine.selectAudioTrack('audio:1');
    expect(mock.api.setSelectTrack).not.toHaveBeenCalledWith('AUDIO', 1);

    engine.play();
    expect(mock.api.setSelectTrack).toHaveBeenCalledWith('AUDIO', 1);

    engine.selectSubtitleTrack('subtitle:2');
    expect(mock.api.setSilentSubtitle).toHaveBeenCalledWith(false);
    expect(mock.api.setSelectTrack).toHaveBeenCalledWith('TEXT', 2);

    engine.selectSubtitleTrack(null);
    expect(mock.api.setSilentSubtitle).toHaveBeenCalledWith(true);

    engine.destroy();
    expect(mock.api.stop).toHaveBeenCalled();
    expect(mock.api.close).toHaveBeenCalled();
  });

  it('falls back to mapJellyxStreamsToTracks(request.source) when getTotalTrackInfo() returns empty', async () => {
    const mock = createMockAvPlay();
    mock.api.getTotalTrackInfo = vi.fn(() => []);
    const engine = new AvPlayEngine({ avplay: mock.api });

    const sourceWithTracks: JellyxSource = {
      id: 'src-fallback',
      name: 'Fallback Tracks',
      type: 'REMOTE',
      path: 'https://jf.local/Videos/2/stream.mkv',
      size: 2_000_000_000,
      mediaStreams: [
        { type: 'VIDEO', index: 0, codec: 'h264', width: 1920, height: 1080 },
        { type: 'AUDIO', index: 1, codec: 'aac', language: 'jpn', title: 'Japanese' },
        { type: 'SUBTITLE', index: 2, codec: 'ass', language: 'spa', title: 'Español', isExternal: true, path: 'https://jf.local/sub.ass' },
      ],
    };

    await engine.load({
      url: sourceWithTracks.path,
      source: sourceWithTracks,
      startPositionMs: 0,
      isLiveTv: false,
    });

    const tracks = engine.getTracks();
    expect(tracks).toHaveLength(3);
    expect(tracks[1]).toMatchObject({ id: 'audio:1', type: 'audio', language: 'jpn', title: 'Japanese' });
    expect(tracks[2]).toMatchObject({ id: 'subtitle:2', type: 'subtitle', language: 'spa', isExternal: true });
  });
});
