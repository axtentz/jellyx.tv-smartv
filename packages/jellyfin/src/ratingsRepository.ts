import constants from "../../../spec/constants.json";
import { MemoryKeyValueStore } from "./setupRepository";
import type {
  HttpFetchFn,
  KeyValueStore,
  RatingSummary,
  RottenTomatoesStatus,
} from "./types";

const RT_FRESH_THRESHOLD = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const RATINGS_CACHE_TTL_MS = constants.ratings.cacheTtlDays * MS_PER_DAY;
const DEFAULT_RATINGS_TIMEOUT_MS = 5_000;
const CACHE_KEY_PREFIX = "jellyx:ratings:";

export interface RatingsRepositoryConfig {
  store?: KeyValueStore;
  ratingsProxyUrl?: string;
  omdbApiKey?: string;
  tmdbApiKey?: string;
  mdblistApiKey?: string;
  fetchFn?: HttpFetchFn;
  timeoutMs?: number;
  clockMs?: () => number;
}

export interface EnrichedRatingsRequest {
  itemId: string;
  communityRating?: number | null;
  criticRating?: number | null;
  providerIds?: Record<string, string>;
  isSeries?: boolean;
}

interface CachedRatingsRecord {
  imdbRating: number | null;
  tmdbPercentage: number | null;
  rtCriticPercentage: number | null;
  rtAudiencePercentage: number | null;
  updatedAtEpochMs: number;
}

function defaultFetch(): HttpFetchFn {
  if (typeof globalThis.fetch !== "function") {
    throw new Error("Global fetch is not available; provide fetchFn in RatingsRepositoryConfig.");
  }
  return (input: string, init?: RequestInit) => globalThis.fetch(input, init);
}

function clampPercentage(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function computeRtStatus(percentage: number | null): RottenTomatoesStatus | null {
  if (percentage === null) return null;
  return percentage >= RT_FRESH_THRESHOLD ? "FRESH" : "ROTTEN";
}

function findProviderId(
  providerIds: Record<string, string> | undefined,
  keyName: string
): string | undefined {
  if (!providerIds) return undefined;
  const target = keyName.toLowerCase();
  const keys = Object.keys(providerIds);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (key && key.toLowerCase() === target) {
      const val = providerIds[key];
      if (val && val.trim().length > 0) {
        return val.trim();
      }
    }
  }
  return undefined;
}

function deriveTmdbFromCommunity(
  communityRating: number | null | undefined,
  tmdbId: string | undefined
): number | null {
  if (!tmdbId || communityRating === null || communityRating === undefined) {
    return null;
  }
  if (!Number.isFinite(communityRating) || communityRating <= 0) {
    return null;
  }
  return clampPercentage(communityRating * 10);
}

function mergeRatings(native: RatingSummary, cached: CachedRatingsRecord): RatingSummary {
  const rtCriticPercentage = cached.rtCriticPercentage ?? native.rtCriticPercentage;
  return {
    imdbRating: cached.imdbRating ?? native.imdbRating,
    tmdbPercentage: cached.tmdbPercentage ?? native.tmdbPercentage,
    rtCriticPercentage,
    rtCriticStatus: computeRtStatus(rtCriticPercentage),
    rtAudiencePercentage: cached.rtAudiencePercentage,
  };
}

function buildProxyUrl(
  baseProxyUrl: string,
  params: { imdbId?: string; tmdbId?: string; mediaType: "movie" | "tv" }
): string {
  const queryParts: string[] = [`type=${encodeURIComponent(params.mediaType)}`];
  if (params.imdbId) {
    queryParts.push(`imdbId=${encodeURIComponent(params.imdbId)}`);
  }
  if (params.tmdbId) {
    queryParts.push(`tmdbId=${encodeURIComponent(params.tmdbId)}`);
  }
  const separator = baseProxyUrl.indexOf("?") >= 0 ? "&" : "?";
  return `${baseProxyUrl.trim()}${separator}${queryParts.join("&")}`;
}

export class RatingsRepository {
  private readonly store: KeyValueStore;
  private readonly ratingsProxyUrl: string;
  private readonly omdbApiKey: string;
  private readonly tmdbApiKey: string;
  private readonly mdblistApiKey: string;
  private readonly fetchFn: HttpFetchFn;
  private readonly timeoutMs: number;
  private readonly clockMs: () => number;

  constructor(config: RatingsRepositoryConfig = {}) {
    this.store = config.store ?? new MemoryKeyValueStore();
    this.ratingsProxyUrl = (config.ratingsProxyUrl ?? "").trim();
    this.omdbApiKey = (config.omdbApiKey ?? "").trim();
    this.tmdbApiKey = (config.tmdbApiKey ?? "").trim();
    this.mdblistApiKey = (config.mdblistApiKey ?? "").trim();
    this.fetchFn = config.fetchFn ?? defaultFetch();
    this.timeoutMs = config.timeoutMs ?? DEFAULT_RATINGS_TIMEOUT_MS;
    this.clockMs = config.clockMs ?? (() => Date.now());
  }

  /**
   * Immediate (0 ms) extraction of native Jellyfin ratings.
   */
  extractNativeRatings(
    communityRating?: number | null,
    criticRating?: number | null
  ): RatingSummary {
    const imdbRating =
      typeof communityRating === "number" && Number.isFinite(communityRating)
        ? communityRating
        : null;
    const rtCriticPercentage =
      typeof criticRating === "number" && Number.isFinite(criticRating)
        ? clampPercentage(criticRating)
        : null;

    return {
      imdbRating,
      tmdbPercentage: null,
      rtCriticPercentage,
      rtCriticStatus: computeRtStatus(rtCriticPercentage),
      rtAudiencePercentage: null,
    };
  }

  /**
   * Returns enriched ratings using 7-day cache + OCI micro-proxy or direct APIs.
   */
  async getEnrichedRatings(request: EnrichedRatingsRequest): Promise<RatingSummary> {
    const native = this.extractNativeRatings(request.communityRating, request.criticRating);
    const cacheKey = `${CACHE_KEY_PREFIX}${request.itemId}`;
    const now = this.clockMs();

    const cached = await this.readCachedRatings(cacheKey);
    if (cached && now - cached.updatedAtEpochMs <= RATINGS_CACHE_TTL_MS) {
      return mergeRatings(native, cached);
    }

    const imdbId = findProviderId(request.providerIds, "Imdb");
    const tmdbId = findProviderId(request.providerIds, "Tmdb");
    const isSeries = request.isSeries ?? false;

    const hasProxy = this.ratingsProxyUrl.length > 0;
    const hasDirectKeys =
      this.omdbApiKey.length > 0 ||
      this.tmdbApiKey.length > 0 ||
      this.mdblistApiKey.length > 0;

    if ((!hasProxy && !hasDirectKeys) || (!imdbId && !tmdbId)) {
      return {
        ...native,
        tmdbPercentage:
          native.tmdbPercentage ?? deriveTmdbFromCommunity(request.communityRating, tmdbId),
      };
    }

    let imdbRating = native.imdbRating;
    let rtCriticPercentage = native.rtCriticPercentage;
    let rtAudiencePercentage = native.rtAudiencePercentage;
    let tmdbPercentage = native.tmdbPercentage;

    let proxySucceeded = false;
    if (hasProxy) {
      const proxied = await this.fetchProxyRatings(imdbId, tmdbId, isSeries);
      if (proxied) {
        const hasAnyProxyRating =
          proxied.imdbRating !== null ||
          proxied.rtCriticPercentage !== null ||
          proxied.rtAudiencePercentage !== null ||
          proxied.tmdbPercentage !== null;
        if (hasAnyProxyRating) {
          proxySucceeded = true;
          if (proxied.imdbRating !== null) imdbRating = proxied.imdbRating;
          if (proxied.rtCriticPercentage !== null) rtCriticPercentage = proxied.rtCriticPercentage;
          if (proxied.rtAudiencePercentage !== null) {
            rtAudiencePercentage = proxied.rtAudiencePercentage;
          }
          if (proxied.tmdbPercentage !== null) tmdbPercentage = proxied.tmdbPercentage;
        }
      }
    }

    if (!proxySucceeded && hasDirectKeys) {
      if (this.omdbApiKey && imdbId) {
        const omdb = await this.fetchOmdbRatings(imdbId);
        if (omdb) {
          if (omdb.imdbRating !== null) imdbRating = omdb.imdbRating;
          if (omdb.rtCriticPercentage !== null) rtCriticPercentage = omdb.rtCriticPercentage;
          if (omdb.rtAudiencePercentage !== null) {
            rtAudiencePercentage = omdb.rtAudiencePercentage;
          }
        }
      }

      if (this.mdblistApiKey && imdbId) {
        const mdblist = await this.fetchMdblistRatings(imdbId);
        if (mdblist) {
          if (imdbRating === null && mdblist.imdbRating !== null) {
            imdbRating = mdblist.imdbRating;
          }
          if (rtCriticPercentage === null && mdblist.rtCriticPercentage !== null) {
            rtCriticPercentage = mdblist.rtCriticPercentage;
          }
          if (rtAudiencePercentage === null && mdblist.rtAudiencePercentage !== null) {
            rtAudiencePercentage = mdblist.rtAudiencePercentage;
          }
          if (tmdbPercentage === null && mdblist.tmdbPercentage !== null) {
            tmdbPercentage = mdblist.tmdbPercentage;
          }
        }
      }

      if (tmdbPercentage === null && this.tmdbApiKey && tmdbId) {
        tmdbPercentage = await this.fetchTmdbPercentage(tmdbId, isSeries);
      }
    }

    if (tmdbPercentage === null) {
      tmdbPercentage = deriveTmdbFromCommunity(request.communityRating, tmdbId);
    }

    const record: CachedRatingsRecord = {
      imdbRating,
      tmdbPercentage,
      rtCriticPercentage,
      rtAudiencePercentage,
      updatedAtEpochMs: now,
    };

    try {
      await this.store.set(cacheKey, JSON.stringify(record));
    } catch {
      // Cache persistence failures must not break ratings resolution.
    }

    return {
      imdbRating,
      tmdbPercentage,
      rtCriticPercentage,
      rtCriticStatus: computeRtStatus(rtCriticPercentage),
      rtAudiencePercentage,
    };
  }

  private async readCachedRatings(cacheKey: string): Promise<CachedRatingsRecord | null> {
    try {
      const raw = await this.store.get(cacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CachedRatingsRecord>;
      if (typeof parsed.updatedAtEpochMs !== "number") return null;
      return {
        imdbRating: typeof parsed.imdbRating === "number" ? parsed.imdbRating : null,
        tmdbPercentage: typeof parsed.tmdbPercentage === "number" ? parsed.tmdbPercentage : null,
        rtCriticPercentage:
          typeof parsed.rtCriticPercentage === "number" ? parsed.rtCriticPercentage : null,
        rtAudiencePercentage:
          typeof parsed.rtAudiencePercentage === "number" ? parsed.rtAudiencePercentage : null,
        updatedAtEpochMs: parsed.updatedAtEpochMs,
      };
    } catch {
      return null;
    }
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    if (controller && this.timeoutMs > 0) {
      timerId = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);
    }

    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller ? controller.signal : undefined,
      });
      if (!response.ok) return null;
      return (await response.json()) as T;
    } catch {
      return null;
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  }

  private async fetchProxyRatings(
    imdbId: string | undefined,
    tmdbId: string | undefined,
    isSeries: boolean
  ): Promise<RatingSummary | null> {
    const url = buildProxyUrl(this.ratingsProxyUrl, {
      imdbId,
      tmdbId,
      mediaType: isSeries ? "tv" : "movie",
    });

    interface ProxyPayload {
      imdbRating?: number | null;
      tmdbPercentage?: number | null;
      rtCriticPercentage?: number | null;
      rtAudiencePercentage?: number | null;
    }

    const json = await this.fetchJson<ProxyPayload>(url);
    if (!json) return null;

    const rtCritic =
      typeof json.rtCriticPercentage === "number" && Number.isFinite(json.rtCriticPercentage)
        ? clampPercentage(json.rtCriticPercentage)
        : null;

    return {
      imdbRating:
        typeof json.imdbRating === "number" && Number.isFinite(json.imdbRating)
          ? json.imdbRating
          : null,
      tmdbPercentage:
        typeof json.tmdbPercentage === "number" && Number.isFinite(json.tmdbPercentage)
          ? clampPercentage(json.tmdbPercentage)
          : null,
      rtCriticPercentage: rtCritic,
      rtCriticStatus: computeRtStatus(rtCritic),
      rtAudiencePercentage:
        typeof json.rtAudiencePercentage === "number" && Number.isFinite(json.rtAudiencePercentage)
          ? clampPercentage(json.rtAudiencePercentage)
          : null,
    };
  }

  private async fetchOmdbRatings(imdbId: string): Promise<RatingSummary | null> {
    interface OmdbPayload {
      Response?: string;
      imdbRating?: string;
      Ratings?: Array<{ Source?: string; Value?: string }>;
    }

    const url = `https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(this.omdbApiKey)}`;
    const json = await this.fetchJson<OmdbPayload>(url);
    if (!json || json.Response === "False") return null;

    const parsedImdb = json.imdbRating ? Number(json.imdbRating) : NaN;
    const imdbRating = Number.isFinite(parsedImdb) ? parsedImdb : null;

    let rtCriticPercentage: number | null = null;
    const ratings = json.Ratings ?? [];
    for (let i = 0; i < ratings.length; i += 1) {
      const entry = ratings[i];
      if (entry && entry.Source === "Rotten Tomatoes" && entry.Value) {
        const cleaned = Number(entry.Value.replace("%", "").trim());
        if (Number.isFinite(cleaned)) {
          rtCriticPercentage = clampPercentage(cleaned);
        }
      }
    }

    return {
      imdbRating,
      tmdbPercentage: null,
      rtCriticPercentage,
      rtCriticStatus: computeRtStatus(rtCriticPercentage),
      rtAudiencePercentage: null,
    };
  }

  private async fetchMdblistRatings(imdbId: string): Promise<RatingSummary | null> {
    interface MdblistPayload {
      ratings?: Array<{ source?: string; value?: number }>;
    }

    const url = `https://mdblist.com/api/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(this.mdblistApiKey)}`;
    const json = await this.fetchJson<MdblistPayload>(url);
    if (!json || !Array.isArray(json.ratings)) return null;

    let imdbRating: number | null = null;
    let rtCriticPercentage: number | null = null;
    let rtAudiencePercentage: number | null = null;
    let tmdbPercentage: number | null = null;

    for (let i = 0; i < json.ratings.length; i += 1) {
      const entry = json.ratings[i];
      if (!entry || typeof entry.value !== "number" || !Number.isFinite(entry.value)) continue;
      switch (entry.source) {
        case "imdb":
          imdbRating = entry.value;
          break;
        case "tomatoes":
          rtCriticPercentage = clampPercentage(entry.value);
          break;
        case "tomatoesaudience":
          rtAudiencePercentage = clampPercentage(entry.value);
          break;
        case "tmdb":
          tmdbPercentage = clampPercentage(entry.value);
          break;
      }
    }

    return {
      imdbRating,
      tmdbPercentage,
      rtCriticPercentage,
      rtCriticStatus: computeRtStatus(rtCriticPercentage),
      rtAudiencePercentage,
    };
  }

  private async fetchTmdbPercentage(tmdbId: string, isSeries: boolean): Promise<number | null> {
    const primaryType = isSeries ? "tv" : "movie";
    const fallbackType = isSeries ? "movie" : "tv";
    const primary = await this.fetchTmdbEndpointPercentage(primaryType, tmdbId);
    if (primary !== null) return primary;
    return this.fetchTmdbEndpointPercentage(fallbackType, tmdbId);
  }

  private async fetchTmdbEndpointPercentage(
    mediaType: "movie" | "tv",
    tmdbId: string
  ): Promise<number | null> {
    interface TmdbPayload {
      vote_average?: number;
    }
    const url = `https://api.themoviedb.org/3/${mediaType}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(this.tmdbApiKey)}`;
    const json = await this.fetchJson<TmdbPayload>(url);
    if (!json || typeof json.vote_average !== "number" || !Number.isFinite(json.vote_average)) {
      return null;
    }
    if (json.vote_average <= 0) return null;
    return clampPercentage(json.vote_average * 10);
  }
}
