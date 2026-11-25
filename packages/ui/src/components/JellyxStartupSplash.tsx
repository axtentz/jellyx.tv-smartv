import { onCleanup, onMount, type Component } from 'solid-js';
import { JellyxLoadingLogo } from './JellyxLoadingLogo';

export interface JellyxStartupSplashProps {
  readonly durationMs?: number;
  readonly playChime?: boolean;
  readonly subtitle?: string;
  readonly onComplete: () => void;
}

/**
 * Plays a gentle dual-tone startup chime via WebAudio API, safely guarded for
 * Smart TV webviews or headless environments without audio unlock.
 */
export function playStartupChimeSafely(): void {
  try {
    const win = globalThis as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playNote = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playNote(392.0, 0.0, 0.35, 0.06); // G4
    playNote(523.25, 0.14, 0.5, 0.08); // C5

    setTimeout(() => {
      try {
        void ctx.close();
      } catch {
        // Ignore close errors
      }
    }, 900);
  } catch {
    // WebAudio blocked or unavailable on TV platform
  }
}

export const JellyxStartupSplash: Component<JellyxStartupSplashProps> = (props) => {
  onMount(() => {
    if (props.playChime !== false) {
      playStartupChimeSafely();
    }
    const timer = setTimeout(() => {
      props.onComplete();
    }, props.durationMs ?? 1100);

    onCleanup(() => {
      clearTimeout(timer);
    });
  });

  return (
    <div class="jx-splash" role="dialog" aria-label="Iniciando Jellyx SmartTV">
      <JellyxLoadingLogo size={76} />
      <div
        style={{
          'margin-top': '22px',
          'font-size': '34px',
          'font-weight': '900',
          'letter-spacing': '0.08em',
        }}
      >
        JELLYX<span style={{ color: 'var(--jx-primary)' }}>.TV</span>
      </div>
      <div
        style={{
          'margin-top': '8px',
          'font-size': '14px',
          color: '#9CA3AF',
        }}
      >
        {props.subtitle ?? 'Smart TV 10-Foot Experience'}
      </div>
    </div>
  );
};
