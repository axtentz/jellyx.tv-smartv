import {
  resolveRamProfile,
  type TvPlatformId,
} from '@jellyx/core';
import {
  JellyfinClient,
  NetworkBandwidthEstimator,
  RatingsRepository,
  SessionEventManager,
  SetupRepository,
  type HttpFetchFn,
  type KeyValueStore as JellyfinKeyValueStore,
  type PlatformId as JellyfinPlatformId,
} from '@jellyx/jellyfin';
import {
  LifecycleManager,
  createPlatformAdapter,
  type BrowserPresetId,
  type KeyValueStore as PlatformKeyValueStore,
  type PlatformAdapter,
  type PlatformCapabilities,
  type PlatformFactoryOptions,
} from '@jellyx/platform';
import type {
  AppRoute,
  UiLifecycleService,
  UiServices,
  UiSyncPlayService,
} from '@jellyx/ui';
import { createUiPlayerBridge } from './playerBridge';
import { ShellLoader, type ShellFetchFn } from './shellLoader';

export const APP_VERSION_NAME = '0.1.7' as const;
export const APP_VERSION_CODE = 17 as const;

export interface AppRuntimeEnv {
  readonly defaultServerUrl?: string;
  readonly fallbackServerUrl?: string;
  readonly defaultServerName?: string;
  readonly probeUrl?: string;
  readonly ratingsProxyUrl?: string;
  readonly tmdbApiKey?: string;
  readonly omdbApiKey?: string;
  readonly mdblistApiKey?: string;
  readonly updateManifestUrl?: string;
  readonly updateRepo?: string;
  readonly remoteBundleEnabled?: boolean;
}

export interface BootstrapAppOptions {
  readonly platform?: TvPlatformId;
  readonly preset?: BrowserPresetId;
  readonly platformOptions?: PlatformFactoryOptions;
  readonly env?: AppRuntimeEnv;
  readonly fetchFn?: HttpFetchFn;
  readonly skipDefaultSeed?: boolean;
  readonly initialRouteOverride?: AppRoute;
}

export interface BootstrappedApp {
  readonly services: UiServices;
  readonly initialRoute: AppRoute;
  readonly capabilities: PlatformCapabilities;
  readonly shellLoader: ShellLoader;
  readonly bandwidthEstimator: NetworkBandwidthEstimator;
  readonly dispose: () => void;
}

function readStringEnv(
  rawEnv: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = rawEnv[key];
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Reads Vite `VITE_*` configuration flags safely across Vite, Node/Vitest, and TV builds.
 */
export function readRuntimeEnv(
  override?: Record<string, unknown>,
): AppRuntimeEnv {
  const metaEnv =
    override ??
    ((typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, unknown> }).env) ||
      {});

  const remoteBundleRaw = readStringEnv(metaEnv, 'VITE_REMOTE_BUNDLE');
  const remoteBundleEnabled =
    remoteBundleRaw !== undefined
      ? remoteBundleRaw.toLowerCase() !== 'false'
      : true;

  const explicitManifestUrl = readStringEnv(metaEnv, 'VITE_JELLYX_UPDATE_MANIFEST_URL');
  const remoteBundleUrl =
    remoteBundleRaw &&
    (remoteBundleRaw.startsWith('http://') || remoteBundleRaw.startsWith('https://'))
      ? remoteBundleRaw
      : undefined;

  return {
    defaultServerUrl: readStringEnv(metaEnv, 'VITE_JELLYX_DEFAULT_SERVER_URL'),
    fallbackServerUrl: readStringEnv(metaEnv, 'VITE_JELLYX_FALLBACK_SERVER_URL'),
    defaultServerName:
      readStringEnv(metaEnv, 'VITE_JELLYX_DEFAULT_SERVER_NAME') ?? 'Jellyx.tv',
    probeUrl: readStringEnv(metaEnv, 'VITE_JELLYX_PROBE_URL'),
    ratingsProxyUrl: readStringEnv(metaEnv, 'VITE_JELLYX_RATINGS_PROXY_URL'),
    tmdbApiKey: readStringEnv(metaEnv, 'VITE_JELLYX_TMDB_API_KEY'),
    omdbApiKey: readStringEnv(metaEnv, 'VITE_JELLYX_OMDB_API_KEY'),
    mdblistApiKey: readStringEnv(metaEnv, 'VITE_JELLYX_MDBLIST_API_KEY'),
    updateManifestUrl: explicitManifestUrl ?? remoteBundleUrl,
    updateRepo: readStringEnv(metaEnv, 'VITE_JELLYX_UPDATE_REPO'),
    remoteBundleEnabled,
  };
}

function toStringKeyValueStore(store: PlatformKeyValueStore): JellyfinKeyValueStore {
  return {
    async get(key: string): Promise<string | null> {
      const value = await store.get<unknown>(key);
      if (value === null || value === undefined) return null;
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    async set(key: string, value: string): Promise<void> {
      await store.set<string>(key, value);
    },
    async remove(key: string): Promise<void> {
      await store.remove(key);
    },
  };
}

function mapJellyfinPlatformId(platformId: TvPlatformId): JellyfinPlatformId {
  if (platformId === 'titan') return 'vidaa';
  return platformId;
}

function createLifecycleService(platform: PlatformAdapter): UiLifecycleService {
  const manager = new LifecycleManager({
    parseDeepLink: (input) => platform.parseDeepLink(input),
  });

  return {
    bind(callbacks): () => void {
      const unbindPlatform = platform.bindLifecycle(callbacks);
      const unbindManager = manager.bind({
        onDeepLink: callbacks.onDeepLink
          ? (intent) => callbacks.onDeepLink?.(intent)
          : undefined,
      });
      return () => {
        unbindManager();
        unbindPlatform();
      };
    },
  };
}

function createSyncPlayService(jellyfin: JellyfinClient): UiSyncPlayService {
  return {
    listGroups: () => jellyfin.listSyncPlayGroups(),
    createGroup: async (name: string) => {
      await jellyfin.createSyncPlayGroup(name);
      const groups = await jellyfin.listSyncPlayGroups().catch(() => []);
      return groups.find((g) => g.GroupName === name) ?? groups[0] ?? null;
    },
    joinGroup: async (groupId: string) => {
      await jellyfin.joinSyncPlayGroup(groupId);
      const groups = await jellyfin.listSyncPlayGroups().catch(() => []);
      return groups.find((g) => g.GroupId === groupId) ?? null;
    },
    leaveGroup: () => jellyfin.leaveSyncPlayGroup(),
  };
}

/**
 * Shared bootstrap helper used by `tizen`, `webos`, and `browser-dev` to wire all
 * `@jellyx/*` services and the 24h `ShellLoader` into `JellyxSmartTvApp`.
 */
export async function bootstrapApp(
  options: BootstrapAppOptions = {},
): Promise<BootstrappedApp> {
  const env = options.env ?? readRuntimeEnv();
  const platform = createPlatformAdapter({
    ...(options.platformOptions ?? {}),
    platform: options.platform ?? options.platformOptions?.platform,
    preset: options.preset ?? options.platformOptions?.preset,
  });

  const platformStore = platform.createStorage();
  const stringStore = toStringKeyValueStore(platformStore);

  const [capabilities, deviceId, deviceName] = await Promise.all([
    platform.getCapabilities(),
    platform.getDeviceId(),
    platform.getDeviceName(),
  ]);

  const ramTier = resolveRamProfile(
    capabilities.totalRamMb,
    capabilities.isLowRamDevice,
  );
  const jellyfinPlatformId = mapJellyfinPlatformId(platform.id);

  const bandwidthEstimator = new NetworkBandwidthEstimator({
    defaultProbeUrl: env.probeUrl,
    fetchFn: options.fetchFn,
  });

  const jellyfin = new JellyfinClient({
    deviceId,
    deviceName,
    version: APP_VERSION_NAME,
    platformId: jellyfinPlatformId,
    capabilities,
    ramTier,
    fetchFn: options.fetchFn,
  });

  const setup = new SetupRepository(jellyfin, stringStore, {
    defaultServerUrl: env.defaultServerUrl,
    fallbackServerUrl: env.fallbackServerUrl,
    defaultServerName: env.defaultServerName,
  });

  const ratings = new RatingsRepository({
    store: stringStore,
    ratingsProxyUrl: env.ratingsProxyUrl,
    tmdbApiKey: env.tmdbApiKey,
    omdbApiKey: env.omdbApiKey,
    mdblistApiKey: env.mdblistApiKey,
    fetchFn: options.fetchFn,
  });

  const session = new SessionEventManager({
    deviceId,
  });

  session.setOnOpenHandler(() => {
    void jellyfin.postCapabilities().catch(() => {});
  });

  jellyfin.setUnauthorizedHandler((err) => {
    session.emitSessionRevoked(
      err.message || 'Tu sesión expiró o fue revocada.',
    );
  });

  const shellLoader = new ShellLoader({
    platformId: platform.id,
    currentVersionName: APP_VERSION_NAME,
    currentVersionCode: APP_VERSION_CODE,
    store: platformStore,
    remoteBundleEnabled: env.remoteBundleEnabled,
    manifestUrl: env.updateManifestUrl,
    updateRepo: env.updateRepo,
    fetchFn: options.fetchFn as ShellFetchFn | undefined,
  });

  if (shellLoader.isEnabled()) {
    await shellLoader.beginBootVerification().catch(() => null);
  }

  if (!options.skipDefaultSeed) {
    await setup.seedDefaultServer().catch(() => false);
  }

  let initialRoute: AppRoute = options.initialRouteOverride ?? { name: 'setup' };
  const currentServer = await setup.getCurrentServer().catch(() => null);
  if (currentServer && currentServer.activeAddress) {
    jellyfin.setBaseUrl(currentServer.activeAddress);
    if (currentServer.user?.accessToken && currentServer.user.id) {
      jellyfin.setAuth(
        currentServer.user.accessToken,
        currentServer.user.id,
      );
      session.setCredentials(
        currentServer.activeAddress,
        currentServer.user.accessToken,
      );
      session.start();
      void jellyfin.postCapabilities().catch(() => {});
      if (!options.initialRouteOverride) {
        initialRoute = { name: 'home' };
      }
    }
  }

  const player = createUiPlayerBridge({
    platformId: platform.id,
    capabilities,
    jellyfin,
    bandwidthEstimator,
  });

  const lifecycle = createLifecycleService(platform);
  const syncPlay = createSyncPlayService(jellyfin);

  const services: UiServices = {
    platform,
    jellyfin,
    setup,
    ratings,
    player,
    session,
    lifecycle,
    updater: shellLoader.toUiUpdaterService(),
    syncPlay,
  };

  if (shellLoader.isEnabled()) {
    await shellLoader.markBootSuccess().catch(() => undefined);
  }

  return {
    services,
    initialRoute,
    capabilities,
    shellLoader,
    bandwidthEstimator,
    dispose: () => {
      session.stop();
      void player.dispose();
    },
  };
}
