import { describe, expect, it, vi } from 'vitest';
import {
  createTizenAdapter,
  parseTizenAppControl,
  registerBixbyVoiceHandler,
} from '../adapters/tizen';

describe('tizen adapter', () => {
  it('inspects Samsung Tizen hardware capabilities accurately (Dolby Vision always false)', async () => {
    const mockGlobal = {
      tizen: {
        systeminfo: {
          getTotalMemory: () => 2 * 1024 * 1024 * 1024, // 2048 MB in bytes
        },
      },
      webapis: {
        avinfo: {
          isHdrTvSupport: () => true,
          isHdr10PlusSupport: () => true,
          isDtsSupported: () => false,
          isDolbyAtmosSupported: () => true,
        },
        productinfo: {
          isUdPanelSupported: () => true,
          getDuid: () => 'SAMSUNG-DUID-1234',
          getModelCode: () => 'QN90C',
        },
      },
    };

    const adapter = createTizenAdapter({ globalObj: mockGlobal });
    const caps = await adapter.getCapabilities();

    expect(caps.supportsDolbyVision).toBe(false);
    expect(caps.supportsHdr10).toBe(true);
    expect(caps.supportsHdr10Plus).toBe(true);
    expect(caps.supports4kHevcHw).toBe(true);
    expect(caps.supportsAtmos).toBe(true);
    expect(caps.supportsDts).toBe(false);
    expect(caps.totalRamMb).toBe(2048);
    expect(caps.isLowRamDevice).toBe(false);
    expect(caps.requiresMp4ForDolbyVision).toBe(false);

    expect(await adapter.getDeviceId()).toBe('SAMSUNG-DUID-1234');
    expect(await adapter.getDeviceName()).toBe('Samsung QN90C');
  });

  it('detects low RAM Samsung TVs when getTotalMemory <= 1536 MB', async () => {
    const adapter = createTizenAdapter({
      globalObj: {
        tizen: {
          systeminfo: {
            getTotalMemory: () => 1536 * 1024 * 1024,
          },
        },
      },
    });
    const caps = await adapter.getCapabilities();
    expect(caps.totalRamMb).toBe(1536);
    expect(caps.isLowRamDevice).toBe(true);
  });

  it('registers remote keys via registerKeyBatch and falls back to registerKey', async () => {
    const registerKeyBatch = vi.fn((_keys: string[], onSuccess?: () => void) => {
      onSuccess?.();
    });
    const adapterBatch = createTizenAdapter({
      globalObj: {
        tizen: { tvinputdevice: { registerKeyBatch } },
      },
    });
    const batchRes = await adapterBatch.registerRemoteKeys!();
    expect(registerKeyBatch).toHaveBeenCalledTimes(1);
    expect(batchRes.registered.length).toBeGreaterThan(0);
    expect(batchRes.failed).toEqual([]);

    const registerKey = vi.fn((key: string) => {
      if (key === 'ColorF3Blue') {
        throw new Error('Not supported');
      }
    });
    const adapterSingle = createTizenAdapter({
      globalObj: {
        tizen: { tvinputdevice: { registerKey } },
      },
    });
    const singleRes = await adapterSingle.registerRemoteKeys!();
    expect(singleRes.failed).toEqual(['ColorF3Blue']);
    expect(singleRes.registered).toContain('MediaPlayPause');
  });

  it('parses getRequestedAppControl deep links and supports SmartHubPreview/Bixby safely', async () => {
    const setPreviewData = vi.fn((_json: string, onSuccess?: () => void) => {
      onSuccess?.();
    });
    const exitSpy = vi.fn();

    const adapter = createTizenAdapter({
      globalObj: {
        tizen: {
          application: {
            getCurrentApplication: () => ({
              exit: exitSpy,
              getRequestedAppControl: () => ({
                appControl: {
                  data: [
                    {
                      key: 'PAYLOAD',
                      value: ['{"values":"jellyx://movie/inception-2010"}'],
                    },
                  ],
                },
              }),
            }),
          },
        },
        webapis: {
          preview: { setPreviewData },
        },
      },
    });

    const launchIntent = await adapter.getLaunchDeepLink();
    expect(launchIntent).toEqual(
      expect.objectContaining({ kind: 'movie', itemId: 'inception-2010' }),
    );

    expect(
      parseTizenAppControl({
        appControl: {
          data: [
            { key: 'kind', value: ['search'] },
            { key: 'query', value: ['interstellar'] },
          ],
        },
      }),
    ).toEqual(expect.objectContaining({ kind: 'search', query: 'interstellar' }));

    const previewOk = await adapter.setSmartHubPreview!([
      { title: 'Inception', itemId: 'inception-2010' },
    ]);
    expect(previewOk).toBe(true);
    expect(setPreviewData).toHaveBeenCalledTimes(1);

    // No-op when webapis.preview / voiceinteraction missing
    const minimalAdapter = createTizenAdapter({ globalObj: {} });
    expect(await minimalAdapter.setSmartHubPreview!([])).toBe(false);
    expect(minimalAdapter.handleVoiceIntent!({ query: 'dune' })).toEqual(
      expect.objectContaining({ kind: 'search', query: 'dune' }),
    );

    // Bixby handler with mock voiceinteraction
    let capturedCb: ((payload: unknown) => void) | null = null;
    const onVoiceIntent = vi.fn();
    const unsubVoice = registerBixbyVoiceHandler(onVoiceIntent, {
      webapis: {
        voiceinteraction: {
          setCallback: (cb: (p: unknown) => void) => {
            capturedCb = cb;
          },
          listen: vi.fn(),
        },
      },
    });
    capturedCb!({ kind: 'search', query: 'matrix' });
    expect(onVoiceIntent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'search', query: 'matrix' }),
    );
    unsubVoice();

    await adapter.exitApp();
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });
});
