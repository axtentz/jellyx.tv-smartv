import { describe, expect, it } from 'vitest';
import { getPerformanceBudget, resolveRamProfile } from '../index';

describe('ramProfile', () => {
  it('resolves LOW, MEDIUM and HIGH tiers accurately', () => {
    expect(resolveRamProfile(1024, false)).toBe('LOW');
    expect(resolveRamProfile(1536, false)).toBe('LOW');
    expect(resolveRamProfile(4096, true)).toBe('LOW');
    expect(resolveRamProfile(0, false)).toBe('LOW');

    expect(resolveRamProfile(1537, false)).toBe('MEDIUM');
    expect(resolveRamProfile(2048, false)).toBe('MEDIUM');
    expect(resolveRamProfile(3499, false)).toBe('MEDIUM');

    expect(resolveRamProfile(3500, false)).toBe('HIGH');
    expect(resolveRamProfile(6144, false)).toBe('HIGH');
  });

  it('returns performance budgets aligned with spec/constants.json', () => {
    expect(getPerformanceBudget('LOW')).toEqual({
      tier: 'LOW',
      posterWidth: 260,
      posterQuality: 80,
      mseMaxBufferMb: 15,
      mseMaxBufferSec: 12,
      jassubCanvasHeight: 720,
      jassubMemLimitMb: 20,
      jassubGlyphLimit: 500,
      jassubDefaultEnabled: false,
    });

    expect(getPerformanceBudget('MEDIUM')).toEqual({
      tier: 'MEDIUM',
      posterWidth: 340,
      posterQuality: 85,
      mseMaxBufferMb: 20,
      mseMaxBufferSec: 15,
      jassubCanvasHeight: 1080,
      jassubMemLimitMb: 32,
      jassubGlyphLimit: 1000,
      jassubDefaultEnabled: true,
    });

    expect(getPerformanceBudget('HIGH')).toEqual({
      tier: 'HIGH',
      posterWidth: 420,
      posterQuality: 90,
      mseMaxBufferMb: 30,
      mseMaxBufferSec: 20,
      jassubCanvasHeight: 1080,
      jassubMemLimitMb: 48,
      jassubGlyphLimit: 2000,
      jassubDefaultEnabled: true,
    });
  });
});
