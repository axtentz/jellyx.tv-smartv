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
  type ServerStudioEntry,
} from '@jellyx/core';
import type { BaseItemDto, JellyfinClient } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { VirtualGrid } from '../components/VirtualGrid';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { STREAMING_PLATFORM_SHORTCUTS } from '../utils/uiHelpers';

export interface SearchScreenProps {
  readonly jellyfin: JellyfinClient;
}

/**
 * Search Screen with:
 * - `isPlatformFilterLocked` D-pad protection preventing unintended TV IME popups
 * - "Búsqueda libre" unlock button
 * - Voice dictation guidance
 * - 6 streaming platform filter chips
 * - Virtualized `VirtualGrid` of results
 */
export const SearchScreen: Component<SearchScreenProps> = (props) => {
  const store = useAppStore();

  const [results, setResults] = createSignal<BaseItemDto[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [showVoiceHint, setShowVoiceHint] = createSignal(false);
  const [cachedStudios, setCachedStudios] = createSignal<ServerStudioEntry[] | null>(
    null,
  );

  let searchInputEl: HTMLInputElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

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

  const executePlatformSearch = async (platformId: string): Promise<void> => {
    const spec = StreamingPlatformCatalog.findById(platformId);
    if (!spec) return;
    setLoading(true);
    store.setLoading(true);
    try {
      const studios = await loadStudios();
      const studioIds = StreamingPlatformCatalog.matchStudioIds(spec, studios);

      const items =
        studioIds.length > 0
          ? await props.jellyfin.getItemsByFilter({
              studioIds,
              recursive: true,
              includeItemTypes: ['Movie', 'Series'],
              sortBy: ['PremiereDate', 'SortName'],
              sortOrder: ['Descending'],
              limit: 80,
              fields: ['ProviderIds', 'Overview'],
            })
          : await props.jellyfin.searchItems(spec.displayLabel, { limit: 60 });

      setResults(items);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
      store.setLoading(false);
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
    setLoading(true);
    store.setLoading(true);
    try {
      const items = await props.jellyfin.searchItems(trimmed, { limit: 80 });
      setResults(items);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
      store.setLoading(false);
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
          🎤 Dictado por voz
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
            🔍 Búsqueda libre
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
        <div style={{ flex: 1, 'min-height': 0 }}>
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
