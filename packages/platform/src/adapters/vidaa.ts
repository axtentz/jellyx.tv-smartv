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
  DeepLinkIntent,
  KeyValueStore,
  LifecycleCallbacks,
  PlatformAdapter,
  PlatformCapabilities,
  RemoteKeyAction,
} from '../types';

export interface VidaaAdapterOptions {
  platformId?: 'vidaa' | 'titan';
  globalObj?: Record<string, unknown>;
  dbName?: string;
  capabilitiesOverride?: Partial<PlatformCapabilities>;
}

export function isTitanEnvironment(globalOverride?: Record<string, unknown>): boolean {
  const g = getGlobalObject(globalOverride);
  const ua = g.navigator && typeof g.navigator.userAgent === 'string' ? g.navigator.userAgent : '';
  return /TitanOS|\bTitan\b/i.test(ua);
}

export function isVidaaEnvironment(globalOverride?: Record<string, unknown>): boolean {
  const g = getGlobalObject(globalOverride);
  const ua = g.navigator && typeof g.navigator.userAgent === 'string' ? g.navigator.userAgent : '';
  return /VIDAA|Hisense/i.test(ua);
}

export function createVidaaAdapter(options?: VidaaAdapterOptions): PlatformAdapter {
  const g = getGlobalObject(options ? options.globalObj : undefined);
  const platformId: 'vidaa' | 'titan' =
    options && options.platformId
      ? options.platformId
      : isTitanEnvironment(options ? options.globalObj : undefined)
        ? 'titan'
        : 'vidaa';
  const dbName =
    options && options.dbName ? options.dbName : `jellyx-${platformId}`;

  return {
    id: platformId,
    displayName: platformId === 'titan' ? 'Titan OS TV' : 'Hisense VIDAA TV',

    async getCapabilities(): Promise<PlatformCapabilities> {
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
      const generated = `${platformId}-${Math.random().toString(36).slice(2, 10)}`;
      await storage.set('device_id', generated);
      return generated;
    },

    async getDeviceName(): Promise<string> {
      return platformId === 'titan' ? 'Titan OS Smart TV' : 'Hisense VIDAA Smart TV';
    },

    mapKey(keyCode: number, key?: string): RemoteKeyAction {
      return mapKeyEventToAction(platformId, keyCode, key);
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
          // Ignore browser restriction
        }
      }
    },
  };
}
