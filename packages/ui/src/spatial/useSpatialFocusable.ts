import { createSignal, onCleanup, onMount } from 'solid-js';
import {
  defaultSpatialNav,
  type NavRect,
  type SpatialDomElementLike,
  type SpatialNavigationEngine,
} from './spatialNav';

export interface UseSpatialFocusableOptions {
  readonly id: string;
  readonly group?: string;
  readonly disabled?: () => boolean;
  readonly rect?: () => NavRect | null;
  readonly priority?: number;
  readonly nav?: SpatialNavigationEngine;
  readonly onSelect?: () => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
}

export interface SpatialFocusableBinding {
  readonly isFocused: () => boolean;
  readonly setRef: (el: HTMLElement | null) => void;
  readonly onMouseEnter: () => void;
  readonly onClick: (event?: MouseEvent) => void;
}

/**
 * SolidJS helper binding a DOM node to `SpatialNavigationEngine` and Magic Remote pointer events.
 */
export function useSpatialFocusable(
  options: UseSpatialFocusableOptions,
): SpatialFocusableBinding {
  const engine = options.nav ?? defaultSpatialNav;
  const [isFocused, setIsFocused] = createSignal(engine.getFocusedId() === options.id);
  let elementRef: SpatialDomElementLike | null = null;
  let unregister: (() => void) | null = null;

  const syncRegistration = (): void => {
    if (unregister) {
      unregister();
      unregister = null;
    }
    unregister = engine.register({
      id: options.id,
      group: options.group,
      element: elementRef,
      rect: options.rect,
      disabled: options.disabled,
      priority: options.priority,
      onSelect: options.onSelect,
      onFocus: () => {
        setIsFocused(true);
        options.onFocus?.();
      },
      onBlur: () => {
        setIsFocused(false);
        options.onBlur?.();
      },
    });
  };

  onMount(() => {
    syncRegistration();
    const unsub = engine.subscribe((focusedId) => {
      setIsFocused(focusedId === options.id);
    });
    onCleanup(() => {
      unsub();
      if (unregister) {
        unregister();
        unregister = null;
      }
    });
  });

  return {
    isFocused,
    setRef: (el: HTMLElement | null) => {
      elementRef = el;
      syncRegistration();
    },
    onMouseEnter: () => {
      engine.focusById(options.id, { syncDom: false, scroll: false });
    },
    onClick: () => {
      engine.focusById(options.id, { syncDom: true, scroll: false });
      options.onSelect?.();
    },
  };
}
