import { Show, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import type {
  BaseItemDto,
  JellyfinClient,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { VirtualGrid } from '../components/VirtualGrid';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { useAppStore } from '../state/appStore';
import { enrichItemsRatings } from '../utils/ratingsEnricher';

export interface GenresScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly ratings?: RatingsRepository;
  readonly initialGenre?: string;
}

const PAGE_SIZE = 60;
const PREFETCH_THRESHOLD = 12;

export const GenresScreen: Component<GenresScreenProps> = (props) => {
  const store = useAppStore();

  const [genres, setGenres] = createSignal<BaseItemDto[]>([]);
  const [selectedGenre, setSelectedGenre] = createSignal<string | null>(null);
  const [items, setItems] = createSignal<BaseItemDto[]>([]);
  const [ratingsMap, setRatingsMap] = createSignal<Record<string, RatingSummary>>({});
  const [loadingGenres, setLoadingGenres] = createSignal(true);
  const [loadingItems, setLoadingItems] = createSignal(false);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [hasMore, setHasMore] = createSignal(false);
  const [genresError, setGenresError] = createSignal<string | null>(null);
  const [itemsError, setItemsError] = createSignal<string | null>(null);

  let itemsQuerySeq = 0;
  let lastGenreCardId: string | null = null;
  let ratingsAbortController: AbortController | null = null;

  const scheduleRatingsEnrichment = (list: readonly BaseItemDto[], seq: number): void => {
    if (ratingsAbortController) {
      ratingsAbortController.abort();
      ratingsAbortController = null;
    }
    if (!props.ratings || list.length === 0 || typeof AbortController === 'undefined') {
      return;
    }
    const controller = new AbortController();
    ratingsAbortController = controller;
    void enrichItemsRatings(
      list,
      props.ratings,
      (batch) => {
        if (seq === itemsQuerySeq && !controller.signal.aborted) {
          setRatingsMap((prev) => ({ ...prev, ...batch }));
        }
      },
      controller.signal,
    );
  };

  const loadGenreItems = async (genreName: string): Promise<void> => {
    const seq = ++itemsQuerySeq;
    setSelectedGenre(genreName);
    setItems([]);
    setItemsError(null);
    setHasMore(false);
    setLoadingItems(true);
    setLoadingMore(false);
    store.setLoading(true);

    try {
      const list = await props.jellyfin.getItemsByFilter({
        genres: [genreName],
        recursive: true,
        includeItemTypes: ['Movie', 'Series'],
        sortBy: ['CommunityRating', 'SortName'],
        sortOrder: ['Descending'],
        startIndex: 0,
        limit: PAGE_SIZE,
        fields: ['ProviderIds', 'Overview'],
      });
      if (seq !== itemsQuerySeq) return;
      setItems(list);
      setHasMore(list.length >= PAGE_SIZE);
      scheduleRatingsEnrichment(list, seq);
    } catch (err) {
      if (seq !== itemsQuerySeq) return;
      setItems([]);
      setHasMore(false);
      setItemsError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudieron cargar los títulos de este género.',
      );
    } finally {
      if (seq === itemsQuerySeq) {
        setLoadingItems(false);
        store.setLoading(false);
        queueMicrotask(() => {
          if (seq !== itemsQuerySeq || selectedGenre() !== genreName) return;
          if (itemsError()) {
            defaultSpatialNav.focusById('genres-items-retry-btn', { syncDom: true });
          } else {
            const first = items()[0];
            if (first) {
              defaultSpatialNav.focusById(`genre-item-${first.Id}-0`, { syncDom: true });
            } else {
              defaultSpatialNav.focusById('genres-back-btn', { syncDom: true });
            }
          }
        });
      }
    }
  };

  const loadNextPage = async (): Promise<void> => {
    const genreName = selectedGenre();
    if (!genreName || loadingItems() || loadingMore() || !hasMore()) return;

    const seq = itemsQuerySeq;
    const currentList = items();
    setLoadingMore(true);

    try {
      const page = await props.jellyfin.getItemsByFilter({
        genres: [genreName],
        recursive: true,
        includeItemTypes: ['Movie', 'Series'],
        sortBy: ['CommunityRating', 'SortName'],
        sortOrder: ['Descending'],
        startIndex: currentList.length,
        limit: PAGE_SIZE,
        fields: ['ProviderIds', 'Overview'],
      });
      if (seq !== itemsQuerySeq) return;

      const existingIds = new Set(currentList.map((i) => i.Id));
      const appended = page.filter((i) => !existingIds.has(i.Id));
      setItems([...currentList, ...appended]);
      setHasMore(page.length >= PAGE_SIZE && appended.length > 0);
      if (appended.length > 0) {
        scheduleRatingsEnrichment(appended, seq);
      }
    } catch {
      if (seq !== itemsQuerySeq) return;
      setHasMore(false);
    } finally {
      if (seq === itemsQuerySeq) {
        setLoadingMore(false);
      }
    }
  };

  const maybeLoadMore = (renderedIndex: number): void => {
    if (
      !loadingItems() &&
      !loadingMore() &&
      hasMore() &&
      items().length > 0 &&
      renderedIndex >= items().length - PREFETCH_THRESHOLD
    ) {
      void loadNextPage();
    }
  };

  const selectGenre = (genre: BaseItemDto): void => {
    lastGenreCardId = `genre-card-${genre.Id}`;
    void loadGenreItems(genre.Name);
  };

  const clearSelectedGenre = (): void => {
    itemsQuerySeq += 1;
    if (ratingsAbortController) {
      ratingsAbortController.abort();
      ratingsAbortController = null;
    }
    setSelectedGenre(null);
    setItems([]);
    setItemsError(null);
    setHasMore(false);
    setLoadingItems(false);
    setLoadingMore(false);
    store.setLoading(false);

    queueMicrotask(() => {
      if (selectedGenre() !== null) return;
      const fallback = genres()[0] ? `genre-card-${genres()[0]!.Id}` : null;
      const targetId = lastGenreCardId ?? fallback;
      if (targetId) {
        defaultSpatialNav.focusById(targetId, { syncDom: true });
      }
    });
  };

  const loadGenres = async (): Promise<void> => {
    setLoadingGenres(true);
    setGenresError(null);
    store.setLoading(true);
    try {
      const list = await props.jellyfin.getGenres();
      setGenres(list);
      if (props.initialGenre) {
        const lower = props.initialGenre.toLowerCase();
        const match = list.find((g) => g.Name.toLowerCase() === lower);
        if (match) {
          lastGenreCardId = `genre-card-${match.Id}`;
          setLoadingGenres(false);
          await loadGenreItems(match.Name);
          return;
        }
        setLoadingGenres(false);
        await loadGenreItems(props.initialGenre);
        return;
      }
    } catch (err) {
      setGenres([]);
      setGenresError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudieron cargar los géneros.',
      );
    } finally {
      setLoadingGenres(false);
      store.setLoading(false);
      queueMicrotask(() => {
        if (selectedGenre() !== null) return;
        if (genresError()) {
          defaultSpatialNav.focusById('genres-retry-btn', { syncDom: true });
        } else {
          const first = genres()[0];
          if (first) {
            defaultSpatialNav.focusById(`genre-card-${first.Id}`, { syncDom: true });
          }
        }
      });
    }
  };

  onMount(() => {
    void loadGenres();
    onCleanup(() => {
      if (ratingsAbortController) {
        ratingsAbortController.abort();
        ratingsAbortController = null;
      }
    });
  });

  const backToGenresBtn = useSpatialFocusable({
    id: 'genres-back-btn',
    group: 'genres-header',
    disabled: () => selectedGenre() === null,
    onSelect: clearSelectedGenre,
  });

  const genresRetryBtn = useSpatialFocusable({
    id: 'genres-retry-btn',
    group: 'genres-list',
    disabled: () => !genresError() || selectedGenre() !== null,
    onSelect: () => void loadGenres(),
  });

  const itemsRetryBtn = useSpatialFocusable({
    id: 'genres-items-retry-btn',
    group: 'genres-grid',
    disabled: () => !itemsError() || selectedGenre() === null,
    onSelect: () => {
      const g = selectedGenre();
      if (g) void loadGenreItems(g);
    },
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
      {/* Step 1: Genres Grid */}
      <Show when={selectedGenre() === null}>
        <div style={{ 'margin-bottom': '16px' }}>
          <h1 style={{ margin: '0 0 4px 0', 'font-size': '26px', 'font-weight': '800' }}>
            Géneros
          </h1>
          <div style={{ 'font-size': '14px', color: 'var(--jx-on-surface-variant)' }}>
            Selecciona un género para explorar películas y series
          </div>
        </div>

        <Show when={loadingGenres()}>
          <div style={{ display: 'flex', 'justify-content': 'center', padding: '48px 0' }}>
            <JellyxLoadingLogo size={42} label="Cargando géneros..." />
          </div>
        </Show>

        <Show when={!loadingGenres() && genresError()}>
          {(errMsg) => (
            <div class="jx-setup-card" role="alert">
              <h2 style={{ margin: '0 0 8px 0', color: 'var(--jx-error)' }}>
                Error al cargar géneros
              </h2>
              <p style={{ margin: '0 0 18px 0', color: 'var(--jx-on-surface-variant)' }}>
                {errMsg()}
              </p>
              <button
                ref={genresRetryBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  genresRetryBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                onMouseEnter={genresRetryBtn.onMouseEnter}
                onClick={genresRetryBtn.onClick}
              >
                ↻ Reintentar
              </button>
            </div>
          )}
        </Show>

        <Show when={!loadingGenres() && !genresError() && genres().length === 0}>
          <div style={{ color: 'var(--jx-on-surface-variant)', padding: '32px 0' }}>
            No se encontraron géneros en tu servidor.
          </div>
        </Show>

        <Show when={!loadingGenres() && !genresError() && genres().length > 0}>
          <div style={{ flex: 1, 'min-height': '420px', height: 'calc(100vh - 230px)' }}>
            <VirtualGrid
              items={genres()}
              budget={budget()}
              itemWidth={220}
              itemHeight={68}
              gap={14}
              renderItem={(genre, _idx, onFocused) => {
                const card = useSpatialFocusable({
                  id: `genre-card-${genre.Id}`,
                  group: 'genres-list',
                  onFocus: onFocused,
                  onSelect: () => selectGenre(genre),
                });
                return (
                  <button
                    ref={card.setRef}
                    type="button"
                    class={`jx-platform-chip ${
                      card.isFocused() ? 'jx-platform-chip--focused' : ''
                    }`}
                    style={{
                      width: '100%',
                      height: '68px',
                      'margin-right': '0',
                      'justify-content': 'center',
                      'font-size': '16px',
                      'font-weight': '700',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                    }}
                    onMouseEnter={card.onMouseEnter}
                    onClick={card.onClick}
                  >
                    {genre.Name}
                  </button>
                );
              }}
            />
          </div>
        </Show>
      </Show>

      {/* Step 2: Paginated Items Grid for Selected Genre */}
      <Show when={selectedGenre() !== null}>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'space-between',
            'margin-bottom': '16px',
          }}
        >
          <div style={{ display: 'flex', 'align-items': 'center' }}>
            <button
              ref={backToGenresBtn.setRef}
              type="button"
              class={`jx-btn ${backToGenresBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ padding: '8px 16px', 'font-size': '14px', 'margin-right': '14px' }}
              onMouseEnter={backToGenresBtn.onMouseEnter}
              onClick={backToGenresBtn.onClick}
            >
              ← Volver a géneros
            </button>

            <h1 style={{ margin: '0 10px 0 0', 'font-size': '24px', 'font-weight': '800' }}>
              {selectedGenre()}
            </h1>

            <Show when={!loadingItems() && !itemsError()}>
              <span style={{ 'font-size': '15px', color: 'var(--jx-on-surface-variant)' }}>
                ({items().length}{hasMore() ? '+' : ''})
              </span>
            </Show>
          </div>

          <Show when={loadingMore()}>
            <span style={{ 'font-size': '13px', color: 'var(--jx-primary)', 'font-weight': '600' }}>
              Cargando más...
            </span>
          </Show>
        </div>

        <Show when={loadingItems() && items().length === 0}>
          <div style={{ display: 'flex', 'justify-content': 'center', padding: '48px 0' }}>
            <JellyxLoadingLogo size={42} label="Cargando títulos..." />
          </div>
        </Show>

        <Show when={!loadingItems() && itemsError()}>
          {(errMsg) => (
            <div class="jx-setup-card" role="alert">
              <h2 style={{ margin: '0 0 8px 0', color: 'var(--jx-error)' }}>
                Error al cargar títulos
              </h2>
              <p style={{ margin: '0 0 18px 0', color: 'var(--jx-on-surface-variant)' }}>
                {errMsg()}
              </p>
              <button
                ref={itemsRetryBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  itemsRetryBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                onMouseEnter={itemsRetryBtn.onMouseEnter}
                onClick={itemsRetryBtn.onClick}
              >
                ↻ Reintentar
              </button>
            </div>
          )}
        </Show>

        <Show when={!loadingItems() && !itemsError() && items().length === 0}>
          <div style={{ color: 'var(--jx-on-surface-variant)', padding: '32px 0' }}>
            No hay títulos disponibles para este género.
          </div>
        </Show>

        <Show when={!loadingItems() && !itemsError() && items().length > 0}>
          <div style={{ flex: 1, 'min-height': '420px', height: 'calc(100vh - 230px)' }}>
            <VirtualGrid
              items={items()}
              budget={budget()}
              renderItem={(item, idx, onFocused) => {
                queueMicrotask(() => maybeLoadMore(idx));
                return (
                  <ItemCard
                    id={`genre-item-${item.Id}-${idx}`}
                    group="genres-grid"
                    item={item}
                    client={props.jellyfin}
                    budget={budget()}
                    ratings={ratingsMap()[item.Id]}
                    onFocus={() => {
                      onFocused();
                      maybeLoadMore(idx);
                    }}
                    onSelect={(selected) =>
                      store.navigate({
                        name: 'detail',
                        itemId: selected.Id,
                        itemKind: selected.Type,
                      })
                    }
                  />
                );
              }}
            />
          </div>
        </Show>
      </Show>
    </div>
  );
};
