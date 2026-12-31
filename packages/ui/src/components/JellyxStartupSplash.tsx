import { createSignal, onCleanup, onMount, type Component } from 'solid-js';
import {
  JELLYX_BRAND_GREY,
  JELLYX_BRAND_RED,
  JellyxLogoMark,
} from './JellyxLogoMark';

export interface JellyxStartupSplashProps {
  readonly durationMs?: number;
  readonly playChime?: boolean;
  readonly subtitle?: string;
  readonly onComplete: () => void;
}

/**
 * Plays the exact JellyX "ta-tán" chord via WebAudio API, safely guarded for
 * Smart TV webviews, autoplay policies, or headless environments.
 */
export function playStartupChimeSafely(): void {
  try {
    if (typeof navigator !== 'undefined') {
      const userActivation = (
        navigator as { userActivation?: { hasBeenActive?: boolean } }
      ).userActivation;
      if (userActivation && !userActivation.hasBeenActive) {
        return;
      }
    }

    const win = globalThis as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const closeLater = () => {
      setTimeout(() => {
        try {
          void ctx.close();
        } catch {
          // Ignore close errors
        }
      }, 1000);
    };

    const scheduleChime = () => {
      try {
        const now = ctx.currentTime;

        const playNote = (
          freq: number,
          startOffset: number,
          duration: number,
          gainPeak: number,
          attack: number,
        ) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + startOffset);
          gain.gain.setValueAtTime(0.0001, now + startOffset);
          gain.gain.linearRampToValueAtTime(gainPeak, now + startOffset + attack);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + startOffset);
          osc.stop(now + startOffset + duration + 0.02);
        };

        // Hit 1 ("ta"): t=0.00s, dur=0.22s, fast exponential decay
        playNote(220.0, 0.0, 0.22, 0.18, 0.012); // A3
        playNote(330.0, 0.0, 0.22, 0.1, 0.012); // E4

        // Hit 2 ("tán"): t=0.15s, dur=0.61s, smooth exponential decay
        playNote(293.66, 0.15, 0.61, 0.16, 0.02); // D4
        playNote(440.0, 0.15, 0.61, 0.13, 0.02); // A4
        playNote(587.33, 0.15, 0.61, 0.09, 0.02); // D5
      } catch {
        // Ignore scheduling errors on restricted audio contexts
      } finally {
        closeLater();
      }
    };

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            scheduleChime();
          } else {
            closeLater();
          }
        })
        .catch(() => {
          closeLater();
        });
      return;
    }

    scheduleChime();
  } catch {
    // WebAudio blocked or unavailable on TV platform
  }
}

export const JellyxStartupSplash: Component<JellyxStartupSplashProps> = (props) => {
  const [entered, setEntered] = createSignal(false);
  const [exiting, setExiting] = createSignal(false);

  onMount(() => {
    if (props.playChime !== false) {
      playStartupChimeSafely();
    }

    const totalMs = Math.max(0, props.durationMs ?? 1520);
    const fadeOutMs = Math.min(280, Math.floor(totalMs * 0.3));
    const fadeStartMs = Math.max(0, totalMs - fadeOutMs);

    const enterTimer = setTimeout(() => {
      setEntered(true);
    }, 16);
    const fadeTimer = setTimeout(() => {
      setExiting(true);
    }, fadeStartMs);
    const completeTimer = setTimeout(() => {
      props.onComplete();
    }, totalMs);

    onCleanup(() => {
      clearTimeout(enterTimer);
      clearTimeout(fadeTimer);
      clearTimeout(completeTimer);
    });
  });

  return (
    <div
      class="jx-splash"
      role="dialog"
      aria-label="Iniciando JellyX SmartTV"
      style={{
        background:
          'radial-gradient(circle at center, rgba(224, 31, 57, 0.16) 0%, #04070B 72%)',
        opacity: exiting() ? 0 : 1,
        transition: 'opacity 280ms ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          'flex-direction': 'column',
          'align-items': 'center',
          opacity: entered() ? 1 : 0,
          transform: entered()
            ? 'translate3d(0, 0, 0) scale(1.06)'
            : 'translate3d(0, 0, 0) scale(0.72)',
          'will-change': 'transform, opacity',
          transition:
            'transform 820ms cubic-bezier(0.22, 1, 0.36, 1), opacity 460ms ease',
        }}
      >
        <JellyxLogoMark size={112} />

        <div
          style={{
            'margin-top': '18px',
            'font-size': '36px',
            'font-weight': '900',
            'letter-spacing': '0.16em',
            color: '#FFFFFF',
          }}
        >
          JELLY<span style={{ color: JELLYX_BRAND_RED }}>X</span>
        </div>
        <div
          style={{
            'margin-top': '6px',
            'font-size': '12px',
            'font-weight': '600',
            'letter-spacing': '0.24em',
            color: JELLYX_BRAND_GREY,
          }}
        >
          {props.subtitle ?? 'TV & STREAMING'}
        </div>
      </div>
    </div>
  );
};
