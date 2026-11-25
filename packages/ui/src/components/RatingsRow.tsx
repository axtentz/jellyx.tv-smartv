import { Show, type Component } from 'solid-js';
import type { RatingSummary } from '@jellyx/jellyfin';

export interface RatingsRowProps {
  readonly ratings?: Partial<RatingSummary> | null;
  readonly compact?: boolean;
}

/**
 * Multi-provider ratings badge strip:
 * - IMDb (`★`)
 * - TMDb (`%`)
 * - Rotten Tomatoes Critics (`>=60%` Fresh / `<60%` Rotten)
 * - Rotten Tomatoes Audience (`%`)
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

  return (
    <Show when={hasAny()}>
      <div
        class="jx-ratings-row"
        style={props.compact ? { 'margin-top': '5px' } : { 'margin-top': '10px' }}
      >
        <Show when={imdb() !== null}>
          <span class="jx-rating-badge jx-rating-badge--imdb" title="IMDb">
            ★ {imdb()}
          </span>
        </Show>

        <Show when={tmdb() !== null}>
          <span class="jx-rating-badge jx-rating-badge--tmdb" title="TMDb">
            TMDB {tmdb()}%
          </span>
        </Show>

        <Show when={rtCritic() !== null}>
          <span
            class={`jx-rating-badge ${
              isRtFresh() ? 'jx-rating-badge--fresh' : 'jx-rating-badge--rotten'
            }`}
            title={isRtFresh() ? 'Rotten Tomatoes Fresco' : 'Rotten Tomatoes Podrido'}
          >
            {isRtFresh() ? '🍅' : '🤢'} {rtCritic()}%
            {!props.compact ? (isRtFresh() ? ' Fresco' : ' Podrido') : ''}
          </span>
        </Show>

        <Show when={rtAudience() !== null}>
          <span class="jx-rating-badge jx-rating-badge--audience" title="Audiencia RT">
            🍿 {rtAudience()}%
          </span>
        </Show>
      </div>
    </Show>
  );
};
