import { WATCHDOG_CONSTANTS } from '@jellyx/core';

export const STALL_BUFFER_THRESHOLD_MS = 500;

export const LIVE_RECONNECT_BACKOFF_MS = [1000, 2500, 5000] as const;
export const MAX_LIVE_RECONNECT_ATTEMPTS = LIVE_RECONNECT_BACKOFF_MS.length;

export type WatchdogTimeoutKind = 'STALL' | 'SLOW_FILL';

export type WatchdogTimeoutReason =
  | 'LIVE_STALL_8S'
  | 'LIVE_SLOW_FILL_18S'
  | 'VOD_STALL_18S'
  | 'VOD_SLOW_FILL_26S';

export interface WatchdogThresholds {
  stallMs: number;
  slowFillMs: number;
  stallBufferThresholdMs: number;
}

export interface WatchdogTimeoutEvent {
  kind: WatchdogTimeoutKind;
  reason: WatchdogTimeoutReason;
  elapsedMs: number;
  bufferedAheadMs: number;
  isLiveTv: boolean;
}

export interface BufferingWatchdogStartOptions {
  isLiveTv: boolean;
  getBufferedAheadMs: () => number;
  onTimeout: (event: WatchdogTimeoutEvent) => void;
}

export interface BufferingWatchdogConfig {
  liveStallMs?: number;
  liveSlowFillMs?: number;
  vodStallMs?: number;
  vodSlowFillMs?: number;
  stallBufferThresholdMs?: number;
}

/**
 * Dual-stage buffering watchdog ported from Jellyx.tv using `spec/constants.json` thresholds:
 * - Live TV: 8_000 ms stall (`bufferedAheadMs <= 500`), 18_000 ms slow-fill (`bufferedAheadMs > 500`)
 * - VOD: 18_000 ms stall (`bufferedAheadMs <= 500`), 26_000 ms slow-fill (`bufferedAheadMs > 500`)
 */
export class BufferingWatchdog {
  private readonly liveStallMs: number;
  private readonly liveSlowFillMs: number;
  private readonly vodStallMs: number;
  private readonly vodSlowFillMs: number;
  private readonly stallBufferThresholdMs: number;

  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;

  constructor(config: BufferingWatchdogConfig = {}) {
    this.liveStallMs = config.liveStallMs ?? WATCHDOG_CONSTANTS.liveStallMs;
    this.liveSlowFillMs = config.liveSlowFillMs ?? WATCHDOG_CONSTANTS.liveSlowFillMs;
    this.vodStallMs = config.vodStallMs ?? WATCHDOG_CONSTANTS.vodStallMs;
    this.vodSlowFillMs = config.vodSlowFillMs ?? WATCHDOG_CONSTANTS.vodSlowFillMs;
    this.stallBufferThresholdMs =
      config.stallBufferThresholdMs ?? STALL_BUFFER_THRESHOLD_MS;
  }

  getThresholds(isLiveTv: boolean): WatchdogThresholds {
    return {
      stallMs: isLiveTv ? this.liveStallMs : this.vodStallMs,
      slowFillMs: isLiveTv ? this.liveSlowFillMs : this.vodSlowFillMs,
      stallBufferThresholdMs: this.stallBufferThresholdMs,
    };
  }

  isRunning(): boolean {
    return this.activeTimer !== null;
  }

  start(options: BufferingWatchdogStartOptions): void {
    this.cancel();
    const runGen = ++this.generation;
    const { isLiveTv, getBufferedAheadMs, onTimeout } = options;
    const thresholds = this.getThresholds(isLiveTv);

    this.activeTimer = setTimeout(() => {
      if (runGen !== this.generation) return;
      this.activeTimer = null;

      const bufferedAtStallCheck = Math.max(0, getBufferedAheadMs());
      if (bufferedAtStallCheck <= thresholds.stallBufferThresholdMs) {
        onTimeout({
          kind: 'STALL',
          reason: isLiveTv ? 'LIVE_STALL_8S' : 'VOD_STALL_18S',
          elapsedMs: thresholds.stallMs,
          bufferedAheadMs: bufferedAtStallCheck,
          isLiveTv,
        });
        return;
      }

      const graceDelayMs = Math.max(0, thresholds.slowFillMs - thresholds.stallMs);
      this.activeTimer = setTimeout(() => {
        if (runGen !== this.generation) return;
        this.activeTimer = null;

        const bufferedAtSlowFillCheck = Math.max(0, getBufferedAheadMs());
        onTimeout({
          kind: 'SLOW_FILL',
          reason: isLiveTv ? 'LIVE_SLOW_FILL_18S' : 'VOD_SLOW_FILL_26S',
          elapsedMs: thresholds.slowFillMs,
          bufferedAheadMs: bufferedAtSlowFillCheck,
          isLiveTv,
        });
      }, graceDelayMs);
    }, thresholds.stallMs);
  }

  notifyResolved(): void {
    this.cancel();
  }

  cancel(): void {
    this.generation += 1;
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
  }
}
