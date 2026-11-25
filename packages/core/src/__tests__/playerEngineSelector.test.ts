import { describe, expect, it } from 'vitest';
import playerEngineFixture from '../../../../spec/fixtures/player-engine-selector.json';
import {
  getPlayerEngineDirectLabel,
  hasAssOrSsaSubtitles,
  selectEngine,
  selectSubtitleRenderMode,
  selectWebPlayerEngine,
  type JellyxMediaStream,
} from '../index';

describe('PlayerEngineSelector (golden fixture + Smart TV Web)', () => {
  for (const testCase of playerEngineFixture.hasAssOrSsaSubtitlesCases) {
    it(`hasAssOrSsaSubtitles: ${testCase.name}`, () => {
      const streams = testCase.streams as unknown as JellyxMediaStream[];
      expect(hasAssOrSsaSubtitles(streams)).toBe(testCase.expected);
    });
  }

  for (const testCase of playerEngineFixture.selectEngineCases) {
    it(`selectEngine: ${testCase.name}`, () => {
      const decision = selectEngine(testCase.input);
      expect(decision).toBe(testCase.expectedDecision);
      expect(getPlayerEngineDirectLabel(decision)).toBe(
        testCase.expectedDirectLabel,
      );
    });
  }

  describe('selectWebPlayerEngine', () => {
    it('picks AVPLAY_TIZEN for Samsung Tizen', () => {
      expect(
        selectWebPlayerEngine({ platform: 'tizen', isLiveTv: false }),
      ).toBe('AVPLAY_TIZEN');
      expect(
        selectWebPlayerEngine({ platform: 'tizen', isLiveTv: true }),
      ).toBe('AVPLAY_TIZEN');
    });

    it('picks MSE_LIVE_TV for Live TV on webOS, VIDAA, Titan and Browser', () => {
      expect(
        selectWebPlayerEngine({ platform: 'webos', isLiveTv: true }),
      ).toBe('MSE_LIVE_TV');
      expect(
        selectWebPlayerEngine({ platform: 'vidaa', isLiveTv: true }),
      ).toBe('MSE_LIVE_TV');
      expect(
        selectWebPlayerEngine({ platform: 'browser', isLiveTv: true }),
      ).toBe('MSE_LIVE_TV');
    });

    it('picks NATIVE_VIDEO for VOD on non-Tizen platforms', () => {
      expect(
        selectWebPlayerEngine({ platform: 'webos', isLiveTv: false }),
      ).toBe('NATIVE_VIDEO');
      expect(
        selectWebPlayerEngine({ platform: 'browser', isLiveTv: false }),
      ).toBe('NATIVE_VIDEO');
    });

    it('honors explicit preferredBackend override', () => {
      expect(
        selectWebPlayerEngine({
          platform: 'tizen',
          isLiveTv: false,
          preferredBackend: 'NATIVE_VIDEO',
        }),
      ).toBe('NATIVE_VIDEO');
      expect(
        selectWebPlayerEngine({
          platform: 'browser',
          isLiveTv: false,
          preferredBackend: 'mse',
        }),
      ).toBe('MSE_LIVE_TV');
    });
  });

  describe('selectSubtitleRenderMode', () => {
    const assStreams: JellyxMediaStream[] = [
      { type: 'SUBTITLE', codec: 'ass', isExternal: false, path: null },
    ];
    const srtStreams: JellyxMediaStream[] = [
      { type: 'SUBTITLE', codec: 'subrip', isExternal: true, path: 'https://x/sub.srt' },
    ];

    it('returns NATIVE_TEXT when there are no ASS/SSA subtitles', () => {
      expect(
        selectSubtitleRenderMode({ streams: srtStreams, ramTier: 'HIGH' }),
      ).toBe('NATIVE_TEXT');
    });

    it('returns JASSUB for ASS/SSA on MEDIUM and HIGH RAM tiers', () => {
      expect(
        selectSubtitleRenderMode({ streams: assStreams, ramTier: 'MEDIUM' }),
      ).toBe('JASSUB');
      expect(
        selectSubtitleRenderMode({ streams: assStreams, ramTier: 'HIGH' }),
      ).toBe('JASSUB');
    });

    it('downgrades ASS/SSA to VTT_LITE on LOW RAM or when forceVttLite is enabled', () => {
      expect(
        selectSubtitleRenderMode({ streams: assStreams, ramTier: 'LOW' }),
      ).toBe('VTT_LITE');
      expect(
        selectSubtitleRenderMode({
          streams: assStreams,
          ramTier: 'HIGH',
          forceVttLite: true,
        }),
      ).toBe('VTT_LITE');
    });
  });
});
