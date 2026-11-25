export interface PlaylistEntry {
  readonly id: string;
}

/**
 * Pure circular zapping helper matching `PlaylistManager.kt#getChannelIdAtOffset`.
 * Wraps seamlessly at the beginning and end of the channel list.
 */
export function getChannelIdAtOffset<T extends PlaylistEntry>(
  channels: readonly T[],
  currentChannelId: string,
  delta: number,
): string | null {
  if (channels.length === 0) {
    return null;
  }
  const currentIndex = channels.findIndex((channel) => channel.id === currentChannelId);
  if (currentIndex < 0) {
    return null;
  }
  const size = channels.length;
  const nextIndex = (((currentIndex + delta) % size) + size) % size;
  return channels[nextIndex]?.id ?? null;
}

/**
 * Stateful pure queue controller for VOD episodes/movies and Live TV channel lists.
 */
export class PlaylistManager<T extends PlaylistEntry = PlaylistEntry> {
  private items: T[];
  private currentIndex: number;

  constructor(items: readonly T[] = [], initialItemId?: string | null) {
    this.items = [...items];
    if (this.items.length === 0) {
      this.currentIndex = -1;
    } else if (initialItemId) {
      const idx = this.items.findIndex((item) => item.id === initialItemId);
      this.currentIndex = idx >= 0 ? idx : 0;
    } else {
      this.currentIndex = 0;
    }
  }

  getItems(): readonly T[] {
    return this.items;
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  current(): T | null {
    if (this.currentIndex < 0 || this.currentIndex >= this.items.length) {
      return null;
    }
    return this.items[this.currentIndex] ?? null;
  }

  hasNext(): boolean {
    return this.currentIndex >= 0 && this.currentIndex < this.items.length - 1;
  }

  hasPrevious(): boolean {
    return this.currentIndex > 0 && this.currentIndex < this.items.length;
  }

  next(): T | null {
    if (!this.hasNext()) {
      return null;
    }
    this.currentIndex += 1;
    return this.current();
  }

  previous(): T | null {
    if (!this.hasPrevious()) {
      return null;
    }
    this.currentIndex -= 1;
    return this.current();
  }

  jumpTo(itemIdOrIndex: string | number): T | null {
    if (typeof itemIdOrIndex === 'number') {
      if (
        !Number.isInteger(itemIdOrIndex) ||
        itemIdOrIndex < 0 ||
        itemIdOrIndex >= this.items.length
      ) {
        return null;
      }
      this.currentIndex = itemIdOrIndex;
      return this.current();
    }

    const idx = this.items.findIndex((item) => item.id === itemIdOrIndex);
    if (idx < 0) {
      return null;
    }
    this.currentIndex = idx;
    return this.current();
  }

  setQueue(items: readonly T[], initialItemId?: string | null): T | null {
    this.items = [...items];
    if (this.items.length === 0) {
      this.currentIndex = -1;
      return null;
    }
    if (initialItemId) {
      const idx = this.items.findIndex((item) => item.id === initialItemId);
      this.currentIndex = idx >= 0 ? idx : 0;
    } else {
      this.currentIndex = 0;
    }
    return this.current();
  }

  /**
   * Circularly computes the channel ID at `delta` steps from the current channel.
   */
  getChannelIdAtOffset(delta: number): string | null {
    const active = this.current();
    if (!active) {
      return null;
    }
    return getChannelIdAtOffset(this.items, active.id, delta);
  }
}
