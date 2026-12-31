import {
  For,
  Show,
  createEffect,
  createSignal,
  onCleanup,
  type Component,
} from 'solid-js';
import {
  StreamingPlatformCatalog,
  type ServerContainerEntry,
  type ServerStudioEntry,
} from '@jellyx/core';
import type {
  BaseItemDto,
  JellyfinClient,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { IconMic, IconSearch } from '../components/JellyxIcons';
import { VirtualGrid } from '../components/VirtualGrid';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { enrichItemsRatings } from '../utils/ratingsEnricher';
import { STREAMING_PLATFORM_SHORTCUTS } from '../utils/uiHelpers';

export interface SearchScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly ratings?: RatingsRepository;
}

const SEARCH_TEXT_ITEM_TYPES = ['Movie', 'Series', 'Episode', 'Person'];
const PLATFORM_ITEM_TYPES = ['Movie', 'Series'];
const QUERY_CHUNK_SIZE = 25;
const PLATFORM_PAGE_SIZE = 120;
const PLATFORM_MAX_PAGES = 4;

type JellyfinClientWithQueryFilters = JellyfinClient & {
  getQueryFilters?: (options?: {
    userId?: string;
    parentId?: string;
  }) => Promise<{ Tags?: string[]; Genres?: string[] }>;
};

async function fetchPlatformPages(
  fetcher: (startIndex: number, limit: number) => Promise<BaseItemDto[]>,
): Promise<BaseItemDto[]> {
  const collected: BaseItemDto[] = [];
  for (let page = 0; page < PLATFORM_MAX_PAGES; page += 1) {
    const startIndex = page * PLATFORM_PAGE_SIZE;
    const batch = await fetcher(startIndex, PLATFORM_PAGE_SIZE).catch(
      () => [] as BaseItemDto[],
    );
    if (batch.length === 0) break;
    for (let i = 0; i < batch.length; i += 1) {
      const item = batch[i];
      if (item) collected.push(item);
    }
    if (batch.length < PLATFORM_PAGE_SIZE) break;
  }
  return collected;
}

function chunkList<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function flattenChunks<T>(chunks: readonly (readonly T[])[]): T[] {
  const merged: T[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const group = chunks[i];
    if (!group) continue;
    for (let j = 0; j < group.length; j += 1) {
      const entry = group[j];
      if (entry !== undefined) {
        merged.push(entry);
      }
    }
  }
  return merged;
}

/**
 * Search Screen with:
 * - `isPlatformFilterLocked` D-pad protection preventing unintended TV IME popups
 * - "Búsqueda libre" unlock button
 * - Voice dictation guidance
 * - 6 streaming platform filter chips with 4-source aggregation (Studios + Tags + BoxSets + UserViews)
 * - Virtualized `VirtualGrid` of results (`Movie`, `Series`, `Episode`, `Person`)
 */
export const SearchScreen: Component<SearchScreenProps> = (props) => {
  const store = useAppStore();

  const [results, setResults] = createSignal<BaseItemDto[]>([]);
  const [ratingsMap, setRatingsMap] = createSignal<Record<string, RatingSummary>>({});
  const [loading, setLoading] = createSignal(false);
  const [showVoiceHint, setShowVoiceHint] = createSignal(false);
  const [cachedStudios, setCachedStudios] = createSignal<ServerStudioEntry[] | null>(
    null,
  );
  const [cachedTags, setCachedTags] = createSignal<string[] | null>(null);
  const [cachedBoxSets, setCachedBoxSets] = createSignal<
    ServerContainerEntry[] | null
  >(null);
  const [cachedViews, setCachedViews] = createSignal<ServerContainerEntry[] | null>(
    null,
  );

  let searchInputEl: HTMLInputElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;
  let ratingsAbortController: AbortController | null = null;

  const scheduleRatingsEnrichment = (items: readonly BaseItemDto[], seq: number): void => {
    if (ratingsAbortController) {
      ratingsAbortController.abort();
      ratingsAbortController = null;
    }
    if (!props.ratings || items.length === 0 || typeof AbortController === 'undefined') {
      return;
    }
    const controller = new AbortController();
    ratingsAbortController = controller;
    void enrichItemsRatings(
      items,
      props.ratings,
      (batch) => {
        if (seq === searchSeq && !controller.signal.aborted) {
          setRatingsMap((prev) => ({ ...prev, ...batch }));
        }
      },
      controller.signal,
    );
  };

  const loadTags = async (): Promise<string[]> => {
    const existing = cachedTags();
    if (existing) return existing;
    const client = props.jellyfin as JellyfinClientWithQueryFilters;
    if (typeof client.getQueryFilters !== 'function') {
      return [];
    }
    try {
      const filters = await client.getQueryFilters();
      const tags = Array.isArray(filters?.Tags)
        ? filters.Tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : [];
      setCachedTags(tags);
      return tags;
    } catch {
      return [];
    }
  };

  const loadStudios = async (): Promise<ServerStudioEntry[]> => {
    const existing = cachedStudios();
    if (existing) return existing;
    try {
      const studios = await props.jellyfin.getStudios();
      const entries: ServerStudioEntry[] = studios.map((s) => ({
        id: s.Id,
        name: s.Name,
      }));
      setCachedStudios(entries);
      return entries;
    } catch {
      return [];
    }
  };

  const loadBoxSets = async (): Promise<ServerContainerEntry[]> => {
    const existing = cachedBoxSets();
    if (existing) return existing;
    try {
      const boxSets = await props.jellyfin.getItemsByFilter({
        includeItemTypes: ['BoxSet'],
        recursive: true,
        limit: 200,
      });
      const entries: ServerContainerEntry[] = boxSets.map((b) => ({
        id: b.Id,
        name: b.Name,
      }));
      setCachedBoxSets(entries);
      return entries;
    } catch {
      return [];
    }
  };

  const loadUserViews = async (): Promise<ServerContainerEntry[]> => {
    const existing = cachedViews();
    if (existing) return existing;
    try {
      const views = await props.jellyfin.getViews();
      const entries: ServerContainerEntry[] = views.map((v) => ({
        id: v.Id,
        name: v.Name,
      }));
      setCachedViews(entries);
      return entries;
    } catch {
      return [];
    }
  };

  const executePlatformSearch = async (platformId: string): Promise<void> => {
    const spec = StreamingPlatformCatalog.findById(platformId);
    if (!spec) return;
    const seq = ++searchSeq;
    setLoading(true);
    store.setLoading(true);
    try {
      const [studios, serverTags, boxSets, views] = await Promise.all([
        loadStudios(),
        loadTags(),
        loadBoxSets(),
        loadUserViews(),
      ]);

      const studioIds = StreamingPlatformCatalog.matchStudioIds(spec, studios);
      const tagCandidates =
        serverTags.length > 0 &&
        typeof (StreamingPlatformCatalog as { matchTagNames?: (s: typeof spec, t: readonly string[]) => string[] }).matchTagNames === 'function'
          ? (StreamingPlatformCatalog as { matchTagNames: (s: typeof spec, t: readonly string[]) => string[] }).matchTagNames(spec, serverTags)
          : StreamingPlatformCatalog.getTagQueryCandidates(spec);
      const matchedServerTags =
        serverTags.length > 0
          ? (() => {
              const lowerCandidates = new Set(
                StreamingPlatformCatalog.getTagQueryCandidates(spec).map((t) =>
                  t.toLowerCase(),
                ),
              );
              const matched = serverTags.filter((tag) =>
                lowerCandidates.has(tag.trim().toLowerCase()),
              );
              return matched.length > 0 ? matched : tagCandidates;
            })()
          : tagCandidates;
      const boxSetIds = StreamingPlatformCatalog.matchContainerIds(spec, boxSets);
      const userViewIds = StreamingPlatformCatalog.matchContainerIds(spec, views);

      const studioChunksPromise =
        studioIds.length > 0
          ? Promise.all(
              chunkList(studioIds, QUERY_CHUNK_SIZE).map((chunk) =>
                fetchPlatformPages((startIndex, limit) =>
                  props.jellyfin.getItemsByFilter({
                    studioIds: chunk,
                    recursive: true,
                    includeItemTypes: PLATFORM_ITEM_TYPES,
                    sortBy: ['SortName'],
                    sortOrder: ['Ascending'],
                    startIndex,
                    limit,
                    fields: ['ProviderIds', 'Overview'],
                  }),
                ),
              ),
            )
          : Promise.all([
              fetchPlatformPages((startIndex, limit) =>
                props.jellyfin.getItemsByFilter({
                  studios: [...spec.exactStudioNames],
                  recursive: true,
                  includeItemTypes: PLATFORM_ITEM_TYPES,
                  sortBy: ['SortName'],
                  sortOrder: ['Ascending'],
                  startIndex,
                  limit,
                  fields: ['ProviderIds', 'Overview'],
                }),
              ),
            ]);

      const tagChunksPromise =
        matchedServerTags.length > 0
          ? Promise.all(
              chunkList(matchedServerTags, QUERY_CHUNK_SIZE).map((chunk) =>
                fetchPlatformPages((startIndex, limit) =>
                  props.jellyfin.getItemsByFilter({
                    tags: chunk,
                    recursive: true,
                    includeItemTypes: PLATFORM_ITEM_TYPES,
                    sortBy: ['SortName'],
                    sortOrder: ['Ascending'],
                    startIndex,
                    limit,
                    fields: ['ProviderIds', 'Overview'],
                  }),
                ),
              ),
            )
          : Promise.resolve([] as BaseItemDto[][]);

      const boxSetQueriesPromise = Promise.all(
        boxSetIds.map((containerId) =>
          fetchPlatformPages((startIndex, limit) =>
            props.jellyfin.getItemsByFilter({
              parentId: containerId,
              recursive: true,
              includeItemTypes: PLATFORM_ITEM_TYPES,
              sortBy: ['SortName'],
              sortOrder: ['Ascending'],
              startIndex,
              limit,
              fields: ['ProviderIds', 'Overview'],
            }),
          ),
        ),
      );

      const userViewQueriesPromise = Promise.all(
        userViewIds.map((viewId) =>
          fetchPlatformPages((startIndex, limit) =>
            props.jellyfin.getItemsByFilter({
              parentId: viewId,
              recursive: true,
              includeItemTypes: PLATFORM_ITEM_TYPES,
              sortBy: ['SortName'],
              sortOrder: ['Ascending'],
              startIndex,
              limit,
              fields: ['ProviderIds', 'Overview'],
            }),
          ),
        ),
      );

      const searchTermPromise = props.jellyfin
        .searchItems(spec.displayLabel, {
          includeItemTypes: PLATFORM_ITEM_TYPES,
          limit: 60,
          fields: ['ProviderIds', 'Overview'],
        })
        .catch(() => [] as BaseItemDto[]);

      const [
        studioChunks,
        tagChunks,
        boxSetChunks,
        userViewChunks,
        searchTermItems,
      ] = await Promise.all([
        studioChunksPromise,
        tagChunksPromise,
        boxSetQueriesPromise,
        userViewQueriesPromise,
        searchTermPromise,
      ]);

      if (seq !== searchSeq) return;

      const aggregated = StreamingPlatformCatalog.aggregatePlatformItems({
        studioItems: flattenChunks(studioChunks),
        tagItems: flattenChunks(tagChunks),
        boxSetItems: flattenChunks(boxSetChunks),
        userViewItems: flattenChunks(userViewChunks),
        searchTermItems,
      });

      setResults(aggregated);
      scheduleRatingsEnrichment(aggregated, seq);
    } catch {
      if (seq === searchSeq) {
        setResults([]);
      }
    } finally {
      if (seq === searchSeq) {
        setLoading(false);
        store.setLoading(false);
      }
    }
  };

  const executeTextSearch = async (term: string): Promise<void> => {
    const trimmed = term.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    const matched = StreamingPlatformCatalog.findByQuery(trimmed);
    if (matched) {
      await executePlatformSearch(matched.id);
      return;
    }
    const seq = ++searchSeq;
    setLoading(true);
    store.setLoading(true);
    try {
      const items = await props.jellyfin.searchItems(trimmed, {
        includeItemTypes: SEARCH_TEXT_ITEM_TYPES,
        limit: 80,
        fields: ['ProviderIds', 'Overview'],
      });
      if (seq !== searchSeq) return;
      setResults(items);
      scheduleRatingsEnrichment(items, seq);
    } catch {
      if (seq === searchSeq) {
        setResults([]);
      }
    } finally {
      if (seq === searchSeq) {
        setLoading(false);
        store.setLoading(false);
      }
    }
  };

  createEffect(() => {
    const platformId = store.state.activePlatformId;
    const query = store.state.searchQuery;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (platformId) {
      void executePlatformSearch(platformId);
      return;
    }

    if (!query.trim()) {
      setResults([]);
      return;
    }

    debounceTimer = setTimeout(() => {
      void executeTextSearch(query);
    }, Math.min(80 + query.length * 40, 300));
  });

  onCleanup(() => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    if (ratingsAbortController) {
      ratingsAbortController.abort();
      ratingsAbortController = null;
    }
  });

  const searchInputFocus = useSpatialFocusable({
    id: 'search-input-field',
    group: 'search-bar',
    disabled: () => store.state.isPlatformFilterLocked,
    onSelect: () => {
      if (!store.state.isPlatformFilterLocked) {
        searchInputEl?.focus();
      }
    },
  });

  const voiceBtnFocus = useSpatialFocusable({
    id: 'search-voice-btn',
    group: 'search-bar',
    onSelect: () => {
      store.unlockPlatformFilter();
      setShowVoiceHint((v) => !v);
      searchInputEl?.focus();
    },
  });

  const unlockBtnFocus = useSpatialFocusable({
    id: 'search-unlock-btn',
    group: 'search-platforms',
    onSelect: () => {
      store.unlockPlatformFilter();
      setTimeout(() => {
        searchInputEl?.focus();
      }, 30);
    },
  });

  const activePlatformLabel = () => {
    const id = store.state.activePlatformId;
    if (!id) return null;
    return STREAMING_PLATFORM_SHORTCUTS.find((p) => p.id === id)?.label ?? null;
  };

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
      {/* Search Bar + Voice Button */}
      <div style={{ display: 'flex', 'align-items': 'center', 'margin-bottom': '14px' }}>
        <input
          ref={(el) => {
            searchInputEl = el;
            searchInputFocus.setRef(el);
          }}
          type="text"
          readOnly={store.state.isPlatformFilterLocked}
          disabled={store.state.isPlatformFilterLocked}
          class={`jx-input ${searchInputFocus.isFocused() ? 'jx-input--focused' : ''} ${
            store.state.isPlatformFilterLocked ? 'jx-input--locked' : ''
          }`}
          style={{ flex: 1 }}
          placeholder={
            store.state.isPlatformFilterLocked
              ? 'Filtro de plataforma activo (pulsa "Búsqueda libre" para escribir)'
              : 'Buscar películas, series o actores...'
          }
          value={store.state.searchQuery}
          onInput={(e) => store.setSearchQuery(e.currentTarget.value)}
          onMouseEnter={searchInputFocus.onMouseEnter}
        />

        <button
          ref={voiceBtnFocus.setRef}
          type="button"
          class={`jx-btn ${voiceBtnFocus.isFocused() ? 'jx-btn--focused' : ''}`}
          style={{ 'margin-left': '12px' }}
          title="Buscar por voz"
          onMouseEnter={voiceBtnFocus.onMouseEnter}
          onClick={voiceBtnFocus.onClick}
        >
          <span class="jx-icon-inline">
            <IconMic size={16} />
            Dictado por voz
          </span>
        </button>
      </div>

      <Show when={showVoiceHint()}>
        <div
          style={{
            padding: '10px 14px',
            'margin-bottom': '12px',
            'border-radius': '10px',
            'background-color': 'var(--jx-primary-container)',
            color: 'var(--jx-on-primary-container)',
            'font-size': '14px',
          }}
        >
          Consejo Smart TV: mantén presionado el botón de micrófono de tu control remoto
          (Samsung Bixby / LG ThinQ / Alexa) con el campo de búsqueda enfocado para dictar tu título.
        </div>
      </Show>

      {/* Platform Filter Chips + Unlock Button */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'flex-wrap': 'wrap',
          'margin-bottom': '12px',
        }}
      >
        <Show when={store.state.isPlatformFilterLocked}>
          <button
            ref={unlockBtnFocus.setRef}
            type="button"
            class={`jx-platform-chip ${
              unlockBtnFocus.isFocused() ? 'jx-platform-chip--focused' : ''
            }`}
            onMouseEnter={unlockBtnFocus.onMouseEnter}
            onClick={unlockBtnFocus.onClick}
          >
            <span class="jx-icon-inline">
              <IconSearch size={14} />
              Búsqueda libre
            </span>
          </button>
        </Show>

        <For each={STREAMING_PLATFORM_SHORTCUTS}>
          {(platform) => {
            const chipFocus = useSpatialFocusable({
              id: `search-chip-${platform.id}`,
              group: 'search-platforms',
              onSelect: () => store.openPlatformShortcut(platform.id),
            });
            const isSelected = () => store.state.activePlatformId === platform.id;
            return (
              <button
                ref={chipFocus.setRef}
                type="button"
                class={`jx-platform-chip ${
                  isSelected() ? 'jx-platform-chip--active' : ''
                } ${chipFocus.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                onMouseEnter={chipFocus.onMouseEnter}
                onClick={chipFocus.onClick}
              >
                <span
                  class="jx-platform-badge"
                  style={{ 'background-color': platform.brandColor }}
                >
                  {platform.shortBadge}
                </span>
                <span>{platform.label}</span>
              </button>
            );
          }}
        </For>
      </div>

      <Show when={activePlatformLabel() && !loading()}>
        <div
          style={{
            'font-size': '14px',
            'font-weight': '600',
            color: 'var(--jx-on-surface-variant)',
            'margin-bottom': '10px',
          }}
        >
          {activePlatformLabel()} · {results().length} títulos
        </div>
      </Show>

      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '40px 0' }}>
          <JellyxLoadingLogo size={42} label="Buscando..." />
        </div>
      </Show>

      <Show when={!loading() && store.state.searchQuery.trim().length > 0 && results().length === 0}>
        <div
          style={{
            padding: '48px 0',
            'text-align': 'center',
            color: 'var(--jx-on-surface-variant)',
            'font-size': '18px',
          }}
        >
          No se encontraron resultados para "{store.state.searchQuery}".
        </div>
      </Show>

      <Show when={!loading() && results().length > 0}>
        <div style={{ flex: 1, 'min-height': '420px', height: 'calc(100vh - 230px)' }}>
          <VirtualGrid
            items={results()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`search-result-${item.Id}-${idx}`}
                group="search-results-grid"
                item={item}
                client={props.jellyfin}
                budget={budget()}
                ratings={ratingsMap()[item.Id]}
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
        </div>
      </Show>
    </div>
  );
};
