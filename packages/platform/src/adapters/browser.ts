import {
  createDefaultCapabilities,
  getGlobalObject,
  normalizeDeepLinkIntent,
  probeWebMediaCapabilities,
} from '../internal/utils';
import { mapKeyEventToAction } from '../keyMap';
import { LifecycleManager } from '../lifecycle';
import { createKeyValueStore } from '../storage';
import type {
  BrowserPresetId,
  DeepLinkIntent,
  KeyValueStore,
  LifecycleCallbacks,
  PlatformAdapter,
  PlatformCapabilities,
  RemoteKeyAction,
} from '../types';

export interface BrowserAdapterOptions {
  preset?: BrowserPresetId;
  globalObj?: Record<string, unknown>;
  dbName?: string;
  capabilitiesOverride?: Partial<PlatformCapabilities>;
}

export const BROWSER_PRESETS: Readonly<
  Record<Exclude<BrowserPresetId, 'default'>, PlatformCapabilities>
> = {
  'low-ram-sdr': {
    supportsDolbyVision: false,
    supportsHdr10Plus: false,
    supportsHdr10: false,
    supports4kHevcHw: false,
    isLowRamDevice: true,
    totalRamMb: 1024,
    supportsTrueHd: false,
    supportsDts: false,
    supportsAtmos: false,
    requiresMp4ForDolbyVision: false,
  },
  'samsung-hdr10': {
    supportsDolbyVision: false,
    supportsHdr10Plus: true,
    supportsHdr10: true,
    supports4kHevcHw: true,
    isLowRamDevice: false,
    totalRamMb: 2048,
    supportsTrueHd: false,
    supportsDts: false,
    supportsAtmos: false,
    requiresMp4ForDolbyVision: false,
  },
  'lg-oled-dv': {
    supportsDolbyVision: true,
    supportsHdr10Plus: false,
    supportsHdr10: true,
    supports4kHevcHw: true,
    isLowRamDevice: false,
    totalRamMb: 4096,
    supportsTrueHd: false,
    supportsDts: false,
    supportsAtmos: true,
    requiresMp4ForDolbyVision: true,
  },
};

function resolvePresetFromQuery(search: string | undefined): BrowserPresetId | undefined {
  if (!search) {
    return undefined;
  }
  const match = /[?&]tvPreset=([^&#]+)/.exec(search);
  if (!match || !match[1]) {
    return undefined;
  }
  const val = decodeURIComponent(match[1]);
  if (
    val === 'default' ||
    val === 'low-ram-sdr' ||
    val === 'samsung-hdr10' ||
    val === 'lg-oled-dv'
  ) {
    return val;
  }
  return undefined;
}

export function createBrowserAdapter(options?: BrowserAdapterOptions): PlatformAdapter {
  const g = getGlobalObject(options ? options.globalObj : undefined);
  const dbName = options && options.dbName ? options.dbName : 'jellyx-browser';
  const queryPreset = resolvePresetFromQuery(
    g.location && typeof g.location.search === 'string' ? g.location.search : undefined,
  );
  const activePreset: BrowserPresetId =
    (options && options.preset) || queryPreset || 'default';

  return {
    id: 'browser',
    displayName:
      activePreset === 'default'
        ? 'Browser Dev'
        : `Browser Dev (${activePreset})`,

    async getCapabilities(): Promise<PlatformCapabilities> {
      if (activePreset !== 'default') {
        const presetCaps = BROWSER_PRESETS[activePreset];
        return createDefaultCapabilities({
          ...presetCaps,
          ...(options ? options.capabilitiesOverride : undefined),
        });
      }

      const probed = await probeWebMediaCapabilities(g);
      return createDefaultCapabilities({
        supportsDolbyVision: probed.supportsDolbyVision,
        supportsHdr10Plus: false,
        supportsHdr10: probed.supportsHdr10,
        supports4kHevcHw: probed.supports4kHevcHw,
        totalRamMb: probed.totalRamMb,
        supportsTrueHd: false,
        supportsDts: false,
        supportsAtmos: false,
        requiresMp4ForDolbyVision: probed.supportsDolbyVision,
        ...(options ? options.capabilitiesOverride : undefined),
      });
    },

    async getDeviceId(): Promise<string> {
      const storage = this.createStorage(dbName);
      const existing = await storage.get<string>('device_id');
      if (existing) {
        return existing;
      }
      const generated = `browser-${Math.random().toString(36).slice(2, 10)}`;
      await storage.set('device_id', generated);
      return generated;
    },

    async getDeviceName(): Promise<string> {
      return activePreset === 'default'
        ? 'Jellyx Browser Dev'
        : `Jellyx Browser (${activePreset})`;
    },

    mapKey(keyCode: number, key?: string): RemoteKeyAction {
      return mapKeyEventToAction('browser', keyCode, key);
    },

    parseDeepLink(input?: unknown): DeepLinkIntent | null {
      return normalizeDeepLinkIntent(input);
    },

    async getLaunchDeepLink(): Promise<DeepLinkIntent | null> {
      const search = g.location && typeof g.location.search === 'string' ? g.location.search : '';
      if (!search) {
        return null;
      }
      return normalizeDeepLinkIntent(search);
    },

    createStorage(customDbName?: string): KeyValueStore {
      return createKeyValueStore(customDbName || dbName);
    },

    bindLifecycle(callbacks: LifecycleCallbacks): () => void {
      const manager = new LifecycleManager({
        targetWindow: g,
        targetDocument: g.document,
        parseDeepLink: (input) => this.parseDeepLink(input),
      });
      return manager.bind(callbacks);
    },

    async exitApp(): Promise<void> {
      if (typeof g.close === 'function') {
        try {
          g.close();
        } catch {
          // Browsers block window.close() for non-scripted tabs
        }
      }
    },
  };
}
