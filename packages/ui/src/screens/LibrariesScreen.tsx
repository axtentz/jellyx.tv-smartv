import {
  For,
  Show,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
} from 'solid-js';
import type {
  BaseItemDto,
  JellyfinClient,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import {
  IconArrowLeft,
  IconFolder,
  IconRotateCcw,
  IconStar,
} from '../components/JellyxIcons';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { VirtualGrid } from '../components/VirtualGrid';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { useAppStore } from '../state/appStore';
import { enrichItemsRatings } from '../utils/ratingsEnricher';

export interface LibrariesScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly ratings?: RatingsRepository;
  readonly initialLibraryId?: string;
}

const PAGE_SIZE = 60;
const PREFETCH_THRESHOLD = 12;
const FAVORITES_VIEW_ID = '__favorites__';
const SORT_TRAP_ID = 'libraries-sort-dialog-trap';

type SortOrderValue = 'Ascending' | 'Descending';

interface SortFieldOption {
  readonly id: string;
  readonly label: string;
}

const SORT_FIELDS: readonly SortFieldOption[] = [
  { id: 'SortName', label: 'Título' },
  { id: 'PremiereDate', label: 'Fecha de estreno' },
  { id: 'DateCreated', label: 'Fecha añadido' },
  { id: 'CommunityRating', label: 'Valoración' },
  { id: 'Runtime', label: 'Duración' },
  { id: 'PlayCount', label: 'Reproducciones' },
  { id: 'DatePlayed', label: 'Última reproducción' },
  { id: 'Random', label: 'Aleatorio' },
];

const SORT_ORDERS: readonly { readonly id: SortOrderValue; readonly label: string }[] = [
  { id: 'Ascending', label: '↑ Ascendente' },
  { id: 'Descending', label: '↓ Descendente' },
];

const FAVORITES_VIEW: BaseItemDto = {
  Id: FAVORITES_VIEW_ID,
  Name: 'Favoritos',
  Type: 'UserView',
  CollectionType: 'favorites',
};

interface FolderCrumb {
  readonly id: string;
  readonly name: string;
  readonly itemType: string;
}

interface SortByDialogProps {
  readonly currentSortBy: string;
  readonly currentSortOrder: SortOrderValue;
  readonly onUpdate: (sortBy: string, sortOrder: SortOrderValue) => void;
  readonly onClose: () => void;
}

const SortByDialog: Component<SortByDialogProps> = (props) => {
  onMount(() => {
    const initialField = SORT_FIELDS.some((f) => f.id === props.currentSortBy)
      ? `sort-field-${props.currentSortBy}`
      : 'sort-field-SortName';

    const releaseTrap = defaultSpatialNav.pushFocusTrap({
      trapId: SORT_TRAP_ID,
      groups: ['libraries-sort-modal'],
      initialFocusId: initialField,
      allowEscape: true,
      restoreFocusOnExit: true,
    });

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKeyDown, true);
    }

    onCleanup(() => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', onKeyDown, true);
      }
      releaseTrap();
    });
  });

  const closeBtn = useSpatialFocusable({
    id: 'sort-dialog-close-btn',
    group: 'libraries-sort-modal',
    onSelect: () => props.onClose(),
  });

  return (
    <div
      class="jx-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jx-sort-dialog-title"
    >
      <div class="jx-modal" style={{ 'max-width': '560px' }}>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'space-between',
            'margin-bottom': '16px',
          }}
        >
          <h2 id="jx-sort-dialog-title" style={{ margin: 0, 'font-size': '22px', 'font-weight': '800' }}>
            Ordenar biblioteca
          </h2>
          <button
            ref={closeBtn.setRef}
            type="button"
            class={`jx-btn ${closeBtn.isFocused() ? 'jx-btn--focused' : ''}`}
            style={{ padding: '7px 14px', 'font-size': '13px' }}
            onMouseEnter={closeBtn.onMouseEnter}
            onClick={closeBtn.onClick}
          >
            Cerrar
          </button>
        </div>

        {/* Sort Order */}
        <div style={{ display: 'flex', 'margin-bottom': '16px' }}>
          <For each={SORT_ORDERS}>
            {(order, idx) => {
              const orderBtn = useSpatialFocusable({
                id: `sort-order-${order.id}`,
                group: 'libraries-sort-modal',
                onSelect: () => props.onUpdate(props.currentSortBy, order.id),
              });
              const isSelected = () => props.currentSortOrder === order.id;
              return (
                <button
                  ref={orderBtn.setRef}
                  type="button"
                  class={`jx-btn ${isSelected() ? 'jx-btn--primary' : ''} ${
                    orderBtn.isFocused() ? 'jx-btn--focused' : ''
                  }`}
                  style={{
                    flex: 1,
                    'margin-right': idx() === 0 ? '10px' : '0',
                    padding: '10px 14px',
                    'font-size': '14px',
                  }}
                  onMouseEnter={orderBtn.onMouseEnter}
                  onClick={orderBtn.onClick}
                >
                  {order.label}
                </button>
              );
            }}
          </For>
        </div>

        {/* 8 Sort Fields */}
        <div style={{ display: 'flex', 'flex-direction': 'column' }}>
          <For each={SORT_FIELDS}>
            {(field) => {
              const fieldBtn = useSpatialFocusable({
                id: `sort-field-${field.id}`,
                group: 'libraries-sort-modal',
                onSelect: () => props.onUpdate(field.id, props.currentSortOrder),
              });
              const isSelected = () => props.currentSortBy === field.id;
              return (
                <button
                  ref={fieldBtn.setRef}
                  type="button"
                  class={`jx-cat-item ${isSelected() ? 'jx-cat-item--selected' : ''} ${
                    fieldBtn.isFocused() ? 'jx-cat-item--focused' : ''
                  }`}
                  style={{ width: '100%', 'text-align': 'left', cursor: 'pointer' }}
                  onMouseEnter={fieldBtn.onMouseEnter}
                  onClick={fieldBtn.onClick}
                >
                  <span>{field.label}</span>
                  <span>{isSelected() ? '●' : '○'}</span>
                </button>
              );
            }}
          </For>
        </div>
      </div>
    </div>
  );
};

function resolveLibraryQueryConfig(
  view: BaseItemDto,
  crumb: FolderCrumb | undefined,
): {
  parentId?: string;
  includeItemTypes?: string[];
  recursive: boolean;
} {
  if (crumb) {
    if (crumb.itemType === 'BoxSet') {
      return {
        parentId: crumb.id,
        recursive: false,
      };
    }
    return {
      parentId: crumb.id,
      includeItemTypes: ['Folder', 'BoxSet', 'Movie', 'Series', 'Video'],
      recursive: false,
    };
  }

  switch (view.CollectionType) {
    case 'tvshows':
      return {
        parentId: view.Id,
        includeItemTypes: ['Series'],
        recursive: true,
      };
    case 'movies':
      return {
        parentId: view.Id,
        includeItemTypes: ['Movie'],
        recursive: true,
      };
    case 'boxsets':
      return {
        parentId: view.Id,
        includeItemTypes: ['BoxSet'],
        recursive: true,
      };
    case 'folders':
    case 'mixed':
      return {
        parentId: view.Id,
        includeItemTypes: ['Folder', 'BoxSet', 'Movie', 'Series', 'Video'],
        recursive: false,
      };
    default:
      return {
        parentId: view.Id,
        includeItemTypes: ['Movie', 'Series', 'Video', 'BoxSet'],
        recursive: true,
      };
  }
}

export const LibrariesScreen: Component<LibrariesScreenProps> = (props) => {
  const store = useAppStore();

  const [views, setViews] = createSignal<BaseItemDto[]>([]);
  const [selectedView, setSelectedView] = createSignal<BaseItemDto | null>(null);
  const [folderStack, setFolderStack] = createSignal<FolderCrumb[]>([]);
  const [items, setItems] = createSignal<BaseItemDto[]>([]);
  const [ratingsMap, setRatingsMap] = createSignal<Record<string, RatingSummary>>({});
  const [loading, setLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [hasMore, setHasMore] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [showSortDialog, setShowSortDialog] = createSignal(false);

  let querySeq = 0;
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
        if (seq === querySeq && !controller.signal.aborted) {
          setRatingsMap((prev) => ({ ...prev, ...batch }));
        }
      },
      controller.signal,
    );
  };

  const sortBy = () => store.state.preferences.librarySortBy || 'SortName';
  const sortOrder = (): SortOrderValue =>
    store.state.preferences.librarySortOrder === 'Descending'
      ? 'Descending'
      : 'Ascending';

  const currentSortLabel = createMemo(() => {
    const found = SORT_FIELDS.find((f) => f.id === sortBy());
    const arrow = sortOrder() === 'Descending' ? '↓' : '↑';
    return `${found?.label ?? 'Título'} ${arrow}`;
  });

  const allTabs = createMemo(() => [...views(), FAVORITES_VIEW]);

  const fetchItemsPage = async (
    view: BaseItemDto,
    crumb: FolderCrumb | undefined,
    startIndex: number,
  ): Promise<{ list: BaseItemDto[]; canLoadMore: boolean }> => {
    if (view.Id === FAVORITES_VIEW_ID && !crumb) {
      const favs = await props.jellyfin.getFavoriteItems({
        limit: 100,
        fields: ['ProviderIds', 'Overview'],
      });
      return { list: favs, canLoadMore: false };
    }

    const cfg = resolveLibraryQueryConfig(view, crumb);
    const activeSort = sortBy();
    const apiSortBy =
      activeSort === 'DatePlayed' && view.CollectionType === 'tvshows' && !crumb
        ? 'SeriesDatePlayed'
        : activeSort;

    const page = await props.jellyfin.getItemsByFilter({
      parentId: cfg.parentId,
      recursive: cfg.recursive,
      includeItemTypes: cfg.includeItemTypes,
      sortBy: [apiSortBy],
      sortOrder: [sortOrder()],
      startIndex,
      limit: PAGE_SIZE,
      fields: ['ProviderIds', 'Overview'],
    });

    return {
      list: page,
      canLoadMore: page.length >= PAGE_SIZE,
    };
  };

  const loadLibraryItems = async (
    view: BaseItemDto,
    options: {
      stack?: FolderCrumb[];
      focusGrid?: boolean;
    } = {},
  ): Promise<void> => {
    const seq = ++querySeq;
    const nextStack = options.stack ?? folderStack();
    const crumb = nextStack[nextStack.length - 1];

    setSelectedView(view);
    setError(null);
    setHasMore(false);
    setLoading(true);
    setLoadingMore(false);
    store.setLoading(true);

    try {
      const { list, canLoadMore } = await fetchItemsPage(view, crumb, 0);
      if (seq !== querySeq) return;
      setItems(list);
      setHasMore(canLoadMore);
      scheduleRatingsEnrichment(list, seq);
    } catch (err) {
      if (seq !== querySeq) return;
      setItems([]);
      setHasMore(false);
      setError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'Error al cargar la biblioteca.',
      );
    } finally {
      if (seq === querySeq) {
        setLoading(false);
        store.setLoading(false);
        queueMicrotask(() => {
          if (seq !== querySeq) return;
          if (error()) {
            defaultSpatialNav.focusById('lib-retry-btn', { syncDom: true });
          } else if (options.focusGrid) {
            const first = items()[0];
            if (first) {
              defaultSpatialNav.focusById(`lib-item-${first.Id}-0`, { syncDom: true });
            } else {
              defaultSpatialNav.focusById(`lib-view-${view.Id}`, { syncDom: true });
            }
          }
        });
      }
    }
  };

  const loadNextPage = async (): Promise<void> => {
    const view = selectedView();
    if (!view || loading() || loadingMore() || !hasMore()) return;

    const seq = querySeq;
    const currentList = items();
    const crumb = folderStack()[folderStack().length - 1];
    setLoadingMore(true);

    try {
      const { list, canLoadMore } = await fetchItemsPage(
        view,
        crumb,
        currentList.length,
      );
      if (seq !== querySeq) return;

      const existingIds = new Set(currentList.map((i) => i.Id));
      const appended = list.filter((i) => !existingIds.has(i.Id));
      const merged = [...currentList, ...appended];
      setItems(merged);
      setHasMore(canLoadMore && appended.length > 0);
      if (appended.length > 0) {
        scheduleRatingsEnrichment(appended, seq);
      }
    } catch {
      if (seq !== querySeq) return;
      setHasMore(false);
    } finally {
      if (seq === querySeq) {
        setLoadingMore(false);
      }
    }
  };

  const maybeLoadMore = (renderedIndex: number): void => {
    if (
      !loading() &&
      !loadingMore() &&
      hasMore() &&
      items().length > 0 &&
      renderedIndex >= items().length - PREFETCH_THRESHOLD
    ) {
      void loadNextPage();
    }
  };

  const selectTopView = (view: BaseItemDto): void => {
    setFolderStack([]);
    void loadLibraryItems(view, { stack: [], focusGrid: false });
  };

  const drillIntoContainer = (selected: BaseItemDto): void => {
    const view = selectedView();
    if (!view) return;
    const nextStack: FolderCrumb[] = [
      ...folderStack(),
      { id: selected.Id, name: selected.Name, itemType: selected.Type },
    ];
    setFolderStack(nextStack);
    void loadLibraryItems(view, { stack: nextStack, focusGrid: true });
  };

  const navigateFolderBack = (): void => {
    const view = selectedView();
    const stack = folderStack();
    if (!view || stack.length === 0) return;
    const nextStack = stack.slice(0, stack.length - 1);
    setFolderStack(nextStack);
    void loadLibraryItems(view, { stack: nextStack, focusGrid: true });
  };

  const handleSortUpdate = (nextSortBy: string, nextSortOrder: SortOrderValue): void => {
    store.setPreference('librarySortBy', nextSortBy);
    store.setPreference('librarySortOrder', nextSortOrder);
    const view = selectedView();
    if (view) {
      void loadLibraryItems(view, { focusGrid: false });
    }
  };

  const loadViewsAndInitial = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    store.setLoading(true);
    try {
      const userViews = await props.jellyfin.getViews();
      setViews(userViews);
      const initial =
        (props.initialLibraryId
          ? props.initialLibraryId === FAVORITES_VIEW_ID
            ? FAVORITES_VIEW
            : userViews.find((v) => v.Id === props.initialLibraryId)
          : undefined) ??
        userViews[0] ??
        FAVORITES_VIEW;
      setFolderStack([]);
      await loadLibraryItems(initial, { stack: [], focusGrid: true });
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudieron cargar las bibliotecas.',
      );
      setLoading(false);
      store.setLoading(false);
      queueMicrotask(() => {
        defaultSpatialNav.focusById('lib-retry-btn', { syncDom: true });
      });
    }
  };

  onMount(() => {
    void loadViewsAndInitial();
    onCleanup(() => {
      if (ratingsAbortController) {
        ratingsAbortController.abort();
        ratingsAbortController = null;
      }
    });
  });

  const folderBackBtn = useSpatialFocusable({
    id: 'lib-folder-back-btn',
    group: 'libraries-tabs',
    disabled: () => folderStack().length === 0,
    onSelect: navigateFolderBack,
  });

  const sortBtn = useSpatialFocusable({
    id: 'lib-sort-btn',
    group: 'libraries-tabs',
    onSelect: () => setShowSortDialog(true),
  });

  const retryBtn = useSpatialFocusable({
    id: 'lib-retry-btn',
    group: 'libraries-grid',
    disabled: () => !error(),
    onSelect: () => {
      const view = selectedView();
      if (view) {
        void loadLibraryItems(view, { focusGrid: true });
      } else {
        void loadViewsAndInitial();
      }
    },
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
      {/* Top library tabs + Sort button */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          'flex-wrap': 'wrap',
          'margin-bottom': '12px',
        }}
      >
        <div style={{ display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
          <For each={allTabs()}>
            {(view) => {
              const chip = useSpatialFocusable({
                id: `lib-view-${view.Id}`,
                group: 'libraries-tabs',
                onSelect: () => selectTopView(view),
              });
              const isSelected = () => selectedView()?.Id === view.Id;
              const isFav = view.Id === FAVORITES_VIEW_ID;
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
                  <span class="jx-icon-inline">
                    {isFav ? <IconStar size={14} filled /> : <IconFolder size={14} />}
                    {view.Name}
                  </span>
                </button>
              );
            }}
          </For>
        </div>

        <div style={{ display: 'flex', 'align-items': 'center', 'margin-bottom': '8px' }}>
          <Show when={loadingMore()}>
            <span
              style={{
                'font-size': '12px',
                color: 'var(--jx-primary)',
                'margin-right': '12px',
                'font-weight': '600',
              }}
            >
              Cargando más...
            </span>
          </Show>
          <Show when={!loading() && !error() && items().length > 0}>
            <span
              style={{
                'font-size': '13px',
                color: 'var(--jx-on-surface-variant)',
                'margin-right': '12px',
              }}
            >
              {items().length}{hasMore() ? '+' : ''} títulos
            </span>
          </Show>
          <button
            ref={sortBtn.setRef}
            type="button"
            class={`jx-btn ${sortBtn.isFocused() ? 'jx-btn--focused' : ''}`}
            style={{ padding: '7px 14px', 'font-size': '13px' }}
            onMouseEnter={sortBtn.onMouseEnter}
            onClick={sortBtn.onClick}
          >
            ⇅ Ordenar: {currentSortLabel()}
          </button>
        </div>
      </div>

      {/* Folder / BoxSet drilldown breadcrumb */}
      <Show when={folderStack().length > 0}>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'margin-bottom': '14px',
          }}
        >
          <button
            ref={folderBackBtn.setRef}
            type="button"
            class={`jx-btn ${folderBackBtn.isFocused() ? 'jx-btn--focused' : ''}`}
            style={{ padding: '7px 14px', 'font-size': '13px', 'margin-right': '12px' }}
            onMouseEnter={folderBackBtn.onMouseEnter}
            onClick={folderBackBtn.onClick}
          >
            <span class="jx-icon-inline">
              <IconArrowLeft size={16} />
              Volver
            </span>
          </button>
          <div style={{ 'font-size': '15px', 'font-weight': '700', color: 'var(--jx-on-surface)' }}>
            {selectedView()?.Name}
            <For each={folderStack()}>
              {(crumb) => (
                <span style={{ color: 'var(--jx-on-surface-variant)' }}> / {crumb.name}</span>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '48px 0' }}>
          <JellyxLoadingLogo size={42} label="Cargando biblioteca..." />
        </div>
      </Show>

      <Show when={!loading() && error()}>
        {(errMsg) => (
          <div class="jx-setup-card" role="alert">
            <h2 style={{ margin: '0 0 8px 0', color: 'var(--jx-error)' }}>
              Error al cargar biblioteca
            </h2>
            <p style={{ margin: '0 0 18px 0', color: 'var(--jx-on-surface-variant)' }}>
              {errMsg()}
            </p>
            <button
              ref={retryBtn.setRef}
              type="button"
              class={`jx-btn jx-btn--primary ${
                retryBtn.isFocused() ? 'jx-btn--focused' : ''
              }`}
              onMouseEnter={retryBtn.onMouseEnter}
              onClick={retryBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconRotateCcw size={16} />
                Reintentar
              </span>
            </button>
          </div>
        )}
      </Show>

      <Show when={!loading() && !error() && items().length === 0}>
        <div style={{ color: 'var(--jx-on-surface-variant)', padding: '32px 0' }}>
          No hay elementos disponibles en esta biblioteca.
        </div>
      </Show>

      <Show when={!loading() && !error() && items().length > 0}>
        <div style={{ flex: 1, 'min-height': '420px', height: 'calc(100vh - 230px)' }}>
          <VirtualGrid
            items={items()}
            budget={budget()}
            renderItem={(item, idx, onFocused) => {
              queueMicrotask(() => maybeLoadMore(idx));
              return (
                <ItemCard
                  id={`lib-item-${item.Id}-${idx}`}
                  group="libraries-grid"
                  item={item}
                  client={props.jellyfin}
                  budget={budget()}
                  ratings={ratingsMap()[item.Id]}
                  onFocus={() => {
                    onFocused();
                    maybeLoadMore(idx);
                  }}
                  onSelect={(selected) => {
                    if (
                      selected.Type === 'BoxSet' ||
                      selected.Type === 'Folder' ||
                      selected.Type === 'CollectionFolder'
                    ) {
                      drillIntoContainer(selected);
                      return;
                    }
                    store.navigate({
                      name: 'detail',
                      itemId: selected.Id,
                      itemKind: selected.Type,
                    });
                  }}
                />
              );
            }}
          />
        </div>
      </Show>

      <Show when={showSortDialog()}>
        <SortByDialog
          currentSortBy={sortBy()}
          currentSortOrder={sortOrder()}
          onUpdate={handleSortUpdate}
          onClose={() => setShowSortDialog(false)}
        />
      </Show>
    </div>
  );
};
