import {
  getPerformanceBudget,
  type PerformanceBudget,
  type RamProfileTier,
} from '@jellyx/core';
import type { SubtitleCue, SubtitleRenderMode } from '../types';
import {
  formatActiveCueText,
  parseAss,
  parseSubtitles,
  type SubtitleFormat,
} from './assLiteParser';

export const TV_SUBTITLE_SDR_COLOR = '#FFFFFF' as const;
export const TV_SUBTITLE_HDR_COLOR = '#D8D8D8' as const;
export const TV_SUBTITLE_SCALE = 0.85;
export const TV_SUBTITLE_BOTTOM_PERCENT = 3;

export interface SubtitleStyleConfig {
  color: string;
  scale: number;
  bottomPercent: number;
  backgroundColor: string;
  outlineColor: string;
  textShadow: string;
  isHdrActive: boolean;
}

export interface SubtitleStyleOptions {
  isHdrActive: boolean;
  scale?: number;
  bottomPercent?: number;
}

/**
 * Returns TV-calibrated subtitle styling:
 * scale 0.85, bottom 3%, transparent background, dark outline,
 * and HDR luminance attenuation (`#D8D8D8` in HDR vs `#FFFFFF` in SDR).
 */
export function getSubtitleStyleConfig(
  options: SubtitleStyleOptions,
): SubtitleStyleConfig {
  const color = options.isHdrActive
    ? TV_SUBTITLE_HDR_COLOR
    : TV_SUBTITLE_SDR_COLOR;
  const scale = options.scale ?? TV_SUBTITLE_SCALE;
  const bottomPercent = options.bottomPercent ?? TV_SUBTITLE_BOTTOM_PERCENT;
  const outlineColor = '#000000';

  return {
    color,
    scale,
    bottomPercent,
    backgroundColor: 'transparent',
    outlineColor,
    textShadow:
      '-2px -2px 2px #000000, 2px -2px 2px #000000, -2px 2px 2px #000000, 2px 2px 2px #000000',
    isHdrActive: options.isHdrActive,
  };
}

export interface AvPlayClockSource {
  getCurrentTime(): number;
}

export interface AvPlayClockBridgeOptions {
  clockSource: AvPlayClockSource;
  onTick: (timeMs: number) => void;
  nowMs?: () => number;
  requestFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
}

function defaultNowMs(): number {
  if (
    typeof globalThis.performance !== 'undefined' &&
    typeof globalThis.performance.now === 'function'
  ) {
    return globalThis.performance.now();
  }
  return Date.now();
}

/**
 * Bridges Samsung `avplay.getCurrentTime()` with `requestAnimationFrame`
 * to drive frame-accurate JASSUB rendering without an HTML5 `<video>` element.
 */
export class AvPlayClockBridge {
  private readonly clockSource: AvPlayClockSource;
  private readonly onTick: (timeMs: number) => void;
  private readonly nowMs: () => number;
  private readonly requestFrame: (cb: () => void) => number;
  private readonly cancelFrame: (id: number) => void;

  private running = false;
  private paused = false;
  private rafId: number | null = null;
  private lastNativeTimeMs = 0;
  private lastPerfNowMs = 0;

  constructor(options: AvPlayClockBridgeOptions) {
    this.clockSource = options.clockSource;
    this.onTick = options.onTick;
    this.nowMs = options.nowMs ?? defaultNowMs;
    this.requestFrame =
      options.requestFrame ??
      ((cb) => {
        const g = globalThis as unknown as {
          requestAnimationFrame?: (fn: () => void) => number;
        };
        if (typeof g.requestAnimationFrame === 'function') {
          return g.requestAnimationFrame(cb);
        }
        return setTimeout(cb, 16) as unknown as number;
      });
    this.cancelFrame =
      options.cancelFrame ??
      ((id) => {
        const g = globalThis as unknown as {
          cancelAnimationFrame?: (handle: number) => void;
        };
        if (typeof g.cancelAnimationFrame === 'function') {
          g.cancelAnimationFrame(id);
          return;
        }
        clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
      });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.syncFromNative();
    this.scheduleNextFrame();
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      this.cancelFrame(this.rafId);
      this.rafId = null;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncFromNative();
  }

  syncFromNative(explicitTimeMs?: number): number {
    let nativeMs = explicitTimeMs;
    if (nativeMs === undefined) {
      try {
        nativeMs = this.clockSource.getCurrentTime();
      } catch {
        nativeMs = this.lastNativeTimeMs;
      }
    }
    if (typeof nativeMs === 'number' && Number.isFinite(nativeMs) && nativeMs >= 0) {
      this.lastNativeTimeMs = nativeMs;
    }
    this.lastPerfNowMs = this.nowMs();
    return this.lastNativeTimeMs;
  }

  getInterpolatedTimeMs(): number {
    let nativeMs = this.lastNativeTimeMs;
    try {
      const readMs = this.clockSource.getCurrentTime();
      if (typeof readMs === 'number' && Number.isFinite(readMs) && readMs >= 0) {
        if (Math.abs(readMs - this.lastNativeTimeMs) > 250 || readMs !== this.lastNativeTimeMs) {
          this.lastNativeTimeMs = readMs;
          this.lastPerfNowMs = this.nowMs();
        }
        nativeMs = this.lastNativeTimeMs;
      }
    } catch {
      // Fallback to interpolated last known time
    }

    if (this.paused || !this.running) {
      return nativeMs;
    }
    const elapsed = Math.max(0, this.nowMs() - this.lastPerfNowMs);
    return nativeMs + Math.min(elapsed, 250);
  }

  isRunning(): boolean {
    return this.running;
  }

  private scheduleNextFrame(): void {
    if (!this.running) return;
    this.rafId = this.requestFrame(() => {
      if (!this.running) return;
      const timeMs = this.getInterpolatedTimeMs();
      this.onTick(timeMs);
      this.scheduleNextFrame();
    });
  }
}

export interface JassubInitOptions {
  canvasHeight: number;
  libassMemoryLimit: number;
  libassGlyphLimit: number;
  subContent: string;
  offscreenRender: boolean;
  useSingleThreadFallback: boolean;
  onRuntimeError?: (reason: string) => void;
}

export interface JassubInstance {
  setCurrentTime(timeSeconds: number): void;
  setTrack?(subContent: string): void;
  resize?(width: number, height: number): void;
  destroy(): Promise<void> | void;
}

export type JassubFactory = (
  options: JassubInitOptions,
) => Promise<JassubInstance> | JassubInstance;

export interface JassubAdapterOptions {
  ramTier?: RamProfileTier;
  performanceBudget?: PerformanceBudget;
  jassubFactory?: JassubFactory;
  hasSharedArrayBuffer?: boolean;
  onFallbackToVttLite?: (reason: string, cues: SubtitleCue[]) => void;
}

export function detectSharedArrayBufferSupport(): boolean {
  if (typeof SharedArrayBuffer === 'undefined') {
    return false;
  }
  const g = globalThis as unknown as { crossOriginIsolated?: boolean };
  if (typeof g.crossOriginIsolated === 'boolean') {
    return g.crossOriginIsolated;
  }
  return true;
}

/**
 * Level 1 ASS/SSA rendering adapter using `JASSUB` with budget caps,
 * single-thread fallback when `SharedArrayBuffer` is unavailable,
 * and automatic degradation to Level 2 `VTT_LITE` (`AssLiteParser`).
 */
export class JassubAdapter {
  private readonly budget: PerformanceBudget;
  private readonly jassubFactory?: JassubFactory;
  private readonly hasSharedArrayBuffer: boolean;
  private readonly onFallbackToVttLite?: (
    reason: string,
    cues: SubtitleCue[],
  ) => void;

  private instance: JassubInstance | null = null;
  private activeMode: SubtitleRenderMode = 'JASSUB';
  private fallbackReason: string | null = null;
  private fallbackCues: SubtitleCue[] = [];
  private lastSubContent = '';
  private singleThreadMode = false;

  constructor(options: JassubAdapterOptions = {}) {
    this.budget =
      options.performanceBudget ?? getPerformanceBudget(options.ramTier ?? 'MEDIUM');
    this.jassubFactory = options.jassubFactory;
    this.hasSharedArrayBuffer =
      options.hasSharedArrayBuffer ?? detectSharedArrayBufferSupport();
    this.onFallbackToVttLite = options.onFallbackToVttLite;
  }

  getActiveMode(): SubtitleRenderMode {
    return this.activeMode;
  }

  getFallbackReason(): string | null {
    return this.fallbackReason;
  }

  isSingleThreadFallback(): boolean {
    return this.singleThreadMode;
  }

  getBudget(): PerformanceBudget {
    return this.budget;
  }

  getFallbackCues(): readonly SubtitleCue[] {
    return this.fallbackCues;
  }

  async loadAssContent(
    subContent: string,
    forceVttLite = false,
  ): Promise<SubtitleRenderMode> {
    await this.destroyInstance();
    this.lastSubContent = subContent;
    this.fallbackReason = null;
    this.fallbackCues = [];

    if (forceVttLite || !this.budget.jassubDefaultEnabled) {
      return this.degradeToVttLite(
        forceVttLite ? 'FORCE_VTT_LITE' : `RAM_TIER_${this.budget.tier}`,
      );
    }

    if (!this.jassubFactory) {
      return this.degradeToVttLite('JASSUB_FACTORY_UNAVAILABLE');
    }

    this.singleThreadMode = !this.hasSharedArrayBuffer;

    try {
      const inst = await this.jassubFactory({
        canvasHeight: this.budget.jassubCanvasHeight,
        libassMemoryLimit: this.budget.jassubMemLimitMb,
        libassGlyphLimit: this.budget.jassubGlyphLimit,
        subContent,
        offscreenRender: this.hasSharedArrayBuffer,
        useSingleThreadFallback: this.singleThreadMode,
        onRuntimeError: (reason) => {
          void this.handleRuntimeFailure(reason || 'JASSUB_RUNTIME_ERROR');
        },
      });
      this.instance = inst;
      this.activeMode = 'JASSUB';
      return 'JASSUB';
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'JASSUB_INIT_FAILED';
      return this.degradeToVttLite(reason);
    }
  }

  private async handleRuntimeFailure(reason: string): Promise<void> {
    await this.destroyInstance();
    this.degradeToVttLite(reason);
  }

  private degradeToVttLite(reason: string): SubtitleRenderMode {
    this.activeMode = 'VTT_LITE';
    this.fallbackReason = reason;
    this.fallbackCues = parseAss(this.lastSubContent);
    if (this.onFallbackToVttLite) {
      this.onFallbackToVttLite(reason, this.fallbackCues);
    }
    return 'VTT_LITE';
  }

  reportBudgetExceeded(reason = 'JASSUB_BUDGET_EXCEEDED'): SubtitleRenderMode {
    void this.destroyInstance();
    return this.degradeToVttLite(reason);
  }

  updateTimeMs(positionMs: number): string | null {
    if (this.activeMode === 'JASSUB' && this.instance) {
      try {
        this.instance.setCurrentTime(Math.max(0, positionMs) / 1000);
        return null;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'JASSUB_RENDER_ERROR';
        this.degradeToVttLite(msg);
      }
    }
    if (this.activeMode === 'VTT_LITE') {
      return formatActiveCueText(this.fallbackCues, positionMs);
    }
    return null;
  }

  private async destroyInstance(): Promise<void> {
    if (!this.instance) return;
    const current = this.instance;
    this.instance = null;
    try {
      await current.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }

  async destroy(): Promise<void> {
    await this.destroyInstance();
    this.fallbackCues = [];
    this.lastSubContent = '';
  }
}

export interface SubtitleRendererOptions {
  ramTier?: RamProfileTier;
  isHdrActive?: boolean;
  jassubFactory?: JassubFactory;
  hasSharedArrayBuffer?: boolean;
  onModeChanged?: (mode: SubtitleRenderMode, reason: string | null) => void;
}

/**
 * Unified TV subtitle coordinator managing style calibration, JASSUB Level 1,
 * AssLite Level 2 (`VTT_LITE`), and native/SRT/VTT text cues (`NATIVE_TEXT`).
 */
export class SubtitleRenderer {
  private readonly jassubAdapter: JassubAdapter;
  private readonly onModeChanged?: (
    mode: SubtitleRenderMode,
    reason: string | null,
  ) => void;

  private isHdrActive: boolean;
  private mode: SubtitleRenderMode = 'NATIVE_TEXT';
  private textCues: SubtitleCue[] = [];
  private nativeCueText: string | null = null;
  private clockBridge: AvPlayClockBridge | null = null;

  constructor(options: SubtitleRendererOptions = {}) {
    this.isHdrActive = options.isHdrActive ?? false;
    this.onModeChanged = options.onModeChanged;
    this.jassubAdapter = new JassubAdapter({
      ramTier: options.ramTier,
      jassubFactory: options.jassubFactory,
      hasSharedArrayBuffer: options.hasSharedArrayBuffer,
      onFallbackToVttLite: (reason, cues) => {
        this.mode = 'VTT_LITE';
        this.textCues = cues;
        this.onModeChanged?.('VTT_LITE', reason);
      },
    });
  }

  setHdrActive(isHdrActive: boolean): void {
    this.isHdrActive = isHdrActive;
  }

  getStyleConfig(): SubtitleStyleConfig {
    return getSubtitleStyleConfig({ isHdrActive: this.isHdrActive });
  }

  getMode(): SubtitleRenderMode {
    return this.mode;
  }

  getJassubAdapter(): JassubAdapter {
    return this.jassubAdapter;
  }

  attachAvPlayClock(clockSource: AvPlayClockSource): AvPlayClockBridge {
    this.detachClock();
    this.clockBridge = new AvPlayClockBridge({
      clockSource,
      onTick: (timeMs) => {
        this.updateTimeMs(timeMs);
      },
    });
    return this.clockBridge;
  }

  detachClock(): void {
    if (this.clockBridge) {
      this.clockBridge.stop();
      this.clockBridge = null;
    }
  }

  async loadSubtitleContent(
    content: string,
    format: SubtitleFormat,
    options: { forceVttLite?: boolean } = {},
  ): Promise<SubtitleRenderMode> {
    this.nativeCueText = null;
    if (format === 'ass' || format === 'ssa') {
      const resolvedMode = await this.jassubAdapter.loadAssContent(
        content,
        Boolean(options.forceVttLite),
      );
      this.mode = resolvedMode;
      if (resolvedMode === 'VTT_LITE') {
        this.textCues = this.jassubAdapter.getFallbackCues().slice();
      } else {
        this.textCues = [];
      }
      this.onModeChanged?.(resolvedMode, this.jassubAdapter.getFallbackReason());
      return resolvedMode;
    }

    await this.jassubAdapter.destroy();
    this.mode = 'NATIVE_TEXT';
    this.textCues = parseSubtitles(content, format);
    this.onModeChanged?.('NATIVE_TEXT', null);
    return 'NATIVE_TEXT';
  }

  setNativeCueText(text: string | null): void {
    this.nativeCueText = text;
  }

  updateTimeMs(positionMs: number): string | null {
    if (this.mode === 'JASSUB') {
      const fallbackText = this.jassubAdapter.updateTimeMs(positionMs);
      if (this.jassubAdapter.getActiveMode() === 'VTT_LITE') {
        this.mode = 'VTT_LITE';
        this.textCues = this.jassubAdapter.getFallbackCues().slice();
        return fallbackText;
      }
      return null;
    }
    if (this.textCues.length > 0) {
      return formatActiveCueText(this.textCues, positionMs);
    }
    return this.nativeCueText;
  }

  async clear(): Promise<void> {
    this.detachClock();
    await this.jassubAdapter.destroy();
    this.textCues = [];
    this.nativeCueText = null;
  }
}
