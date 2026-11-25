export type ThemeMode = 'dark' | 'light';

export type AccentColorId =
  | 'jellyfin'
  | 'netflix'
  | 'emerald'
  | 'purple'
  | 'amber';

export interface ThemeColorPalette {
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly secondary: string;
  readonly onSecondary: string;
  readonly secondaryContainer: string;
  readonly onSecondaryContainer: string;
  readonly tertiary: string;
  readonly onTertiary: string;
  readonly tertiaryContainer: string;
  readonly onTertiaryContainer: string;
  readonly error: string;
  readonly onError: string;
  readonly errorContainer: string;
  readonly onErrorContainer: string;
  readonly background: string;
  readonly onBackground: string;
  readonly surface: string;
  readonly onSurface: string;
  readonly surfaceVariant: string;
  readonly onSurfaceVariant: string;
  readonly outline: string;
  readonly outlineVariant: string;
  readonly scrim: string;
  readonly inverseSurface: string;
  readonly inverseOnSurface: string;
  readonly inversePrimary: string;
  readonly surfaceDim: string;
  readonly surfaceBright: string;
  readonly surfaceContainerLowest: string;
  readonly surfaceContainerLow: string;
  readonly surfaceContainer: string;
  readonly surfaceContainerHigh: string;
  readonly surfaceContainerHighest: string;
  readonly yellow: string;
}

export interface AccentPaletteSpec {
  readonly id: AccentColorId;
  readonly label: string;
  readonly primaryDark: string;
  readonly onPrimaryDark: string;
  readonly primaryLight: string;
  readonly onPrimaryLight: string;
}

export interface ThemeSpacings {
  readonly default: number;
  readonly extraSmall: number;
  readonly small: number;
  readonly medium: number;
  readonly large: number;
  readonly extraLarge: number;
}

export interface ResolvedThemeTokens {
  readonly mode: ThemeMode;
  readonly accent: AccentColorId;
  readonly isHdrActive: boolean;
  readonly colors: ThemeColorPalette;
  readonly subtitleColor: string;
  readonly hudTextColor: string;
  readonly spacings: ThemeSpacings;
}

/**
 * Luminance-dimmed neutral white (`#D8D8D8`) for subtitles and player HUD on HDR OLED panels
 * to prevent blinding peak-white blooms in dark rooms.
 */
export const HDR_OLED_DIMMED_TEXT = '#D8D8D8' as const;
export const HDR_OLED_DIMMED_SUBTITLE = HDR_OLED_DIMMED_TEXT;
export const HDR_OLED_DIMMED_HUD = HDR_OLED_DIMMED_TEXT;

export const OLED_DARK_COLORS: ThemeColorPalette = {
  primary: '#A4C9FE',
  onPrimary: '#00315C',
  primaryContainer: '#1F4876',
  onPrimaryContainer: '#D3E3FF',
  secondary: '#BCC7DB',
  onSecondary: '#263141',
  secondaryContainer: '#3C4758',
  onSecondaryContainer: '#D8E3F8',
  tertiary: '#D9BDE3',
  onTertiary: '#3C2947',
  tertiaryContainer: '#543F5E',
  onTertiaryContainer: '#F5D9FF',
  error: '#FFB4AB',
  onError: '#690005',
  errorContainer: '#93000A',
  onErrorContainer: '#FFDAD6',
  background: '#05070A',
  onBackground: '#E6E8EE',
  surface: '#05070A',
  onSurface: '#E6E8EE',
  surfaceVariant: '#1E222B',
  onSurfaceVariant: '#C3C6CF',
  outline: '#8D9199',
  outlineVariant: '#2B303B',
  scrim: '#000000',
  inverseSurface: '#E1E2E8',
  inverseOnSurface: '#2E3035',
  inversePrimary: '#3A608F',
  surfaceDim: '#05070A',
  surfaceBright: '#1C2029',
  surfaceContainerLowest: '#020305',
  surfaceContainerLow: '#0B0E14',
  surfaceContainer: '#10141C',
  surfaceContainerHigh: '#171C26',
  surfaceContainerHighest: '#202633',
  yellow: '#F2C94C',
};

export const HIGH_CONTRAST_LIGHT_COLORS: ThemeColorPalette = {
  primary: '#3A608F',
  onPrimary: '#FFFFFF',
  primaryContainer: '#D3E3FF',
  onPrimaryContainer: '#001C39',
  secondary: '#545F70',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#D8E3F8',
  onSecondaryContainer: '#111C2B',
  tertiary: '#6D5677',
  onTertiary: '#FFFFFF',
  tertiaryContainer: '#F5D9FF',
  onTertiaryContainer: '#261430',
  error: '#BA1A1A',
  onError: '#FFFFFF',
  errorContainer: '#FFDAD6',
  onErrorContainer: '#410002',
  background: '#F8F9FF',
  onBackground: '#191C20',
  surface: '#F8F9FF',
  onSurface: '#191C20',
  surfaceVariant: '#DFE2EB',
  onSurfaceVariant: '#43474E',
  outline: '#73777F',
  outlineVariant: '#C3C6CF',
  scrim: '#000000',
  inverseSurface: '#2E3035',
  inverseOnSurface: '#EFF0F7',
  inversePrimary: '#A4C9FE',
  surfaceDim: '#D8DAE0',
  surfaceBright: '#F8F9FF',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#F2F3FA',
  surfaceContainer: '#EDEDF4',
  surfaceContainerHigh: '#E7E8EE',
  surfaceContainerHighest: '#E1E2E8',
  yellow: '#F2C94C',
};

export const ACCENT_PALETTES: Readonly<Record<AccentColorId, AccentPaletteSpec>> = {
  jellyfin: {
    id: 'jellyfin',
    label: 'Jellyfin Blue',
    primaryDark: OLED_DARK_COLORS.primary,
    onPrimaryDark: OLED_DARK_COLORS.onPrimary,
    primaryLight: HIGH_CONTRAST_LIGHT_COLORS.primary,
    onPrimaryLight: HIGH_CONTRAST_LIGHT_COLORS.onPrimary,
  },
  netflix: {
    id: 'netflix',
    label: 'Netflix Red',
    primaryDark: '#E50914',
    onPrimaryDark: '#FFFFFF',
    primaryLight: '#D30813',
    onPrimaryLight: '#FFFFFF',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    primaryDark: '#10B981',
    onPrimaryDark: '#002116',
    primaryLight: '#059669',
    onPrimaryLight: '#FFFFFF',
  },
  purple: {
    id: 'purple',
    label: 'Purple',
    primaryDark: '#AA5CC3',
    onPrimaryDark: '#FFFFFF',
    primaryLight: '#8B3FA8',
    onPrimaryLight: '#FFFFFF',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    primaryDark: '#F59E0B',
    onPrimaryDark: '#281800',
    primaryLight: '#D97706',
    onPrimaryLight: '#FFFFFF',
  },
};

export const THEME_SPACINGS: ThemeSpacings = {
  default: 24,
  extraSmall: 4,
  small: 8,
  medium: 16,
  large: 32,
  extraLarge: 64,
};

export function getAccentPalette(key?: string | null): AccentPaletteSpec {
  const normalized = (key ?? '').trim().toLowerCase() as AccentColorId;
  return ACCENT_PALETTES[normalized] ?? ACCENT_PALETTES.jellyfin;
}

export function resolveThemeTokens(options: {
  mode?: ThemeMode;
  accent?: AccentColorId | string | null;
  isHdrActive?: boolean;
} = {}): ResolvedThemeTokens {
  const mode: ThemeMode = options.mode ?? 'dark';
  const accentSpec = getAccentPalette(options.accent);
  const isHdrActive = options.isHdrActive ?? false;
  const base = mode === 'dark' ? OLED_DARK_COLORS : HIGH_CONTRAST_LIGHT_COLORS;

  const colors: ThemeColorPalette = {
    ...base,
    primary: mode === 'dark' ? accentSpec.primaryDark : accentSpec.primaryLight,
    onPrimary:
      mode === 'dark' ? accentSpec.onPrimaryDark : accentSpec.onPrimaryLight,
  };

  return {
    mode,
    accent: accentSpec.id,
    isHdrActive,
    colors,
    subtitleColor: isHdrActive ? HDR_OLED_DIMMED_SUBTITLE : '#FFFFFF',
    hudTextColor: isHdrActive ? HDR_OLED_DIMMED_HUD : colors.onSurface,
    spacings: THEME_SPACINGS,
  };
}
