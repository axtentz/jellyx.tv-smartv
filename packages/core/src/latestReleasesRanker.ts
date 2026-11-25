import { LATEST_RELEASES_CONSTANTS } from './constants';

export interface ReleaseCandidate<T = unknown> {
  id: string;
  item?: T;
  premiereDate?: string | Date | null;
  productionYear?: number | null;
  communityRating?: number | null;
  name: string;
}

export interface RankMoviesOptions {
  now?: string | Date;
  maxFutureDays?: number;
  limit?: number;
}

export interface RankSeriesOptions {
  now?: string | Date;
  maxFutureDays?: number;
  limit?: number;
}

interface RankedEntry<T> {
  candidate: ReleaseCandidate<T>;
  effectiveDateMs: number | null;
}

const MS_PER_DAY = 86_400_000;

function parseDateMs(value: string | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = new Date(trimmed).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function yearStartMs(year: number): number {
  const date = new Date(0);
  date.setFullYear(year, 0, 1);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function resolveNowInfo(now?: string | Date): { nowMs: number; nowYear: number } {
  const date =
    now instanceof Date
      ? now
      : now !== undefined
        ? new Date(now)
        : new Date();
  const nowMs = Number.isFinite(date.getTime()) ? date.getTime() : Date.now();
  const nowYear = Number.isFinite(date.getTime())
    ? date.getFullYear()
    : new Date().getFullYear();
  return { nowMs, nowYear };
}

function compareNullableDesc(a: number | null | undefined, b: number | null | undefined): number {
  const aValid = a !== null && a !== undefined && Number.isFinite(a);
  const bValid = b !== null && b !== undefined && Number.isFinite(b);
  if (aValid && bValid) {
    if (a! > b!) return -1;
    if (a! < b!) return 1;
    return 0;
  }
  if (aValid) return -1;
  if (bValid) return 1;
  return 0;
}

function compareRankedEntries<T>(a: RankedEntry<T>, b: RankedEntry<T>): number {
  const dateCmp = compareNullableDesc(a.effectiveDateMs, b.effectiveDateMs);
  if (dateCmp !== 0) return dateCmp;

  const yearCmp = compareNullableDesc(
    a.candidate.productionYear,
    b.candidate.productionYear,
  );
  if (yearCmp !== 0) return yearCmp;

  const ratingCmp = compareNullableDesc(
    a.candidate.communityRating,
    b.candidate.communityRating,
  );
  if (ratingCmp !== 0) return ratingCmp;

  const aName = a.candidate.name.toLowerCase();
  const bName = b.candidate.name.toLowerCase();
  if (aName < bName) return -1;
  if (aName > bName) return 1;
  return 0;
}

function unwrapCandidateItem<T>(candidate: ReleaseCandidate<T>): T {
  return candidate.item !== undefined ? candidate.item : (candidate as unknown as T);
}

/**
 * Ranks movies by effective premiere date (falling back to `productionYear`),
 * filtering out releases further than `maxFutureDays` in the future.
 */
export function rankMovies<T>(
  candidates: readonly ReleaseCandidate<T>[],
  options: RankMoviesOptions = {},
): T[] {
  const { nowMs, nowYear } = resolveNowInfo(options.now);
  const maxFutureDays =
    options.maxFutureDays ?? LATEST_RELEASES_CONSTANTS.movieMaxFutureDays;
  const limit = Math.max(
    0,
    options.limit ?? LATEST_RELEASES_CONSTANTS.defaultLimit,
  );
  const maxAllowedMs = nowMs + maxFutureDays * MS_PER_DAY;

  const seenIds = new Set<string>();
  const ranked: RankedEntry<T>[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);

    const premiereMs = parseDateMs(candidate.premiereDate);
    const productionYear = candidate.productionYear ?? null;

    const isFuturePremiere = premiereMs !== null && premiereMs > maxAllowedMs;
    const isFutureYearOnly =
      premiereMs === null && productionYear !== null && productionYear > nowYear;
    if (isFuturePremiere || isFutureYearOnly) {
      continue;
    }

    let effectiveDateMs: number | null = premiereMs;
    if (
      effectiveDateMs === null &&
      productionYear !== null &&
      productionYear >= LATEST_RELEASES_CONSTANTS.minMovieYear &&
      productionYear <= nowYear
    ) {
      effectiveDateMs = yearStartMs(productionYear);
    }

    ranked.push({ candidate, effectiveDateMs });
  }

  ranked.sort(compareRankedEntries);
  return ranked.slice(0, limit).map((entry) => unwrapCandidateItem(entry.candidate));
}

function lookupEpisodeDate(
  map:
    | Readonly<Record<string, string | Date | null | undefined>>
    | ReadonlyMap<string, string | Date | null | undefined>,
  seriesId: string,
): number | null {
  const raw =
    map instanceof Map
      ? map.get(seriesId)
      : (map as Readonly<Record<string, string | Date | null | undefined>>)[seriesId];
  return parseDateMs(raw);
}

/**
 * Ranks TV series by the latest valid air date between series premiere and
 * latest episode air date, filtering out unreleased far-future series.
 */
export function rankSeries<T>(
  seriesCandidates: readonly ReleaseCandidate<T>[],
  latestEpisodeDateBySeriesId:
    | Readonly<Record<string, string | Date | null | undefined>>
    | ReadonlyMap<string, string | Date | null | undefined>,
  options: RankSeriesOptions = {},
): T[] {
  const { nowMs, nowYear } = resolveNowInfo(options.now);
  const maxFutureDays =
    options.maxFutureDays ?? LATEST_RELEASES_CONSTANTS.seriesMaxFutureDays;
  const limit = Math.max(
    0,
    options.limit ?? LATEST_RELEASES_CONSTANTS.defaultLimit,
  );
  const maxAllowedMs = nowMs + maxFutureDays * MS_PER_DAY;

  const seenIds = new Set<string>();
  const ranked: RankedEntry<T>[] = [];

  for (let i = 0; i < seriesCandidates.length; i += 1) {
    const candidate = seriesCandidates[i]!;
    if (seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);

    const premiereMs = parseDateMs(candidate.premiereDate);
    const episodeMs = lookupEpisodeDate(latestEpisodeDateBySeriesId, candidate.id);

    const validSeriesMs =
      premiereMs !== null && premiereMs <= maxAllowedMs ? premiereMs : null;
    const validEpisodeMs =
      episodeMs !== null && episodeMs <= maxAllowedMs ? episodeMs : null;

    if (
      premiereMs !== null &&
      premiereMs > maxAllowedMs &&
      validEpisodeMs === null
    ) {
      continue;
    }

    let fallbackYearMs: number | null = null;
    const productionYear = candidate.productionYear ?? null;
    if (
      productionYear !== null &&
      productionYear >= LATEST_RELEASES_CONSTANTS.minSeriesYear &&
      productionYear <= nowYear
    ) {
      fallbackYearMs = yearStartMs(productionYear);
    }

    let effectiveDateMs: number | null = null;
    if (validSeriesMs !== null && validEpisodeMs !== null) {
      effectiveDateMs = Math.max(validSeriesMs, validEpisodeMs);
    } else if (validSeriesMs !== null) {
      effectiveDateMs = validSeriesMs;
    } else if (validEpisodeMs !== null) {
      effectiveDateMs = validEpisodeMs;
    } else {
      effectiveDateMs = fallbackYearMs;
    }

    ranked.push({ candidate, effectiveDateMs });
  }

  ranked.sort(compareRankedEntries);
  return ranked.slice(0, limit).map((entry) => unwrapCandidateItem(entry.candidate));
}
