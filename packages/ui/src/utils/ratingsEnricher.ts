import type { BaseItemDto, RatingSummary, RatingsRepository } from '@jellyx/jellyfin';

const DEFAULT_CONCURRENCY = 3;
const DEFAULT_MAX_ITEMS = 60;
const DEFAULT_BATCH_SIZE = 4;

function hasProviderIdKey(
  providerIds: Record<string, string> | undefined,
  keyName: string,
): boolean {
  if (!providerIds) return false;
  const target = keyName.toLowerCase();
  const keys = Object.keys(providerIds);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (key && key.toLowerCase() === target) {
      const value = providerIds[key];
      if (typeof value === 'string' && value.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

function clampPercentage(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Immediate (0 ms) extraction of ratings available directly on a Jellyfin BaseItemDto.
 * Matches Android TV RatingsRepositoryImpl.kt: derives TMDb % from CommunityRating * 10
 * whenever ProviderIds contains a non-empty `Tmdb` key (case-insensitive).
 */
export function extractCardRatings(item: BaseItemDto): Partial<RatingSummary> {
  const communityRating =
    typeof item.CommunityRating === 'number' &&
    Number.isFinite(item.CommunityRating) &&
    item.CommunityRating > 0
      ? item.CommunityRating
      : null;

  const rtCriticPercentage =
    typeof item.CriticRating === 'number' && Number.isFinite(item.CriticRating)
      ? clampPercentage(item.CriticRating)
      : null;

  const rtCriticStatus =
    rtCriticPercentage === null
      ? null
      : rtCriticPercentage >= 60
        ? 'FRESH'
        : 'ROTTEN';

  const hasTmdb = hasProviderIdKey(item.ProviderIds, 'Tmdb');
  const tmdbPercentage =
    hasTmdb && communityRating !== null ? clampPercentage(communityRating * 10) : null;

  return {
    imdbRating: communityRating,
    tmdbPercentage,
    rtCriticPercentage,
    rtCriticStatus,
    rtAudiencePercentage: null,
  };
}

/**
 * Merges immediate native card ratings with asynchronously enriched ratings.
 * Enriched values take precedence when present.
 */
export function mergeCardRatings(
  item: BaseItemDto,
  enriched?: Partial<RatingSummary> | null,
): Partial<RatingSummary> {
  const base = extractCardRatings(item);
  if (!enriched) return base;

  const rtCriticPercentage =
    enriched.rtCriticPercentage ?? base.rtCriticPercentage ?? null;
  const rtCriticStatus =
    enriched.rtCriticStatus ??
    (rtCriticPercentage === null
      ? base.rtCriticStatus ?? null
      : rtCriticPercentage >= 60
        ? 'FRESH'
        : 'ROTTEN');

  return {
    imdbRating: enriched.imdbRating ?? base.imdbRating ?? null,
    tmdbPercentage: enriched.tmdbPercentage ?? base.tmdbPercentage ?? null,
    rtCriticPercentage,
    rtCriticStatus,
    rtAudiencePercentage:
      enriched.rtAudiencePercentage ?? base.rtAudiencePercentage ?? null,
  };
}

export interface EnrichItemsRatingsOptions {
  readonly concurrency?: number;
  readonly maxItems?: number;
  readonly batchSize?: number;
}

/**
 * Progressively enriches ratings for a list of catalog items.
 * Matches SearchViewModel.kt: concurrency 3, max 60 items, batch flush every 4 items,
 * and graceful abort via AbortSignal on screen/query cleanup.
 */
export async function enrichItemsRatings(
  items: readonly BaseItemDto[],
  ratingsRepo: RatingsRepository | undefined,
  onBatchUpdate: (batch: Record<string, RatingSummary>) => void,
  signal?: AbortSignal,
  options: EnrichItemsRatingsOptions = {},
): Promise<void> {
  if (!ratingsRepo || items.length === 0 || signal?.aborted) return;

  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const maxItems = Math.max(1, options.maxItems ?? DEFAULT_MAX_ITEMS);
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);

  const candidates = items
    .filter((item) => {
      if (!item?.Id) return false;
      const type = item.Type;
      return type === 'Movie' || type === 'Series';
    })
    .slice(0, maxItems);

  if (candidates.length === 0) return;

  let nextIndex = 0;
  let pendingBatch: Record<string, RatingSummary> = {};
  let pendingCount = 0;

  const flush = (): void => {
    if (pendingCount === 0 || signal?.aborted) return;
    const snapshot = pendingBatch;
    pendingBatch = {};
    pendingCount = 0;
    onBatchUpdate(snapshot);
  };

  const worker = async (): Promise<void> => {
    while (!signal?.aborted) {
      const idx = nextIndex;
      if (idx >= candidates.length) break;
      nextIndex = idx + 1;

      const item = candidates[idx];
      if (!item) continue;

      try {
        const enriched = await ratingsRepo.getEnrichedRatings({
          itemId: item.Id,
          communityRating: item.CommunityRating,
          criticRating: item.CriticRating,
          providerIds: item.ProviderIds,
          isSeries: item.Type === 'Series',
        });
        if (signal?.aborted) return;

        pendingBatch[item.Id] = enriched;
        pendingCount += 1;
        if (pendingCount >= batchSize) {
          flush();
        }
      } catch {
        // Individual rating lookup failures must not halt batch enrichment.
      }
    }
  };

  const workerCount = Math.min(concurrency, candidates.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(worker());
  }

  await Promise.all(workers);
  flush();
}
