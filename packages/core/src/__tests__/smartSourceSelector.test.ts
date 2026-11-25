import { describe, expect, it, vi } from 'vitest';
import smartSourceFixture from '../../../../spec/fixtures/smart-source-selector.json';
import {
  needsAudioTranscode,
  needsDolbyVisionContainerRemux,
  resolveSourceSelection,
  selectSource,
  selectSourceAsync,
  type DeviceCapabilities,
  type JellyxSource,
} from '../index';

describe('SmartSourceSelector (golden fixture + Smart TV helpers)', () => {
  for (const testCase of smartSourceFixture.cases) {
    it(testCase.name, async () => {
      const sources = testCase.sources as unknown as JellyxSource[];
      const capabilities = testCase.capabilities as DeviceCapabilities | null;

      const selected = selectSource({
        sources,
        capabilities,
        estimatedBandwidthBps: testCase.estimatedBandwidthBps,
        manualSourceIndex: testCase.manualSourceIndex,
      });
      expect(selected.id).toBe(testCase.expected.selectedSourceId);

      const syncMeta = resolveSourceSelection({
        sources,
        capabilities,
        estimatedBandwidthBps: testCase.estimatedBandwidthBps,
        manualSourceIndex: testCase.manualSourceIndex,
      });
      expect(syncMeta.source.id).toBe(testCase.expected.selectedSourceId);
      expect(syncMeta.probeInvoked).toBe(testCase.expected.probeInvoked);

      const probeSpy = vi.fn(async () => testCase.estimatedBandwidthBps ?? 25_000_000);
      const asyncResult = await selectSourceAsync({
        sources,
        capabilities,
        estimateBandwidthBps: probeSpy,
        manualSourceIndex: testCase.manualSourceIndex,
      });
      expect(asyncResult.source.id).toBe(testCase.expected.selectedSourceId);
      expect(asyncResult.probeInvoked).toBe(testCase.expected.probeInvoked);
      if (testCase.expected.probeInvoked) {
        expect(probeSpy).toHaveBeenCalledTimes(1);
      } else {
        expect(probeSpy).not.toHaveBeenCalled();
      }
    });
  }

  it('throws when sources list is empty', () => {
    expect(() => selectSource({ sources: [] })).toThrow(
      'Media sources list must not be empty',
    );
  });

  describe('needsAudioTranscode', () => {
    const baseCaps: DeviceCapabilities = {
      supportsDolbyVision: true,
      supportsHdr10Plus: false,
      supportsHdr10: true,
      supports4kHevcHw: true,
      isLowRamDevice: false,
      totalRamMb: 4096,
      supportsTrueHd: false,
      supportsDts: false,
      supportsAtmos: false,
    };

    const makeAudioSource = (
      codecs: Array<{ codec: string; profile?: string }>,
    ): JellyxSource => ({
      id: 'src-audio',
      name: 'src-audio',
      type: 'REMOTE',
      path: 'https://jellyx.test/video.mkv',
      size: 1000,
      mediaStreams: [
        { type: 'VIDEO', codec: 'hevc', width: 3840, height: 2160 },
        ...codecs.map((c) => ({
          type: 'AUDIO' as const,
          codec: c.codec,
          profile: c.profile ?? null,
        })),
      ],
    });

    it('flags TrueHD and DTS when device lacks support', () => {
      expect(needsAudioTranscode(makeAudioSource([{ codec: 'truehd' }]), baseCaps)).toBe(
        true,
      );
      expect(needsAudioTranscode(makeAudioSource([{ codec: 'dts' }]), baseCaps)).toBe(
        true,
      );
      expect(needsAudioTranscode(makeAudioSource([{ codec: 'dts-hd' }]), baseCaps)).toBe(
        true,
      );
    });

    it('returns false when at least one compatible fallback audio track exists', () => {
      expect(
        needsAudioTranscode(
          makeAudioSource([{ codec: 'truehd' }, { codec: 'ac3' }]),
          baseCaps,
        ),
      ).toBe(false);
    });

    it('returns false when TrueHD and DTS are supported', () => {
      const fullCaps: DeviceCapabilities = {
        ...baseCaps,
        supportsTrueHd: true,
        supportsDts: true,
        supportsAtmos: true,
      };
      expect(needsAudioTranscode(makeAudioSource([{ codec: 'truehd' }]), fullCaps)).toBe(
        false,
      );
      expect(needsAudioTranscode(makeAudioSource([{ codec: 'dts' }]), fullCaps)).toBe(
        false,
      );
    });

    it('flags Atmos profile when supportsAtmos is explicitly false', () => {
      expect(
        needsAudioTranscode(
          makeAudioSource([{ codec: 'eac3', profile: 'Dolby Digital Plus + Dolby Atmos' }]),
          baseCaps,
        ),
      ).toBe(true);
    });
  });

  describe('needsDolbyVisionContainerRemux', () => {
    const dvMkvSource: JellyxSource = {
      id: 'dv-mkv',
      name: 'DV MKV',
      type: 'REMOTE',
      path: 'https://jellyx.test/movie.mkv?api_key=123',
      size: 50_000_000,
      container: 'mkv',
      mediaStreams: [
        {
          type: 'VIDEO',
          codec: 'hevc',
          width: 3840,
          height: 2160,
          videoRangeType: 'DOVI_WITH_HDR10',
        },
      ],
    };

    const dvMp4Source: JellyxSource = {
      ...dvMkvSource,
      id: 'dv-mp4',
      path: 'https://jellyx.test/movie.mp4',
      container: 'mp4',
    };

    it('returns true for webOS when source is Dolby Vision in MKV', () => {
      expect(needsDolbyVisionContainerRemux(dvMkvSource, 'webos')).toBe(true);
    });

    it('detects MKV from path extension even if container metadata is omitted', () => {
      const noContainerField: JellyxSource = {
        ...dvMkvSource,
        container: null,
      };
      expect(needsDolbyVisionContainerRemux(noContainerField, 'webos')).toBe(true);
    });

    it('returns false for MP4 Dolby Vision on webOS or MKV on other platforms', () => {
      expect(needsDolbyVisionContainerRemux(dvMp4Source, 'webos')).toBe(false);
      expect(needsDolbyVisionContainerRemux(dvMkvSource, 'tizen')).toBe(false);
      expect(needsDolbyVisionContainerRemux(dvMkvSource, 'browser')).toBe(false);
    });
  });
});
