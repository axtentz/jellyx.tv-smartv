import { Show, type Component } from 'solid-js';
import type { RatingSummary } from '@jellyx/jellyfin';

export interface RatingsRowProps {
  readonly ratings?: Partial<RatingSummary> | null;
  readonly compact?: boolean;
  readonly variant?: 'inline' | 'overlay';
}

const iconStyle = {
  'margin-right': '4px',
  'flex-shrink': 0,
} as const;

const ImdbStarIcon: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    style={iconStyle}
  >
    <path d="M8 1.2l2.06 4.18 4.61.67-3.34 3.25.79 4.59L8 11.72l-4.12 2.17.79-4.59L1.33 6.05l4.61-.67L8 1.2z" />
  </svg>
);

const RtFreshTomatoIcon: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    style={iconStyle}
  >
    <circle cx="8" cy="9.2" r="5.5" fill="#EF4444" />
    <path
      d="M8 2.2c.4 1.1 1.4 1.7 2.6 1.8-.9.6-1.9.7-2.6.4-.7.3-1.7.2-2.6-.4 1.2-.1 2.2-.7 2.6-1.8z"
      fill="#22C55E"
    />
  </svg>
);

const RtRottenSplatIcon: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    style={iconStyle}
  >
    <path d="M8 1.6l1.4 2.5 2.8-.9-.6 2.8 2.7 1.2-2.2 2 .9 2.8-2.9-.4L8 14.4l-2.1-2.8-2.9.4.9-2.8-2.2-2 2.7-1.2-.6-2.8 2.8.9L8 1.6z" />
  </svg>
);

const RtAudiencePopcornIcon: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    style={iconStyle}
  >
    <circle cx="5.2" cy="4.4" r="1.8" fill="#FDE047" />
    <circle cx="8.1" cy="3.6" r="2" fill="#FBBF24" />
    <circle cx="10.8" cy="4.5" r="1.7" fill="#FDE047" />
    <path d="M3.4 6.2h9.2l-1.1 8H4.5l-1.1-8z" fill="#EF4444" />
    <path d="M6.1 6.2h1.4v8H6.3l-.2-8zm3.2 0h1.4l-.2 8H9.3v-8z" fill="#F8FAFC" />
  </svg>
);

/**
 * Multi-provider ratings badge strip using inline SVG icons for Smart TV compatibility:
 * - IMDb (star)
 * - TMDb (%)
 * - Rotten Tomatoes Critics (>=60% Fresh / <60% Rotten)
 * - Rotten Tomatoes Audience (%)
 */
export const RatingsRow: Component<RatingsRowProps> = (props) => {
  const imdb = () => {
    const val = props.ratings?.imdbRating;
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val.toFixed(1) : null;
  };

  const tmdb = () => {
    const val = props.ratings?.tmdbPercentage;
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.round(val) : null;
  };

  const rtCritic = () => {
    const val = props.ratings?.rtCriticPercentage;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  };

  const isRtFresh = () => {
    const pct = rtCritic();
    if (pct === null) return true;
    if (props.ratings?.rtCriticStatus) {
      return props.ratings.rtCriticStatus === 'FRESH';
    }
    return pct >= 60;
  };

  const rtAudience = () => {
    const val = props.ratings?.rtAudiencePercentage;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  };

  const hasAny = () =>
    imdb() !== null || tmdb() !== null || rtCritic() !== null || rtAudience() !== null;

  const isOverlay = () => props.variant === 'overlay';

  return (
    <Show when={hasAny()}>
      <div
        class={
          isOverlay()
            ? 'jx-ratings-row jx-card-ratings-overlay'
            : 'jx-ratings-row'
        }
        style={
          isOverlay()
            ? {
                position: 'absolute',
                left: '0',
                right: '0',
                bottom: '4px',
                padding: '14px 6px 5px 6px',
                'margin-top': '0',
                'background':
                  'linear-gradient(180deg, rgba(5, 7, 10, 0) 0%, rgba(5, 7, 10, 0.82) 48%, rgba(5, 7, 10, 0.94) 100%)',
                'z-index': '2',
                'pointer-events': 'none',
              }
            : props.compact
              ? { 'margin-top': '5px' }
              : { 'margin-top': '10px' }
        }
      >
        <Show when={imdb() !== null}>
          <span class="jx-rating-badge jx-rating-badge--imdb" title="IMDb">
            <ImdbStarIcon />
            <span>{imdb()}</span>
          </span>
        </Show>

        <Show when={tmdb() !== null}>
          <span class="jx-rating-badge jx-rating-badge--tmdb" title="TMDb">
            TMDB {tmdb()}%
          </span>
        </Show>

        <Show when={rtCritic() !== null}>
          <span
            class={`jx-rating-badge ${isRtFresh() ? 'jx-rating-badge--fresh' : 'jx-rating-badge--rotten'
              }`}
            title={isRtFresh() ? 'Rotten Tomatoes Fresco' : 'Rotten Tomatoes Podrido'}
          >
            <Show when={isRtFresh()} fallback={<RtRottenSplatIcon />}>
              <RtFreshTomatoIcon />
            </Show>
            <span>
              {rtCritic()}%
              {!props.compact ? (isRtFresh() ? ' Fresco' : ' Podrido') : ''}
            </span>
          </span>
        </Show>

        <Show when={rtAudience() !== null}>
          <span class="jx-rating-badge jx-rating-badge--audience" title="Audiencia RT">
            <RtAudiencePopcornIcon />
            <span>{rtAudience()}%</span>
          </span>
        </Show>
      </div>
    </Show>
  );
};
