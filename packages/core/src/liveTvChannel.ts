import type {
  JellyxChannel,
  JellyxImages,
  JellyxProgram,
  JellyxSource,
} from './types';

export interface BaseItemProgramDto {
  id: string;
  name?: string | null;
  overview?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  channelId?: string | null;
}

export interface BaseItemChannelDto {
  id: string;
  type?: string | null;
  name?: string | null;
  originalTitle?: string | null;
  overview?: string | null;
  channelNumber?: string | null;
  currentProgram?: BaseItemProgramDto | null;
  tags?: readonly string[] | null;
  genres?: readonly string[] | null;
  isFavorite?: boolean | null;
  userData?: {
    isFavorite?: boolean | null;
    played?: boolean | null;
    playbackPositionTicks?: number | null;
  } | null;
}

export interface LiveTvCategory {
  id: string;
  label: string;
  count: number;
}

export interface GroupedChannelsResult {
  categories: LiveTvCategory[];
  groups: Record<string, JellyxChannel[]>;
}

export const LIVE_TV_CATEGORY_ALL = 'ALL';
export const LIVE_TV_CATEGORY_FAVORITES = 'FAV';
export const DEFAULT_LIVE_TV_GROUP = '📡 General';

const SPORTS_KEYWORDS: readonly string[] = [
  'espn',
  'fox sports',
  'tyc',
  'win sports',
  'goltv',
  'gol tv',
  'claro sports',
  'dsports',
  'directv sports',
  'bein',
  'azteca deportes',
  'tudn',
  'sky sports',
  'dazn',
  'deporte',
  'sport',
  'futbol',
  'fútbol',
  'nba',
  'ufc',
  'nfl',
  'mlb',
  'real madrid',
  'barça',
  'teledeporte',
  'aym sports',
  'px sports',
];

const ECUADOR_KEYWORDS: readonly string[] = [
  'teleamazonas',
  'ecuavisa',
  'rts',
  'oromar',
  'canal uno',
  'austral',
  'kch',
  'tc televisión',
  'tc television',
  'gamavision',
  'gamavisión',
  'ecuador tv',
  'telerama',
  'ecuador',
  'majestad',
  ' vito ',
  'unsion',
  'etv telerama',
];

const SPAIN_KEYWORDS: readonly string[] = [
  'la 1',
  'la 2',
  'antena 3',
  'cuatro',
  'telecinco',
  'la sexta',
  'lasexta',
  'rtve',
  'tve ',
  'atreseries',
  'neox',
  'nova',
  'mega esp',
  'trece',
  '24h',
  'clan ',
  'boing',
  'movistar',
  'españa',
];

const MOVIES_SERIES_KEYWORDS: readonly string[] = [
  'hbo',
  'cinemax',
  'star channel',
  'fx',
  'cinecanal',
  'warner',
  'sony',
  'axn',
  'universal',
  'tnt',
  'space',
  'amc',
  'golden',
  'de pelicula',
  'de película',
  'paramount',
  'syfy',
  'tcm',
  'multipremier',
  'europa europa',
  'film',
  'cine',
  'movie',
  'hollywood',
  'lifetime',
  'a&e',
  'comedy central',
  'distrito comedia',
  'universal',
];

const NEWS_KEYWORDS: readonly string[] = [
  'cnn',
  'euronews',
  'dw ',
  'deutsche welle',
  'rt ',
  'france 24',
  'telesur',
  'ntn24',
  'todo noticias',
  'tn ',
  'milenio',
  'noticias',
  'news',
  'bloomberg',
  'bbc',
  'al jazeera',
  'c5n',
  'adn 40',
  'foro tv',
  'forotv',
  'cablenoticias',
];

const KIDS_ANIME_KEYWORDS: readonly string[] = [
  'cartoon',
  'disney',
  'nickelodeon',
  'nick ',
  'discovery kids',
  'babytv',
  'baby tv',
  'boomerang',
  'tooncast',
  'cartoonito',
  'senpai',
  'anime',
  'bitme',
  'kids',
  'infantil',
  'junior',
  'pakapaka',
  'plim plim',
  'dreaworks',
  'dreamworks',
];

const CULTURE_DOCS_KEYWORDS: readonly string[] = [
  'discovery',
  'history',
  'nat geo',
  'national geographic',
  'animal planet',
  'h&h',
  'tlc',
  'investigación',
  'investigation',
  'id ',
  'gourmet',
  'food network',
  'docu',
  'ciencia',
  'science',
  'turbo',
  'theater',
  'world',
  'sun channel',
  'hola tv',
  'mas chic',
  'más chic',
];

const MUSIC_KEYWORDS: readonly string[] = [
  'mtv',
  'htv',
  'telehit',
  'bandamax',
  'quiero musica',
  'quiero música',
  'music',
  'música',
  'concert',
  'vh1',
];

const LATAM_VARIETY_KEYWORDS: readonly string[] = [
  'caracol',
  'rcn',
  'las estrellas',
  'azteca',
  'telefe',
  'el trece',
  'eltrece',
  'latina',
  'américa tv',
  'america tv',
  'tvn',
  'chilevision',
  'chilevisión',
  'telemundo',
  'univision',
  'univisión',
  'galavision',
  'pasiones',
  'tlnovelas',
  'canal 5',
  'imagen tv',
];

function containsAnyKeyword(lowerName: string, keywords: readonly string[]): boolean {
  return keywords.some((kw) => lowerName.indexOf(kw) >= 0);
}

/**
 * Strips common IPTV quality/region tags like `[720p]`, `[Geo-blocked]`, `(1080p)`.
 */
export function cleanChannelTitle(rawName: string): string {
  if (rawName.trim().length === 0) {
    return 'Canal TV';
  }
  return rawName
    .replace(/\s*\[(?:Geo-blocked|Not 24\/7|720p|1080p|576p|480p)\]/gi, '')
    .replace(/\s*\((?:720p|1080p|576p|480p)\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Infers one of the 9 Live TV groups from explicit tags/genres or channel title keywords.
 */
export function inferChannelGroup(
  name: string,
  tags?: readonly string[] | null,
  genres?: readonly string[] | null,
): string {
  const firstTag = tags?.find((t) => t.trim().length > 0)?.trim();
  if (firstTag) {
    return firstTag;
  }
  const firstGenre = genres?.find((g) => g.trim().length > 0)?.trim();
  if (firstGenre) {
    return firstGenre;
  }

  const lower = name.toLowerCase();
  if (containsAnyKeyword(lower, SPORTS_KEYWORDS)) return '⚽ Deportes';
  if (containsAnyKeyword(lower, ECUADOR_KEYWORDS)) return '🇪🇨 Ecuador';
  if (containsAnyKeyword(lower, SPAIN_KEYWORDS)) return '🇪🇸 España';
  if (containsAnyKeyword(lower, MOVIES_SERIES_KEYWORDS)) return '🎬 Cine y Series';
  if (containsAnyKeyword(lower, NEWS_KEYWORDS)) return '📰 Noticias';
  if (containsAnyKeyword(lower, KIDS_ANIME_KEYWORDS)) return '👶 Infantil y Anime';
  if (containsAnyKeyword(lower, CULTURE_DOCS_KEYWORDS)) return '🌍 Cultura y Docs';
  if (containsAnyKeyword(lower, MUSIC_KEYWORDS)) return '🎵 Música';
  if (containsAnyKeyword(lower, LATAM_VARIETY_KEYWORDS)) return '🌎 Latam y Variedades';
  return DEFAULT_LIVE_TV_GROUP;
}

export function mapProgramDto(dto: BaseItemProgramDto): JellyxProgram {
  return {
    id: dto.id,
    name: dto.name ?? '',
    overview: dto.overview ?? null,
    startDate: dto.startDate ?? null,
    endDate: dto.endDate ?? null,
    channelId: dto.channelId ?? null,
  };
}

/**
 * Maps a Jellyfin `BaseItemDto` (TvChannel) to `JellyxChannel` with `canPlay: true` and `canDownload: false`.
 */
export function mapBaseItemToChannel(
  dto: BaseItemChannelDto,
  options?: {
    nextProgram?: JellyxProgram | null;
    sources?: JellyxSource[];
    images?: JellyxImages;
  },
): JellyxChannel {
  const rawName = dto.name ?? '';
  const favorite = Boolean(dto.userData?.isFavorite ?? dto.isFavorite ?? false);
  return {
    id: dto.id,
    name: rawName,
    displayName: cleanChannelTitle(rawName),
    originalTitle: dto.originalTitle ?? null,
    overview: dto.overview ?? '',
    channelNumber: dto.channelNumber ?? null,
    currentProgram: dto.currentProgram ? mapProgramDto(dto.currentProgram) : null,
    nextProgram: options?.nextProgram ?? null,
    group: inferChannelGroup(rawName, dto.tags, dto.genres),
    played: Boolean(dto.userData?.played ?? false),
    favorite,
    canPlay: true,
    canDownload: false,
    sources: options?.sources ?? [],
    runtimeTicks: 0,
    playbackPositionTicks: dto.userData?.playbackPositionTicks ?? 0,
    unplayedItemCount: null,
    images: options?.images ?? {},
    chapters: [],
  };
}

function parseChannelNumber(channelNumber: string | null | undefined): number {
  if (!channelNumber) return Number.MAX_VALUE;
  const trimmed = channelNumber.trim();
  if (trimmed.length === 0) return Number.MAX_VALUE;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.MAX_VALUE;
}

/**
 * Sorts channels: favorites first, then numeric `channelNumber` ascending, then `displayName` ascending.
 */
export function sortLiveTvChannels(
  channels: readonly JellyxChannel[],
): JellyxChannel[] {
  return [...channels].sort((a, b) => {
    if (a.favorite !== b.favorite) {
      return a.favorite ? -1 : 1;
    }
    const numA = parseChannelNumber(a.channelNumber);
    const numB = parseChannelNumber(b.channelNumber);
    if (numA !== numB) {
      return numA - numB;
    }
    const nameA = a.displayName.toLowerCase();
    const nameB = b.displayName.toLowerCase();
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    return 0;
  });
}

function toTimestampMs(value: string | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Computes `[0, 1]` progress for a live TV program between `startDate` and `endDate`.
 */
export function computeProgramProgress(
  startDate: string | Date | null | undefined,
  endDate: string | Date | null | undefined,
  now: string | Date = new Date(),
): number | null {
  const startMs = toTimestampMs(startDate);
  const endMs = toTimestampMs(endDate);
  const nowMs = toTimestampMs(now);
  if (startMs === null || endMs === null || nowMs === null) {
    return null;
  }
  const totalSeconds = Math.trunc((endMs - startMs) / 1000);
  if (totalSeconds <= 0) {
    return null;
  }
  const elapsedSeconds = Math.trunc((nowMs - startMs) / 1000);
  const ratio = elapsedSeconds / totalSeconds;
  if (ratio < 0) return 0;
  if (ratio > 1) return 1;
  return ratio;
}

/**
 * Resolves `currentProgram` and `nextProgram` from EPG program items.
 */
export function resolveChannelPrograms(
  dtoCurrentProgram: JellyxProgram | null,
  channelPrograms: readonly JellyxProgram[],
  now: string | Date = new Date(),
): { currentProgram: JellyxProgram | null; nextProgram: JellyxProgram | null } {
  const nowMs = toTimestampMs(now) ?? Date.now();
  const sorted = [...channelPrograms].sort((a, b) => {
    const aMs = toTimestampMs(a.startDate) ?? -Infinity;
    const bMs = toTimestampMs(b.startDate) ?? -Infinity;
    return aMs - bMs;
  });

  const currentProgram =
    dtoCurrentProgram ??
    sorted.find((prog) => {
      const s = toTimestampMs(prog.startDate);
      const e = toTimestampMs(prog.endDate);
      return s !== null && e !== null && nowMs >= s && nowMs < e;
    }) ??
    null;

  const currentEndMs = toTimestampMs(currentProgram?.endDate);
  const nextProgram =
    sorted.find((prog) => {
      const s = toTimestampMs(prog.startDate);
      if (prog.id === currentProgram?.id || s === null) {
        return false;
      }
      if (currentEndMs !== null) {
        return s >= currentEndMs - 60_000;
      }
      return s > nowMs;
    }) ?? null;

  return { currentProgram, nextProgram };
}

/**
 * Groups channels by category/group, ordering categories by channel count descending
 * then group name ascending, plus `ALL` and `FAV` summary categories.
 */
export function groupChannels(
  channels: readonly JellyxChannel[],
): GroupedChannelsResult {
  const groups: Record<string, JellyxChannel[]> = {};
  let favoriteCount = 0;

  for (let i = 0; i < channels.length; i += 1) {
    const channel = channels[i]!;
    if (channel.favorite) {
      favoriteCount += 1;
    }
    const groupKey =
      channel.group.trim().length > 0 ? channel.group : DEFAULT_LIVE_TV_GROUP;
    const bucket = groups[groupKey];
    if (bucket) {
      bucket.push(channel);
    } else {
      groups[groupKey] = [channel];
    }
  }

  const groupCategories: LiveTvCategory[] = Object.keys(groups)
    .map((groupName) => ({
      id: groupName,
      label: groupName,
      count: groups[groupName]!.length,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      const aLower = a.label.toLowerCase();
      const bLower = b.label.toLowerCase();
      if (aLower < bLower) return -1;
      if (aLower > bLower) return 1;
      return 0;
    });

  const categories: LiveTvCategory[] = [
    { id: LIVE_TV_CATEGORY_ALL, label: '📡 Todos', count: channels.length },
    { id: LIVE_TV_CATEGORY_FAVORITES, label: '⭐ Favoritos', count: favoriteCount },
    ...groupCategories,
  ];

  return { categories, groups };
}
