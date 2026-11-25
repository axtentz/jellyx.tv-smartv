import { describe, expect, it } from 'vitest';
import { createBrowserAdapter } from '../adapters/browser';

describe('browser adapter', () => {
  it('applies low-ram-sdr, samsung-hdr10, and lg-oled-dv presets accurately', async () => {
    const lowRam = await createBrowserAdapter({ preset: 'low-ram-sdr' }).getCapabilities();
    expect(lowRam.isLowRamDevice).toBe(true);
    expect(lowRam.totalRamMb).toBe(1024);
    expect(lowRam.supportsHdr10).toBe(false);
    expect(lowRam.supportsDolbyVision).toBe(false);
    expect(lowRam.supports4kHevcHw).toBe(false);

    const samsung = await createBrowserAdapter({ preset: 'samsung-hdr10' }).getCapabilities();
    expect(samsung.isLowRamDevice).toBe(false);
    expect(samsung.totalRamMb).toBe(2048);
    expect(samsung.supportsHdr10).toBe(true);
    expect(samsung.supportsHdr10Plus).toBe(true);
    expect(samsung.supportsDolbyVision).toBe(false);
    expect(samsung.supports4kHevcHw).toBe(true);

    const lgOled = await createBrowserAdapter({ preset: 'lg-oled-dv' }).getCapabilities();
    expect(lgOled.isLowRamDevice).toBe(false);
    expect(lgOled.totalRamMb).toBe(4096);
    expect(lgOled.supportsDolbyVision).toBe(true);
    expect(lgOled.requiresMp4ForDolbyVision).toBe(true);
    expect(lgOled.supportsAtmos).toBe(true);
  });

  it('reads tvPreset from URL query string and supports capabilitiesOverride', async () => {
    const adapter = createBrowserAdapter({
      globalObj: {
        location: { search: '?tvPreset=lg-oled-dv&kind=search&q=blade+runner' },
      },
      capabilitiesOverride: {
        supportsDts: true,
      },
    });

    const caps = await adapter.getCapabilities();
    expect(caps.supportsDolbyVision).toBe(true);
    expect(caps.supportsDts).toBe(true);

    expect(await adapter.getLaunchDeepLink()).toEqual(
      expect.objectContaining({ kind: 'search', query: 'blade runner' }),
    );
    expect(adapter.mapKey(32, ' ')).toBe('PLAY_PAUSE');
    expect(adapter.mapKey(8, 'Backspace')).toBe('BACK');
  });
});
