import { For, createMemo, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import type { PerformanceBudget, RamProfileTier } from '@jellyx/core';

export function getGridRowOverscanForTier(tier: RamProfileTier): number {
  switch (tier) {
    case 'LOW':
      return 1;
    case 'MEDIUM':
      return 2;
    case 'HIGH':
      return 3;
  }
}

export interface VirtualGridWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly totalHeight: number;
}

export function computeVirtualGridWindow(params: {
  totalItems: number;
  columns: number;
  rowHeight: number;
  rowGap: number;
  scrollTop: number;
  viewportHeight: number;
  rowOverscan: number;
}): VirtualGridWindow {
  const cols = Math.max(1, params.columns);
  const totalRows = Math.ceil(params.totalItems / cols);
  const strideY = Math.max(1, params.rowHeight + params.rowGap);
  const totalHeight = Math.max(0, totalRows * strideY);

  if (params.totalItems <= 0) {
    return { startIndex: 0, endIndex: -1, totalHeight: 0 };
  }

  const firstRow = Math.floor(Math.max(0, params.scrollTop) / strideY);
  const visibleRows = Math.max(1, Math.ceil(params.viewportHeight / strideY));
  const startRow = Math.max(0, firstRow - params.rowOverscan);
  const endRow = Math.min(totalRows - 1, firstRow + visibleRows + params.rowOverscan);

  return {
    startIndex: startRow * cols,
    endIndex: Math.min(params.totalItems - 1, (endRow + 1) * cols - 1),
    totalHeight,
  };
}

export interface VirtualGridProps<T> {
  readonly items: readonly T[];
  readonly budget: PerformanceBudget;
  readonly itemWidth?: number;
  readonly itemHeight?: number;
  readonly gap?: number;
  readonly viewportHeight?: number;
  readonly renderItem: (item: T, index: number, onItemFocused: () => void) => JSX.Element;
}

/**
 * GPU-accelerated virtualized 2D grid.
 * Renders only visible rows + RAM-profile overscan rows.
 */
export function VirtualGrid<T>(props: VirtualGridProps<T>): JSX.Element {
  let viewportEl: HTMLDivElement | undefined;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportWidth, setViewportWidth] = createSignal(1180);
  const [viewportHeight, setViewportHeight] = createSignal(props.viewportHeight ?? 520);

  const itemWidth = () => props.itemWidth ?? 180;
  const itemHeight = () => props.itemHeight ?? 352;
  const gap = () => props.gap ?? 18;
  const columns = () =>
    Math.max(1, Math.floor((viewportWidth() + gap()) / (itemWidth() + gap())));

  const strideX = () => itemWidth() + gap();
  const strideY = () => itemHeight() + gap();
  const rowOverscan = () => getGridRowOverscanForTier(props.budget.tier);

  const windowInfo = createMemo(() =>
    computeVirtualGridWindow({
      totalItems: props.items.length,
      columns: columns(),
      rowHeight: itemHeight(),
      rowGap: gap(),
      scrollTop: scrollTop(),
      viewportHeight: viewportHeight(),
      rowOverscan: rowOverscan(),
    }),
  );

  const visibleEntries = createMemo(() => {
    const { startIndex, endIndex } = windowInfo();
    const cols = columns();
    const slice: Array<{ item: T; index: number; col: number; row: number }> = [];
    for (let i = startIndex; i <= endIndex; i += 1) {
      const item = props.items[i];
      if (item !== undefined) {
        slice.push({
          item,
          index: i,
          col: i % cols,
          row: Math.floor(i / cols),
        });
      }
    }
    return slice;
  });

  const ensureIndexVisible = (index: number): void => {
    const row = Math.floor(index / columns());
    const yStart = row * strideY();
    const yEnd = yStart + itemHeight();
    const curTop = scrollTop();
    const vpHeight = viewportHeight();

    let nextScroll = curTop;
    if (yStart < curTop + 12) {
      nextScroll = Math.max(0, yStart - 12);
    } else if (yEnd > curTop + vpHeight - 16) {
      nextScroll = Math.max(0, yEnd - vpHeight + 16);
    }

    if (nextScroll !== curTop) {
      setScrollTop(nextScroll);
      if (viewportEl) {
        viewportEl.scrollTop = nextScroll;
      }
    }
  };

  const measureViewport = (): void => {
    if (!viewportEl) return;
    if (viewportEl.clientWidth > 0) {
      setViewportWidth(viewportEl.clientWidth);
    }
    if (viewportEl.clientHeight > 0) {
      setViewportHeight(viewportEl.clientHeight);
    }
  };

  onMount(() => {
    measureViewport();

    let ro: ResizeObserver | undefined;
    const onWindowResize = (): void => {
      measureViewport();
    };

    if (viewportEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        measureViewport();
      });
      ro.observe(viewportEl);
    } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onWindowResize);
    }

    onCleanup(() => {
      if (ro) {
        ro.disconnect();
      } else if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', onWindowResize);
      }
    });
  });

  return (
    <div
      class="jx-virtual-grid-viewport"
      style={{
        height: props.viewportHeight ? `${props.viewportHeight}px` : '100%',
        'min-height': props.viewportHeight ? undefined : '420px',
      }}
      ref={viewportEl}
      onScroll={(e) => {
        setScrollTop(e.currentTarget.scrollTop);
      }}
    >
      <div
        class="jx-virtual-grid-canvas"
        style={{ height: `${windowInfo().totalHeight}px` }}
      >
        <For each={visibleEntries()}>
          {(entry) => (
            <div
              class="jx-virtual-grid-cell"
              style={{
                width: `${itemWidth()}px`,
                transform: `translate3d(${entry.col * strideX()}px, ${entry.row * strideY()}px, 0)`,
              }}
            >
              {props.renderItem(entry.item, entry.index, () =>
                ensureIndexVisible(entry.index),
              )}
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
