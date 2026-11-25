import { For, Show, createEffect, createSignal, type Component } from 'solid-js';
import { selectSource, type JellyxSource } from '@jellyx/core';
import type {
  BaseItemDto,
  JellyfinClient,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { RatingsRow } from '../components/RatingsRow';
import { VirtualRow } from '../components/VirtualRow';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import {
  baseItemToMediaSources,
  buildBackdropUrl,
  buildPosterUrl,
  formatRuntimeMinutes,
} from '../utils/uiHelpers';

export interface ItemDetailScreenProps {
  readonly itemId: string;
  readonly itemKind: string;
  readonly jellyfin: JellyfinClient;
  readonly ratings: RatingsRepository;
}

export const ItemDetailScreen: Component<ItemDetailScreenProps> = (props) => {
  const store = useAppStore();

  const [item, setItem] = createSignal<BaseItemDto | null>(null);
  const [enrichedRatings, setEnrichedRatings] = createSignal<RatingSummary | null>(null);
  const [seasons, setSeasons] = createSignal<BaseItemDto[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = createSignal<string | null>(null);
  const [episodes, setEpisodes] = createSignal<BaseItemDto[]>([]);
  const [similar, setSimilar] = createSignal<BaseItemDto[]>([]);
  const [sources, setSources] = createSignal<JellyxSource[]>([]);
  const [manualSourceIndex, setManualSourceIndex] = createSignal<number | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [isPlayed, setIsPlayed] = createSignal(false);

  const loadEpisodesForSeason = async (
    seriesId: string,
    seasonId: string,
  ): Promise<void> => {
    setSelectedSeasonId(seasonId);
    try {
      const eps = await props.jellyfin.getEpisodes(seriesId, seasonId);
      setEpisodes(eps);
    } catch {
      setEpisodes([]);
    }
  };

  createEffect(() => {
    const id = props.itemId;
    void (async () => {
      setLoading(true);
      setManualSourceIndex(null);
      store.setLoading(true);
      try {
        const dto = await props.jellyfin.getItem(id);
        setItem(dto);
        setIsPlayed(Boolean(dto.UserData?.Played));
        setSources(baseItemToMediaSources(props.jellyfin, dto));

        const native = props.ratings.extractNativeRatings(
          dto.CommunityRating,
          dto.CriticRating,
        );
        setEnrichedRatings(native);

        void props.ratings
          .getEnrichedRatings({
            itemId: dto.Id,
            communityRating: dto.CommunityRating,
            criticRating: dto.CriticRating,
            providerIds: dto.ProviderIds,
            isSeries: dto.Type === 'Series',
          })
          .then((r) => setEnrichedRatings(r))
          .catch(() => undefined);

        if (dto.Type === 'Series') {
          const sList = await props.jellyfin.getSeasons(dto.Id).catch(() => [] as BaseItemDto[]);
          setSeasons(sList);
          if (sList[0]) {
            await loadEpisodesForSeason(dto.Id, sList[0].Id);
          } else {
            setEpisodes([]);
          }
        } else if (dto.Type === 'Season' && dto.SeriesId) {
          setSeasons([]);
          await loadEpisodesForSeason(dto.SeriesId, dto.Id);
        } else {
          setSeasons([]);
          setEpisodes([]);
        }

        const sim = await props.jellyfin.getSimilarItems(dto.Id, 12).catch(() => [] as BaseItemDto[]);
        setSimilar(sim);
      } finally {
        setLoading(false);
        store.setLoading(false);
      }
    })();
  });

  const selectedSource = (): JellyxSource | null => {
    const list = sources();
    if (list.length === 0) return null;
    try {
      return selectSource({
        sources: list,
        capabilities: store.state.platformState.capabilities,
        manualSourceIndex: manualSourceIndex(),
      });
    } catch {
      return list[0] ?? null;
    }
  };

  const playTargetItem = (target: BaseItemDto, idxInEpisodes?: number): void => {
    const targetSources = baseItemToMediaSources(props.jellyfin, target);
    let chosen: JellyxSource | null = null;
    if (target.Id === item()?.Id) {
      chosen = selectedSource();
    } else if (targetSources.length > 0) {
      try {
        chosen = selectSource({
          sources: targetSources,
          capabilities: store.state.platformState.capabilities,
        });
      } catch {
        chosen = targetSources[0] ?? null;
      }
    }

    const sourceUrl =
      chosen?.path ||
      props.jellyfin.getDirectStreamUrl(
        target.Id,
        target.MediaSources?.[0]?.Id ?? target.Id,
      );

    const nextEp =
      typeof idxInEpisodes === 'number' ? episodes()[idxInEpisodes + 1] : undefined;

    store.navigate({
      name: 'player',
      request: {
        itemId: target.Id,
        itemKind: target.Type,
        title: target.Name,
        subtitle:
          target.Type === 'Episode' && target.SeriesName
            ? `${target.SeriesName} · T${target.ParentIndexNumber ?? 1} E${target.IndexNumber ?? 1}`
            : null,
        mediaSourceId: chosen?.id ?? target.MediaSources?.[0]?.Id ?? null,
        sourceUrl,
        isLiveTv: false,
        startPositionMs: Math.trunc((target.UserData?.PlaybackPositionTicks ?? 0) / 10_000),
        durationMs: Math.trunc((target.RunTimeTicks ?? 0) / 10_000),
        subtitleMode: store.state.subtitleAssMode,
        seriesId: target.SeriesId ?? (item()?.Type === 'Series' ? item()?.Id : null),
        seasonId: target.SeasonId ?? selectedSeasonId(),
        nextEpisodeId: nextEp?.Id ?? null,
        nextEpisodeTitle: nextEp?.Name ?? null,
        backdropUrl: buildBackdropUrl(
          props.jellyfin,
          target,
          store.state.platformState.performanceBudget,
        ),
      },
    });
  };

  const handleMainPlay = (): void => {
    const current = item();
    if (!current) return;
    if (current.Type === 'Series' || current.Type === 'Season') {
      const eps = episodes();
      const firstUnplayed =
        eps.find((e) => !e.UserData?.Played) ?? eps[0];
      if (firstUnplayed) {
        const idx = eps.indexOf(firstUnplayed);
        playTargetItem(firstUnplayed, idx >= 0 ? idx : undefined);
      }
      return;
    }
    playTargetItem(current);
  };

  const handleToggleWatched = async (): Promise<void> => {
    const current = item();
    if (!current) return;
    const next = !isPlayed();
    setIsPlayed(next);
    try {
      await props.jellyfin.markPlayed(current.Id, next);
    } catch {
      setIsPlayed(!next);
    }
  };

  const backBtn = useSpatialFocusable({
    id: 'detail-back-btn',
    group: 'detail-actions',
    onSelect: () => store.goBack(),
  });
  const playBtn = useSpatialFocusable({
    id: 'detail-play-btn',
    group: 'detail-actions',
    onSelect: handleMainPlay,
  });
  const myListBtn = useSpatialFocusable({
    id: 'detail-mylist-btn',
    group: 'detail-actions',
    onSelect: () => {
      const current = item();
      if (current) store.toggleMyList(current.Id);
    },
  });
  const playedBtn = useSpatialFocusable({
    id: 'detail-watched-btn',
    group: 'detail-actions',
    onSelect: () => void handleToggleWatched(),
  });
  const autoSourceBtn = useSpatialFocusable({
    id: 'detail-source-auto',
    group: 'detail-sources',
    onSelect: () => setManualSourceIndex(null),
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div class="jx-screen-body">
      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '80px 0' }}>
          <JellyxLoadingLogo size={54} label="Cargando detalles..." />
        </div>
      </Show>

      <Show when={!loading() && item()}>
        {(current) => {
          const poster = () => buildPosterUrl(props.jellyfin, current(), budget(), 'Primary');
          const resumeMs = () =>
            Math.trunc((current().UserData?.PlaybackPositionTicks ?? 0) / 10_000);
          const inList = () => store.isInMyList(current().Id);

          return (
            <div>
              <div style={{ display: 'flex', 'margin-bottom': '26px' }}>
                <div
                  style={{
                    width: '240px',
                    height: '355px',
                    'border-radius': '14px',
                    overflow: 'hidden',
                    'background-color': 'var(--jx-surface-container)',
                    border: '1px solid var(--jx-outline-variant)',
                    'margin-right': '28px',
                    'flex-shrink': 0,
                  }}
                >
                  <Show
                    when={poster()}
                    fallback={<div class="jx-card-placeholder">{current().Name}</div>}
                  >
                    {(url) => (
                      <img
                        src={url()}
                        alt={current().Name}
                        style={{ width: '100%', height: '100%', 'object-fit': 'cover' }}
                      />
                    )}
                  </Show>
                </div>

                <div style={{ flex: 1 }}>
                  <div style={{ 'margin-bottom': '10px' }}>
                    <button
                      ref={backBtn.setRef}
                      type="button"
                      class={`jx-btn ${backBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ padding: '7px 14px', 'font-size': '13px' }}
                      onMouseEnter={backBtn.onMouseEnter}
                      onClick={backBtn.onClick}
                    >
                      ← Volver
                    </button>
                  </div>

                  <h1 style={{ margin: '0 0 8px 0', 'font-size': '34px', 'font-weight': '900' }}>
                    {current().Name}
                  </h1>

                  <div
                    style={{
                      'font-size': '15px',
                      color: 'var(--jx-on-surface-variant)',
                      'margin-bottom': '8px',
                    }}
                  >
                    {[
                      current().ProductionYear ? String(current().ProductionYear) : null,
                      formatRuntimeMinutes(current().RunTimeTicks),
                      current().OfficialRating ?? null,
                      current().Genres?.slice(0, 3).join(' · ') ?? null,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </div>

                  <RatingsRow ratings={enrichedRatings()} />

                  <Show when={current().Overview}>
                    <p
                      style={{
                        margin: '14px 0 20px 0',
                        'font-size': '16px',
                        'line-height': '1.5',
                        color: 'var(--jx-on-surface)',
                        'max-width': '820px',
                      }}
                    >
                      {current().Overview}
                    </p>
                  </Show>

                  <div style={{ display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                    <button
                      ref={playBtn.setRef}
                      type="button"
                      class={`jx-btn jx-btn--primary ${
                        playBtn.isFocused() ? 'jx-btn--focused' : ''
                      }`}
                      style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                      onMouseEnter={playBtn.onMouseEnter}
                      onClick={playBtn.onClick}
                    >
                      ▶ {resumeMs() > 10_000 ? 'Continuar' : 'Reproducir'}
                    </button>

                    <button
                      ref={myListBtn.setRef}
                      type="button"
                      class={`jx-btn ${myListBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                      onMouseEnter={myListBtn.onMouseEnter}
                      onClick={myListBtn.onClick}
                    >
                      {inList() ? '✓ En Mi Lista' : '+ Mi Lista'}
                    </button>

                    <button
                      ref={playedBtn.setRef}
                      type="button"
                      class={`jx-btn ${playedBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ 'margin-bottom': '8px' }}
                      onMouseEnter={playedBtn.onMouseEnter}
                      onClick={playedBtn.onClick}
                    >
                      {isPlayed() ? '✓ Visto' : 'Marcar como visto'}
                    </button>
                  </div>

                  {/* Smart Source Selector */}
                  <Show when={sources().length > 1}>
                    <div style={{ 'margin-top': '16px' }}>
                      <div
                        style={{
                          'font-size': '12px',
                          'font-weight': '800',
                          color: 'var(--jx-primary)',
                          'margin-bottom': '8px',
                        }}
                      >
                        SELECTOR DE FUENTE ({manualSourceIndex() === null ? 'Automático SmartSource' : 'Manual'})
                      </div>
                      <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
                        <button
                          ref={autoSourceBtn.setRef}
                          type="button"
                          class={`jx-platform-chip ${
                            manualSourceIndex() === null ? 'jx-platform-chip--active' : ''
                          } ${autoSourceBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                          onMouseEnter={autoSourceBtn.onMouseEnter}
                          onClick={autoSourceBtn.onClick}
                        >
                          ⚡ Automático ({selectedSource()?.name ?? 'Óptima'})
                        </button>
                        <For each={sources()}>
                          {(src, idx) => {
                            const srcBtn = useSpatialFocusable({
                              id: `detail-source-${src.id}-${idx()}`,
                              group: 'detail-sources',
                              onSelect: () => setManualSourceIndex(idx()),
                            });
                            return (
                              <button
                                ref={srcBtn.setRef}
                                type="button"
                                class={`jx-platform-chip ${
                                  manualSourceIndex() === idx()
                                    ? 'jx-platform-chip--active'
                                    : ''
                                } ${srcBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                                onMouseEnter={srcBtn.onMouseEnter}
                                onClick={srcBtn.onClick}
                              >
                                {src.name}
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </div>
                  </Show>
                </div>
              </div>

              {/* Seasons & Episodes */}
              <Show when={seasons().length > 0}>
                <div style={{ 'margin-bottom': '16px' }}>
                  <h2 class="jx-row-title">Temporadas</h2>
                  <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
                    <For each={seasons()}>
                      {(season) => {
                        const sBtn = useSpatialFocusable({
                          id: `detail-season-${season.Id}`,
                          group: 'detail-seasons',
                          onSelect: () =>
                            void loadEpisodesForSeason(current().Id, season.Id),
                        });
                        return (
                          <button
                            ref={sBtn.setRef}
                            type="button"
                            class={`jx-platform-chip ${
                              selectedSeasonId() === season.Id
                                ? 'jx-platform-chip--active'
                                : ''
                            } ${sBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                            onMouseEnter={sBtn.onMouseEnter}
                            onClick={sBtn.onClick}
                          >
                            {season.Name}
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>

              <Show when={episodes().length > 0}>
                <div style={{ 'margin-bottom': '26px' }}>
                  <h2 class="jx-row-title">Episodios ({episodes().length})</h2>
                  <VirtualRow
                    items={episodes()}
                    budget={budget()}
                    itemWidth={280}
                    height={262}
                    renderItem={(ep, idx, onFocused) => (
                      <ItemCard
                        id={`detail-ep-${ep.Id}-${idx}`}
                        group="detail-episodes"
                        item={ep}
                        client={props.jellyfin}
                        budget={budget()}
                        landscape
                        onFocus={onFocused}
                        onSelect={(selected) => playTargetItem(selected, idx)}
                      />
                    )}
                  />
                </div>
              </Show>

              <Show when={similar().length > 0}>
                <section class="jx-row-section">
                  <h2 class="jx-row-title">Títulos similares</h2>
                  <VirtualRow
                    items={similar()}
                    budget={budget()}
                    renderItem={(sim, idx, onFocused) => (
                      <ItemCard
                        id={`detail-sim-${sim.Id}-${idx}`}
                        group="detail-similar"
                        item={sim}
                        client={props.jellyfin}
                        budget={budget()}
                        onFocus={onFocused}
                        onSelect={(selected) =>
                          store.navigate({
                            name: 'detail',
                            itemId: selected.Id,
                            itemKind: selected.Type,
                          })
                        }
                      />
                    )}
                  />
                </section>
              </Show>
            </div>
          );
        }}
      </Show>
    </div>
  );
};
