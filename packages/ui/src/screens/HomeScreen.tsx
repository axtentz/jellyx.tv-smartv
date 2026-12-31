import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
} from 'solid-js';
import {
  LATEST_RELEASES_CONSTANTS,
  rankMovies,
  rankSeries,
  selectSource,
  type JellyxSource,
  type ReleaseCandidate,
} from '@jellyx/core';
import type {
  BaseItemDto,
  JellyfinClient,
  LiveTvChannelDto,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { IconInfo, IconPlay, IconSkipForward } from '../components/JellyxIcons';
import { RatingsRow } from '../components/RatingsRow';
import { VirtualRow } from '../components/VirtualRow';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore } from '../state/appStore';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { enrichItemsRatings, mergeCardRatings } from '../utils/ratingsEnricher';
import { baseItemToMediaSources, buildBackdropUrl } from '../utils/uiHelpers';

export interface HomeScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly ratings?: RatingsRepository;
}

interface HomeRowToggleSnapshot {
  readonly continueWatching: boolean;
  readonly nextUp: boolean;
  readonly favorites: boolean;
  readonly latest: boolean;
  readonly liveTv: boolean;
}

interface HomeSessionCache {
  readonly sessionKey: string;
  readonly toggles: HomeRowToggleSnapshot;
  readonly heroItems: BaseItemDto[];
  readonly heroIndex: number;
  readonly resumeItems: BaseItemDto[];
  readonly favoriteItems: BaseItemDto[];
  readonly nextUpItems: BaseItemDto[];
  readonly liveTvChannels: LiveTvChannelDto[];
  readonly latestMovies: BaseItemDto[];
  readonly latestSeries: BaseItemDto[];
  readonly suggestions: BaseItemDto[];
  readonly libraryLatestRows: LibraryLatestRow[];
  readonly ratingsMap: Record<string, RatingSummary>;
}

let lastHomeCache: HomeSessionCache | null = null;

function sameHomeToggles(a: HomeRowToggleSnapshot, b: HomeRowToggleSnapshot): boolean {
  return (
    a.continueWatching === b.continueWatching &&
    a.nextUp === b.nextUp &&
    a.favorites === b.favorites &&
    a.latest === b.latest &&
    a.liveTv === b.liveTv
  );
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function futureIsoDate(daysAhead: number): string {
  return new Date(Date.now() + daysAhead * MS_PER_DAY).toISOString();
}

interface LibraryLatestRow {
  readonly id: string;
  readonly name: string;
  readonly items: BaseItemDto[];
}

const EXCLUDED_LATEST_VIEW_TYPES: ReadonlySet<string> = new Set([
  'livetv',
  'music',
  'books',
  'playlists',
]);

function includeTypesForCollection(collectionType?: string): string[] {
  const ct = (collectionType ?? '').toLowerCase();
  if (ct === 'tvshows') return ['Series'];
  if (ct === 'movies') return ['Movie'];
  if (ct === 'boxsets') return ['BoxSet', 'Movie', 'Series'];
  return ['Movie', 'Series', 'Video'];
}

export const HomeScreen: Component<HomeScreenProps> = (props) => {
  const store = useAppStore();

  const [heroItems, setHeroItems] = createSignal<BaseItemDto[]>([]);
  const [heroIndex, setHeroIndex] = createSignal(0);
  const [resumeItems, setResumeItems] = createSignal<BaseItemDto[]>([]);
  const [favoriteItems, setFavoriteItems] = createSignal<BaseItemDto[]>([]);
  const [nextUpItems, setNextUpItems] = createSignal<BaseItemDto[]>([]);
  const [liveTvChannels, setLiveTvChannels] = createSignal<LiveTvChannelDto[]>([]);
  const [latestMovies, setLatestMovies] = createSignal<BaseItemDto[]>([]);
  const [latestSeries, setLatestSeries] = createSignal<BaseItemDto[]>([]);
  const [suggestions, setSuggestions] = createSignal<BaseItemDto[]>([]);
  const [libraryLatestRows, setLibraryLatestRows] = createSignal<LibraryLatestRow[]>([]);
  const [ratingsMap, setRatingsMap] = createSignal<Record<string, RatingSummary>>({});
  const [heroImgFailed, setHeroImgFailed] = createSignal(false);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [resolvingHeroPlay, setResolvingHeroPlay] = createSignal(false);

  let loadSeq = 0;
  let refreshSeq = 0;
  let hasLoadedOnce = false;
  let disposed = false;
  let hasAppliedInitialFocus = false;
  let focusRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let ratingsAbortController: AbortController | null = null;

  const prefs = () => store.state.preferences;

  const currentSessionKey = (): string | null => {
    const server = store.state.session.server;
    const userId = server?.user?.id;
    if (!server?.serverId || !userId) return null;
    return `${server.serverId}::${userId}`;
  };

  const snapshotHomeToggles = (): HomeRowToggleSnapshot => {
    const p = store.state.preferences;
    return {
      continueWatching: p.homeShowContinueWatching,
      nextUp: p.homeShowNextUp,
      favorites: p.homeShowFavorites,
      latest: p.homeShowLatest,
      liveTv: p.homeShowLiveTv,
    };
  };

  const persistHomeCache = (): void => {
    const sessionKey = currentSessionKey();
    if (!sessionKey) return;
    lastHomeCache = {
      sessionKey,
      toggles: snapshotHomeToggles(),
      heroItems: heroItems(),
      heroIndex: heroIndex(),
      resumeItems: resumeItems(),
      favoriteItems: favoriteItems(),
      nextUpItems: nextUpItems(),
      liveTvChannels: liveTvChannels(),
      latestMovies: latestMovies(),
      latestSeries: latestSeries(),
      suggestions: suggestions(),
      libraryLatestRows: libraryLatestRows(),
      ratingsMap: ratingsMap(),
    };
  };

  const restoreHomeCache = (): boolean => {
    const sessionKey = currentSessionKey();
    if (!sessionKey || !lastHomeCache || lastHomeCache.sessionKey !== sessionKey) {
      return false;
    }
    if (!sameHomeToggles(lastHomeCache.toggles, snapshotHomeToggles())) {
      return false;
    }
    if (lastHomeCache.heroItems.length === 0) {
      return false;
    }
    setHeroItems(lastHomeCache.heroItems);
    setHeroIndex(lastHomeCache.heroIndex % Math.max(1, lastHomeCache.heroItems.length));
    setResumeItems(lastHomeCache.resumeItems);
    setFavoriteItems(lastHomeCache.favoriteItems);
    setNextUpItems(lastHomeCache.nextUpItems);
    setLiveTvChannels(lastHomeCache.liveTvChannels);
    setLatestMovies(lastHomeCache.latestMovies);
    setLatestSeries(lastHomeCache.latestSeries);
    setSuggestions(lastHomeCache.suggestions);
    setLibraryLatestRows(lastHomeCache.libraryLatestRows);
    setRatingsMap(lastHomeCache.ratingsMap);
    setLoading(false);
    hasLoadedOnce = true;
    return true;
  };

  const resolveFirstFocusableId = (): string | null => {
    if (heroItems().length > 0) return 'home-hero-play';
    const p = prefs();
    if (p.homeShowContinueWatching && resumeItems()[0]) {
      return `home-resume-${resumeItems()[0]!.Id}-0`;
    }
    if (p.homeShowFavorites && favoriteItems()[0]) {
      return `home-fav-${favoriteItems()[0]!.Id}-0`;
    }
    if (p.homeShowNextUp && nextUpItems()[0]) {
      return `home-nextup-${nextUpItems()[0]!.Id}-0`;
    }
    if (p.homeShowLiveTv && liveTvChannels()[0]) {
      return `home-livetv-${liveTvChannels()[0]!.Id}-0`;
    }
    if (p.homeShowLatest && latestMovies()[0]) {
      return `home-movie-${latestMovies()[0]!.Id}-0`;
    }
    if (p.homeShowLatest && latestSeries()[0]) {
      return `home-series-${latestSeries()[0]!.Id}-0`;
    }
    if (suggestions()[0]) {
      return `home-sug-${suggestions()[0]!.Id}-0`;
    }
    const firstLib = libraryLatestRows()[0];
    if (p.homeShowLatest && firstLib && firstLib.items[0]) {
      return `home-lib-${firstLib.id}-${firstLib.items[0].Id}-0`;
    }
    return null;
  };

  const applyInitialFocus = (): void => {
    if (disposed || hasAppliedInitialFocus) return;
    if (defaultSpatialNav.focusById('home-hero-play')) {
      hasAppliedInitialFocus = true;
      return;
    }
    const fallbackId = resolveFirstFocusableId();
    if (fallbackId && defaultSpatialNav.focusById(fallbackId)) {
      hasAppliedInitialFocus = true;
    }
  };

  const scheduleInitialFocus = (): void => {
    if (disposed || hasAppliedInitialFocus) return;
    applyInitialFocus();
    if (!hasAppliedInitialFocus) {
      if (focusRetryTimer !== null) {
        clearTimeout(focusRetryTimer);
      }
      focusRetryTimer = setTimeout(() => {
        focusRetryTimer = null;
        applyInitialFocus();
      }, 0);
    }
  };

  const loadHome = async (): Promise<void> => {
    const seq = ++loadSeq;
    const p = prefs();
    const showContinue = p.homeShowContinueWatching;
    const showNextUp = p.homeShowNextUp;
    const showFavorites = p.homeShowFavorites;
    const showLatest = p.homeShowLatest;
    const showLiveTv = p.homeShowLiveTv;

    const showSpinner = !hasLoadedOnce && heroItems().length === 0;
    if (showSpinner) {
      setLoading(true);
      store.setLoading(true);
    }
    setError(null);

    try {
      const movieMaxPremiere = futureIsoDate(
        LATEST_RELEASES_CONSTANTS.movieMaxFutureDays,
      );
      const seriesMaxPremiere = futureIsoDate(
        LATEST_RELEASES_CONSTANTS.seriesMaxFutureDays,
      );
      const maybeSuggestions =
        typeof props.jellyfin.getSuggestions === 'function'
          ? props.jellyfin
              .getSuggestions({
                limit: 16,
                type: ['Movie', 'Series'],
                fields: ['ProviderIds', 'Overview'],
              })
              .catch(() => [] as BaseItemDto[])
          : Promise.resolve([] as BaseItemDto[]);

      const [
        resume,
        favorites,
        nextUp,
        liveTv,
        moviesRaw,
        seriesRaw,
        suggestionsRaw,
        views,
      ] = await Promise.all([
        showContinue
          ? props.jellyfin
              .getResumeItems({
                limit: 16,
                fields: ['ProviderIds', 'Overview', 'MediaSources'],
              })
              .catch(() => [] as BaseItemDto[])
          : Promise.resolve([] as BaseItemDto[]),
        showFavorites
          ? props.jellyfin
              .getFavoriteItems({
                limit: 20,
                fields: ['ProviderIds', 'Overview', 'MediaSources'],
              })
              .catch(() => [] as BaseItemDto[])
          : Promise.resolve([] as BaseItemDto[]),
        showNextUp
          ? props.jellyfin
              .getNextUp({
                limit: 16,
                fields: ['ProviderIds', 'Overview', 'MediaSources'],
              })
              .catch(() => [] as BaseItemDto[])
          : Promise.resolve([] as BaseItemDto[]),
        showLiveTv
          ? props.jellyfin
              .getLiveTvChannels()
              .catch(() => [] as LiveTvChannelDto[])
          : Promise.resolve([] as LiveTvChannelDto[]),
        props.jellyfin
          .getItemsByFilter({
            includeItemTypes: ['Movie'],
            recursive: true,
            sortBy: ['PremiereDate', 'DateCreated'],
            sortOrder: ['Descending'],
            maxPremiereDate: movieMaxPremiere,
            limit: 40,
            fields: ['ProviderIds', 'Overview', 'MediaSources'],
          })
          .catch(() => [] as BaseItemDto[]),
        props.jellyfin
          .getItemsByFilter({
            includeItemTypes: ['Series'],
            recursive: true,
            sortBy: ['DateLastContentAdded', 'PremiereDate'],
            sortOrder: ['Descending'],
            maxPremiereDate: seriesMaxPremiere,
            limit: 40,
            fields: ['ProviderIds', 'Overview'],
          })
          .catch(() => [] as BaseItemDto[]),
        maybeSuggestions,
        showLatest
          ? props.jellyfin.getViews().catch(() => [] as BaseItemDto[])
          : Promise.resolve([] as BaseItemDto[]),
      ]);

      const latestViews = showLatest
        ? views.filter((view) => {
            const ct = (view.CollectionType ?? '').toLowerCase();
            return !EXCLUDED_LATEST_VIEW_TYPES.has(ct);
          })
        : [];

      const libraryRowsRaw: LibraryLatestRow[] =
        latestViews.length > 0
          ? await Promise.all(
              latestViews.map(async (view) => {
                const items = await props.jellyfin
                  .getItemsByFilter({
                    parentId: view.Id,
                    recursive: true,
                    includeItemTypes: includeTypesForCollection(view.CollectionType),
                    limit: 16,
                    sortBy: ['DateCreated'],
                    sortOrder: ['Descending'],
                    fields: ['ProviderIds', 'Overview'],
                  })
                  .catch(() => [] as BaseItemDto[]);
                return { id: view.Id, name: view.Name, items };
              }),
            )
          : [];

      if (disposed || seq !== loadSeq) return;

      const rankedMovies = rankMovies<BaseItemDto>(
        moviesRaw.map(
          (m): ReleaseCandidate<BaseItemDto> => ({
            id: m.Id,
            item: m,
            name: m.Name,
            premiereDate: m.PremiereDate ?? null,
            productionYear: m.ProductionYear ?? null,
            communityRating: m.CommunityRating ?? null,
          }),
        ),
      );

      const latestEpMap: Record<string, string | null> = {};
      for (let i = 0; i < nextUp.length; i += 1) {
        const ep = nextUp[i];
        if (ep?.SeriesId && ep.PremiereDate && !latestEpMap[ep.SeriesId]) {
          latestEpMap[ep.SeriesId] = ep.PremiereDate;
        }
      }

      const rankedSeries = rankSeries<BaseItemDto>(
        seriesRaw.map(
          (s): ReleaseCandidate<BaseItemDto> => ({
            id: s.Id,
            item: s,
            name: s.Name,
            premiereDate: s.PremiereDate ?? null,
            productionYear: s.ProductionYear ?? null,
            communityRating: s.CommunityRating ?? null,
          }),
        ),
        latestEpMap,
      );

      setResumeItems(resume);
      setFavoriteItems(favorites);
      setNextUpItems(nextUp);
      setLiveTvChannels(liveTv.slice(0, 16));
      setLatestMovies(showLatest ? rankedMovies : []);
      setLatestSeries(showLatest ? rankedSeries : []);
      setSuggestions(suggestionsRaw);
      const filteredLibRows = libraryRowsRaw.filter((row) => row.items.length > 0);
      setLibraryLatestRows(filteredLibRows);

      const heroPool = [...rankedMovies.slice(0, 3), ...rankedSeries.slice(0, 2)];
      setHeroItems(heroPool.length > 0 ? heroPool : resume.slice(0, 5));
      setHeroIndex(0);
      persistHomeCache();

      if (ratingsAbortController) {
        ratingsAbortController.abort();
        ratingsAbortController = null;
      }
      if (props.ratings && typeof AbortController !== 'undefined') {
        const controller = new AbortController();
        ratingsAbortController = controller;
        const enrichPool: BaseItemDto[] = [
          ...heroPool,
          ...favorites,
          ...suggestionsRaw,
          ...(showLatest ? rankedMovies : []),
          ...(showLatest ? rankedSeries : []),
        ];
        void enrichItemsRatings(
          enrichPool,
          props.ratings,
          (batch) => {
            if (!disposed && seq === loadSeq) {
              setRatingsMap((prev) => ({ ...prev, ...batch }));
              persistHomeCache();
            }
          },
          controller.signal,
        );
      }
    } catch (err) {
      if (!disposed && seq === loadSeq) {
        setError(err instanceof Error ? err.message : 'Error cargando inicio.');
      }
    } finally {
      if (!disposed && seq === loadSeq) {
        hasLoadedOnce = true;
        setLoading(false);
        store.setLoading(false);
        scheduleInitialFocus();
      }
    }
  };

  const refreshUserRows = async (): Promise<void> => {
    const myRefreshSeq = ++refreshSeq;
    const myLoadSeq = loadSeq;
    const p = prefs();
    const tasks: Array<Promise<void>> = [];

    if (p.homeShowContinueWatching) {
      tasks.push(
        props.jellyfin
          .getResumeItems({
            limit: 16,
            fields: ['ProviderIds', 'Overview', 'MediaSources'],
          })
          .then((resume) => {
            if (!disposed && myRefreshSeq === refreshSeq && myLoadSeq === loadSeq) {
              setResumeItems(resume);
            }
          })
          .catch(() => undefined),
      );
    }

    if (p.homeShowFavorites) {
      tasks.push(
        props.jellyfin
          .getFavoriteItems({
            limit: 20,
            fields: ['ProviderIds', 'Overview', 'MediaSources'],
          })
          .then((favorites) => {
            if (!disposed && myRefreshSeq === refreshSeq && myLoadSeq === loadSeq) {
              setFavoriteItems(favorites);
            }
          })
          .catch(() => undefined),
      );
    }

    if (p.homeShowNextUp) {
      tasks.push(
        props.jellyfin
          .getNextUp({
            limit: 16,
            fields: ['ProviderIds', 'Overview', 'MediaSources'],
          })
          .then((nextUp) => {
            if (!disposed && myRefreshSeq === refreshSeq && myLoadSeq === loadSeq) {
              setNextUpItems(nextUp);
            }
          })
          .catch(() => undefined),
      );
    }

    await Promise.all(tasks);
    if (!disposed && myRefreshSeq === refreshSeq && myLoadSeq === loadSeq) {
      persistHomeCache();
    }
  };

  let wasSuspended = store.state.platformState.isSuspended;
  createEffect(() => {
    const suspended = store.state.platformState.isSuspended;
    if (wasSuspended && !suspended) {
      if (hasLoadedOnce) {
        void refreshUserRows();
      } else {
        void loadHome();
      }
    }
    wasSuspended = suspended;
  });

  let prevRouteName = store.state.currentRoute.name;
  createEffect(() => {
    const currentRouteName = store.state.currentRoute.name;
    if (currentRouteName === 'home' && prevRouteName !== 'home' && hasLoadedOnce) {
      void refreshUserRows();
    }
    prevRouteName = currentRouteName;
  });

  let prevHomeToggles = snapshotHomeToggles();
  createEffect(() => {
    const next = snapshotHomeToggles();
    const changed = !sameHomeToggles(next, prevHomeToggles);
    prevHomeToggles = next;
    if (changed) {
      void loadHome();
    }
  });

  onMount(() => {
    if (restoreHomeCache()) {
      scheduleInitialFocus();
      void refreshUserRows();
    } else {
      void loadHome();
    }
    const timer = setInterval(() => {
      const len = heroItems().length;
      if (len > 1) {
        setHeroIndex((idx) => (idx + 1) % len);
      }
    }, 9000);
    onCleanup(() => {
      disposed = true;
      clearInterval(timer);
      if (ratingsAbortController) {
        ratingsAbortController.abort();
        ratingsAbortController = null;
      }
      if (focusRetryTimer !== null) {
        clearTimeout(focusRetryTimer);
        focusRetryTimer = null;
      }
    });
  });

  const activeHero = createMemo(() => {
    const list = heroItems();
    if (list.length === 0) return null;
    return list[heroIndex() % list.length] ?? null;
  });

  const openDetail = (item: BaseItemDto): void => {
    const targetId =
      item.Type === 'Episode' && item.SeriesId ? item.SeriesId : item.Id;
    const targetKind = item.Type === 'Episode' ? 'Series' : item.Type;
    store.navigate({
      name: 'detail',
      itemId: targetId,
      itemKind: targetKind,
    });
  };

  const launchMediaPlayback = (item: BaseItemDto): void => {
    const sources = baseItemToMediaSources(props.jellyfin, item);
    let chosen: JellyxSource | null = null;
    if (sources.length > 0) {
      try {
        chosen = selectSource({
          sources,
          capabilities: store.state.platformState.capabilities,
        });
      } catch {
        chosen = sources[0] ?? null;
      }
    }
    const url =
      chosen?.path ||
      sources[0]?.path ||
      props.jellyfin.getDirectStreamUrl(item.Id, item.MediaSources?.[0]?.Id ?? item.Id);

    store.navigate({
      name: 'player',
      request: {
        itemId: item.Id,
        itemKind: item.Type,
        title: item.Name,
        subtitle:
          item.Type === 'Episode' && item.SeriesName
            ? `${item.SeriesName} · T${item.ParentIndexNumber ?? 1} E${item.IndexNumber ?? 1}`
            : null,
        mediaSourceId: chosen?.id ?? item.MediaSources?.[0]?.Id ?? null,
        sourceUrl: url,
        isLiveTv: false,
        startPositionMs: Math.trunc((item.UserData?.PlaybackPositionTicks ?? 0) / 10_000),
        durationMs: Math.trunc((item.RunTimeTicks ?? 0) / 10_000),
        subtitleMode: store.state.subtitleAssMode,
        seriesId: item.SeriesId ?? null,
        seasonId: item.SeasonId ?? null,
        backdropUrl: buildBackdropUrl(
          props.jellyfin,
          item,
          store.state.platformState.performanceBudget,
        ),
      },
    });
  };

  const launchLiveTvPlayback = async (channel: LiveTvChannelDto): Promise<void> => {
    let sourceUrl = '';
    let mediaSourceId: string | null = null;
    let liveStreamId: string | null = null;
    let playSessionId: string | null = null;

    try {
      const info = await props.jellyfin.getPlaybackInfo(channel.Id, {
        autoOpenLiveStream: true,
      });
      const first = info.MediaSources[0];
      if (first) {
        mediaSourceId = first.Id;
        liveStreamId = first.LiveStreamId ?? null;
        playSessionId = info.PlaySessionId ?? null;
        sourceUrl =
          first.DirectStreamUrl ??
          first.TranscodingUrl ??
          props.jellyfin.getDirectStreamUrl(channel.Id, first.Id, {
            liveStreamId: first.LiveStreamId,
            playSessionId: info.PlaySessionId,
          });
      }
    } catch {
      sourceUrl = props.jellyfin.getDirectStreamUrl(channel.Id, channel.Id);
    }

    if (!sourceUrl) {
      sourceUrl = props.jellyfin.getDirectStreamUrl(
        channel.Id,
        mediaSourceId ?? channel.Id,
      );
    }

    store.navigate({
      name: 'player',
      request: {
        itemId: channel.Id,
        itemKind: 'TvChannel',
        title: channel.Name,
        subtitle: channel.CurrentProgram?.Name ?? 'Transmisión en directo',
        mediaSourceId,
        sourceUrl,
        liveStreamId,
        playSessionId,
        isLiveTv: true,
        backdropUrl: buildBackdropUrl(
          props.jellyfin,
          channel,
          store.state.platformState.performanceBudget,
        ),
      },
    });
  };

  const handleHomeItemSelect = (item: BaseItemDto): void => {
    if (item.Type === 'Episode') {
      launchMediaPlayback(item);
      return;
    }
    if (item.Type === 'TvChannel') {
      void launchLiveTvPlayback(item as LiveTvChannelDto);
      return;
    }
    openDetail(item);
  };

  const resolveNextEpisodeForSeries = async (
    seriesId: string,
  ): Promise<BaseItemDto | null> => {
    try {
      const nextUp = await props.jellyfin.getNextUp({
        seriesId,
        limit: 1,
        enableResumable: true,
        fields: ['ProviderIds', 'Overview', 'MediaSources'],
      });
      if (nextUp[0]) {
        return nextUp[0];
      }
    } catch {
      // Fall back to seasons/episodes lookup below.
    }

    try {
      const seasons = await props.jellyfin.getSeasons(seriesId);
      const regularSeasons = seasons.filter((s) => (s.IndexNumber ?? 0) > 0);
      const orderedSeasons = regularSeasons.length > 0 ? regularSeasons : seasons;
      let firstAvailable: BaseItemDto | null = null;

      for (let i = 0; i < orderedSeasons.length; i += 1) {
        const season = orderedSeasons[i];
        if (!season) continue;
        const episodes = await props.jellyfin.getEpisodes(seriesId, season.Id, {
          fields: ['Overview', 'MediaSources'],
        });
        if (episodes.length > 0) {
          if (!firstAvailable) {
            firstAvailable = episodes[0] ?? null;
          }
          const unplayed = episodes.find((ep) => !ep.UserData?.Played);
          if (unplayed) {
            return unplayed;
          }
        }
      }

      if (firstAvailable) {
        return firstAvailable;
      }

      if (orderedSeasons.length === 0) {
        const episodes = await props.jellyfin.getEpisodes(seriesId, undefined, {
          fields: ['Overview', 'MediaSources'],
        });
        return episodes.find((ep) => !ep.UserData?.Played) ?? episodes[0] ?? null;
      }
    } catch {
      return null;
    }

    return null;
  };

  const playHero = async (item: BaseItemDto): Promise<void> => {
    if (item.Type !== 'Series') {
      launchMediaPlayback(item);
      return;
    }
    if (resolvingHeroPlay()) return;
    setResolvingHeroPlay(true);
    try {
      const nextEp = await resolveNextEpisodeForSeries(item.Id);
      if (disposed) return;
      if (nextEp) {
        launchMediaPlayback(nextEp);
      } else {
        openDetail(item);
      }
    } finally {
      if (!disposed) {
        setResolvingHeroPlay(false);
      }
    }
  };

  const heroPlayBtn = useSpatialFocusable({
    id: 'home-hero-play',
    group: 'home-hero',
    onSelect: () => {
      const h = activeHero();
      if (h) void playHero(h);
    },
  });

  const heroDetailBtn = useSpatialFocusable({
    id: 'home-hero-detail',
    group: 'home-hero',
    onSelect: () => {
      const h = activeHero();
      if (h) openDetail(h);
    },
  });

  const heroNextBtn = useSpatialFocusable({
    id: 'home-hero-next',
    group: 'home-hero',
    onSelect: () => {
      const len = heroItems().length;
      if (len > 1) setHeroIndex((i) => (i + 1) % len);
    },
  });

  const budget = () => store.state.platformState.performanceBudget;

  const heroRatings = (item: BaseItemDto): Partial<RatingSummary> =>
    mergeCardRatings(item, ratingsMap()[item.Id]);

  return (
    <div>
      <Show when={loading() && heroItems().length === 0}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '60px 0' }}>
          <JellyxLoadingLogo size={54} label="Cargando catálogo..." />
        </div>
      </Show>

      <Show when={error()}>
        {(msg) => (
          <div style={{ color: 'var(--jx-error)', 'margin-bottom': '16px' }}>{msg()}</div>
        )}
      </Show>

      <Show when={activeHero()}>
        {(hero) => {
          const bg = () => buildBackdropUrl(props.jellyfin, hero(), budget());
          createEffect(() => {
            bg();
            setHeroImgFailed(false);
          });
          return (
            <section class="jx-hero" aria-label="Destacado">
              <Show when={!heroImgFailed() ? bg() : null}>
                {(url) => (
                  <img
                    class="jx-hero-backdrop"
                    src={url()}
                    alt={hero().Name}
                    onError={() => setHeroImgFailed(true)}
                  />
                )}
              </Show>
              <div class="jx-hero-scrim" />
              <div class="jx-hero-content">
                <h1 class="jx-hero-title">{hero().Name}</h1>
                <RatingsRow ratings={heroRatings(hero())} />
                <Show when={hero().Overview}>
                  <p class="jx-hero-overview">{hero().Overview}</p>
                </Show>

                <div class="jx-hero-actions">
                  <button
                    ref={heroPlayBtn.setRef}
                    type="button"
                    class={`jx-btn jx-btn--primary ${
                      heroPlayBtn.isFocused() ? 'jx-btn--focused' : ''
                    }`}
                    onMouseEnter={heroPlayBtn.onMouseEnter}
                    onClick={heroPlayBtn.onClick}
                  >
                    <span class="jx-icon-inline">
                      <IconPlay size={16} />
                      {resolvingHeroPlay() ? 'Cargando...' : 'Reproducir'}
                    </span>
                  </button>
                  <button
                    ref={heroDetailBtn.setRef}
                    type="button"
                    class={`jx-btn ${heroDetailBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                    onMouseEnter={heroDetailBtn.onMouseEnter}
                    onClick={heroDetailBtn.onClick}
                  >
                    <span class="jx-icon-inline">
                      <IconInfo size={16} />
                      Detalles
                    </span>
                  </button>
                  <Show when={heroItems().length > 1}>
                    <button
                      ref={heroNextBtn.setRef}
                      type="button"
                      class={`jx-btn ${heroNextBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      onMouseEnter={heroNextBtn.onMouseEnter}
                      onClick={heroNextBtn.onClick}
                    >
                      <span class="jx-icon-inline">
                        <span>Siguiente</span>
                        <span style={{ display: 'inline-flex', 'margin-left': '6px' }}>
                          <IconSkipForward size={16} />
                        </span>
                      </span>
                    </button>
                  </Show>
                </div>

                <Show when={heroItems().length > 1}>
                  <div class="jx-hero-dots">
                    <For each={heroItems()}>
                      {(_, idx) => (
                        <span
                          class={`jx-hero-dot ${
                            idx() === heroIndex() ? 'jx-hero-dot--active' : ''
                          }`}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </section>
          );
        }}
      </Show>

      <Show when={prefs().homeShowContinueWatching && resumeItems().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Continuar viendo</h2>
          <VirtualRow
            items={resumeItems()}
            budget={budget()}
            itemWidth={280}
            height={262}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-resume-${item.Id}-${idx}`}
                group="home-row-resume"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                landscape
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowFavorites && favoriteItems().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Favoritos</h2>
          <VirtualRow
            items={favoriteItems()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-fav-${item.Id}-${idx}`}
                group="home-row-favorites"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowNextUp && nextUpItems().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Siguiente episodio</h2>
          <VirtualRow
            items={nextUpItems()}
            budget={budget()}
            itemWidth={280}
            height={262}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-nextup-${item.Id}-${idx}`}
                group="home-row-nextup"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                landscape
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowLiveTv && liveTvChannels().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">TV en Vivo</h2>
          <VirtualRow
            items={liveTvChannels()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-livetv-${item.Id}-${idx}`}
                group="home-row-livetv"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowLatest && latestMovies().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Últimas películas</h2>
          <VirtualRow
            items={latestMovies()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-movie-${item.Id}-${idx}`}
                group="home-row-movies"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowLatest && latestSeries().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Últimas series</h2>
          <VirtualRow
            items={latestSeries()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-series-${item.Id}-${idx}`}
                group="home-row-series"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={suggestions().length > 0}>
        <section class="jx-row-section">
          <h2 class="jx-row-title">Sugerencias para ti</h2>
          <VirtualRow
            items={suggestions()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`home-sug-${item.Id}-${idx}`}
                group="home-row-suggestions"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
                onFocus={onFocused}
                onSelect={handleHomeItemSelect}
              />
            )}
          />
        </section>
      </Show>

      <Show when={prefs().homeShowLatest && libraryLatestRows().length > 0}>
        <For each={libraryLatestRows()}>
          {(lib) => (
            <section class="jx-row-section">
              <h2 class="jx-row-title">Últimos en {lib.name}</h2>
              <VirtualRow
                items={lib.items}
                budget={budget()}
                renderItem={(item, idx, onFocused) => (
                  <ItemCard
                    id={`home-lib-${lib.id}-${item.Id}-${idx}`}
                    group={`home-row-lib-${lib.id}`}
                    item={item}
                    client={props.jellyfin}
                    budget={budget()}
                    ratings={ratingsMap()[item.Id]}
                    onFocus={onFocused}
                    onSelect={handleHomeItemSelect}
                  />
                )}
              />
            </section>
          )}
        </For>
      </Show>
    </div>
  );
};
