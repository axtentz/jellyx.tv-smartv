import { For, Show, createMemo, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import { rankMovies, rankSeries, type ReleaseCandidate } from '@jellyx/core';
import type { BaseItemDto, JellyfinClient, RatingSummary } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { RatingsRow } from '../components/RatingsRow';
import { VirtualRow } from '../components/VirtualRow';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { baseItemToMediaSources, buildBackdropUrl } from '../utils/uiHelpers';

export interface HomeScreenProps {
  readonly jellyfin: JellyfinClient;
}

export const HomeScreen: Component<HomeScreenProps> = (props) => {
  const store = useAppStore();

  const [heroItems, setHeroItems] = createSignal<BaseItemDto[]>([]);
  const [heroIndex, setHeroIndex] = createSignal(0);
  const [resumeItems, setResumeItems] = createSignal<BaseItemDto[]>([]);
  const [nextUpItems, setNextUpItems] = createSignal<BaseItemDto[]>([]);
  const [latestMovies, setLatestMovies] = createSignal<BaseItemDto[]>([]);
  const [latestSeries, setLatestSeries] = createSignal<BaseItemDto[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  const loadHome = async (): Promise<void> => {
    setLoading(true);
    store.setLoading(true);
    setError(null);
    try {
      const [resume, nextUp, moviesRaw, seriesRaw] = await Promise.all([
        props.jellyfin.getResumeItems({ limit: 16 }).catch(() => [] as BaseItemDto[]),
        props.jellyfin.getNextUp({ limit: 16 }).catch(() => [] as BaseItemDto[]),
        props.jellyfin
          .getItemsByFilter({
            includeItemTypes: ['Movie'],
            recursive: true,
            sortBy: ['PremiereDate', 'DateCreated'],
            sortOrder: ['Descending'],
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
            limit: 40,
            fields: ['ProviderIds', 'Overview'],
          })
          .catch(() => [] as BaseItemDto[]),
      ]);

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
      setNextUpItems(nextUp);
      setLatestMovies(rankedMovies);
      setLatestSeries(rankedSeries);

      const heroPool = [...rankedMovies.slice(0, 3), ...rankedSeries.slice(0, 2)];
      setHeroItems(heroPool.length > 0 ? heroPool : resume.slice(0, 5));
      setHeroIndex(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando inicio.');
    } finally {
      setLoading(false);
      store.setLoading(false);
    }
  };

  onMount(() => {
    void loadHome();
    const timer = setInterval(() => {
      const len = heroItems().length;
      if (len > 1) {
        setHeroIndex((idx) => (idx + 1) % len);
      }
    }, 9000);
    onCleanup(() => clearInterval(timer));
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

  const playHero = (item: BaseItemDto): void => {
    if (item.Type === 'Series') {
      openDetail(item);
      return;
    }
    const sources = baseItemToMediaSources(props.jellyfin, item);
    const url =
      sources[0]?.path ||
      props.jellyfin.getDirectStreamUrl(item.Id, item.MediaSources?.[0]?.Id ?? item.Id);
    store.navigate({
      name: 'player',
      request: {
        itemId: item.Id,
        itemKind: item.Type,
        title: item.Name,
        mediaSourceId: item.MediaSources?.[0]?.Id ?? null,
        sourceUrl: url,
        isLiveTv: false,
        startPositionMs: Math.trunc((item.UserData?.PlaybackPositionTicks ?? 0) / 10_000),
        durationMs: Math.trunc((item.RunTimeTicks ?? 0) / 10_000),
        backdropUrl: buildBackdropUrl(
          props.jellyfin,
          item,
          store.state.platformState.performanceBudget,
        ),
      },
    });
  };

  const heroPlayBtn = useSpatialFocusable({
    id: 'home-hero-play',
    group: 'home-hero',
    onSelect: () => {
      const h = activeHero();
      if (h) playHero(h);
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

  const heroRatings = (item: BaseItemDto): Partial<RatingSummary> => ({
    imdbRating: item.CommunityRating ?? null,
    rtCriticPercentage: item.CriticRating ?? null,
    rtCriticStatus:
      typeof item.CriticRating === 'number'
        ? item.CriticRating >= 60
          ? 'FRESH'
          : 'ROTTEN'
        : null,
  });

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
          return (
            <section class="jx-hero" aria-label="Destacado">
              <Show when={bg()}>
                {(url) => (
                  <img class="jx-hero-backdrop" src={url()} alt={hero().Name} />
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
                    ▶ {hero().Type === 'Series' ? 'Ver serie' : 'Reproducir'}
                  </button>
                  <button
                    ref={heroDetailBtn.setRef}
                    type="button"
                    class={`jx-btn ${heroDetailBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                    onMouseEnter={heroDetailBtn.onMouseEnter}
                    onClick={heroDetailBtn.onClick}
                  >
                    ℹ Detalles
                  </button>
                  <Show when={heroItems().length > 1}>
                    <button
                      ref={heroNextBtn.setRef}
                      type="button"
                      class={`jx-btn ${heroNextBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      onMouseEnter={heroNextBtn.onMouseEnter}
                      onClick={heroNextBtn.onClick}
                    >
                      Siguiente ⏭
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

      <Show when={resumeItems().length > 0}>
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
                landscape
                onFocus={onFocused}
                onSelect={openDetail}
              />
            )}
          />
        </section>
      </Show>

      <Show when={nextUpItems().length > 0}>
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
                landscape
                onFocus={onFocused}
                onSelect={openDetail}
              />
            )}
          />
        </section>
      </Show>

      <Show when={latestMovies().length > 0}>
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
                onFocus={onFocused}
                onSelect={openDetail}
              />
            )}
          />
        </section>
      </Show>

      <Show when={latestSeries().length > 0}>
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
                onFocus={onFocused}
                onSelect={openDetail}
              />
            )}
          />
        </section>
      </Show>
    </div>
  );
};
