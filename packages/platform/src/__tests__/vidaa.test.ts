import { describe, expect, it } from 'vitest';
import { createVidaaAdapter } from '../adapters/vidaa';

describe('vidaa / titan adapter', () => {
  it('probes HDR, 4K HEVC MediaCapabilities, and deviceMemory on Hisense VIDAA', async () => {
    const adapter = createVidaaAdapter({
      globalObj: {
        navigator: {
          userAgent: 'Mozilla/5.0 Hisense VIDAA/6.0',
          deviceMemory: 2,
          mediaCapabilities: {
            decodingInfo: async (config: { video?: { contentType?: string } }) => {
              const codec = config.video?.contentType ?? '';
              if (codec.indexOf('hvc1') >= 0) {
                return { supported: true, smooth: true, powerEfficient: true };
              }
              return { supported: false, smooth: false, powerEfficient: false };
            },
          },
        },
        matchMedia: (query: string) => ({
          matches: query === '(dynamic-range: high)',
        }),
        location: {
          search: '?kind=movie&itemId=vidaa-77',
        },
      },
    });

    expect(adapter.id).toBe('vidaa');
    const caps = await adapter.getCapabilities();
    expect(caps.supportsHdr10).toBe(true);
    expect(caps.supports4kHevcHw).toBe(true);
    expect(caps.supportsDolbyVision).toBe(false);
    expect(caps.totalRamMb).toBe(2048);
    expect(caps.isLowRamDevice).toBe(false);

    expect(await adapter.getLaunchDeepLink()).toEqual(
      expect.objectContaining({ kind: 'movie', itemId: 'vidaa-77' }),
    );
    expect(adapter.mapKey(27, 'Escape')).toBe('BACK');
    expect(adapter.mapKey(73, 'KeyI')).toBe('INFO');
  });

  it('supports Titan OS detection and low-RAM fallback when browser APIs are absent', async () => {
    const adapter = createVidaaAdapter({
      globalObj: {
        navigator: {
          userAgent: 'Mozilla/5.0 TitanOS/1.0',
        },
      },
    });

    expect(adapter.id).toBe('titan');
    const caps = await adapter.getCapabilities();
    expect(caps.supportsHdr10).toBe(false);
    expect(caps.supports4kHevcHw).toBe(false);
    expect(caps.totalRamMb).toBe(1536);
    expect(caps.isLowRamDevice).toBe(true);
  });
});
