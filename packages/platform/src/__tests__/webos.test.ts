import { describe, expect, it, vi } from 'vitest';
import {
  callLunaService,
  createWebOsAdapter,
  parseDdrSizeToMb,
} from '../adapters/webos';

describe('webos adapter', () => {
  it('parses ddrSize strings accurately into MB', () => {
    expect(parseDdrSizeToMb('1.5G')).toBe(1536);
    expect(parseDdrSizeToMb('3G')).toBe(3072);
    expect(parseDdrSizeToMb('4G')).toBe(4096);
    expect(parseDdrSizeToMb('2048M')).toBe(2048);
    expect(parseDdrSizeToMb('1.5 GB')).toBe(1536);
    expect(parseDdrSizeToMb(3)).toBe(3072);
    expect(parseDdrSizeToMb('invalid')).toBeNull();
    expect(parseDdrSizeToMb(undefined)).toBeNull();
  });

  it('inspects webOS.deviceInfo capabilities and Luna LGUDID', async () => {
    const mockGlobal = {
      webOS: {
        deviceInfo: (cb: (info: Record<string, unknown>) => void) => {
          cb({
            modelName: 'OLED55C3PUA',
            dolbyVision: true,
            hdr10: true,
            dolbyAtmos: true,
            uhd: true,
            ddrSize: '3G',
          });
        },
        launchParams: () => ({ contentTarget: 'jellyx://show/severance-1' }),
        service: {
          request: (
            uri: string,
            params: {
              method: string;
              onSuccess?: (res: unknown) => void;
            },
          ) => {
            if (uri === 'luna://com.webos.service.sm' && params.method === 'deviceid/getIDs') {
              params.onSuccess?.({
                idList: [{ idType: 'LGUDID', idValue: 'LG-UDID-98765' }],
              });
            }
          },
        },
      },
    };

    const adapter = createWebOsAdapter({ globalObj: mockGlobal });
    const caps = await adapter.getCapabilities();

    expect(caps.supportsDolbyVision).toBe(true);
    expect(caps.supportsHdr10).toBe(true);
    expect(caps.supportsAtmos).toBe(true);
    expect(caps.supports4kHevcHw).toBe(true);
    expect(caps.requiresMp4ForDolbyVision).toBe(true);
    expect(caps.totalRamMb).toBe(3072);
    expect(caps.isLowRamDevice).toBe(false);

    expect(await adapter.getDeviceId()).toBe('LG-UDID-98765');
    expect(await adapter.getDeviceName()).toBe('LG OLED55C3PUA');

    const launchIntent = await adapter.getLaunchDeepLink();
    expect(launchIntent).toEqual(
      expect.objectContaining({ kind: 'show', itemId: 'severance-1' }),
    );
  });

  it('flags 1.5G webOS devices as low RAM and handles missing Luna gracefully', async () => {
    const adapter = createWebOsAdapter({
      globalObj: {
        webOS: {
          deviceInfo: (cb: (info: Record<string, unknown>) => void) => {
            cb({ ddrSize: '1.5G', hdr10: false, uhd: false });
          },
        },
      },
    });
    const caps = await adapter.getCapabilities();
    expect(caps.totalRamMb).toBe(1536);
    expect(caps.isLowRamDevice).toBe(true);
    expect(await adapter.getDeviceId()).toBe('webos-unknown');
    expect(
      await callLunaService('luna://com.webos.service.sm', 'deviceid/getIDs', {}, {}),
    ).toBeNull();
  });

  it('listens to Magic Remote cursorStateChange and webOSLaunch/webOSRelaunch events', () => {
    const docListeners = new Map<string, Set<(e: unknown) => void>>();
    const mockDoc = {
      hidden: false,
      visibilityState: 'visible',
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!docListeners.has(type)) {
          docListeners.set(type, new Set());
        }
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };

    const platformBack = vi.fn();
    const adapter = createWebOsAdapter({
      globalObj: {
        document: mockDoc,
        webOS: { platformBack },
      },
    });

    const cursorListener = vi.fn();
    const unsubCursor = adapter.onMagicRemoteCursorChange!(cursorListener);

    for (const fn of docListeners.get('cursorStateChange') ?? []) {
      fn({ detail: { visibility: true } });
      fn({ detail: { visibility: false } });
    }
    expect(cursorListener).toHaveBeenNthCalledWith(1, true);
    expect(cursorListener).toHaveBeenNthCalledWith(2, false);
    unsubCursor();

    const onDeepLink = vi.fn();
    const unbind = adapter.bindLifecycle({ onDeepLink });
    for (const fn of docListeners.get('webOSLaunch') ?? []) {
      fn({ detail: { kind: 'channel', itemId: 'ch-5' } });
    }
    expect(onDeepLink).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'channel', itemId: 'ch-5' }),
    );
    unbind();

    void adapter.exitApp();
    expect(platformBack).toHaveBeenCalledTimes(1);
  });
});
