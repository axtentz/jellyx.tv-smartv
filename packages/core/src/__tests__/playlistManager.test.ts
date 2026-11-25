import { describe, expect, it } from 'vitest';
import { getChannelIdAtOffset, PlaylistManager } from '../index';

describe('PlaylistManager', () => {
  const episodes = [
    { id: 'ep-1', title: 'Episode 1' },
    { id: 'ep-2', title: 'Episode 2' },
    { id: 'ep-3', title: 'Episode 3' },
  ];

  it('navigates VOD episodes with next, previous, current, jumpTo, hasNext, hasPrevious', () => {
    const manager = new PlaylistManager(episodes, 'ep-2');

    expect(manager.current()).toEqual(episodes[1]);
    expect(manager.hasPrevious()).toBe(true);
    expect(manager.hasNext()).toBe(true);

    expect(manager.next()).toEqual(episodes[2]);
    expect(manager.hasNext()).toBe(false);
    expect(manager.next()).toBeNull();

    expect(manager.previous()).toEqual(episodes[1]);
    expect(manager.jumpTo('ep-1')).toEqual(episodes[0]);
    expect(manager.hasPrevious()).toBe(false);
    expect(manager.previous()).toBeNull();

    expect(manager.jumpTo(2)).toEqual(episodes[2]);
    expect(manager.jumpTo('non-existent')).toBeNull();
    expect(manager.jumpTo(99)).toBeNull();
  });

  it('handles empty queue safely', () => {
    const empty = new PlaylistManager([]);
    expect(empty.current()).toBeNull();
    expect(empty.hasNext()).toBe(false);
    expect(empty.hasPrevious()).toBe(false);
    expect(empty.next()).toBeNull();
    expect(empty.previous()).toBeNull();
    expect(empty.getChannelIdAtOffset(1)).toBeNull();
  });

  it('performs circular Live TV zapping wrapping at start and end', () => {
    const channels = [
      { id: 'ch-1' },
      { id: 'ch-2' },
      { id: 'ch-3' },
    ];

    expect(getChannelIdAtOffset(channels, 'ch-1', -1)).toBe('ch-3');
    expect(getChannelIdAtOffset(channels, 'ch-3', 1)).toBe('ch-1');
    expect(getChannelIdAtOffset(channels, 'ch-2', 4)).toBe('ch-3');
    expect(getChannelIdAtOffset(channels, 'ch-2', -4)).toBe('ch-1');
    expect(getChannelIdAtOffset(channels, 'unknown', 1)).toBeNull();

    const liveManager = new PlaylistManager(channels, 'ch-1');
    expect(liveManager.getChannelIdAtOffset(-1)).toBe('ch-3');
    liveManager.jumpTo('ch-3');
    expect(liveManager.getChannelIdAtOffset(1)).toBe('ch-1');
  });
});
