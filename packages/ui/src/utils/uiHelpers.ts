import type {
  JellyxMediaStream,
  JellyxSource,
  PerformanceBudget,
  ResolvedThemeTokens,
  VideoRangeType,
} from '@jellyx/core';
import type {
  BaseItemDto,
  ImageUrlOptions,
  JellyfinClient,
  MediaStreamDto,
} from '@jellyx/jellyfin';

type ExtendedImageItemDto = BaseItemDto & {
  readonly ParentThumbItemId?: string;
  readonly ParentThumbImageTag?: string;
  readonly SeriesPrimaryImageTag?: string;
};

type MaxWidthImageUrlOptions = ImageUrlOptions & {
  readonly maxWidth?: number;
};

function nonEmptyTag(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function getNativeImageUrl(
  client: JellyfinClient,
  itemId: string,
  options: MaxWidthImageUrlOptions,
): string | null {
  const tag = nonEmptyTag(options.tag);
  if (!tag) return null;
  return client.getImageUrl(itemId, {
    ...options,
    tag,
  } as ImageUrlOptions);
}

export interface StreamingPlatformShortcutUi {
  readonly id: string;
  readonly label: string;
  readonly shortBadge: string;
  readonly searchQuery: string;
  readonly brandColor: string;
}

export const STREAMING_PLATFORM_SHORTCUTS: readonly StreamingPlatformShortcutUi[] = [
  {
    id: 'netflix',
    label: 'Netflix',
    shortBadge: 'N',
    searchQuery: 'Netflix',
    brandColor: '#E50914',
  },
  {
    id: 'prime',
    label: 'Prime Video',
    shortBadge: 'P',
    searchQuery: 'Prime Video',
    brandColor: '#00A8E1',
  },
  {
    id: 'hbo',
    label: 'HBO / Max',
    shortBadge: 'HBO',
    searchQuery: 'HBO',
    brandColor: '#5822B4',
  },
  {
    id: 'disney',
    label: 'Disney+',
    shortBadge: 'D+',
    searchQuery: 'Disney+',
    brandColor: '#113CCF',
  },
  {
    id: 'paramount',
    label: 'Paramount+',
    shortBadge: 'P+',
    searchQuery: 'Paramount+',
    brandColor: '#0064FF',
  },
  {
    id: 'apple',
    label: 'Apple TV+',
    shortBadge: 'TV+',
    searchQuery: 'Apple TV+',
    brandColor: '#2C2C2E',
  },
];

export function buildCssVarsFromTheme(
  tokens: ResolvedThemeTokens,
): Record<string, string> {
  const c = tokens.colors;
  return {
    '--jx-primary': c.primary,
    '--jx-on-primary': c.onPrimary,
    '--jx-primary-container': c.primaryContainer,
    '--jx-on-primary-container': c.onPrimaryContainer,
    '--jx-secondary': c.secondary,
    '--jx-on-secondary': c.onSecondary,
    '--jx-surface-variant': c.surfaceVariant,
    '--jx-on-surface-variant': c.onSurfaceVariant,
    '--jx-bg': c.background,
    '--jx-on-bg': c.onBackground,
    '--jx-surface': c.surface,
    '--jx-on-surface': c.onSurface,
    '--jx-surface-container-low': c.surfaceContainerLow,
    '--jx-surface-container': c.surfaceContainer,
    '--jx-surface-container-high': c.surfaceContainerHigh,
    '--jx-surface-container-highest': c.surfaceContainerHighest,
    '--jx-outline': c.outline,
    '--jx-outline-variant': c.outlineVariant,
    '--jx-error': c.error,
    '--jx-on-error': c.onError,
    '--jx-yellow': c.yellow,
    '--jx-inverse-surface': c.inverseSurface,
    '--jx-inverse-on-surface': c.inverseOnSurface,
    '--jx-subtitle-color': tokens.subtitleColor,
    '--jx-hud-text-color': tokens.hudTextColor,
  };
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${mins}:${pad(secs)}`;
}

export function formatRuntimeMinutes(ticks?: number | null): string {
  if (!ticks || ticks <= 0) return '';
  const totalMins = Math.round(ticks / 600_000_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins} min`;
}

export function formatClockHHMM(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (!Number.isFinite(d.getTime())) return '';
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h < 10 ? `0${h}` : `${h}`}:${m < 10 ? `0${m}` : `${m}`}`;
}

export function computeWatchedProgress(item: BaseItemDto): number {
  const pct = item.UserData?.PlayedPercentage;
  if (typeof pct === 'number' && Number.isFinite(pct) && pct > 0) {
    return Math.max(0, Math.min(1, pct / 100));
  }
  const pos = item.UserData?.PlaybackPositionTicks ?? 0;
  const run = item.RunTimeTicks ?? 0;
  if (pos > 0 && run > 0) {
    return Math.max(0, Math.min(1, pos / run));
  }
  return 0;
}

export function buildPosterUrl(
  client: JellyfinClient,
  item: BaseItemDto,
  budget: PerformanceBudget,
  imageType: 'Primary' | 'Backdrop' | 'Thumb' | 'Logo' = 'Primary',
): string | null {
  try {
    if (!client.getBaseUrl()) return null;
    const ext = item as ExtendedImageItemDto;

    if (imageType === 'Thumb') {
      const thumbTag = nonEmptyTag(item.ImageTags?.Thumb);
      if (thumbTag) {
        return getNativeImageUrl(client, item.Id, {
          imageType: 'Thumb',
          tag: thumbTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const backdropTag = nonEmptyTag(item.BackdropImageTags?.[0]);
      if (backdropTag) {
        return getNativeImageUrl(client, item.Id, {
          imageType: 'Backdrop',
          tag: backdropTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const parentThumbTag = nonEmptyTag(ext.ParentThumbImageTag);
      if (ext.ParentThumbItemId && parentThumbTag) {
        return getNativeImageUrl(client, ext.ParentThumbItemId, {
          imageType: 'Thumb',
          tag: parentThumbTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const parentBackdropTag = nonEmptyTag(item.ParentBackdropImageTags?.[0]);
      if (item.ParentBackdropItemId && parentBackdropTag) {
        return getNativeImageUrl(client, item.ParentBackdropItemId, {
          imageType: 'Backdrop',
          tag: parentBackdropTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const primaryTag = nonEmptyTag(item.ImageTags?.Primary);
      if (primaryTag) {
        return getNativeImageUrl(client, item.Id, {
          imageType: 'Primary',
          tag: primaryTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const seriesPrimaryTag = nonEmptyTag(ext.SeriesPrimaryImageTag);
      if (item.SeriesId && seriesPrimaryTag) {
        return getNativeImageUrl(client, item.SeriesId, {
          imageType: 'Primary',
          tag: seriesPrimaryTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      return null;
    }

    const directTag =
      imageType === 'Backdrop'
        ? nonEmptyTag(item.ImageTags?.Backdrop ?? item.BackdropImageTags?.[0])
        : nonEmptyTag(item.ImageTags?.[imageType]);

    if (directTag) {
      return getNativeImageUrl(client, item.Id, {
        imageType,
        tag: directTag,
        ramTier: budget.tier,
        maxWidth: budget.posterWidth,
        quality: budget.posterQuality,
      });
    }

    if (imageType === 'Primary') {
      const seriesPrimaryTag = nonEmptyTag(ext.SeriesPrimaryImageTag);
      if (item.Type === 'Episode' && item.SeriesId && seriesPrimaryTag) {
        return getNativeImageUrl(client, item.SeriesId, {
          imageType: 'Primary',
          tag: seriesPrimaryTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
      const backdropTag = nonEmptyTag(item.BackdropImageTags?.[0]);
      if (backdropTag) {
        return getNativeImageUrl(client, item.Id, {
          imageType: 'Backdrop',
          tag: backdropTag,
          ramTier: budget.tier,
          maxWidth: budget.posterWidth,
          quality: budget.posterQuality,
        });
      }
    }

    return null;
  } catch {
    return null;
  }
}

export function buildBackdropUrl(
  client: JellyfinClient,
  item: BaseItemDto,
  budget: PerformanceBudget,
): string | null {
  try {
    if (!client.getBaseUrl()) return null;
    const backdropTag = nonEmptyTag(item.BackdropImageTags?.[0]);
    if (backdropTag) {
      return getNativeImageUrl(client, item.Id, {
        imageType: 'Backdrop',
        tag: backdropTag,
        ramTier: budget.tier,
        maxWidth: budget.tier === 'LOW' ? 720 : 1280,
        quality: budget.posterQuality,
      });
    }
    const parentBackdropTag = nonEmptyTag(item.ParentBackdropImageTags?.[0]);
    if (item.ParentBackdropItemId && parentBackdropTag) {
      return getNativeImageUrl(client, item.ParentBackdropItemId, {
        imageType: 'Backdrop',
        tag: parentBackdropTag,
        ramTier: budget.tier,
        maxWidth: budget.tier === 'LOW' ? 720 : 1280,
        quality: budget.posterQuality,
      });
    }
    return buildPosterUrl(client, item, budget, 'Primary');
  } catch {
    return null;
  }
}

function mapStreamType(rawType: string): 'VIDEO' | 'AUDIO' | 'SUBTITLE' | null {
  const lower = rawType.toLowerCase();
  if (lower === 'video') return 'VIDEO';
  if (lower === 'audio') return 'AUDIO';
  if (lower === 'subtitle') return 'SUBTITLE';
  return null;
}

function mapVideoRange(raw?: string): VideoRangeType | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper === 'DOVIWITHHDR10PLUS' || upper === 'DOVI_WITH_HDR10_PLUS') {
    return 'DOVI_WITH_HDR10_PLUS';
  }
  if (upper === 'DOVIWITHHDR10' || upper === 'DOVI_WITH_HDR10') {
    return 'DOVI_WITH_HDR10';
  }
  if (upper === 'DOVI') return 'DOVI';
  if (upper === 'HDR10PLUS' || upper === 'HDR10_PLUS') return 'HDR10_PLUS';
  if (upper === 'HDR10') return 'HDR10';
  if (upper === 'HLG') return 'HLG';
  if (upper === 'SDR') return 'SDR';
  return null;
}

export function mapMediaStreamDto(dto: MediaStreamDto): JellyxMediaStream | null {
  const type = mapStreamType(dto.Type);
  if (!type) return null;
  return {
    index: dto.Index,
    type,
    codec: dto.Codec ?? '',
    title: dto.Title,
    displayTitle: dto.DisplayTitle ?? null,
    language: dto.Language,
    isExternal: dto.IsExternal,
    path: dto.DeliveryUrl ?? dto.Path ?? null,
    channelLayout: dto.ChannelLayout ?? null,
    channels: dto.Channels ?? null,
    bitRate: dto.BitRate ?? null,
    width: dto.Width ?? null,
    height: dto.Height ?? null,
    profile: dto.Profile ?? null,
    videoRangeType: mapVideoRange(dto.VideoRangeType ?? dto.VideoRange),
    videoDoViTitle: dto.VideoDoViTitle ?? null,
  };
}

export function baseItemToMediaSources(
  client: JellyfinClient,
  item: BaseItemDto,
): JellyxSource[] {
  const sources = item.MediaSources ?? [];
  const result: JellyxSource[] = [];
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    if (!src) continue;
    const streams: JellyxMediaStream[] = [];
    const rawStreams = src.MediaStreams ?? [];
    for (let j = 0; j < rawStreams.length; j += 1) {
      const s = rawStreams[j];
      if (!s) continue;
      const mapped = mapMediaStreamDto(s);
      if (mapped) streams.push(mapped);
    }

    let resolvedPath = src.DirectStreamUrl ?? src.Path ?? '';
    if (!resolvedPath || !/^https?:\/\//i.test(resolvedPath)) {
      try {
        resolvedPath = client.getDirectStreamUrl(item.Id, src.Id, {
          container: src.Container,
          liveStreamId: src.LiveStreamId,
        });
      } catch {
        // Keep whatever path was provided
      }
    }

    result.push({
      id: src.Id,
      name: src.Name ?? `Fuente ${i + 1}`,
      type: 'REMOTE',
      path: resolvedPath,
      size: src.Size ?? 0,
      bitrate: src.Bitrate ?? null,
      liveStreamId: src.LiveStreamId ?? null,
      container: src.Container ?? null,
      mediaStreams: streams,
    });
  }
  return result;
}
