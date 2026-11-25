import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPerformanceBudget } from '@jellyx/core';
import {
  AvPlayClockBridge,
  getSubtitleStyleConfig,
  JassubAdapter,
  SubtitleRenderer,
  TV_SUBTITLE_BOTTOM_PERCENT,
  TV_SUBTITLE_HDR_COLOR,
  TV_SUBTITLE_SCALE,
  TV_SUBTITLE_SDR_COLOR,
  type JassubInitOptions,
  type JassubInstance,
} from '../subtitles/subtitleRenderer';

const SAMPLE_ASS = [
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8\\c&HFFFFFF&}Subtítulo de prueba',
].join('\n');

describe('subtitleRenderer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('calibrates TV subtitle style with 0.85 scale, 3% bottom, transparent bg, and HDR #D8D8D8 vs SDR #FFFFFF', () => {
    const sdr = getSubtitleStyleConfig({ isHdrActive: false });
    expect(sdr.color).toBe(TV_SUBTITLE_SDR_COLOR);
    expect(sdr.color).toBe('#FFFFFF');
    expect(sdr.scale).toBe(TV_SUBTITLE_SCALE);
    expect(sdr.scale).toBe(0.85);
    expect(sdr.bottomPercent).toBe(TV_SUBTITLE_BOTTOM_PERCENT);
    expect(sdr.bottomPercent).toBe(3);
    expect(sdr.backgroundColor).toBe('transparent');
    expect(sdr.textShadow).toContain('#000000');

    const hdr = getSubtitleStyleConfig({ isHdrActive: true });
    expect(hdr.color).toBe(TV_SUBTITLE_HDR_COLOR);
    expect(hdr.color).toBe('#D8D8D8');
    expect(hdr.isHdrActive).toBe(true);
  });

  it('AvPlayClockBridge syncs avplay.getCurrentTime() with animation frames and interpolates', () => {
    vi.useFakeTimers();
    let nativeMs = 10_000;
    const ticks: number[] = [];
    const scheduled = new Map<number, () => void>();
    let nextId = 1;

    const bridge = new AvPlayClockBridge({
      clockSource: { getCurrentTime: () => nativeMs },
      onTick: (ms) => ticks.push(ms),
      nowMs: () => Date.now(),
      requestFrame: (cb) => {
        const id = nextId++;
        scheduled.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        scheduled.delete(id);
      },
    });

    bridge.start();
    expect(bridge.isRunning()).toBe(true);

    vi.advanceTimersByTime(16);
    const firstFrame = scheduled.get(1);
    scheduled.delete(1);
    firstFrame?.();

    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toBe(10_016);

    nativeMs = 10_250;
    const secondFrame = scheduled.get(2);
    scheduled.delete(2);
    secondFrame?.();
    expect(ticks[1]).toBe(10_250);

    bridge.setPaused(true);
    vi.advanceTimersByTime(100);
    expect(bridge.getInterpolatedTimeMs()).toBe(10_250);

    bridge.stop();
    expect(bridge.isRunning()).toBe(false);
  });

  it('JassubAdapter configures budget + single-thread fallback without SharedArrayBuffer and degrades Level 1 -> Level 2 VTT_LITE', async () => {
    const highBudget = getPerformanceBudget('HIGH');
    let capturedOpts: JassubInitOptions | null = null;
    const jassubInst: JassubInstance = {
      setCurrentTime: vi.fn(),
      destroy: vi.fn(),
    };

    const onFallback = vi.fn();
    const adapter = new JassubAdapter({
      ramTier: 'HIGH',
      hasSharedArrayBuffer: false,
      jassubFactory: (opts) => {
        capturedOpts = opts;
        return jassubInst;
      },
      onFallbackToVttLite: onFallback,
    });

    const mode = await adapter.loadAssContent(SAMPLE_ASS);
    expect(mode).toBe('JASSUB');
    expect(capturedOpts).not.toBeNull();
    expect(capturedOpts!.canvasHeight).toBe(highBudget.jassubCanvasHeight);
    expect(capturedOpts!.libassMemoryLimit).toBe(highBudget.jassubMemLimitMb);
    expect(capturedOpts!.libassGlyphLimit).toBe(highBudget.jassubGlyphLimit);
    expect(capturedOpts!.useSingleThreadFallback).toBe(true);
    expect(capturedOpts!.offscreenRender).toBe(false);

    adapter.updateTimeMs(2000);
    expect(jassubInst.setCurrentTime).toHaveBeenCalledWith(2);

    // Simulate runtime failure / budget exceeded -> degrades Level 1 -> Level 2 VTT_LITE
    const degradedMode = adapter.reportBudgetExceeded('WASM_OOM');
    expect(degradedMode).toBe('VTT_LITE');
    expect(adapter.getActiveMode()).toBe('VTT_LITE');
    expect(adapter.getFallbackReason()).toBe('WASM_OOM');
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(adapter.updateTimeMs(2000)).toBe('Subtítulo de prueba');
  });

  it('SubtitleRenderer automatically degrades to VTT_LITE on LOW RAM tier or Jassub init failure', async () => {
    const renderer = new SubtitleRenderer({
      ramTier: 'MEDIUM',
      isHdrActive: true,
      jassubFactory: () => {
        throw new Error('WASM init failed');
      },
    });

    const mode = await renderer.loadSubtitleContent(SAMPLE_ASS, 'ass');
    expect(mode).toBe('VTT_LITE');
    expect(renderer.getStyleConfig().color).toBe('#D8D8D8');
    expect(renderer.updateTimeMs(2500)).toBe('Subtítulo de prueba');
  });
});
