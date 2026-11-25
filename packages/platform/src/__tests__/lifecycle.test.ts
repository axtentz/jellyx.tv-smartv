import { describe, expect, it, vi } from 'vitest';
import { LifecycleManager } from '../lifecycle';

function createEventTargetMock() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type: string, event: unknown = {}) {
      const set = listeners.get(type);
      if (!set) {
        return;
      }
      for (const fn of set) {
        fn(event);
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe('LifecycleManager', () => {
  it('fires deduplicated onSuspend and onResume for visibilitychange, pagehide, blur, focus', () => {
    const winTarget = createEventTargetMock();
    const docTarget = {
      ...createEventTargetMock(),
      hidden: false,
      visibilityState: 'visible',
    };

    const onSuspend = vi.fn();
    const onResume = vi.fn();

    const manager = new LifecycleManager({
      targetWindow: winTarget as unknown as Record<string, unknown>,
      targetDocument: docTarget,
    });

    const unbind = manager.bind({ onSuspend, onResume });

    // Transition to hidden
    docTarget.hidden = true;
    docTarget.visibilityState = 'hidden';
    docTarget.dispatch('visibilitychange');
    expect(onSuspend).toHaveBeenCalledTimes(1);
    expect(manager.isSuspended()).toBe(true);

    // Subsequent blur and pagehide while already suspended should not duplicate onSuspend
    winTarget.dispatch('blur');
    winTarget.dispatch('pagehide');
    expect(onSuspend).toHaveBeenCalledTimes(1);

    // Resume on visibilitychange -> visible
    docTarget.hidden = false;
    docTarget.visibilityState = 'visible';
    docTarget.dispatch('visibilitychange');
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(manager.isSuspended()).toBe(false);

    // Blur -> focus cycle
    winTarget.dispatch('blur');
    expect(onSuspend).toHaveBeenCalledTimes(2);
    winTarget.dispatch('focus');
    expect(onResume).toHaveBeenCalledTimes(2);

    unbind();
    expect(winTarget.listenerCount('blur')).toBe(0);
    expect(docTarget.listenerCount('visibilitychange')).toBe(0);
  });

  it('handles webOSRelaunch and Tizen appcontrol deep links', () => {
    const winTarget = createEventTargetMock();
    const docTarget = {
      ...createEventTargetMock(),
      hidden: true,
      visibilityState: 'hidden',
    };

    const onSuspend = vi.fn();
    const onResume = vi.fn();
    const onDeepLink = vi.fn();
    const onExit = vi.fn();

    const manager = new LifecycleManager({
      targetWindow: winTarget as unknown as Record<string, unknown>,
      targetDocument: docTarget,
    });

    manager.bind({ onSuspend, onResume, onDeepLink, onExit });

    // Suspend first
    docTarget.dispatch('visibilitychange');
    expect(onSuspend).toHaveBeenCalledTimes(1);

    // webOSRelaunch with detail payload
    docTarget.dispatch('webOSRelaunch', {
      detail: { kind: 'movie', itemId: 'movie-42' },
    });
    expect(onDeepLink).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'movie', itemId: 'movie-42' }),
    );
    expect(onResume).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'movie', itemId: 'movie-42' }),
    );

    // Tizen appcontrol relaunch while active
    winTarget.dispatch('appcontrol', {
      detail: 'jellyx://episode/ep-99',
    });
    expect(onDeepLink).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'episode', itemId: 'ep-99' }),
    );

    // Exit on beforeunload
    winTarget.dispatch('beforeunload');
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
