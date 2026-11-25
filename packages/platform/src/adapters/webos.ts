import {
  createDefaultCapabilities,
  getGlobalObject,
  normalizeDeepLinkIntent,
  type GlobalLike,
} from '../internal/utils';
import { mapKeyEventToAction } from '../keyMap';
import { LifecycleManager } from '../lifecycle';
import { createKeyValueStore } from '../storage';
import type {
  DeepLinkIntent,
  KeyValueStore,
  LifecycleCallbacks,
  MagicRemoteCursorListener,
  PlatformAdapter,
  PlatformCapabilities,
  RemoteKeyAction,
} from '../types';

export interface WebOsDeviceInfo {
  modelName?: string;
  version?: string;
  sdkVersion?: string;
  uhd?: boolean;
  uhd8K?: boolean;
  hdr10?: boolean;
  hdr10Plus?: boolean;
  dolbyVision?: boolean;
  dolbyAtmos?: boolean;
  dts?: boolean;
  ddrSize?: string | number;
}

interface WebOsServiceRequestParams {
  method: string;
  parameters?: Record<string, unknown>;
  onSuccess?: (res: unknown) => void;
  onFailure?: (err: unknown) => void;
}

interface WebOsGlobalApi {
  deviceInfo?: (callback: (info: WebOsDeviceInfo) => void) => void;
  launchParams?: () => unknown;
  platformBack?: () => void;
  service?: {
    request?: (serviceUri: string, params: WebOsServiceRequestParams) => unknown;
  };
}

interface PalmSystemApi {
  launchParams?: string;
  deactivate?: () => void;
}

export interface WebOsAdapterOptions {
  globalObj?: Record<string, unknown>;
  dbName?: string;
  capabilitiesOverride?: Partial<PlatformCapabilities>;
}

export function isWebOsEnvironment(globalOverride?: Record<string, unknown>): boolean {
  const g = getGlobalObject(globalOverride);
  if (g.webOS || g.PalmSystem) {
    return true;
  }
  const ua = g.navigator && typeof g.navigator.userAgent === 'string' ? g.navigator.userAgent : '';
  return /web0s|webos/i.test(ua);
}

/**
 * Parses webOS deviceInfo.ddrSize strings like "1.5G", "3G", "4G", "2048M" into MB.
 */
export function parseDdrSizeToMb(ddrSize: unknown): number | null {
  if (typeof ddrSize === 'number' && isFinite(ddrSize) && ddrSize > 0) {
    return ddrSize <= 64 ? Math.round(ddrSize * 1024) : Math.round(ddrSize);
  }
  if (typeof ddrSize !== 'string') {
    return null;
  }
  const trimmed = ddrSize.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^(\d+(?:\.\d+)?)\s*(gb|g|mb|m)?$/i.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  const num = parseFloat(match[1]);
  if (!isFinite(num) || num <= 0) {
    return null;
  }
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'g' || unit === 'gb') {
    return Math.round(num * 1024);
  }
  if (unit === 'm' || unit === 'mb') {
    return Math.round(num);
  }
  return num <= 64 ? Math.round(num * 1024) : Math.round(num);
}

function getWebOsApi(g: GlobalLike): WebOsGlobalApi | undefined {
  return g.webOS as WebOsGlobalApi | undefined;
}

function getPalmSystem(g: GlobalLike): PalmSystemApi | undefined {
  return g.PalmSystem as PalmSystemApi | undefined;
}

function readWebOsDeviceInfo(g: GlobalLike): Promise<WebOsDeviceInfo | null> {
  const webOS = getWebOsApi(g);
  if (!webOS || typeof webOS.deviceInfo !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise<WebOsDeviceInfo | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 500);

    try {
      webOS.deviceInfo!((info: WebOsDeviceInfo) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(info || null);
        }
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

/**
 * Calls a webOS Luna Service API safely, resolving to null on unsupported/error environments.
 */
export function callLunaService<T = Record<string, unknown>>(
  serviceUri: string,
  method: string,
  parameters?: Record<string, unknown>,
  globalOverride?: Record<string, unknown>,
): Promise<T | null> {
  const g = getGlobalObject(globalOverride);
  const webOS = getWebOsApi(g);
  if (!webOS || !webOS.service || typeof webOS.service.request !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise<T | null>((resolve) => {
    try {
      webOS.service!.request!(serviceUri, {
        method,
        parameters: parameters || {},
        onSuccess: (res: unknown) => resolve((res as T) || null),
        onFailure: () => resolve(null),
      });
    } catch {
      resolve(null);
    }
  });
}

function readLaunchParams(g: GlobalLike): unknown {
  const webOS = getWebOsApi(g);
  if (webOS && typeof webOS.launchParams === 'function') {
    try {
      return webOS.launchParams();
    } catch {
      // Ignore error
    }
  }
  const palm = getPalmSystem(g);
  if (palm && typeof palm.launchParams === 'string' && palm.launchParams.trim()) {
    return palm.launchParams;
  }
  return null;
}

export function createWebOsAdapter(options?: WebOsAdapterOptions): PlatformAdapter {
  const g = getGlobalObject(options ? options.globalObj : undefined);
  const dbName = options && options.dbName ? options.dbName : 'jellyx-webos';

  return {
    id: 'webos',
    displayName: 'LG webOS TV',

    async getCapabilities(): Promise<PlatformCapabilities> {
      const info = await readWebOsDeviceInfo(g);
      const parsedDdr = info ? parseDdrSizeToMb(info.ddrSize) : null;
      const navMemGb =
        g.navigator && typeof g.navigator.deviceMemory === 'number'
          ? g.navigator.deviceMemory
          : undefined;
      const totalRamMb =
        parsedDdr !== null
          ? parsedDdr
          : navMemGb && navMemGb > 0
            ? Math.round(navMemGb * 1024)
            : undefined;

      const supportsDolbyVision = Boolean(info && info.dolbyVision);
      const supportsHdr10 = Boolean(info && info.hdr10) || supportsDolbyVision;
      const supportsHdr10Plus = Boolean(info && info.hdr10Plus);
      const supports4kHevcHw = Boolean(info && (info.uhd || info.uhd8K));
      const supportsAtmos = Boolean(info && info.dolbyAtmos);
      const supportsDts = Boolean(info && info.dts);

      return createDefaultCapabilities({
        supportsDolbyVision,
        supportsHdr10Plus,
        supportsHdr10,
        supports4kHevcHw,
        totalRamMb,
        supportsTrueHd: false,
        supportsDts,
        supportsAtmos,
        requiresMp4ForDolbyVision: supportsDolbyVision,
        ...(options ? options.capabilitiesOverride : undefined),
      });
    },

    async getDeviceId(): Promise<string> {
      interface DeviceIdResponse {
        idList?: Array<{ idType?: string; idValue?: string }>;
        deviceId?: string;
        LGUDID?: string;
      }
      const res = await callLunaService<DeviceIdResponse>(
        'luna://com.webos.service.sm',
        'deviceid/getIDs',
        { idType: ['LGUDID'] },
        options ? options.globalObj : undefined,
      );
      if (res) {
        if (Array.isArray(res.idList) && res.idList[0] && res.idList[0].idValue) {
          return res.idList[0].idValue;
        }
        if (typeof res.LGUDID === 'string' && res.LGUDID.trim()) {
          return res.LGUDID.trim();
        }
        if (typeof res.deviceId === 'string' && res.deviceId.trim()) {
          return res.deviceId.trim();
        }
      }
      return 'webos-unknown';
    },

    async getDeviceName(): Promise<string> {
      const info = await readWebOsDeviceInfo(g);
      if (info && typeof info.modelName === 'string' && info.modelName.trim()) {
        return `LG ${info.modelName.trim()}`;
      }
      return 'LG webOS TV';
    },

    mapKey(keyCode: number, key?: string): RemoteKeyAction {
      return mapKeyEventToAction('webos', keyCode, key);
    },

    parseDeepLink(input?: unknown): DeepLinkIntent | null {
      return normalizeDeepLinkIntent(input);
    },

    async getLaunchDeepLink(): Promise<DeepLinkIntent | null> {
      return normalizeDeepLinkIntent(readLaunchParams(g));
    },

    createStorage(customDbName?: string): KeyValueStore {
      return createKeyValueStore(customDbName || dbName);
    },

    bindLifecycle(callbacks: LifecycleCallbacks): () => void {
      const manager = new LifecycleManager({
        targetWindow: g,
        targetDocument: g.document,
        parseDeepLink: (input) => this.parseDeepLink(input),
        getRelaunchDeepLink: () => normalizeDeepLinkIntent(readLaunchParams(g)),
      });
      const unbindManager = manager.bind(callbacks);

      const doc = g.document;
      const launchHandler = (event: unknown): void => {
        const detail =
          event && typeof event === 'object' && 'detail' in event
            ? (event as { detail?: unknown }).detail
            : undefined;
        const intent =
          this.parseDeepLink(detail) ||
          normalizeDeepLinkIntent(readLaunchParams(g));
        if (intent && callbacks.onDeepLink) {
          Promise.resolve(callbacks.onDeepLink(intent)).catch(() => undefined);
        }
      };

      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('webOSLaunch', launchHandler);
      }

      return () => {
        unbindManager();
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('webOSLaunch', launchHandler);
        }
      };
    },

    async exitApp(): Promise<void> {
      const webOS = getWebOsApi(g);
      if (webOS && typeof webOS.platformBack === 'function') {
        try {
          webOS.platformBack();
          return;
        } catch {
          // Fall through
        }
      }
      const palm = getPalmSystem(g);
      if (palm && typeof palm.deactivate === 'function') {
        try {
          palm.deactivate();
          return;
        } catch {
          // Fall through
        }
      }
      if (typeof g.close === 'function') {
        try {
          g.close();
        } catch {
          // Ignore
        }
      }
    },

    onMagicRemoteCursorChange(listener: MagicRemoteCursorListener): () => void {
      const doc = g.document;
      if (!doc || typeof doc.addEventListener !== 'function') {
        return () => undefined;
      }
      const handler = (event: unknown): void => {
        const evt = event as {
          detail?: { visibility?: boolean };
          visibility?: boolean;
        };
        const visible =
          evt && evt.detail && typeof evt.detail.visibility === 'boolean'
            ? evt.detail.visibility
            : Boolean(evt && evt.visibility);
        listener(visible);
      };
      doc.addEventListener('cursorStateChange', handler);
      return () => {
        if (typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('cursorStateChange', handler);
        }
      };
    },
  };
}
