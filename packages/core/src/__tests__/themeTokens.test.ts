import { describe, expect, it } from 'vitest';
import {
  ACCENT_PALETTES,
  getAccentPalette,
  HDR_OLED_DIMMED_HUD,
  HDR_OLED_DIMMED_SUBTITLE,
  HDR_OLED_DIMMED_TEXT,
  HIGH_CONTRAST_LIGHT_COLORS,
  OLED_DARK_COLORS,
  resolveThemeTokens,
  THEME_SPACINGS,
} from '../index';

describe('themeTokens', () => {
  it('defines OLED dark surfaces and high-contrast light colors', () => {
    expect(OLED_DARK_COLORS.background).toBe('#05070A');
    expect(OLED_DARK_COLORS.surface).toBe('#05070A');
    expect(OLED_DARK_COLORS.surfaceContainer).toBe('#10141C');

    expect(HIGH_CONTRAST_LIGHT_COLORS.background).toBe('#F8F9FF');
    expect(HIGH_CONTRAST_LIGHT_COLORS.onBackground).toBe('#191C20');
  });

  it('exposes all 5 accent palettes and HDR OLED dimming constant #D8D8D8', () => {
    expect(Object.keys(ACCENT_PALETTES)).toEqual([
      'jellyfin',
      'netflix',
      'emerald',
      'purple',
      'amber',
    ]);
    expect(getAccentPalette('netflix').primaryDark).toBe('#E50914');
    expect(getAccentPalette('unknown').id).toBe('jellyfin');

    expect(HDR_OLED_DIMMED_TEXT).toBe('#D8D8D8');
    expect(HDR_OLED_DIMMED_SUBTITLE).toBe('#D8D8D8');
    expect(HDR_OLED_DIMMED_HUD).toBe('#D8D8D8');
  });

  it('resolves theme tokens with accent overrides and HDR dimming', () => {
    const hdrDark = resolveThemeTokens({
      mode: 'dark',
      accent: 'emerald',
      isHdrActive: true,
    });
    expect(hdrDark.colors.background).toBe('#05070A');
    expect(hdrDark.colors.primary).toBe('#10B981');
    expect(hdrDark.subtitleColor).toBe('#D8D8D8');
    expect(hdrDark.hudTextColor).toBe('#D8D8D8');
    expect(hdrDark.spacings).toEqual(THEME_SPACINGS);

    const sdrLight = resolveThemeTokens({
      mode: 'light',
      accent: 'amber',
      isHdrActive: false,
    });
    expect(sdrLight.colors.background).toBe('#F8F9FF');
    expect(sdrLight.colors.primary).toBe('#D97706');
    expect(sdrLight.subtitleColor).toBe('#FFFFFF');
    expect(sdrLight.hudTextColor).toBe('#191C20');
  });
});
