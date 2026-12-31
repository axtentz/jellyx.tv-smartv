import { Show, createEffect, createSignal, type Component } from 'solid-js';
import type { PerformanceBudget } from '@jellyx/core';
import type { BaseItemDto, JellyfinClient, RatingSummary } from '@jellyx/jellyfin';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import type { NavRect, SpatialNavigationEngine } from '../spatial/spatialNav';
import { mergeCardRatings } from '../utils/ratingsEnricher';
import { buildPosterUrl, computeWatchedProgress } from '../utils/uiHelpers';
import { IconCheck } from './JellyxIcons';
import { RatingsRow } from './RatingsRow';

export interface ItemCardProps {
  readonly id: string;
  readonly group: string;
  readonly item: BaseItemDto;
  readonly client: JellyfinClient;
  readonly budget: PerformanceBudget;
  readonly ratings?: Partial<RatingSummary> | null;
  readonly landscape?: boolean;
  readonly rect?: () => NavRect | null;
  readonly nav?: SpatialNavigationEngine;
  readonly onFocus?: () => void;
  readonly onSelect: (item: BaseItemDto) => void;
}

/**
 * 10-foot poster card with RAM-profile WebP sizing, progress bar, watched checkmark,
 * RatingsRow, D-pad spatial focus, and Magic Remote hover/click sync.
 */
export const ItemCard: Component<ItemCardProps> = (props) => {
  const spatial = useSpatialFocusable({
    id: props.id,
    group: props.group,
    rect: props.rect,
    nav: props.nav,
    onFocus: props.onFocus,
    onSelect: () => props.onSelect(props.item),
  });

  const posterUrl = () =>
    buildPosterUrl(
      props.client,
      props.item,
      props.budget,
      props.landscape ? 'Thumb' : 'Primary',
    );

  const [imgFailed, setImgFailed] = createSignal(false);
  createEffect(() => {
    posterUrl();
    setImgFailed(false);
  });

  const progress = () => computeWatchedProgress(props.item);
  const isPlayed = () => Boolean(props.item.UserData?.Played);

  const subtitleText = () => {
    if (props.item.Type === 'Episode' && props.item.SeriesName) {
      const s = props.item.ParentIndexNumber;
      const e = props.item.IndexNumber;
      const code = s != null && e != null ? `T${s} · E${e}` : '';
      return code ? `${props.item.SeriesName} · ${code}` : props.item.SeriesName;
    }
    if (props.item.ProductionYear) {
      return String(props.item.ProductionYear);
    }
    return props.item.Type === 'Series' ? 'Serie' : 'Película';
  };

  const effectiveRatings = (): Partial<RatingSummary> =>
    mergeCardRatings(props.item, props.ratings);

  return (
    <div
      ref={spatial.setRef}
      tabIndex={-1}
      role="button"
      aria-label={props.item.Name}
      class={`jx-card ${props.landscape ? 'jx-card--landscape' : ''} ${
        spatial.isFocused() ? 'jx-card--focused' : ''
      }`}
      onMouseEnter={spatial.onMouseEnter}
      onClick={spatial.onClick}
    >
      <div class="jx-card-poster-wrap">
        <Show
          when={!imgFailed() ? posterUrl() : null}
          fallback={<div class="jx-card-placeholder">{props.item.Name}</div>}
        >
          {(url) => (
            <img
              class="jx-card-poster"
              src={url()}
              alt={props.item.Name}
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
            />
          )}
        </Show>

        <Show when={isPlayed()}>
          <div class="jx-card-watched" title="Visto">
            <IconCheck size={14} />
          </div>
        </Show>

        <RatingsRow ratings={effectiveRatings()} compact variant="overlay" />

        <Show when={progress() > 0 && !isPlayed()}>
          <div class="jx-card-progress-track">
            <div
              class="jx-card-progress-fill"
              style={{ width: `${Math.max(4, Math.round(progress() * 100))}%` }}
            />
          </div>
        </Show>
      </div>

      <div class="jx-card-body">
        <div class="jx-card-title">{props.item.Name}</div>
        <div class="jx-card-subtitle">{subtitleText()}</div>
      </div>
    </div>
  );
};
