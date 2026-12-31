export type NavDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export interface NavRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SpatialDomElementLike {
  readonly tagName?: string;
  getBoundingClientRect?: () => NavRect;
  focus?: (options?: { preventScroll?: boolean }) => void;
  blur?: () => void;
  scrollIntoView?: (options?: {
    block?: 'start' | 'center' | 'end' | 'nearest';
    inline?: 'start' | 'center' | 'end' | 'nearest';
    behavior?: 'auto' | 'smooth' | 'instant';
  }) => void;
}

export interface FocusableEntry {
  readonly id: string;
  readonly group?: string;
  readonly rect?: NavRect | (() => NavRect | null);
  readonly element?: SpatialDomElementLike | null;
  readonly disabled?: boolean | (() => boolean);
  readonly priority?: number;
  readonly onSelect?: () => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
}

export interface FocusTrapConfig {
  readonly trapId: string;
  readonly ids?: readonly string[];
  readonly groups?: readonly string[];
  readonly initialFocusId?: string;
  readonly allowEscape?: boolean;
  readonly restoreFocusOnExit?: boolean;
}

interface InternalTrap extends FocusTrapConfig {
  readonly previousFocusId: string | null;
}

function resolveRect(entry: FocusableEntry): NavRect | null {
  if (typeof entry.rect === 'function') {
    const r = entry.rect();
    if (r) return r;
  } else if (entry.rect) {
    return entry.rect;
  }
  if (entry.element && typeof entry.element.getBoundingClientRect === 'function') {
    const r = entry.element.getBoundingClientRect();
    if (r && (r.width > 0 || r.height > 0 || r.left !== 0 || r.top !== 0)) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }
  return null;
}

function isEntryDisabled(entry: FocusableEntry): boolean {
  if (typeof entry.disabled === 'function') {
    return entry.disabled();
  }
  return entry.disabled === true;
}

function isInputOrTextarea(element: SpatialDomElementLike | null | undefined): boolean {
  if (!element || typeof element !== 'object') return false;
  const tagName = (element as { tagName?: unknown }).tagName;
  if (typeof tagName !== 'string') return false;
  const upper = tagName.toUpperCase();
  return upper === 'INPUT' || upper === 'TEXTAREA';
}

function centerX(r: NavRect): number {
  return r.left + r.width / 2;
}

function centerY(r: NavRect): number {
  return r.top + r.height / 2;
}

function isInDirection(
  from: NavRect,
  to: NavRect,
  direction: NavDirection,
): boolean {
  const fcX = centerX(from);
  const fcY = centerY(from);
  const tcX = centerX(to);
  const tcY = centerY(to);

  switch (direction) {
    case 'UP':
      return tcY < fcY - 1 || (to.top + to.height <= from.top + 1 && tcY <= fcY);
    case 'DOWN':
      return tcY > fcY + 1 || (to.top >= from.top + from.height - 1 && tcY >= fcY);
    case 'LEFT':
      return tcX < fcX - 1 || (to.left + to.width <= from.left + 1 && tcX <= fcX);
    case 'RIGHT':
      return tcX > fcX + 1 || (to.left >= from.left + from.width - 1 && tcX >= fcX);
  }
}

function scoreCandidate(
  from: NavRect,
  to: NavRect,
  direction: NavDirection,
  sameGroup: boolean,
): number {
  const fcX = centerX(from);
  const fcY = centerY(from);
  const tcX = centerX(to);
  const tcY = centerY(to);

  const isVertical = direction === 'UP' || direction === 'DOWN';

  const primaryDist = isVertical
    ? Math.abs(tcY - fcY)
    : Math.abs(tcX - fcX);

  const fromStart = isVertical ? from.left : from.top;
  const fromEnd = isVertical ? from.left + from.width : from.top + from.height;
  const toStart = isVertical ? to.left : to.top;
  const toEnd = isVertical ? to.left + to.width : to.top + to.height;

  const overlap = Math.min(fromEnd, toEnd) - Math.max(fromStart, toStart);

  let orthoPenalty: number;
  if (overlap > 0) {
    // Overlapping on perpendicular axis: slight tie-breaker toward aligned center
    const centerDelta = isVertical ? Math.abs(tcX - fcX) : Math.abs(tcY - fcY);
    orthoPenalty = centerDelta * 0.25;
  } else {
    const gap = Math.max(toStart - fromEnd, fromStart - toEnd, 0);
    orthoPenalty = gap * 3.5 + (isVertical ? Math.abs(tcX - fcX) : Math.abs(tcY - fcY)) * 0.5;
  }

  return primaryDist + orthoPenalty - (sameGroup ? 4 : 0);
}

/**
 * Pure TypeScript 10-foot Spatial Navigation Engine for Smart TV D-Pad & Magic Remote.
 */
export class SpatialNavigationEngine {
  private readonly entries = new Map<string, FocusableEntry>();
  private readonly registrationOrder: string[] = [];
  private readonly lastFocusedByGroup = new Map<string, string>();
  private readonly trapStack: InternalTrap[] = [];
  private readonly listeners = new Set<(focusedId: string | null) => void>();
  private focusedId: string | null = null;

  register(entry: FocusableEntry): () => void {
    const existed = this.entries.has(entry.id);
    this.entries.set(entry.id, entry);
    if (!existed) {
      this.registrationOrder.push(entry.id);
    }
    return () => {
      this.unregister(entry.id);
    };
  }

  unregister(id: string): void {
    if (!this.entries.has(id)) return;
    this.entries.delete(id);
    const idx = this.registrationOrder.indexOf(id);
    if (idx >= 0) {
      this.registrationOrder.splice(idx, 1);
    }
    if (this.focusedId === id) {
      this.focusedId = null;
      this.notifyListeners();
    }
  }

  updateRect(id: string, rect: NavRect): void {
    const existing = this.entries.get(id);
    if (!existing) return;
    this.entries.set(id, { ...existing, rect });
  }

  setDisabled(id: string, disabled: boolean): void {
    const existing = this.entries.get(id);
    if (!existing) return;
    this.entries.set(id, { ...existing, disabled });
    if (disabled && this.focusedId === id) {
      this.focusedId = null;
      this.notifyListeners();
    }
  }

  getFocusedId(): string | null {
    return this.focusedId;
  }

  getFocusedGroup(): string | null {
    if (!this.focusedId) return null;
    return this.entries.get(this.focusedId)?.group ?? null;
  }

  getGroupLastFocused(group: string): string | null {
    return this.lastFocusedByGroup.get(group) ?? null;
  }

  getRegisteredCount(): number {
    return this.entries.size;
  }

  hasActiveTrap(): boolean {
    return this.trapStack.length > 0;
  }

  isCurrentTrapEscapeAllowed(): boolean {
    if (this.trapStack.length === 0) return true;
    const top = this.trapStack[this.trapStack.length - 1];
    return top ? top.allowEscape !== false : true;
  }

  private isAllowedByActiveTrap(entry: FocusableEntry): boolean {
    if (this.trapStack.length === 0) return true;
    const top = this.trapStack[this.trapStack.length - 1];
    if (!top) return true;
    const inIds = top.ids ? top.ids.indexOf(entry.id) >= 0 : false;
    const inGroups =
      top.groups && entry.group ? top.groups.indexOf(entry.group) >= 0 : false;
    return inIds || inGroups;
  }

  private isEligible(entry: FocusableEntry): boolean {
    return !isEntryDisabled(entry) && this.isAllowedByActiveTrap(entry);
  }

  pushFocusTrap(config: FocusTrapConfig): () => void {
    const existingIdx = this.trapStack.findIndex((t) => t.trapId === config.trapId);
    if (existingIdx >= 0) {
      this.trapStack.splice(existingIdx, 1);
    }

    const previousFocusId = this.focusedId;
    const trap: InternalTrap = {
      ...config,
      previousFocusId,
    };
    this.trapStack.push(trap);

    // Focus initialFocusId or first eligible element inside the trap
    if (config.initialFocusId && this.focusById(config.initialFocusId, { syncDom: true })) {
      return () => this.popFocusTrap(config.trapId);
    }

    for (let i = 0; i < this.registrationOrder.length; i += 1) {
      const id = this.registrationOrder[i];
      if (!id) continue;
      const entry = this.entries.get(id);
      if (entry && this.isEligible(entry)) {
        this.focusById(id, { syncDom: true });
        break;
      }
    }

    return () => this.popFocusTrap(config.trapId);
  }

  popFocusTrap(trapId?: string): void {
    if (this.trapStack.length === 0) return;

    let removed: InternalTrap | undefined;
    if (trapId) {
      const idx = this.trapStack.findIndex((t) => t.trapId === trapId);
      if (idx < 0) return;
      removed = this.trapStack.splice(idx, 1)[0];
    } else {
      removed = this.trapStack.pop();
    }

    if (removed && removed.restoreFocusOnExit !== false && removed.previousFocusId) {
      this.focusById(removed.previousFocusId, { syncDom: true });
    }
  }

  /**
   * Focuses a specific registered node by ID.
   * Used both for programmatic focus and Magic Remote hover/click synchronization.
   */
  focusById(
    id: string,
    options: { syncDom?: boolean; scroll?: boolean } = {},
  ): boolean {
    const entry = this.entries.get(id);
    if (!entry || !this.isEligible(entry)) {
      return false;
    }

    const prevId = this.focusedId;
    if (prevId !== id) {
      if (prevId) {
        const prevEntry = this.entries.get(prevId);
        if (options.syncDom !== false && isInputOrTextarea(prevEntry?.element)) {
          try {
            prevEntry?.element?.blur?.();
          } catch {
            // Ignore blur errors in virtual/headless DOM
          }
        }
        prevEntry?.onBlur?.();
      }
      this.focusedId = id;
      if (entry.group) {
        this.lastFocusedByGroup.set(entry.group, id);
      }
      entry.onFocus?.();
      this.notifyListeners();
    } else if (entry.group) {
      this.lastFocusedByGroup.set(entry.group, id);
    }

    if (options.syncDom !== false && entry.element) {
      if (!isInputOrTextarea(entry.element) && typeof entry.element.focus === 'function') {
        try {
          entry.element.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors in virtual/headless DOM
        }
      }
      if (options.scroll && typeof entry.element.scrollIntoView === 'function') {
        try {
          entry.element.scrollIntoView({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'auto',
          });
        } catch {
          // Ignore scroll errors
        }
      }
    }

    return true;
  }

  /**
   * Restores the last focused node within `group`, or falls back to the first eligible
   * node in `group` (or `fallbackId`).
   */
  focusGroup(group: string, fallbackId?: string): boolean {
    const remembered = this.lastFocusedByGroup.get(group);
    if (remembered && this.focusById(remembered, { syncDom: true, scroll: true })) {
      return true;
    }
    if (fallbackId && this.focusById(fallbackId, { syncDom: true, scroll: true })) {
      return true;
    }
    for (let i = 0; i < this.registrationOrder.length; i += 1) {
      const id = this.registrationOrder[i];
      if (!id) continue;
      const entry = this.entries.get(id);
      if (entry && entry.group === group && this.isEligible(entry)) {
        return this.focusById(id, { syncDom: true, scroll: true });
      }
    }
    return false;
  }

  /**
   * Moves D-Pad focus geometrically in `direction`, respecting focus traps and group memory.
   */
  move(direction: NavDirection): string | null {
    const eligibleEntries: FocusableEntry[] = [];
    for (let i = 0; i < this.registrationOrder.length; i += 1) {
      const id = this.registrationOrder[i];
      if (!id) continue;
      const entry = this.entries.get(id);
      if (entry && this.isEligible(entry)) {
        eligibleEntries.push(entry);
      }
    }

    if (eligibleEntries.length === 0) {
      return null;
    }

    const currentEntry = this.focusedId ? this.entries.get(this.focusedId) : undefined;
    if (!currentEntry || !this.isEligible(currentEntry)) {
      const first = eligibleEntries[0]!;
      this.focusById(first.id, { syncDom: true, scroll: true });
      return first.id;
    }

    const currentRect = resolveRect(currentEntry);
    if (!currentRect) {
      const fallback = this.fallbackLinearMove(eligibleEntries, currentEntry.id, direction);
      if (fallback) {
        this.focusById(fallback.id, { syncDom: true, scroll: true });
        return fallback.id;
      }
      return this.focusedId;
    }

    let bestEntry: FocusableEntry | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < eligibleEntries.length; i += 1) {
      const candidate = eligibleEntries[i]!;
      if (candidate.id === currentEntry.id) continue;

      const candidateRect = resolveRect(candidate);
      if (!candidateRect) continue;

      if (!isInDirection(currentRect, candidateRect, direction)) {
        continue;
      }

      const sameGroup = Boolean(
        currentEntry.group && candidate.group && currentEntry.group === candidate.group,
      );
      const priorityBias = (candidate.priority ?? 0) * -2;
      const score = scoreCandidate(currentRect, candidateRect, direction, sameGroup) + priorityBias;

      if (score < bestScore) {
        bestScore = score;
        bestEntry = candidate;
      }
    }

    if (!bestEntry) {
      return this.focusedId;
    }

    // Group memory restoration when crossing into a different group
    if (bestEntry.group && bestEntry.group !== currentEntry.group) {
      const rememberedId = this.lastFocusedByGroup.get(bestEntry.group);
      if (rememberedId && rememberedId !== bestEntry.id) {
        const rememberedEntry = this.entries.get(rememberedId);
        if (rememberedEntry && this.isEligible(rememberedEntry)) {
          const rememberedRect = resolveRect(rememberedEntry);
          if (
            rememberedRect &&
            isInDirection(currentRect, rememberedRect, direction)
          ) {
            bestEntry = rememberedEntry;
          }
        }
      }
    }

    this.focusById(bestEntry.id, { syncDom: true, scroll: true });
    return bestEntry.id;
  }

  private fallbackLinearMove(
    eligible: readonly FocusableEntry[],
    currentId: string,
    direction: NavDirection,
  ): FocusableEntry | null {
    const idx = eligible.findIndex((e) => e.id === currentId);
    if (idx < 0) return eligible[0] ?? null;
    if (direction === 'RIGHT' || direction === 'DOWN') {
      return eligible[(idx + 1) % eligible.length] ?? null;
    }
    return eligible[(idx - 1 + eligible.length) % eligible.length] ?? null;
  }

  activateCurrent(): boolean {
    if (!this.focusedId) return false;
    const entry = this.entries.get(this.focusedId);
    if (!entry || !this.isEligible(entry)) return false;

    const isInput = isInputOrTextarea(entry.element);
    if (isInput && typeof entry.element?.focus === 'function') {
      try {
        entry.element.focus({ preventScroll: true });
      } catch {
        // Ignore focus errors in virtual/headless DOM
      }
    }
    if (entry.onSelect) {
      entry.onSelect();
      return true;
    }
    return isInput;
  }

  subscribe(listener: (focusedId: string | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.entries.clear();
    this.registrationOrder.length = 0;
    this.lastFocusedByGroup.clear();
    this.trapStack.length = 0;
    this.focusedId = null;
    this.notifyListeners();
  }

  private notifyListeners(): void {
    this.listeners.forEach((listener) => {
      listener(this.focusedId);
    });
  }
}

export const defaultSpatialNav = new SpatialNavigationEngine();
