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
  LIVE_TV_CATEGORY_ALL,
  LIVE_TV_CATEGORY_FAVORITES,
  computeProgramProgress,
  groupChannels,
  mapBaseItemToChannel,
  mapProgramDto,
  resolveChannelPrograms,
  sortLiveTvChannels,
  type JellyxChannel,
} from '@jellyx/core';
import type { JellyfinClient } from '@jellyx/jellyfin';
import {
  IconPlay,
  IconRotateCcw,
  IconSkipForward,
  IconStar,
  IconTv,
} from '../components/JellyxIcons';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { formatClockHHMM } from '../utils/uiHelpers';

export interface LiveTvScreenProps {
  readonly jellyfin: JellyfinClient;
}

export const LIVE_TV_ROW_HEIGHT = 68;
export const LIVE_TV_ROW_GAP = 6;
export const LIVE_TV_ROW_STRIDE = LIVE_TV_ROW_HEIGHT + LIVE_TV_ROW_GAP;

export interface LiveTvChannelWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly totalHeight: number;
}

export function computeLiveTvChannelWindow(params: {
  totalItems: number;
  scrollTop: number;
  viewportHeight: number;
  overscan: number;
}): LiveTvChannelWindow {
  if (params.totalItems <= 0) {
    return { startIndex: 0, endIndex: -1, totalHeight: 0 };
  }
  const totalHeight = Math.max(0, params.totalItems * LIVE_TV_ROW_STRIDE - LIVE_TV_ROW_GAP);
  const firstVisible = Math.floor(Math.max(0, params.scrollTop) / LIVE_TV_ROW_STRIDE);
  const visibleCount = Math.max(1, Math.ceil(params.viewportHeight / LIVE_TV_ROW_STRIDE));
  const startIndex = Math.max(0, firstVisible - params.overscan);
  const endIndex = Math.min(
    params.totalItems - 1,
    firstVisible + visibleCount + params.overscan,
  );
  return { startIndex, endIndex, totalHeight };
}

/**
 * 3-Panel 10-Foot Live TV Screen matching `LiveTvScreen.kt`:
 * - Top bar: quick search + live channel count pill + "Actualizar EPG"
 * - Left panel: auto-inferred categories (`groupChannels`)
 * - Center panel: channel list with channel number, logo, favorite, live dot, EPG progress
 * - Right panel: `ChannelEpgDetailPanel` ("AHORA EN EMISIÓN", synopsis, "⏭ A CONTINUACIÓN", Tune / Favorite)
 */
export const LiveTvScreen: Component<LiveTvScreenProps> = (props) => {
  const store = useAppStore();

  const [allChannels, setAllChannels] = createSignal<JellyxChannel[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = createSignal<string>(LIVE_TV_CATEGORY_ALL);
  const [selectedChannelId, setSelectedChannelId] = createSignal<string | null>(null);
  const [searchQuery, setSearchQuery] = createSignal('');
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [nowMs, setNowMs] = createSignal(Date.now());
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportHeight, setViewportHeight] = createSignal(560);

  let searchInputEl: HTMLInputElement | undefined;
  let channelsViewportEl: HTMLDivElement | undefined;
  let channelsResizeObserver: ResizeObserver | undefined;

  const measureChannelsViewport = (): void => {
    if (!channelsViewportEl) return;
    if (channelsViewportEl.clientHeight > 0) {
      setViewportHeight(channelsViewportEl.clientHeight);
    }
  };

  const setChannelsViewportRef = (el: HTMLDivElement): void => {
    channelsViewportEl = el;
    measureChannelsViewport();
    if (channelsResizeObserver) {
      channelsResizeObserver.disconnect();
      channelsResizeObserver = undefined;
    }
    if (typeof ResizeObserver !== 'undefined') {
      channelsResizeObserver = new ResizeObserver(() => {
        measureChannelsViewport();
      });
      channelsResizeObserver.observe(el);
    }
  };

  const loadChannels = async (): Promise<void> => {
    setLoading(true);
    store.setLoading(true);
    setError(null);
    try {
      const channelDtos = await props.jellyfin.getLiveTvChannels();
      const channelIds = channelDtos.map((c) => c.Id);
      const programs =
        channelIds.length > 0
          ? await props.jellyfin
            .getLiveTvPrograms({ channelIds })
            .catch(() => [])
          : [];

      const programsByChannel = new Map<string, ReturnType<typeof mapProgramDto>[]>();
      for (let i = 0; i < programs.length; i += 1) {
        const p = programs[i];
        if (!p || !p.ChannelId) continue;
        const mapped = mapProgramDto({
          id: p.Id,
          name: p.Name,
          overview: p.Overview ?? null,
          startDate: p.StartDate ?? null,
          endDate: p.EndDate ?? null,
          channelId: p.ChannelId ?? null,
        });
        const bucket = programsByChannel.get(p.ChannelId);
        if (bucket) bucket.push(mapped);
        else programsByChannel.set(p.ChannelId, [mapped]);
      }

      const now = new Date();
      const mappedChannels = channelDtos.map((dto) => {
        const currentDtoProg = dto.CurrentProgram
          ? mapProgramDto({
            id: dto.CurrentProgram.Id,
            name: dto.CurrentProgram.Name,
            overview: dto.CurrentProgram.Overview ?? null,
            startDate: dto.CurrentProgram.StartDate ?? null,
            endDate: dto.CurrentProgram.EndDate ?? null,
            channelId: dto.CurrentProgram.ChannelId ?? dto.Id,
          })
          : null;

        const chPrograms = programsByChannel.get(dto.Id) ?? [];
        const resolved = resolveChannelPrograms(currentDtoProg, chPrograms, now);
        const primaryTag = dto.ImageTags?.Primary?.trim();
        const primaryUrl = primaryTag
          ? props.jellyfin.getImageUrl(dto.Id, {
            imageType: 'Primary',
            tag: primaryTag,
            maxWidth: 120,
            quality: 85,
          } as Parameters<JellyfinClient['getImageUrl']>[1])
          : null;

        const ch = mapBaseItemToChannel(
          {
            id: dto.Id,
            type: dto.Type,
            name: dto.Name,
            originalTitle: dto.OriginalTitle ?? null,
            overview: dto.Overview ?? null,
            channelNumber: dto.ChannelNumber ?? null,
            currentProgram: dto.CurrentProgram
              ? {
                id: dto.CurrentProgram.Id,
                name: dto.CurrentProgram.Name,
                overview: dto.CurrentProgram.Overview ?? null,
                startDate: dto.CurrentProgram.StartDate ?? null,
                endDate: dto.CurrentProgram.EndDate ?? null,
                channelId: dto.CurrentProgram.ChannelId ?? dto.Id,
              }
              : null,
            tags: dto.Tags ?? null,
            genres: dto.Genres ?? null,
            isFavorite: dto.UserData?.IsFavorite ?? false,
            userData: dto.UserData
              ? {
                isFavorite: dto.UserData.IsFavorite ?? false,
                played: dto.UserData.Played ?? false,
                playbackPositionTicks: dto.UserData.PlaybackPositionTicks ?? 0,
              }
              : null,
          },
          {
            nextProgram: resolved.nextProgram,
            images: { primary: primaryUrl },
          },
        );

        return {
          ...ch,
          currentProgram: resolved.currentProgram ?? ch.currentProgram,
          nextProgram: resolved.nextProgram,
        };
      });

      const sorted = sortLiveTvChannels(mappedChannels);
      setAllChannels(sorted);
      if (!selectedChannelId() && sorted[0]) {
        setSelectedChannelId(sorted[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando TV en Vivo.');
    } finally {
      setLoading(false);
      store.setLoading(false);
    }
  };

  onMount(() => {
    void loadChannels();
    const tick = setInterval(() => setNowMs(Date.now()), 30_000);
    const onWindowResize = (): void => {
      measureChannelsViewport();
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onWindowResize);
    }
    onCleanup(() => {
      clearInterval(tick);
      if (channelsResizeObserver) {
        channelsResizeObserver.disconnect();
        channelsResizeObserver = undefined;
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', onWindowResize);
      }
    });
  });

  createEffect(() => {
    selectedCategoryId();
    searchQuery();
    setScrollTop(0);
    if (channelsViewportEl) {
      channelsViewportEl.scrollTop = 0;
    }
  });

  const grouped = createMemo(() => groupChannels(allChannels()));

  const filteredChannels = createMemo(() => {
    const catId = selectedCategoryId();
    const { groups } = grouped();
    let base: JellyxChannel[];
    if (catId === LIVE_TV_CATEGORY_ALL) {
      base = allChannels();
    } else if (catId === LIVE_TV_CATEGORY_FAVORITES) {
      base = allChannels().filter((c) => c.favorite);
    } else {
      base = groups[catId] ?? [];
    }

    const q = searchQuery().trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (ch) =>
        ch.displayName.toLowerCase().indexOf(q) >= 0 ||
        (ch.channelNumber ?? '').toLowerCase().indexOf(q) >= 0 ||
        (ch.currentProgram?.name ?? '').toLowerCase().indexOf(q) >= 0,
    );
  });

  const channelOverscan = (): number => {
    const tier = store.state.platformState.ramTier;
    if (tier === 'LOW') return 3;
    if (tier === 'MEDIUM') return 5;
    return 8;
  };

  const channelWindow = createMemo(() =>
    computeLiveTvChannelWindow({
      totalItems: filteredChannels().length,
      scrollTop: scrollTop(),
      viewportHeight: viewportHeight(),
      overscan: channelOverscan(),
    }),
  );

  const visibleChannels = createMemo(() => {
    const list = filteredChannels();
    const { startIndex, endIndex } = channelWindow();
    if (endIndex < startIndex) return [];
    return list.slice(startIndex, endIndex + 1);
  });

  const ensureChannelVisible = (index: number): void => {
    const yStart = index * LIVE_TV_ROW_STRIDE;
    const yEnd = yStart + LIVE_TV_ROW_HEIGHT;
    const curTop = scrollTop();
    const vpHeight = viewportHeight();

    let nextScroll = curTop;
    if (yStart < curTop + 8) {
      nextScroll = Math.max(0, yStart - 8);
    } else if (yEnd > curTop + vpHeight - 16) {
      nextScroll = Math.max(0, yEnd - vpHeight + 16);
    }

    if (nextScroll !== curTop) {
      setScrollTop(nextScroll);
      if (channelsViewportEl) {
        channelsViewportEl.scrollTop = nextScroll;
      }
    }
  };

  const selectedChannel = createMemo(() => {
    const id = selectedChannelId();
    const list = filteredChannels();
    return (
      list.find((c) => c.id === id) ??
      allChannels().find((c) => c.id === id) ??
      list[0] ??
      null
    );
  });

  const tuneChannel = async (channel: JellyxChannel): Promise<void> => {
    let sourceUrl = '';
    let mediaSourceId: string | null = null;
    let liveStreamId: string | null = null;
    let playSessionId: string | null = null;

    try {
      const info = await props.jellyfin.getPlaybackInfo(channel.id, {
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
          props.jellyfin.getDirectStreamUrl(channel.id, first.Id, {
            liveStreamId: first.LiveStreamId,
            playSessionId: info.PlaySessionId,
          });
      }
    } catch {
      sourceUrl = props.jellyfin.getDirectStreamUrl(channel.id, channel.id);
    }

    store.navigate({
      name: 'player',
      request: {
        itemId: channel.id,
        itemKind: 'TvChannel',
        title: channel.displayName,
        subtitle: channel.currentProgram?.name ?? 'Transmisión en directo',
        mediaSourceId,
        sourceUrl,
        liveStreamId,
        playSessionId,
        isLiveTv: true,
        backdropUrl: channel.images.primary ?? null,
      },
    });
  };

  const toggleFavorite = async (channel: JellyxChannel): Promise<void> => {
    const nextFav = !channel.favorite;
    setAllChannels((prev) =>
      sortLiveTvChannels(
        prev.map((c) => (c.id === channel.id ? { ...c, favorite: nextFav } : c)),
      ),
    );
    try {
      await props.jellyfin.setFavorite(channel.id, nextFav);
    } catch {
      setAllChannels((prev) =>
        sortLiveTvChannels(
          prev.map((c) => (c.id === channel.id ? { ...c, favorite: !nextFav } : c)),
        ),
      );
    }
  };

  const searchFieldFocus = useSpatialFocusable({
    id: 'livetv-search-input',
    group: 'livetv-header',
    onSelect: () => searchInputEl?.focus(),
  });
  const refreshBtnFocus = useSpatialFocusable({
    id: 'livetv-refresh-epg',
    group: 'livetv-header',
    onSelect: () => void loadChannels(),
  });
  const watchNowFocus = useSpatialFocusable({
    id: 'livetv-detail-watch',
    group: 'livetv-detail',
    onSelect: () => {
      const ch = selectedChannel();
      if (ch) void tuneChannel(ch);
    },
  });
  const favToggleFocus = useSpatialFocusable({
    id: 'livetv-detail-fav',
    group: 'livetv-detail',
    onSelect: () => {
      const ch = selectedChannel();
      if (ch) void toggleFavorite(ch);
    },
  });

  return (
    <div class="jx-livetv-container">
      {/* Top Bar */}
      <div class="jx-livetv-header">
        <div class="jx-livetv-header-left">
          <input
            ref={(el) => {
              searchInputEl = el;
              searchFieldFocus.setRef(el);
            }}
            type="text"
            class={`jx-input ${searchFieldFocus.isFocused() ? 'jx-input--focused' : ''}`}
            style={{ width: '280px' }}
            placeholder="Buscar canal o programa..."
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            onMouseEnter={searchFieldFocus.onMouseEnter}
          />

          <div class="jx-live-count-pill">
            <span class="jx-live-dot" />
            <span>
              {filteredChannels().length} / {allChannels().length} canales en vivo
            </span>
          </div>
        </div>

        <button
          ref={refreshBtnFocus.setRef}
          type="button"
          class={`jx-btn ${refreshBtnFocus.isFocused() ? 'jx-btn--focused' : ''}`}
          onMouseEnter={refreshBtnFocus.onMouseEnter}
          onClick={refreshBtnFocus.onClick}
        >
          <span class="jx-icon-inline">
            <IconRotateCcw size={16} />
            Actualizar EPG
          </span>
        </button>
      </div>

      <Show when={loading() && allChannels().length === 0}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '64px 0' }}>
          <JellyxLoadingLogo size={48} label="Cargando guía EPG..." />
        </div>
      </Show>

      <Show when={error()}>
        {(msg) => <div style={{ color: 'var(--jx-error)' }}>{msg()}</div>}
      </Show>

      <Show when={!loading() || allChannels().length > 0}>
        <div class="jx-livetv-panels">
          {/* Left Panel: Categories */}
          <div class="jx-livetv-panel jx-livetv-panel--categories" aria-label="Categorías">
            <For each={grouped().categories}>
              {(cat) => {
                const catFocus = useSpatialFocusable({
                  id: `livetv-cat-${cat.id}`,
                  group: 'livetv-categories',
                  onFocus: () => setSelectedCategoryId(cat.id),
                  onSelect: () => setSelectedCategoryId(cat.id),
                });
                const isSelected = () => selectedCategoryId() === cat.id;
                return (
                  <button
                    ref={catFocus.setRef}
                    type="button"
                    class={`jx-cat-item ${isSelected() ? 'jx-cat-item--selected' : ''} ${catFocus.isFocused() ? 'jx-cat-item--focused' : ''
                      }`}
                    onMouseEnter={catFocus.onMouseEnter}
                    onClick={catFocus.onClick}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        'text-overflow': 'ellipsis',
                        'white-space': 'nowrap',
                      }}
                    >
                      {cat.label}
                    </span>
                    <span
                      style={{
                        'margin-left': '8px',
                        padding: '2px 7px',
                        'border-radius': '8px',
                        'background-color': 'rgba(0,0,0,0.35)',
                        'font-size': '11px',
                      }}
                    >
                      {cat.count}
                    </span>
                  </button>
                );
              }}
            </For>
          </div>

          {/* Center Panel: Virtualized Channel List */}
          <div
            ref={setChannelsViewportRef}
            class="jx-livetv-panel jx-livetv-panel--channels"
            aria-label="Lista de canales"
            onScroll={(e) => {
              setScrollTop(e.currentTarget.scrollTop);
            }}
          >
            <Show
              when={filteredChannels().length > 0}
              fallback={
                <div style={{ padding: '40px 16px', 'text-align': 'center', color: 'var(--jx-on-surface-variant)' }}>
                  No se encontraron canales en esta categoría.
                </div>
              }
            >
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  height: `${channelWindow().totalHeight}px`,
                  'flex-shrink': 0,
                }}
              >
                <For each={visibleChannels()}>
                  {(channel, localIdx) => {
                    const actualIndex = () => channelWindow().startIndex + localIdx();
                    const rowFocus = useSpatialFocusable({
                      id: `livetv-ch-${channel.id}`,
                      group: 'livetv-channels',
                      onFocus: () => {
                        setSelectedChannelId(channel.id);
                        ensureChannelVisible(actualIndex());
                      },
                      onSelect: () => void tuneChannel(channel),
                    });
                    const isSelected = () => selectedChannel()?.id === channel.id;
                    const progress = () =>
                      computeProgramProgress(
                        channel.currentProgram?.startDate,
                        channel.currentProgram?.endDate,
                        new Date(nowMs()),
                      );
                    const chNum = () =>
                      channel.channelNumber?.trim() || String(actualIndex() + 1);

                    return (
                      <div
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          right: 0,
                          height: `${LIVE_TV_ROW_HEIGHT}px`,
                          transform: `translate3d(0, ${actualIndex() * LIVE_TV_ROW_STRIDE}px, 0)`,
                          'will-change': 'transform',
                        }}
                      >
                        <div
                          ref={rowFocus.setRef}
                          role="button"
                          tabIndex={-1}
                          class={`jx-channel-row ${isSelected() ? 'jx-channel-row--selected' : ''
                            } ${rowFocus.isFocused() ? 'jx-channel-row--focused' : ''}`}
                          style={{
                            height: '100%',
                            'margin-bottom': '0',
                          }}
                          onMouseEnter={rowFocus.onMouseEnter}
                          onClick={rowFocus.onClick}
                        >
                          <span class="jx-channel-num">{chNum()}</span>
                          <Show
                            when={channel.images.primary}
                            fallback={
                              <span
                                class="jx-channel-logo"
                                style={{
                                  display: 'inline-flex',
                                  'align-items': 'center',
                                  'justify-content': 'center',
                                }}
                              >
                                <IconTv size={18} />
                              </span>
                            }
                          >
                            {(logoUrl) => (
                              <img
                                class="jx-channel-logo"
                                src={logoUrl()}
                                alt={channel.displayName}
                                loading="lazy"
                              />
                            )}
                          </Show>

                          <div style={{ flex: 1, 'min-width': 0 }}>
                            <div style={{ display: 'flex', 'align-items': 'center' }}>
                              <span
                                style={{
                                  'font-size': '15px',
                                  'font-weight': '700',
                                  'white-space': 'nowrap',
                                  overflow: 'hidden',
                                  'text-overflow': 'ellipsis',
                                }}
                              >
                                {channel.displayName}
                              </span>
                              <Show when={channel.favorite}>
                                <span
                                  style={{
                                    'margin-left': '6px',
                                    display: 'inline-flex',
                                    color: 'var(--jx-yellow)',
                                  }}
                                >
                                  <IconStar size={12} filled />
                                </span>
                              </Show>
                              <span
                                style={{
                                  width: '7px',
                                  height: '7px',
                                  'border-radius': '50%',
                                  'background-color': '#22C55E',
                                  'margin-left': '8px',
                                  'flex-shrink': 0,
                                }}
                              />
                            </div>

                            <div
                              style={{
                                'font-size': '12px',
                                opacity: 0.78,
                                'white-space': 'nowrap',
                                overflow: 'hidden',
                                'text-overflow': 'ellipsis',
                              }}
                            >
                              {channel.currentProgram
                                ? `${formatClockHHMM(channel.currentProgram.startDate)}-${formatClockHHMM(
                                  channel.currentProgram.endDate,
                                )} · ${channel.currentProgram.name}`
                                : 'Transmisión en directo'}
                            </div>

                            <Show when={progress() !== null}>
                              <div class="jx-epg-progress-track" style={{ height: '3px', margin: '4px 0 0 0' }}>
                                <div
                                  class="jx-epg-progress-fill"
                                  style={{
                                    width: `${Math.max(3, Math.round((progress() ?? 0) * 100))}%`,
                                  }}
                                />
                              </div>
                            </Show>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          {/* Right Panel: ChannelEpgDetailPanel */}
          <div class="jx-livetv-panel jx-livetv-panel--detail" aria-label="Detalle EPG">
            <Show
              when={selectedChannel()}
              fallback={
                <div style={{ margin: 'auto', color: 'var(--jx-on-surface-variant)' }}>
                  Selecciona un canal para ver su guía EPG
                </div>
              }
            >
              {(ch) => {
                const progress = () =>
                  computeProgramProgress(
                    ch().currentProgram?.startDate,
                    ch().currentProgram?.endDate,
                    new Date(nowMs()),
                  );
                return (
                  <div
                    style={{
                      display: 'flex',
                      'flex-direction': 'column',
                      'justify-content': 'space-between',
                      height: '100%',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', 'align-items': 'center' }}>
                        <Show when={ch().images.primary}>
                          {(logoUrl) => (
                            <img
                              class="jx-channel-logo"
                              style={{ width: '60px', height: '42px' }}
                              src={logoUrl()}
                              alt={ch().displayName}
                            />
                          )}
                        </Show>
                        <div>
                          <h2 style={{ margin: 0, 'font-size': '20px', 'font-weight': '800' }}>
                            {ch().displayName}
                          </h2>
                          <div style={{ 'font-size': '13px', color: 'var(--jx-on-surface-variant)' }}>
                            {ch().channelNumber ? `CH ${ch().channelNumber} • ` : ''}
                            {ch().group}
                          </div>
                        </div>
                      </div>

                      {/* AHORA EN EMISIÓN */}
                      <div class="jx-epg-card">
                        <div
                          style={{
                            display: 'flex',
                            'justify-content': 'space-between',
                            'align-items': 'center',
                            'margin-bottom': '6px',
                          }}
                        >
                          <span
                            style={{
                              'font-size': '11px',
                              'font-weight': '800',
                              color: 'var(--jx-primary)',
                            }}
                          >
                            AHORA EN EMISIÓN
                          </span>
                          <span style={{ 'font-size': '12px', color: 'var(--jx-on-surface-variant)' }}>
                            {ch().currentProgram?.startDate && ch().currentProgram?.endDate
                              ? `${formatClockHHMM(ch().currentProgram?.startDate)} - ${formatClockHHMM(
                                ch().currentProgram?.endDate,
                              )}`
                              : 'EN VIVO'}
                            {progress() !== null ? ` (${Math.round((progress() ?? 0) * 100)}%)` : ''}
                          </span>
                        </div>

                        <div style={{ 'font-size': '16px', 'font-weight': '700', 'margin-bottom': '6px' }}>
                          {ch().currentProgram?.name || 'Programación en vivo'}
                        </div>

                        <Show when={progress() !== null}>
                          <div class="jx-epg-progress-track">
                            <div
                              class="jx-epg-progress-fill"
                              style={{
                                width: `${Math.max(3, Math.round((progress() ?? 0) * 100))}%`,
                              }}
                            />
                          </div>
                        </Show>

                        <div
                          style={{
                            'font-size': '13px',
                            color: 'var(--jx-on-surface-variant)',
                            'line-height': '1.4',
                          }}
                        >
                          {ch().currentProgram?.overview ||
                            ch().overview ||
                            'Señal directa IPTV passthrough sin recodificación.'}
                        </div>
                      </div>

                      {/* ⏭ A CONTINUACIÓN */}
                      <div class="jx-epg-card">
                        <div
                          style={{
                            'font-size': '11px',
                            'font-weight': '800',
                            color: 'var(--jx-on-surface-variant)',
                            'margin-bottom': '4px',
                          }}
                        >
                          <span class="jx-icon-inline">
                            <IconSkipForward size={13} />
                            A CONTINUACIÓN
                          </span>
                        </div>
                        <Show
                          when={ch().nextProgram}
                          fallback={
                            <div style={{ 'font-size': '13px', color: 'var(--jx-on-surface-variant)' }}>
                              Sin programación siguiente reportada.
                            </div>
                          }
                        >
                          {(next) => (
                            <div style={{ 'font-size': '14px', 'font-weight': '600' }}>
                              {next().startDate && next().endDate
                                ? `${formatClockHHMM(next().startDate)} - ${formatClockHHMM(
                                  next().endDate,
                                )} · `
                                : ''}
                              {next().name}
                            </div>
                          )}
                        </Show>
                      </div>
                    </div>

                    <div style={{ display: 'flex', 'margin-top': '14px' }}>
                      <button
                        ref={watchNowFocus.setRef}
                        type="button"
                        class={`jx-btn jx-btn--primary ${watchNowFocus.isFocused() ? 'jx-btn--focused' : ''
                          }`}
                        style={{ flex: 1 }}
                        onMouseEnter={watchNowFocus.onMouseEnter}
                        onClick={watchNowFocus.onClick}
                      >
                        <span class="jx-icon-inline">
                          <IconPlay size={16} />
                          Sintonizar ahora
                        </span>
                      </button>
                      <button
                        ref={favToggleFocus.setRef}
                        type="button"
                        class={`jx-btn ${favToggleFocus.isFocused() ? 'jx-btn--focused' : ''}`}
                        style={{ 'margin-left': '10px' }}
                        onMouseEnter={favToggleFocus.onMouseEnter}
                        onClick={favToggleFocus.onClick}
                      >
                        <span class="jx-icon-inline">
                          <IconStar size={16} filled={ch().favorite} />
                          {ch().favorite ? 'Quitar fav' : 'Favorito'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              }}
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
};
