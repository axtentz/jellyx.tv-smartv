import type {
  DeepLinkIntent,
  DeepLinkKind,
  PlatformCapabilities,
  RamProfileTier,
} from '../types';

export const LOW_RAM_MAX_MB = 1536;
export const MEDIUM_RAM_MAX_MB = 3499;
export const DEFAULT_FALLBACK_RAM_MB = 1536;

export interface GlobalLike {
  [key: string]: unknown;
  window?: GlobalLike;
  document?: DocumentLike;
  navigator?: NavigatorLike;
  location?: { search?: string; hash?: string; href?: string };
  matchMedia?: (query: string) => { matches: boolean };
  indexedDB?: IDBFactory;
  localStorage?: Storage;
  close?: () => void;
  tizen?: unknown;
  webapis?: unknown;
  webOS?: unknown;
  PalmSystem?: unknown;
  addEventListener?: (
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
}

export interface DocumentLike {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener?: (
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (event: unknown) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
}

export interface NavigatorLike {
  userAgent?: string;
  deviceMemory?: number;
  mediaCapabilities?: {
    decodingInfo?: (config: unknown) => Promise<{
      supported?: boolean;
      smooth?: boolean;
      powerEfficient?: boolean;
    }>;
  };
}

/**
 * Safely returns the host global object without relying on ES2020 globalThis.
 */
export function getGlobalObject(override?: Record<string, unknown>): GlobalLike {
  if (override) {
    return override as GlobalLike;
  }
  if (typeof window !== 'undefined') {
    return window as unknown as GlobalLike;
  }
  if (typeof self !== 'undefined') {
    return self as unknown as GlobalLike;
  }
  if (typeof global !== 'undefined') {
    return global as unknown as GlobalLike;
  }
  return {};
}

export function classifyRamTier(totalRamMb: number): RamProfileTier {
  if (totalRamMb <= LOW_RAM_MAX_MB) {
    return 'LOW';
  }
  if (totalRamMb <= MEDIUM_RAM_MAX_MB) {
    return 'MEDIUM';
  }
  return 'HIGH';
}

export function isLowRamMb(totalRamMb: number): boolean {
  return totalRamMb <= LOW_RAM_MAX_MB;
}

export function createDefaultCapabilities(
  overrides?: Partial<PlatformCapabilities>,
): PlatformCapabilities {
  const totalRamMb =
    overrides && typeof overrides.totalRamMb === 'number' && overrides.totalRamMb > 0
      ? Math.round(overrides.totalRamMb)
      : DEFAULT_FALLBACK_RAM_MB;
  const base: PlatformCapabilities = {
    supportsDolbyVision: false,
    supportsHdr10Plus: false,
    supportsHdr10: false,
    supports4kHevcHw: false,
    isLowRamDevice: isLowRamMb(totalRamMb),
    totalRamMb,
    supportsTrueHd: false,
    supportsDts: false,
    supportsAtmos: false,
    requiresMp4ForDolbyVision: false,
  };
  if (!overrides) {
    return base;
  }
  return {
    ...base,
    ...overrides,
    totalRamMb:
      typeof overrides.totalRamMb === 'number' && overrides.totalRamMb > 0
        ? Math.round(overrides.totalRamMb)
        : base.totalRamMb,
    isLowRamDevice:
      typeof overrides.isLowRamDevice === 'boolean'
        ? overrides.isLowRamDevice
        : isLowRamMb(
            typeof overrides.totalRamMb === 'number' && overrides.totalRamMb > 0
              ? Math.round(overrides.totalRamMb)
              : base.totalRamMb,
          ),
  };
}

function normalizeKind(rawKind: unknown): DeepLinkKind {
  if (typeof rawKind !== 'string') {
    return 'unknown';
  }
  const normalized = rawKind.trim().toLowerCase();
  if (normalized === 'movie' || normalized === 'film') {
    return 'movie';
  }
  if (normalized === 'show' || normalized === 'series' || normalized === 'tv') {
    return 'show';
  }
  if (normalized === 'episode') {
    return 'episode';
  }
  if (normalized === 'channel' || normalized === 'live' || normalized === 'livetv') {
    return 'channel';
  }
  if (normalized === 'search') {
    return 'search';
  }
  return 'unknown';
}

function parseQueryString(search: string): Record<string, string> {
  const result: Record<string, string> = {};
  const trimmed = search.replace(/^[?#]/, '');
  if (!trimmed) {
    return result;
  }
  const pairs = trimmed.split('&');
  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    if (!pair) {
      continue;
    }
    const eqIndex = pair.indexOf('=');
    const rawKey = eqIndex >= 0 ? pair.slice(0, eqIndex) : pair;
    const rawVal = eqIndex >= 0 ? pair.slice(eqIndex + 1) : '';
    try {
      const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      const val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      if (key) {
        result[key] = val;
      }
    } catch {
      if (rawKey) {
        result[rawKey] = rawVal;
      }
    }
  }
  return result;
}

function parseFromString(rawStr: string): DeepLinkIntent | null {
  const trimmed = rawStr.trim();
  if (!trimmed) {
    return null;
  }

  // Try JSON object/string first if it looks like JSON
  if (
    (trimmed.charAt(0) === '{' && trimmed.charAt(trimmed.length - 1) === '}') ||
    (trimmed.charAt(0) === '"' && trimmed.charAt(trimmed.length - 1) === '"')
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const nested = normalizeDeepLinkIntent(parsed);
      if (nested) {
        return { ...nested, raw: nested.raw || trimmed };
      }
    } catch {
      // Fall through to URL/query parsing
    }
  }

  // Query string only: ?kind=movie&itemId=123 or kind=movie&itemId=123
  if (trimmed.charAt(0) === '?' || (trimmed.indexOf('://') === -1 && trimmed.indexOf('=') >= 0)) {
    const params = parseQueryString(trimmed);
    return buildIntentFromRecord(params, trimmed);
  }

  // URI scheme: jellyx://movie/abc123 or https://tv.jellyx.local/show/xyz?itemId=...
  const schemeIdx = trimmed.indexOf('://');
  if (schemeIdx > 0) {
    const afterScheme = trimmed.slice(schemeIdx + 3);
    const qIdx = afterScheme.indexOf('?');
    const pathPart = qIdx >= 0 ? afterScheme.slice(0, qIdx) : afterScheme;
    const queryPart = qIdx >= 0 ? afterScheme.slice(qIdx + 1) : '';
    const segments = pathPart.split('/').filter(function (s) {
      return s.length > 0;
    });

    const params = queryPart ? parseQueryString(queryPart) : {};
    if (segments.length > 0) {
      // Skip hostname if http/https
      const protocol = trimmed.slice(0, schemeIdx).toLowerCase();
      const routeSegments =
        (protocol === 'http' || protocol === 'https') && segments.length > 1
          ? segments.slice(1)
          : segments;

      if (routeSegments.length >= 2 && routeSegments[0]) {
        const kind = normalizeKind(routeSegments[0]);
        if (kind === 'search') {
          return {
            kind: 'search',
            query: params['q'] || params['query'] || routeSegments[1],
            raw: trimmed,
          };
        }
        if (kind !== 'unknown') {
          return {
            kind,
            itemId: params['itemId'] || params['id'] || routeSegments[1],
            raw: trimmed,
          };
        }
      } else if (routeSegments.length === 1 && routeSegments[0]) {
        const maybeKind = normalizeKind(routeSegments[0]);
        if (maybeKind === 'search') {
          return {
            kind: 'search',
            query: params['q'] || params['query'] || params['search'],
            raw: trimmed,
          };
        }
      }
    }

    const fromParams = buildIntentFromRecord(params, trimmed);
    if (fromParams) {
      return fromParams;
    }
    return { kind: 'unknown', raw: trimmed };
  }

  // Plain opaque item ID fallback
  return {
    kind: 'unknown',
    itemId: trimmed,
    raw: trimmed,
  };
}

function buildIntentFromRecord(
  record: Record<string, unknown>,
  rawFallback?: string,
): DeepLinkIntent | null {
  const nestedTarget =
    record['contentTarget'] ||
    record['target'] ||
    record['deepLink'] ||
    record['deeplink'] ||
    record['uri'] ||
    record['url'] ||
    record['values'] ||
    record['payload'];

  if (typeof nestedTarget === 'string' && nestedTarget.trim().length > 0) {
    const parsedTarget = parseFromString(nestedTarget);
    if (parsedTarget && (parsedTarget.kind !== 'unknown' || parsedTarget.itemId || parsedTarget.query)) {
      return parsedTarget;
    }
  } else if (nestedTarget && typeof nestedTarget === 'object') {
    const parsedNested = normalizeDeepLinkIntent(nestedTarget);
    if (parsedNested) {
      return parsedNested;
    }
  }

  const rawQuery = record['query'] ?? record['q'] ?? record['search'] ?? record['searchTerm'];
  const rawItemId =
    record['itemId'] ?? record['contentId'] ?? record['id'] ?? record['mediaId'];
  const rawKind = record['kind'] ?? record['type'] ?? record['mediaType'];

  const query = typeof rawQuery === 'string' && rawQuery.trim() ? rawQuery.trim() : undefined;
  const itemId =
    typeof rawItemId === 'string' && rawItemId.trim()
      ? rawItemId.trim()
      : typeof rawItemId === 'number'
        ? String(rawItemId)
        : undefined;

  let kind = normalizeKind(rawKind);
  if (kind === 'unknown' && query && !itemId) {
    kind = 'search';
  }

  if (kind === 'unknown' && !itemId && !query) {
    return null;
  }

  const intent: DeepLinkIntent = { kind };
  if (itemId !== undefined) {
    intent.itemId = itemId;
  }
  if (query !== undefined) {
    intent.query = query;
  }
  if (rawFallback !== undefined) {
    intent.raw = rawFallback;
  }
  return intent;
}

/**
 * Normalizes a string, URL, JSON payload, or object into a structured DeepLinkIntent.
 */
export function normalizeDeepLinkIntent(input: unknown): DeepLinkIntent | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (typeof input === 'string') {
    return parseFromString(input);
  }
  if (typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(record);
    } catch {
      serialized = undefined;
    }
    return buildIntentFromRecord(record, serialized);
  }
  return null;
}

export async function probeWebMediaCapabilities(
  globalObj: GlobalLike,
): Promise<{
  supportsHdr10: boolean;
  supports4kHevcHw: boolean;
  supportsDolbyVision: boolean;
  totalRamMb: number;
}> {
  let supportsHdr10 = false;
  if (typeof globalObj.matchMedia === 'function') {
    try {
      supportsHdr10 =
        Boolean(globalObj.matchMedia('(dynamic-range: high)').matches) ||
        Boolean(globalObj.matchMedia('(video-dynamic-range: high)').matches);
    } catch {
      supportsHdr10 = false;
    }
  }

  let supports4kHevcHw = false;
  let supportsDolbyVision = false;
  const mediaCaps = globalObj.navigator && globalObj.navigator.mediaCapabilities;
  if (mediaCaps && typeof mediaCaps.decodingInfo === 'function') {
    try {
      const hevcRes = await mediaCaps.decodingInfo({
        type: 'media-source',
        video: {
          contentType: 'video/mp4; codecs="hvc1.1.6.L153.B0"',
          width: 3840,
          height: 2160,
          bitrate: 25000000,
          framerate: 60,
        },
      });
      supports4kHevcHw = Boolean(
        hevcRes && hevcRes.supported && hevcRes.powerEfficient !== false,
      );
    } catch {
      supports4kHevcHw = false;
    }

    try {
      const dvRes = await mediaCaps.decodingInfo({
        type: 'media-source',
        video: {
          contentType: 'video/mp4; codecs="dvhe.05.06"',
          width: 3840,
          height: 2160,
          bitrate: 25000000,
          framerate: 24,
        },
      });
      supportsDolbyVision = Boolean(dvRes && dvRes.supported);
    } catch {
      supportsDolbyVision = false;
    }
  }

  const deviceMemGb =
    globalObj.navigator && typeof globalObj.navigator.deviceMemory === 'number'
      ? globalObj.navigator.deviceMemory
      : undefined;
  const totalRamMb =
    deviceMemGb && deviceMemGb > 0
      ? Math.round(deviceMemGb * 1024)
      : DEFAULT_FALLBACK_RAM_MB;

  return {
    supportsHdr10,
    supports4kHevcHw,
    supportsDolbyVision,
    totalRamMb,
  };
}
