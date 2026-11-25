import { For, Show, createSignal, onMount, type Component } from 'solid-js';
import type { BaseItemDto, JellyfinClient } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { VirtualGrid } from '../components/VirtualGrid';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface LibrariesScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly initialLibraryId?: string;
}

export const LibrariesScreen: Component<LibrariesScreenProps> = (props) => {
  const store = useAppStore();

  const [views, setViews] = createSignal<BaseItemDto[]>([]);
  const [selectedView, setSelectedView] = createSignal<BaseItemDto | null>(null);
  const [items, setItems] = createSignal<BaseItemDto[]>([]);
  const [loading, setLoading] = createSignal(true);

  const loadLibraryItems = async (view: BaseItemDto): Promise<void> => {
    setSelectedView(view);
    setLoading(true);
    store.setLoading(true);
    try {
      const result = await props.jellyfin.getItemsByFilter({
        parentId: view.Id,
        recursive: true,
        includeItemTypes:
          view.CollectionType === 'tvshows'
            ? ['Series']
            : view.CollectionType === 'movies'
              ? ['Movie']
              : ['Movie', 'Series', 'Video'],
        sortBy: ['SortName'],
        sortOrder: ['Ascending'],
        limit: 120,
        fields: ['ProviderIds', 'Overview'],
      });
      setItems(result);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
      store.setLoading(false);
    }
  };

  onMount(async () => {
    setLoading(true);
    store.setLoading(true);
    try {
      const userViews = await props.jellyfin.getViews();
      setViews(userViews);
      const initial =
        (props.initialLibraryId
          ? userViews.find((v) => v.Id === props.initialLibraryId)
          : undefined) ?? userViews[0];
      if (initial) {
        await loadLibraryItems(initial);
      }
    } finally {
      setLoading(false);
      store.setLoading(false);
    }
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'flex-wrap': 'wrap',
          'margin-bottom': '16px',
        }}
      >
        <For each={views()}>
          {(view) => {
            const chip = useSpatialFocusable({
              id: `lib-view-${view.Id}`,
              group: 'libraries-tabs',
              onSelect: () => void loadLibraryItems(view),
            });
            const isSelected = () => selectedView()?.Id === view.Id;
            return (
              <button
                ref={chip.setRef}
                type="button"
                class={`jx-platform-chip ${
                  isSelected() ? 'jx-platform-chip--active' : ''
                } ${chip.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                onMouseEnter={chip.onMouseEnter}
                onClick={chip.onClick}
              >
                <span>📁 {view.Name}</span>
              </button>
            );
          }}
        </For>
      </div>

      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '48px 0' }}>
          <JellyxLoadingLogo size={42} label="Cargando biblioteca..." />
        </div>
      </Show>

      <Show when={!loading() && items().length === 0}>
        <div style={{ color: 'var(--jx-on-surface-variant)', padding: '32px 0' }}>
          No hay elementos disponibles en esta biblioteca.
        </div>
      </Show>

      <Show when={!loading() && items().length > 0}>
        <div style={{ flex: 1, 'min-height': 0 }}>
          <VirtualGrid
            items={items()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`lib-item-${item.Id}-${idx}`}
                group="libraries-grid"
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
