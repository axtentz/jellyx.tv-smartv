import {
  createDefaultCapabilities,
  getGlobalObject,
  normalizeDeepLinkIntent,
  type GlobalLike,
} from '../internal/utils';
import { mapKeyEventToAction, TIZEN_REGISTERABLE_KEYS } from '../keyMap';
import { LifecycleManager } from '../lifecycle';
import { createKeyValueStore } from '../storage';
import type {
  DeepLinkIntent,
  KeyValueStore,
  LifecycleCallbacks,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformKeyRegistrationResult,
  RemoteKeyAction,
  SmartHubPreviewEntry,
} from '../types';

interface TizenAppControlDataEntry {
  key: string;
  value?: string[];
}

interface TizenRequestedAppControl {
  appControl?: {
    operation?: string;
    uri?: string;
    data?: TizenAppControlDataEntry[];
  };
}

interface TizenGlobalApi {
  tvinputdevice?: {
    registerKey?: (keyName: string) => void;
    unregisterKey?: (keyName: string) => void;
    registerKeyBatch?: (
      keyNames: string[],
      onSuccess?: () => void,
      onError?: (err: unknown) => void,
    ) => void;
    unregisterKeyBatch?: (
      keyNames: string[],
      onSuccess?: () => void,
      onError?: (err: unknown) => void,
    ) => void;
  };
  systeminfo?: {
    getTotalMemory?: () => number;
  };
  application?: {
    getCurrentApplication?: () => {
      exit?: () => void;
      getRequestedAppControl?: () => TizenRequestedAppControl | null;
    };
  };
}

interface WebApisGlobalApi {
  avinfo?: {
    isHdrTvSupport?: () => boolean;
    isHdr10PlusSupport?: () => boolean;
    isDtsSupported?: () => boolean;
    isAtmosSupported?: () => boolean;
    isDolbyAtmosSupported?: () => boolean;
  };
  productinfo?: {
    isUdPanelSupported?: () => boolean;
    is8KPanelSupported?: () => boolean;
    getDuid?: () => string;
    getModelCode?: () => string;
    getModel?: () => string;
  };
  preview?: {
    setPreviewData?: (
      jsonData: string,
      onSuccess?: () => void,
      onError?: (err: unknown) => void,
    ) => void;
  };
  voiceinteraction?: {
    setCallback?: (cb: (payload: unknown) => void) => void;
    listen?: () => void;
  };
}

export interface TizenAdapterOptions {
  globalObj?: Record<string, unknown>;
  dbName?: string;
  capabilitiesOverride?: Partial<PlatformCapabilities>;
}

export function isTizenEnvironment(globalOverride?: Record<string, unknown>): boolean {
  const g = getGlobalObject(globalOverride);
  if (g.tizen || g.webapis) {
    return true;
  }
  const ua = g.navigator && typeof g.navigator.userAgent === 'string' ? g.navigator.userAgent : '';
  return ua.indexOf('Tizen') >= 0;
}

function getTizenApi(g: GlobalLike): TizenGlobalApi | undefined {
  return g.tizen as TizenGlobalApi | undefined;
}

function getWebApis(g: GlobalLike): WebApisGlobalApi | undefined {
  return g.webapis as WebApisGlobalApi | undefined;
}

function parseTizenMemoryMb(g: GlobalLike): number | undefined {
  const tizen = getTizenApi(g);
  if (tizen && tizen.systeminfo && typeof tizen.systeminfo.getTotalMemory === 'function') {
    try {
      const raw = tizen.systeminfo.getTotalMemory();
      if (typeof raw === 'number' && isFinite(raw) && raw > 0) {
        // Tizen SystemInfo.getTotalMemory() returns bytes; guard in case mock supplies MB
        return raw > 65536 ? Math.round(raw / (1024 * 1024)) : Math.round(raw);
      }
    } catch {
      // Ignore systeminfo error and fall back
    }
  }
  const memGb =
    g.navigator && typeof g.navigator.deviceMemory === 'number'
      ? g.navigator.deviceMemory
      : undefined;
  if (memGb && memGb > 0) {
    return Math.round(memGb * 1024);
  }
  return undefined;
}

export function parseTizenAppControl(
  requested: TizenRequestedAppControl | null | undefined,
): DeepLinkIntent | null {
  if (!requested || !requested.appControl) {
    return null;
  }
  const ctrl = requested.appControl;
  const dataList = Array.isArray(ctrl.data) ? ctrl.data : [];
  const extracted: Record<string, string> = {};

  for (let i = 0; i < dataList.length; i += 1) {
    const entry = dataList[i];
    if (!entry || typeof entry.key !== 'string') {
      continue;
    }
    const firstVal =
      Array.isArray(entry.value) && typeof entry.value[0] === 'string'
        ? entry.value[0]
        : undefined;
    if (firstVal !== undefined) {
      extracted[entry.key] = firstVal;
    }
  }

  const payload =
    extracted['PAYLOAD'] ??
    extracted['payload'] ??
    extracted['values'];
  if (payload) {
    const parsedPayload = normalizeDeepLinkIntent(payload);
    if (parsedPayload) {
      return parsedPayload;
    }
  }

  if (Object.keys(extracted).length > 0) {
    const fromRecord = normalizeDeepLinkIntent(extracted);
    if (fromRecord) {
      return fromRecord;
    }
  }

  if (typeof ctrl.uri === 'string' && ctrl.uri.trim().length > 0) {
    return normalizeDeepLinkIntent(ctrl.uri);
  }

  return null;
}

/**
 * Safely registers a Bixby VoiceInteraction listener if supported by the Tizen TV.
 */
export function registerBixbyVoiceHandler(
  onIntent: (intent: DeepLinkIntent) => void,
  globalOverride?: Record<string, unknown>,
): () => void {
  const g = getGlobalObject(globalOverride);
  const webapis = getWebApis(g);
  if (
    !webapis ||
    !webapis.voiceinteraction ||
    typeof webapis.voiceinteraction.setCallback !== 'function'
  ) {
    return () => undefined;
  }
  let active = true;
  try {
    webapis.voiceinteraction.setCallback((payload: unknown) => {
      if (!active) {
        return;
      }
      const intent = normalizeDeepLinkIntent(payload);
      if (intent) {
        onIntent(intent);
      }
    });
    if (typeof webapis.voiceinteraction.listen === 'function') {
      webapis.voiceinteraction.listen();
    }
  } catch {
    return () => undefined;
  }
  return () => {
    active = false;
  };
}

export function createTizenAdapter(options?: TizenAdapterOptions): PlatformAdapter {
  const g = getGlobalObject(options ? options.globalObj : undefined);
  const dbName = options && options.dbName ? options.dbName : 'jellyx-tizen';

  const getRequestedControl = (): TizenRequestedAppControl | null => {
    const tizen = getTizenApi(g);
    if (
      !tizen ||
      !tizen.application ||
      typeof tizen.application.getCurrentApplication !== 'function'
    ) {
      return null;
    }
    try {
      const app = tizen.application.getCurrentApplication();
      if (app && typeof app.getRequestedAppControl === 'function') {
        return app.getRequestedAppControl();
      }
    } catch {
      return null;
    }
    return null;
  };

  return {
    id: 'tizen',
    displayName: 'Samsung Tizen TV',

    async getCapabilities(): Promise<PlatformCapabilities> {
      const webapis = getWebApis(g);
      const avinfo = webapis && webapis.avinfo ? webapis.avinfo : undefined;
      const productinfo =
        webapis && webapis.productinfo ? webapis.productinfo : undefined;

      let supportsHdr10 = false;
      if (avinfo && typeof avinfo.isHdrTvSupport === 'function') {
        try {
          supportsHdr10 = Boolean(avinfo.isHdrTvSupport());
        } catch {
          supportsHdr10 = false;
        }
      }

      let supportsHdr10Plus = false;
      if (avinfo && typeof avinfo.isHdr10PlusSupport === 'function') {
        try {
          supportsHdr10Plus = Boolean(avinfo.isHdr10PlusSupport());
        } catch {
          supportsHdr10Plus = false;
        }
      }

      let supports4kHevcHw = false;
      if (productinfo) {
        try {
          const ud =
            typeof productinfo.isUdPanelSupported === 'function'
              ? Boolean(productinfo.isUdPanelSupported())
              : false;
          const eightK =
            typeof productinfo.is8KPanelSupported === 'function'
              ? Boolean(productinfo.is8KPanelSupported())
              : false;
          supports4kHevcHw = ud || eightK;
        } catch {
          supports4kHevcHw = false;
        }
      }

      let supportsDts = false;
      if (avinfo && typeof avinfo.isDtsSupported === 'function') {
        try {
          supportsDts = Boolean(avinfo.isDtsSupported());
        } catch {
          supportsDts = false;
        }
      }

      let supportsAtmos = false;
      if (avinfo) {
        try {
          if (typeof avinfo.isDolbyAtmosSupported === 'function') {
            supportsAtmos = Boolean(avinfo.isDolbyAtmosSupported());
          } else if (typeof avinfo.isAtmosSupported === 'function') {
            supportsAtmos = Boolean(avinfo.isAtmosSupported());
          }
        } catch {
          supportsAtmos = false;
        }
      }

      const totalRamMb = parseTizenMemoryMb(g);

      return createDefaultCapabilities({
        // Samsung TVs do not support Dolby Vision
        supportsDolbyVision: false,
        supportsHdr10Plus,
        supportsHdr10,
        supports4kHevcHw,
        totalRamMb,
        supportsTrueHd: false,
        supportsDts,
        supportsAtmos,
        requiresMp4ForDolbyVision: false,
        ...(options ? options.capabilitiesOverride : undefined),
      });
    },

    async getDeviceId(): Promise<string> {
      const webapis = getWebApis(g);
      if (
        webapis &&
        webapis.productinfo &&
        typeof webapis.productinfo.getDuid === 'function'
      ) {
        try {
          const duid = webapis.productinfo.getDuid();
          if (typeof duid === 'string' && duid.trim().length > 0) {
            return duid.trim();
          }
        } catch {
          // Fall through
        }
      }
      return 'tizen-unknown';
    },

    async getDeviceName(): Promise<string> {
      const webapis = getWebApis(g);
      if (webapis && webapis.productinfo) {
        try {
          const model =
            (typeof webapis.productinfo.getModelCode === 'function' &&
              webapis.productinfo.getModelCode()) ||
            (typeof webapis.productinfo.getModel === 'function' &&
              webapis.productinfo.getModel());
          if (typeof model === 'string' && model.trim().length > 0) {
            return `Samsung ${model.trim()}`;
          }
        } catch {
          // Fall through
        }
      }
      return 'Samsung Smart TV';
    },

    mapKey(keyCode: number, key?: string): RemoteKeyAction {
      return mapKeyEventToAction('tizen', keyCode, key);
    },

    async registerRemoteKeys(): Promise<PlatformKeyRegistrationResult> {
      const tizen = getTizenApi(g);
      const tvinput = tizen && tizen.tvinputdevice;
      const keys = TIZEN_REGISTERABLE_KEYS.slice();

      if (!tvinput) {
        return { registered: [], failed: keys };
      }

      if (typeof tvinput.registerKeyBatch === 'function') {
        return new Promise<PlatformKeyRegistrationResult>((resolve) => {
          try {
            tvinput.registerKeyBatch!(
              keys,
              () => resolve({ registered: keys, failed: [] }),
              () => resolve({ registered: [], failed: keys }),
            );
          } catch {
            resolve({ registered: [], failed: keys });
          }
        });
      }

      if (typeof tvinput.registerKey === 'function') {
        const registered: string[] = [];
        const failed: string[] = [];
        for (let i = 0; i < keys.length; i += 1) {
          const keyName = keys[i];
          if (!keyName) {
            continue;
          }
          try {
            tvinput.registerKey(keyName);
            registered.push(keyName);
          } catch {
            failed.push(keyName);
          }
        }
        return { registered, failed };
      }

      return { registered: [], failed: keys };
    },

    async unregisterRemoteKeys(): Promise<void> {
      const tizen = getTizenApi(g);
      const tvinput = tizen && tizen.tvinputdevice;
      if (!tvinput) {
        return;
      }
      const keys = TIZEN_REGISTERABLE_KEYS.slice();
      if (typeof tvinput.unregisterKeyBatch === 'function') {
        await new Promise<void>((resolve) => {
          try {
            tvinput.unregisterKeyBatch!(
              keys,
              () => resolve(),
              () => resolve(),
            );
          } catch {
            resolve();
          }
        });
        return;
      }
      if (typeof tvinput.unregisterKey === 'function') {
        for (let i = 0; i < keys.length; i += 1) {
          const keyName = keys[i];
          if (!keyName) {
            continue;
          }
          try {
            tvinput.unregisterKey(keyName);
          } catch {
            // Ignore unsupported keys on unregister
          }
        }
      }
    },

    parseDeepLink(input?: unknown): DeepLinkIntent | null {
      if (
        input &&
        typeof input === 'object' &&
        'appControl' in (input as Record<string, unknown>)
      ) {
        return parseTizenAppControl(input as TizenRequestedAppControl);
      }
      return normalizeDeepLinkIntent(input);
    },

    async getLaunchDeepLink(): Promise<DeepLinkIntent | null> {
      return parseTizenAppControl(getRequestedControl());
    },

    createStorage(customDbName?: string): KeyValueStore {
      return createKeyValueStore(customDbName || dbName);
    },

    bindLifecycle(callbacks: LifecycleCallbacks): () => void {
      const manager = new LifecycleManager({
        targetWindow: g,
        targetDocument: g.document,
        parseDeepLink: (input) => this.parseDeepLink(input),
        getRelaunchDeepLink: () => parseTizenAppControl(getRequestedControl()),
      });
      return manager.bind(callbacks);
    },

    async exitApp(): Promise<void> {
      const tizen = getTizenApi(g);
      if (
        tizen &&
        tizen.application &&
        typeof tizen.application.getCurrentApplication === 'function'
      ) {
        try {
          const app = tizen.application.getCurrentApplication();
          if (app && typeof app.exit === 'function') {
            app.exit();
          }
        } catch {
          // Ignore exit errors
        }
      }
    },

    async setSmartHubPreview(entries: SmartHubPreviewEntry[]): Promise<boolean> {
      const webapis = getWebApis(g);
      if (
        !webapis ||
        !webapis.preview ||
        typeof webapis.preview.setPreviewData !== 'function'
      ) {
        return false;
      }
      const payload = JSON.stringify({
        sections: [
          {
            title: 'Jellyx.tv',
            tiles: entries.map((entry) => ({
              title: entry.title,
              subtitle: entry.subtitle || '',
              image_url: entry.imageUrl || '',
              action_data: JSON.stringify({
                itemId: entry.itemId,
                deepLink: entry.deepLink,
              }),
              is_playable: true,
            })),
          },
        ],
      });
      return new Promise<boolean>((resolve) => {
        try {
          webapis.preview!.setPreviewData!(
            payload,
            () => resolve(true),
            () => resolve(false),
          );
        } catch {
          resolve(false);
        }
      });
    },

    handleVoiceIntent(payload: unknown): DeepLinkIntent | null {
      return normalizeDeepLinkIntent(payload);
    },
  };
}
