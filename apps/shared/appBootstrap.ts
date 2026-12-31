import {
  DebugTelemetryClient,
  TelemetryCircuitBreaker,
  hashTelemetryDeviceId,
  resolveRamProfile,
  type TelemetryFetchFn,
  type TelemetryManualReportResult,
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
  UiPreferencesService,
  UiServices,
  UiSyncPlayService,
  UiTelemetryPlaybackErrorDetails,
  UiTelemetryReportResult,
  UiTelemetryService,
  UiTelemetryStatus,
  UserPreferences,
} from '@jellyx/ui';
import { createUiPlayerBridge } from './playerBridge';
import { ShellLoader, type ShellFetchFn } from './shellLoader';

export const APP_VERSION_NAME = '0.1.8' as const;
export const APP_VERSION_CODE = 17 as const;
export const PREFERENCES_STORAGE_KEY = 'jellyx:prefs:v1' as const;
const TELEMETRY_BLOCKED_UNTIL_KEY = 'jellyx:telemetry:blocked_until_ms' as const;
const SYNCPLAY_TICKS_PER_MS = 10_000;

export type DebugTelemetryPlatformId = 'tizen' | 'webos' | 'web-tv' | 'browser-dev';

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
  readonly debugTelemetryEnabled?: boolean;
  readonly debugTelemetryUrl?: string;
  readonly debugTelemetryKeyId?: string;
  readonly debugTelemetrySecret?: string;
  readonly debugTelemetryPlatform?: DebugTelemetryPlatformId;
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
  readonly initialPreferences: Partial<UserPreferences>;
  readonly capabilities: PlatformCapabilities;
  readonly shellLoader: ShellLoader;
  readonly bandwidthEstimator: NetworkBandwidthEstimator;
  readonly telemetryClient?: DebugTelemetryClient;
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

  const debugTelemetryEnabled =
    readStringEnv(metaEnv, 'VITE_DEBUG_TELEMETRY_ENABLED') === 'true';
  const rawTelemetryPlatform = readStringEnv(metaEnv, 'VITE_DEBUG_TELEMETRY_PLATFORM');
  const debugTelemetryPlatform: DebugTelemetryPlatformId | undefined =
    rawTelemetryPlatform === 'tizen' ||
    rawTelemetryPlatform === 'webos' ||
    rawTelemetryPlatform === 'web-tv' ||
    rawTelemetryPlatform === 'browser-dev'
      ? rawTelemetryPlatform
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
    debugTelemetryEnabled,
    debugTelemetryUrl: debugTelemetryEnabled
      ? readStringEnv(metaEnv, 'VITE_DEBUG_TELEMETRY_URL')
      : undefined,
    debugTelemetryKeyId: debugTelemetryEnabled
      ? readStringEnv(metaEnv, 'VITE_DEBUG_TELEMETRY_KEY_ID')
      : undefined,
    debugTelemetrySecret: debugTelemetryEnabled
      ? readStringEnv(metaEnv, 'VITE_DEBUG_TELEMETRY_SECRET')
      : undefined,
    debugTelemetryPlatform,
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

function mapTelemetryPlatform(
  platformId: TvPlatformId,
  explicit?: DebugTelemetryPlatformId,
): DebugTelemetryPlatformId {
  if (explicit) return explicit;
  if (platformId === 'tizen') return 'tizen';
  if (platformId === 'webos') return 'webos';
  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    return 'browser-dev';
  }
  return 'web-tv';
}

function formatConsoleArgs(args: unknown[]): string {
  const parts: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (typeof a === 'string') {
      parts.push(a);
    } else if (a instanceof Error) {
      parts.push(`${a.name}: ${a.message}`);
    } else {
      try {
        parts.push(JSON.stringify(a));
      } catch {
        parts.push(String(a));
      }
    }
  }
  return parts.join(' ');
}

function formatManualReportResult(
  result: TelemetryManualReportResult,
): UiTelemetryReportResult {
  switch (result.kind) {
    case 'sent':
      return { ok: true, message: 'Reporte enviado correctamente.', kind: result.kind };
    case 'ignored_by_allowlist':
      return {
        ok: true,
        message: 'Reporte recibido (usuario fuera de allowlist).',
        kind: result.kind,
      };
    case 'disabled':
      return {
        ok: false,
        message: 'Telemetría desactivada en este build.',
        kind: result.kind,
      };
    case 'missing_credentials':
      return {
        ok: false,
        message: 'Faltan credenciales de telemetría en este build.',
        kind: result.kind,
      };
    case 'circuit_breaker_open':
      return {
        ok: false,
        message: `Telemetría en pausa por error de autenticación (${result.remainingMinutes} min).`,
        kind: result.kind,
        remainingMinutes: result.remainingMinutes,
      };
    case 'failed':
      return {
        ok: false,
        message: `Error al enviar reporte: ${result.reason}`,
        kind: result.kind,
      };
  }
}

function createDisabledTelemetryService(): UiTelemetryService {
  return {
    isEnabled: () => false,
    getStatus: async (): Promise<UiTelemetryStatus> => ({
      enabled: false,
      endpoint: null,
      lastSentAt: null,
      lastError: null,
      queueSize: 0,
      configured: false,
      circuitBreakerOpen: false,
      remainingCooldownMinutes: 0,
    }),
    sendManualReport: async (): Promise<UiTelemetryReportResult> => ({
      ok: false,
      message: 'Telemetría desactivada en este build.',
      kind: 'disabled',
    }),
    notifyUserAuthenticated: () => undefined,
    reportPlaybackError: () => undefined,
    reportError: () => undefined,
  };
}

function createTelemetryServiceAdapter(
  client: DebugTelemetryClient,
): UiTelemetryService {
  let lastSentAt: string | null = null;
  let lastError: string | null = null;

  const trackResult = (res: TelemetryManualReportResult | null): void => {
    if (!res) return;
    if (res.kind === 'sent' || res.kind === 'ignored_by_allowlist') {
      lastSentAt = new Date().toISOString();
      lastError = null;
    } else if (res.kind === 'failed') {
      lastError = res.reason;
    } else if (res.kind === 'circuit_breaker_open') {
      lastError = `circuit_breaker_open (${res.remainingMinutes}m)`;
    }
  };

  return {
    isEnabled: () => client.isEnabled(),
    getStatus: async (): Promise<UiTelemetryStatus> => {
      const s = client.getStatus();
      return {
        enabled: s.enabled,
        endpoint: client.config.baseUrl || null,
        lastSentAt,
        lastError,
        queueSize: client.ringBuffer.snapshot().length,
        configured: s.configured,
        circuitBreakerOpen: s.circuitBreakerOpen,
        remainingCooldownMinutes: s.remainingCooldownMinutes,
        lastResult: s.lastResult ?? null,
      };
    },
    sendManualReport: async (note?: string): Promise<UiTelemetryReportResult> => {
      const res = await client.sendManualReport(note);
      trackResult(res);
      return formatManualReportResult(res);
    },
    notifyUserAuthenticated: () => {
      void client
        .notifyUserAuthenticated()
        .then(trackResult)
        .catch(() => undefined);
    },
    reportPlaybackError: (details: UiTelemetryPlaybackErrorDetails) => {
      const extra = details.extra ?? {};
      const httpStatus =
        typeof extra.httpStatus === 'number' ? extra.httpStatus : undefined;
      void client
        .reportPlaybackError(
          {
            itemId: details.itemId ?? null,
            itemName:
              typeof extra.itemName === 'string' ? extra.itemName : null,
            playMethod:
              typeof extra.playMethod === 'string' ? extra.playMethod : null,
            videoCodec:
              typeof extra.videoCodec === 'string' ? extra.videoCodec : null,
            audioCodec:
              typeof extra.audioCodec === 'string' ? extra.audioCodec : null,
            isDolbyVision: Boolean(extra.isDolbyVision),
          },
          {
            code:
              typeof extra.code === 'string' ? extra.code : 'PLAYBACK_ERROR',
            message: details.message,
            domain: details.engine ?? 'player',
            httpStatus,
            isFatal: Boolean(extra.isFatal),
          },
          typeof extra.stacktrace === 'string' ? extra.stacktrace : null,
        )
        .then(trackResult)
        .catch(() => undefined);
    },
    reportError: (
      error: string | Error,
      context?: Record<string, unknown>,
    ) => {
      const isErr = error instanceof Error;
      const message = isErr ? error.message : String(error);
      const code =
        typeof context?.code === 'string'
          ? context.code
          : isErr
            ? error.name || 'APP_ERROR'
            : 'APP_ERROR';
      const domain =
        typeof context?.domain === 'string' ? context.domain : 'app';
      const eventType =
        typeof context?.eventType === 'string'
          ? context.eventType
          : 'app_error';
      const isFatal = Boolean(context?.isFatal);
      const stack = isErr ? error.stack ?? null : null;
      void client
        .reportError({ code, message, domain, isFatal }, stack, eventType)
        .then(trackResult)
        .catch(() => undefined);
    },
  };
}

function adaptTelemetryFetch(
  fetchFn?: HttpFetchFn,
): TelemetryFetchFn | undefined {
  if (fetchFn) {
    return async (url, init) => {
      const res = await fetchFn(url, init);
      return {
        status: res.status,
        text: () => res.text(),
      };
    };
  }
  if (typeof fetch === 'function') {
    return async (url, init) => {
      const res = await fetch(url, init);
      return {
        status: res.status,
        text: () => res.text(),
      };
    };
  }
  return undefined;
}

function browserRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out[i] = (Math.random() * 256) | 0;
  }
  return out;
}

function installTelemetryHooks(
  client: DebugTelemetryClient,
  telemetry: UiTelemetryService,
  player: ReturnType<typeof createUiPlayerBridge>,
): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof console !== 'undefined') {
    const origWarn = console.warn;
    const origError = console.error;
    let inHook = false;

    const wrap = (
      level: 'W' | 'E',
      orig: (...args: unknown[]) => void,
    ): ((...args: unknown[]) => void) => {
      return (...args: unknown[]) => {
        if (!inHook) {
          inHook = true;
          try {
            client.log(level, 'Console', formatConsoleArgs(args));
          } catch {
            // Never interfere with console output
          } finally {
            inHook = false;
          }
        }
        orig.apply(console, args);
      };
    };

    const wrappedWarn = wrap('W', origWarn);
    const wrappedError = wrap('E', origError);
    console.warn = wrappedWarn;
    console.error = wrappedError;
    cleanups.push(() => {
      if (console.warn === wrappedWarn) console.warn = origWarn;
      if (console.error === wrappedError) console.error = origError;
    });
  }

  if (typeof window !== 'undefined') {
    const prevOnError = window.onerror;
    const nextOnError: OnErrorEventHandler = (
      message,
      source,
      lineno,
      colno,
      error,
    ) => {
      const msgStr =
        error?.message ||
        (typeof message === 'string' ? message : String(message));
      client.log(
        'E',
        'WindowError',
        `${msgStr}${source ? ` @ ${source}:${lineno ?? 0}:${colno ?? 0}` : ''}`,
      );
      telemetry.reportError(error ?? msgStr, {
        domain: 'window',
        eventType: 'app_crash',
        isFatal: true,
      });
      if (typeof prevOnError === 'function') {
        return prevOnError(message, source, lineno, colno, error);
      }
      return false;
    };
    window.onerror = nextOnError;
    cleanups.push(() => {
      if (window.onerror === nextOnError) {
        window.onerror = prevOnError;
      }
    });

    const onUnhandledRejection = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason;
      const err =
        reason instanceof Error ? reason : new Error(String(reason));
      client.log('E', 'UnhandledRejection', `${err.name}: ${err.message}`);
      telemetry.reportError(err, {
        domain: 'promise',
        eventType: 'unhandled_rejection',
        isFatal: false,
      });
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    cleanups.push(() => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    });
  }

  let lastReportedPlayerError: string | null = null;
  const unsubPlayer = player.subscribe((snap) => {
    if (snap.state === 'ERROR' && snap.errorMessage) {
      if (snap.errorMessage !== lastReportedPlayerError) {
        lastReportedPlayerError = snap.errorMessage;
        telemetry.reportPlaybackError({
          message: snap.errorMessage,
          engine: snap.telemetry.engine,
          extra: {
            code: 'PLAYER_ERROR',
            videoCodec: snap.telemetry.codecVideo,
            audioCodec: snap.telemetry.codecAudio,
            playMethod: snap.telemetry.isDirectPlay
              ? 'DirectPlay'
              : 'Transcode',
            isDolbyVision:
              snap.telemetry.hdrMode !== null &&
              snap.telemetry.hdrMode.toUpperCase().includes('DOVI'),
          },
        });
      }
    } else if (snap.state !== 'ERROR') {
      lastReportedPlayerError = null;
    }
  });
  cleanups.push(unsubPlayer);

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      try {
        cleanups[i]?.();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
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

export function createPreferencesService(
  store: PlatformKeyValueStore,
): UiPreferencesService {
  let saveQueue: Promise<void> = Promise.resolve();

  const load = async (): Promise<Partial<UserPreferences>> => {
    const raw = await store.get<unknown>(PREFERENCES_STORAGE_KEY);
    if (!raw) return {};
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Partial<UserPreferences>)
          : {};
      } catch {
        return {};
      }
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Partial<UserPreferences>;
    }
    return {};
  };

  const save = (patch: Partial<UserPreferences>): Promise<void> => {
    const run = saveQueue.then(async () => {
      const existing = await load().catch(() => ({}));
      const merged: Partial<UserPreferences> = {
        ...existing,
        ...patch,
      };
      await store.set(PREFERENCES_STORAGE_KEY, merged);
    });
    saveQueue = run.catch(() => undefined);
    return run;
  };

  return { load, save };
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
    sendPause: () => jellyfin.sendSyncPlayCommand({ command: 'Pause' }),
    sendUnpause: () => jellyfin.sendSyncPlayCommand({ command: 'Unpause' }),
    sendSeek: (positionMs: number) =>
      jellyfin.sendSyncPlayCommand({
        command: 'Seek',
        positionTicks: Math.max(0, Math.round(positionMs * SYNCPLAY_TICKS_PER_MS)),
      }),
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
  const preferences = createPreferencesService(platformStore);
  const initialPreferences = await preferences.load().catch(() => ({}));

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

  const unsubscribeSyncPlay = session.onSyncPlay((event) => {
    if (event.kind !== 'Command') return;
    const cmd = event.command.trim().toLowerCase();
    const targetMs =
      event.positionTicks !== null && Number.isFinite(event.positionTicks)
        ? Math.max(0, Math.round(event.positionTicks / SYNCPLAY_TICKS_PER_MS))
        : null;

    if (cmd === 'pause') {
      if (targetMs !== null) {
        void player.seekTo(targetMs);
      }
      void player.pause();
    } else if (cmd === 'unpause' || cmd === 'play') {
      if (targetMs !== null) {
        void player.seekTo(targetMs);
      }
      void player.play();
    } else if (cmd === 'seek') {
      if (targetMs !== null) {
        void player.seekTo(targetMs);
      }
    }
  });

  const lifecycle = createLifecycleService(platform);
  const syncPlay = createSyncPlayService(jellyfin);

  let telemetryClient: DebugTelemetryClient | undefined;
  let telemetry: UiTelemetryService = createDisabledTelemetryService();
  let cleanupTelemetryHooks: (() => void) | null = null;

  if (env.debugTelemetryEnabled === true) {
    const persistedBlockedUntilRaw = await Promise.resolve(
      stringStore.get(TELEMETRY_BLOCKED_UNTIL_KEY),
    ).catch(() => null);
    const persistedBlockedUntil = persistedBlockedUntilRaw
      ? Number(persistedBlockedUntilRaw)
      : 0;

    const circuitBreaker = new TelemetryCircuitBreaker({
      loadBlockedUntilMs: () =>
        Number.isFinite(persistedBlockedUntil) ? persistedBlockedUntil : 0,
      saveBlockedUntilMs: (untilMs) => {
        void Promise.resolve(
          stringStore.set(TELEMETRY_BLOCKED_UNTIL_KEY, String(untilMs)),
        ).catch(() => undefined);
      },
    });

    telemetryClient = new DebugTelemetryClient({
      enabled: true,
      baseUrl: env.debugTelemetryUrl ?? '',
      keyId: env.debugTelemetryKeyId ?? '',
      secret: env.debugTelemetrySecret ?? '',
      platform: mapTelemetryPlatform(platform.id, env.debugTelemetryPlatform),
      isTv: platform.id === 'tizen' || platform.id === 'webos',
      appVersion: APP_VERSION_NAME,
      deviceId: hashTelemetryDeviceId(deviceId),
      deviceName,
      os:
        platform.id === 'tizen'
          ? 'Tizen'
          : platform.id === 'webos'
            ? 'webOS'
            : 'Web',
      osVersion:
        typeof navigator !== 'undefined' ? navigator.userAgent : '',
      usernameProvider: async () => {
        const srv = await setup.getCurrentServer().catch(() => null);
        return srv?.user?.name ?? null;
      },
      fetchFn: adaptTelemetryFetch(options.fetchFn),
      randomBytes: browserRandomBytes,
      circuitBreaker,
    });

    telemetry = createTelemetryServiceAdapter(telemetryClient);
    cleanupTelemetryHooks = installTelemetryHooks(
      telemetryClient,
      telemetry,
      player,
    );
    void telemetryClient.sendSessionStartPing().catch(() => undefined);
  }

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
    preferences,
    telemetry,
  };

  if (shellLoader.isEnabled()) {
    await shellLoader.markBootSuccess().catch(() => undefined);
  }

  return {
    services,
    initialRoute,
    initialPreferences,
    capabilities,
    shellLoader,
    bandwidthEstimator,
    telemetryClient,
    dispose: () => {
      cleanupTelemetryHooks?.();
      cleanupTelemetryHooks = null;
      unsubscribeSyncPlay();
      session.stop();
      void player.dispose();
    },
  };
}
