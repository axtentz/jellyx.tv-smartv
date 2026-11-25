import rawConstants from '../../../spec/constants.json';
import type { RamProfileTier } from './types';

export interface RamBudgetSpec {
  readonly posterWidth: number;
  readonly posterQuality: number;
  readonly mseMaxBufferMb: number;
  readonly mseMaxBufferSec: number;
  readonly jassubCanvasHeight: number;
  readonly jassubMemLimitMb: number;
  readonly jassubGlyphLimit: number;
  readonly jassubDefaultEnabled: boolean;
}

export interface JellyxConstants {
  readonly version: string;
  readonly smartSource: {
    readonly uhdMinWidth: number;
    readonly highEndMinRamMb: number;
    readonly defaultAssumedBitrateBps: number;
    readonly bandwidthSafetyFactor: number;
  };
  readonly networkProbe: {
    readonly defaultConservativeBps: number;
    readonly minValidProbeBytes: number;
    readonly maxProbeBytes: number;
    readonly timeoutMs: number;
  };
  readonly session: {
    readonly initialBackoffMs: number;
    readonly maxBackoffMs: number;
    readonly defaultHeader: string;
    readonly concurrentKeywords: readonly string[];
    readonly unauthorizedTokens: readonly string[];
  };
  readonly segments: {
    readonly introSkipperTimeoutMs: number;
    readonly minIntroDurationMs: number;
    readonly maxIntroDurationMs: number;
    readonly defaultOutroFallbackMs: number;
    readonly tvNextEpisodeFallbackSec: number;
  };
  readonly watchdog: {
    readonly liveStallMs: number;
    readonly liveSlowFillMs: number;
    readonly vodStallMs: number;
    readonly vodSlowFillMs: number;
    readonly liveReconnectDelayMs: number;
  };
  readonly latestReleases: {
    readonly minMovieYear: number;
    readonly minSeriesYear: number;
    readonly movieMaxFutureDays: number;
    readonly seriesMaxFutureDays: number;
    readonly defaultLimit: number;
  };
  readonly ramProfiles: {
    readonly lowMaxMb: number;
    readonly mediumMaxMb: number;
    readonly budgets: Readonly<Record<RamProfileTier, RamBudgetSpec>>;
  };
  readonly epg: {
    readonly windowHours: number;
  };
  readonly ratings: {
    readonly cacheTtlDays: number;
  };
}

export const JELLYX_CONSTANTS: JellyxConstants = rawConstants;

export const SMART_SOURCE_CONSTANTS = JELLYX_CONSTANTS.smartSource;
export const NETWORK_PROBE_CONSTANTS = JELLYX_CONSTANTS.networkProbe;
export const SESSION_CONSTANTS = JELLYX_CONSTANTS.session;
export const SEGMENT_CONSTANTS = JELLYX_CONSTANTS.segments;
export const WATCHDOG_CONSTANTS = JELLYX_CONSTANTS.watchdog;
export const LATEST_RELEASES_CONSTANTS = JELLYX_CONSTANTS.latestReleases;
export const RAM_PROFILE_CONSTANTS = JELLYX_CONSTANTS.ramProfiles;
export const EPG_CONSTANTS = JELLYX_CONSTANTS.epg;
export const RATINGS_CONSTANTS = JELLYX_CONSTANTS.ratings;
