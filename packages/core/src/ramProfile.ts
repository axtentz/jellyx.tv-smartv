import { RAM_PROFILE_CONSTANTS } from './constants';
import type { PerformanceBudget, RamProfileTier } from './types';

/**
 * Resolves the hardware memory tier (`LOW`, `MEDIUM`, `HIGH`) from total RAM
 * and the platform low-RAM indicator using thresholds from `spec/constants.json`.
 */
export function resolveRamProfile(
  totalRamMb: number,
  isLowRamDevice = false,
): RamProfileTier {
  if (isLowRamDevice || !Number.isFinite(totalRamMb) || totalRamMb <= RAM_PROFILE_CONSTANTS.lowMaxMb) {
    return 'LOW';
  }
  if (totalRamMb <= RAM_PROFILE_CONSTANTS.mediumMaxMb) {
    return 'MEDIUM';
  }
  return 'HIGH';
}

/**
 * Returns the memory, image, MSE buffer and JASSUB rendering budget for a RAM tier.
 */
export function getPerformanceBudget(tier: RamProfileTier): PerformanceBudget {
  const spec = RAM_PROFILE_CONSTANTS.budgets[tier];
  return {
    tier,
    posterWidth: spec.posterWidth,
    posterQuality: spec.posterQuality,
    mseMaxBufferMb: spec.mseMaxBufferMb,
    mseMaxBufferSec: spec.mseMaxBufferSec,
    jassubCanvasHeight: spec.jassubCanvasHeight,
    jassubMemLimitMb: spec.jassubMemLimitMb,
    jassubGlyphLimit: spec.jassubGlyphLimit,
    jassubDefaultEnabled: spec.jassubDefaultEnabled,
  };
}
