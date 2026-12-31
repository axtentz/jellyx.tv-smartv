import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCHDOG_CONSTANTS } from '@jellyx/core';
import {
  BufferingWatchdog,
  LIVE_RECONNECT_BACKOFF_MS,
  MAX_LIVE_RECONNECT_ATTEMPTS,
} from '../watchdog';

describe('BufferingWatchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses exact thresholds from spec/constants.json', () => {
    const watchdog = new BufferingWatchdog();
    const live = watchdog.getThresholds(true);
    const vod = watchdog.getThresholds(false);

    expect(live.stallMs).toBe(WATCHDOG_CONSTANTS.liveStallMs);
    expect(live.slowFillMs).toBe(WATCHDOG_CONSTANTS.liveSlowFillMs);
    expect(vod.stallMs).toBe(WATCHDOG_CONSTANTS.vodStallMs);
    expect(vod.slowFillMs).toBe(WATCHDOG_CONSTANTS.vodSlowFillMs);
    expect(live.stallMs).toBe(10000);
    expect(live.slowFillMs).toBe(18000);
    expect(vod.stallMs).toBe(18000);
    expect(vod.slowFillMs).toBe(26000);
    expect(LIVE_RECONNECT_BACKOFF_MS).toEqual([1000, 2500, 5000]);
    expect(MAX_LIVE_RECONNECT_ATTEMPTS).toBe(3);
  });

  it('triggers LIVE_STALL_8S at 10000 ms when bufferedAheadMs <= 500', () => {
    const watchdog = new BufferingWatchdog();
    const onTimeout = vi.fn();

    watchdog.start({
      isLiveTv: true,
      getBufferedAheadMs: () => 250,
      onTimeout,
    });

    vi.advanceTimersByTime(9999);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith({
      kind: 'STALL',
      reason: 'LIVE_STALL_8S',
      elapsedMs: 10000,
      bufferedAheadMs: 250,
      isLiveTv: true,
    });
  });

  it('triggers LIVE_SLOW_FILL_18S at 18000 ms when bufferedAheadMs > 500', () => {
    const watchdog = new BufferingWatchdog();
    const onTimeout = vi.fn();

    watchdog.start({
      isLiveTv: true,
      getBufferedAheadMs: () => 1200,
      onTimeout,
    });

    vi.advanceTimersByTime(10000);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(watchdog.isRunning()).toBe(true);

    vi.advanceTimersByTime(7999);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith({
      kind: 'SLOW_FILL',
      reason: 'LIVE_SLOW_FILL_18S',
      elapsedMs: 18000,
      bufferedAheadMs: 1200,
      isLiveTv: true,
    });
  });

  it('triggers VOD_STALL_18S at 18000 ms when bufferedAheadMs <= 500', () => {
    const watchdog = new BufferingWatchdog();
    const onTimeout = vi.fn();

    watchdog.start({
      isLiveTv: false,
      getBufferedAheadMs: () => 500,
      onTimeout,
    });

    vi.advanceTimersByTime(17999);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith({
      kind: 'STALL',
      reason: 'VOD_STALL_18S',
      elapsedMs: 18000,
      bufferedAheadMs: 500,
      isLiveTv: false,
    });
  });

  it('triggers VOD_SLOW_FILL_26S at 26000 ms when bufferedAheadMs > 500', () => {
    const watchdog = new BufferingWatchdog();
    const onTimeout = vi.fn();

    watchdog.start({
      isLiveTv: false,
      getBufferedAheadMs: () => 2500,
      onTimeout,
    });

    vi.advanceTimersByTime(18000);
    expect(onTimeout).not.toHaveBeenCalled();

    vi.advanceTimersByTime(8000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout).toHaveBeenCalledWith({
      kind: 'SLOW_FILL',
      reason: 'VOD_SLOW_FILL_26S',
      elapsedMs: 26000,
      bufferedAheadMs: 2500,
      isLiveTv: false,
    });
  });

  it('cancels pending timers cleanly on notifyResolved()', () => {
    const watchdog = new BufferingWatchdog();
    const onTimeout = vi.fn();

    watchdog.start({
      isLiveTv: true,
      getBufferedAheadMs: () => 0,
      onTimeout,
    });

    vi.advanceTimersByTime(4000);
    watchdog.notifyResolved();
    expect(watchdog.isRunning()).toBe(false);

    vi.advanceTimersByTime(30000);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
