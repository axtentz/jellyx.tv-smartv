import { describe, expect, it } from 'vitest';
import { createPlatformAdapter, detectPlatformId } from '../detectPlatform';

describe('detectPlatform', () => {
  it('detects Samsung Tizen from globals or userAgent', () => {
    expect(detectPlatformId({ tizen: {} })).toBe('tizen');
    expect(detectPlatformId({ webapis: {} })).toBe('tizen');
    expect(
      detectPlatformId({ navigator: { userAgent: 'Mozilla/5.0 (SMART-TV; Tizen 6.5)' } }),
    ).toBe('tizen');
  });

  it('detects LG webOS from globals or userAgent', () => {
    expect(detectPlatformId({ webOS: {} })).toBe('webos');
    expect(detectPlatformId({ PalmSystem: {} })).toBe('webos');
    expect(
      detectPlatformId({ navigator: { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' } }),
    ).toBe('webos');
  });

  it('detects Hisense VIDAA and Titan OS from userAgent', () => {
    expect(
      detectPlatformId({ navigator: { userAgent: 'Mozilla/5.0 Hisense VIDAA/6.0' } }),
    ).toBe('vidaa');
    expect(
      detectPlatformId({ navigator: { userAgent: 'Mozilla/5.0 TitanOS/1.0 SmartTV' } }),
    ).toBe('titan');
  });

  it('falls back to browser when no TV environment is detected', () => {
    expect(detectPlatformId({})).toBe('browser');
    expect(
      detectPlatformId({ navigator: { userAgent: 'Mozilla/5.0 Chrome/120.0' } }),
    ).toBe('browser');
  });

  it('creates matching adapters via createPlatformAdapter', async () => {
    const tizenAdapter = createPlatformAdapter({ globalObj: { tizen: {} } });
    expect(tizenAdapter.id).toBe('tizen');

    const webosAdapter = createPlatformAdapter({ globalObj: { webOS: {} } });
    expect(webosAdapter.id).toBe('webos');

    const vidaaAdapter = createPlatformAdapter({
      globalObj: { navigator: { userAgent: 'VIDAA/7.0' } },
    });
    expect(vidaaAdapter.id).toBe('vidaa');

    const titanAdapter = createPlatformAdapter({
      globalObj: { navigator: { userAgent: 'TitanOS/2.0' } },
    });
    expect(titanAdapter.id).toBe('titan');

    const browserPresetAdapter = createPlatformAdapter({
      platform: 'browser',
      preset: 'lg-oled-dv',
    });
    expect(browserPresetAdapter.id).toBe('browser');
    const caps = await browserPresetAdapter.getCapabilities();
    expect(caps.supportsDolbyVision).toBe(true);
    expect(caps.totalRamMb).toBe(4096);
  });
});
