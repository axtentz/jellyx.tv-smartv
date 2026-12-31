import { For, createMemo, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import type { PerformanceBudget, RamProfileTier } from '@jellyx/core';

export function getRowOverscanForTier(tier: RamProfileTier): number {
  switch (tier) {
    case 'LOW':
      return 2;
    case 'MEDIUM':
      return 4;
    case 'HIGH':
      return 6;
  }
}

export interface VirtualRowWindow {
  readonly startIndex: number;
  readonly endIndex: number;
}

export function computeVirtualRowWindow(params: {
  totalItems: number;
  scrollX: number;
  viewportWidth: number;
  itemStride: number;
  overscan: number;
}): VirtualRowWindow {
  if (params.totalItems <= 0 || params.itemStride <= 0) {
    return { startIndex: 0, endIndex: -1 };
  }
  const firstVisible = Math.floor(Math.max(0, params.scrollX) / params.itemStride);
  const visibleCount = Math.max(1, Math.ceil(params.viewportWidth / params.itemStride));
  const startIndex = Math.max(0, firstVisible - params.overscan);
  const endIndex = Math.min(
    params.totalItems - 1,
    firstVisible + visibleCount + params.overscan,
  );
  return { startIndex, endIndex };
}

export interface VirtualRowProps<T> {
  readonly items: readonly T[];
  readonly budget: PerformanceBudget;
  readonly itemWidth?: number;
  readonly itemGap?: number;
  readonly viewportWidth?: number;
  readonly height?: number;
  readonly renderItem: (item: T, index: number, onItemFocused: () => void) => JSX.Element;
}

/**
 * GPU-accelerated virtualized horizontal row.
 * Only mounts visible items + RAM-profile overscan.
 */
export function VirtualRow<T>(props: VirtualRowProps<T>): JSX.Element {
  let viewportEl: HTMLDivElement | undefined;
  const [scrollX, setScrollX] = createSignal(0);
  const [viewportWidth, setViewportWidth] = createSignal(props.viewportWidth ?? 1200);

  const itemWidth = () => props.itemWidth ?? 180;
  const itemGap = () => props.itemGap ?? 18;
  const stride = () => itemWidth() + itemGap();
  const overscan = () => getRowOverscanForTier(props.budget.tier);

  const windowRange = createMemo(() =>
    computeVirtualRowWindow({
      totalItems: props.items.length,
      scrollX: scrollX(),
      viewportWidth: viewportWidth(),
      itemStride: stride(),
      overscan: overscan(),
    }),
  );

  const visibleEntries = createMemo(() => {
    const { startIndex, endIndex } = windowRange();
    const slice: Array<{ item: T; index: number }> = [];
    for (let i = startIndex; i <= endIndex; i += 1) {
      const item = props.items[i];
      if (item !== undefined) {
        slice.push({ item, index: i });
      }
    }
    return slice;
  });

  const totalTrackWidth = () => Math.max(0, props.items.length * stride());

  const ensureIndexVisible = (index: number): void => {
    const xStart = index * stride();
    const xEnd = xStart + itemWidth();
    const curScroll = scrollX();
    const vpWidth = viewportWidth();
    const maxScroll = Math.max(0, totalTrackWidth() - vpWidth);

    if (xStart < curScroll + 24) {
      setScrollX(Math.max(0, xStart - 24));
    } else if (xEnd > curScroll + vpWidth - 48) {
      setScrollX(Math.min(maxScroll, xEnd - vpWidth + 48));
    }
  };

  const measureViewport = (): void => {
    if (!viewportEl) return;
    if (viewportEl.clientWidth > 0) {
      setViewportWidth(viewportEl.clientWidth);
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
      class="jx-virtual-row-viewport"
      ref={viewportEl}
    >
      <div
        class="jx-virtual-row-track"
        style={{
          width: `${totalTrackWidth()}px`,
          height: `${props.height ?? 356}px`,
          transform: `translate3d(${-scrollX()}px, 0, 0)`,
        }}
      >
        <For each={visibleEntries()}>
          {(entry) => (
            <div
              class="jx-virtual-row-item"
              style={{
                width: `${itemWidth()}px`,
                transform: `translate3d(${entry.index * stride()}px, 0, 0)`,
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
