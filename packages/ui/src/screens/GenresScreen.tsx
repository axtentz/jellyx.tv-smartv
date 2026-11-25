import { For, Show, createSignal, onMount, type Component } from 'solid-js';
import type { BaseItemDto, JellyfinClient } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { VirtualGrid } from '../components/VirtualGrid';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface GenresScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly initialGenre?: string;
}

export const GenresScreen: Component<GenresScreenProps> = (props) => {
  const store = useAppStore();

  const [genres, setGenres] = createSignal<BaseItemDto[]>([]);
  const [selectedGenre, setSelectedGenre] = createSignal<string | null>(null);
  const [items, setItems] = createSignal<BaseItemDto[]>([]);
  const [loading, setLoading] = createSignal(true);

  const loadGenreItems = async (genreName: string): Promise<void> => {
    setSelectedGenre(genreName);
    setLoading(true);
    store.setLoading(true);
    try {
      const list = await props.jellyfin.getItemsByFilter({
        genres: [genreName],
        recursive: true,
        includeItemTypes: ['Movie', 'Series'],
        sortBy: ['CommunityRating', 'SortName'],
        sortOrder: ['Descending'],
        limit: 100,
        fields: ['ProviderIds', 'Overview'],
      });
      setItems(list);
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
      const list = await props.jellyfin.getGenres();
      setGenres(list);
      const initial =
        (props.initialGenre
          ? list.find((g) => g.Name === props.initialGenre)
          : undefined) ?? list[0];
      if (initial) {
        await loadGenreItems(initial.Name);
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
        <For each={genres()}>
          {(genre) => {
            const chip = useSpatialFocusable({
              id: `genre-chip-${genre.Id}`,
              group: 'genres-chips',
              onSelect: () => void loadGenreItems(genre.Name),
            });
            const isSelected = () => selectedGenre() === genre.Name;
            return (
              <button
                ref={chip.setRef}
                type="button"
                class={`jx-platform-chip ${
                  isSelected() ? 'jx-platform-chip--active' : ''
                } ${chip.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                style={{ 'margin-bottom': '8px' }}
                onMouseEnter={chip.onMouseEnter}
                onClick={chip.onClick}
              >
                <span>{genre.Name}</span>
              </button>
            );
          }}
        </For>
      </div>

      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '48px 0' }}>
          <JellyxLoadingLogo size={42} label="Cargando género..." />
        </div>
      </Show>

      <Show when={!loading() && items().length > 0}>
        <div style={{ flex: 1, 'min-height': 0 }}>
          <VirtualGrid
            items={items()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => (
              <ItemCard
                id={`genre-item-${item.Id}-${idx}`}
                group="genres-grid"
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
