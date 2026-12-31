import { createRoot } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { getPerformanceBudget } from '@jellyx/core';
import type { UiPreferencesService, UserPreferences } from '../serviceContracts';
import { DEFAULT_USER_PREFERENCES, createAppStore } from '../state/appStore';
import { computeVirtualRowWindow, getRowOverscanForTier } from '../components/VirtualRow';
import { computeVirtualGridWindow, getGridRowOverscanForTier } from '../components/VirtualGrid';

describe('appStore', () => {
  it('switches theme mode, accent palettes (5 accents), and HDR OLED subtitle dimming', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });

      expect(store.state.themeMode).toBe('dark');
      expect(store.state.accent).toBe('jellyfin');
      expect(store.resolvedTheme().colors.background).toBe('#05070A');
      expect(store.resolvedTheme().subtitleColor).toBe('#FFFFFF');

      store.setAccent('netflix');
      expect(store.resolvedTheme().colors.primary).toBe('#E50914');

      store.setAccent('emerald');
      expect(store.resolvedTheme().colors.primary).toBe('#10B981');

      store.setAccent('purple');
      expect(store.resolvedTheme().colors.primary).toBe('#AA5CC3');

      store.setAccent('amber');
      expect(store.resolvedTheme().colors.primary).toBe('#F59E0B');

      store.setThemeMode('light');
      expect(store.resolvedTheme().colors.background).toBe('#F8F9FF');
      expect(store.resolvedTheme().colors.primary).toBe('#D97706');

      store.setHdrActive(true);
      expect(store.resolvedTheme().subtitleColor).toBe('#D8D8D8');
      expect(store.resolvedTheme().hudTextColor).toBe('#D8D8D8');

      dispose();
    });
  });

  it('enforces isPlatformFilterLocked on platform shortcuts until explicitly unlocked', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });

      expect(store.state.isPlatformFilterLocked).toBe(false);

      store.openPlatformShortcut('disney');
      expect(store.state.currentRoute.name).toBe('search');
      expect(store.state.activeTab).toBe('search');
      expect(store.state.isPlatformFilterLocked).toBe(true);
      expect(store.state.activePlatformId).toBe('disney');
      expect(store.state.searchQuery).toBe('Disney+');

      // While locked, direct text changes are ignored (D-pad IME protection)
      store.setSearchQuery('Random text');
      expect(store.state.searchQuery).toBe('Disney+');
      expect(store.state.activePlatformId).toBe('disney');

      // Clicking "Búsqueda libre" unlocks and clears filter
      store.unlockPlatformFilter();
      expect(store.state.isPlatformFilterLocked).toBe(false);
      expect(store.state.activePlatformId).toBeNull();
      expect(store.state.searchQuery).toBe('');

      // Free search now works and detects platform alias if typed
      store.setSearchQuery('Netflix');
      expect(store.state.searchQuery).toBe('Netflix');
      expect(store.state.activePlatformId).toBe('netflix');

      dispose();
    });
  });

  it('makes blocking ConcurrentScreenAlert non-evadible via Back, navigation, or unconfirmed dismiss', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });

      store.navigate({
        name: 'detail',
        itemId: 'movie-1',
        itemKind: 'Movie',
      });
      expect(store.state.currentRoute.name).toBe('detail');

      store.showConcurrentAlert({
        header: 'Límite de pantallas alcanzado',
        text: 'Has superado el límite de 2 pantallas simultáneas.',
        isBlocking: true,
      });

      expect(store.state.concurrentAlert.visible).toBe(true);
      expect(store.state.concurrentAlert.isBlocking).toBe(true);

      // Back button must NOT close blocking concurrent alert or pop route
      expect(store.goBack()).toBe(false);
      expect(store.state.concurrentAlert.visible).toBe(true);
      expect(store.state.currentRoute.name).toBe('detail');

      // Navigation and tab switching are blocked while blocking alert is active
      store.navigate({ name: 'settings' });
      expect(store.state.currentRoute.name).toBe('detail');
      store.selectTab('livetv');
      expect(store.state.currentRoute.name).toBe('detail');

      // Unconfirmed dismiss fails
      expect(store.dismissConcurrentAlert(false)).toBe(false);
      expect(store.state.concurrentAlert.visible).toBe(true);

      // Confirmed via "Entendido · Salir" button succeeds
      expect(store.dismissConcurrentAlert(true)).toBe(true);
      expect(store.state.concurrentAlert.visible).toBe(false);

      // Now Back works normally
      expect(store.goBack()).toBe(true);
      expect(store.state.currentRoute.name).toBe('home');

      // Non-blocking warning alert CAN be dismissed via Back
      store.showConcurrentAlert({
        header: 'Advertencia',
        text: 'Quedan pocas pantallas disponibles.',
        isBlocking: false,
      });
      expect(store.goBack()).toBe(true);
      expect(store.state.concurrentAlert.visible).toBe(false);

      dispose();
    });
  });

  it('maintains route back stack history and tabBeforeSearch restoration', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });

      store.selectTab('livetv');
      expect(store.state.currentRoute.name).toBe('livetv');

      store.navigate({ name: 'detail', itemId: 'show-99', itemKind: 'Series' });
      store.navigate({ name: 'settings' });
      expect(store.state.backStack.length).toBe(2);

      expect(store.goBack()).toBe(true);
      expect(store.state.currentRoute.name).toBe('detail');

      expect(store.goBack()).toBe(true);
      expect(store.state.currentRoute.name).toBe('livetv');
      expect(store.state.activeTab).toBe('livetv');

      // Root back stack is empty
      expect(store.goBack()).toBe(false);

      // Opening search from livetv remembers tabBeforeSearch
      store.selectTab('search');
      expect(store.state.tabBeforeSearch).toBe('livetv');
      expect(store.goBack()).toBe(true);
      expect(store.state.activeTab).toBe('livetv');

      dispose();
    });
  });

  it('computes RAM-tier virtualization overscan budgets accurately', () => {
    const lowBudget = getPerformanceBudget('LOW');
    const highBudget = getPerformanceBudget('HIGH');

    expect(getRowOverscanForTier(lowBudget.tier)).toBe(2);
    expect(getRowOverscanForTier(highBudget.tier)).toBe(6);

    const lowWin = computeVirtualRowWindow({
      totalItems: 200,
      scrollX: 0,
      viewportWidth: 1000,
      itemStride: 200,
      overscan: getRowOverscanForTier(lowBudget.tier),
    });
    expect(lowWin.startIndex).toBe(0);
    expect(lowWin.endIndex).toBe(7); // 5 visible + 2 overscan

    expect(getGridRowOverscanForTier(lowBudget.tier)).toBe(1);
    const gridWin = computeVirtualGridWindow({
      totalItems: 100,
      columns: 5,
      rowHeight: 300,
      rowGap: 20,
      scrollTop: 0,
      viewportHeight: 640,
      rowOverscan: getGridRowOverscanForTier(lowBudget.tier),
    });
    expect(gridWin.startIndex).toBe(0);
    expect(gridWin.endIndex).toBe(19); // rows 0..3 => 4 rows * 5 cols = 20 items
    expect(gridWin.totalHeight).toBe(20 * 320);
  });

  it('hydrates UserPreferences and auto-saves preference setters via UiPreferencesService', async () => {
    const stored: Partial<UserPreferences> = {
      themeMode: 'light',
      accent: 'emerald',
      subtitleAssMode: 'vtt_lite',
      seekIncrementSec: 30,
      autoSkipIntro: true,
      homeShowLiveTv: false,
      librarySortOrder: 'Descending',
    };
    const save = vi.fn(async (patch: Partial<UserPreferences>) => {
      Object.assign(stored, patch);
    });
    const load = vi.fn(async () => ({ ...stored }));
    const preferencesService: UiPreferencesService = { load, save };

    let resolveSync: (() => void) | undefined;
    const done = new Promise<void>((resolve) => {
      resolveSync = resolve;
    });

    createRoot((dispose) => {
      const store = createAppStore({
        initialRoute: { name: 'home' },
        initialPreferences: {
          themeMode: 'light',
          seekIncrementSec: 15,
        },
        preferencesService,
      });

      expect(store.state.themeMode).toBe('light');
      expect(store.state.preferences.seekIncrementSec).toBe(15);
      expect(store.state.preferences.homeShowContinueWatching).toBe(
        DEFAULT_USER_PREFERENCES.homeShowContinueWatching,
      );

      // Mutate accent before async load resolves -> dirty key must not be overwritten
      store.setAccent('purple');
      expect(store.state.accent).toBe('purple');
      expect(store.state.preferences.accent).toBe('purple');
      expect(save).toHaveBeenCalledWith({ accent: 'purple' });

      void Promise.resolve().then(() => {
        expect(load).toHaveBeenCalledTimes(1);
        expect(store.state.accent).toBe('purple');
        expect(store.state.subtitleAssMode).toBe('vtt_lite');
        expect(store.state.preferences.seekIncrementSec).toBe(30);
        expect(store.state.preferences.autoSkipIntro).toBe(true);
        expect(store.state.preferences.homeShowLiveTv).toBe(false);
        expect(store.state.preferences.librarySortOrder).toBe('Descending');

        store.setThemeMode('dark');
        store.setSubtitleAssMode('auto');
        store.setPreference('autoSkipOutro', true);
        store.updatePreferences({
          preferredAudioLanguage: 'spa',
          librarySortBy: 'DateCreated',
        });

        expect(store.state.themeMode).toBe('dark');
        expect(store.state.subtitleAssMode).toBe('auto');
        expect(store.state.preferences.autoSkipOutro).toBe(true);
        expect(store.state.preferences.preferredAudioLanguage).toBe('spa');
        expect(store.state.preferences.librarySortBy).toBe('DateCreated');
        expect(save).toHaveBeenCalledWith({ themeMode: 'dark' });
        expect(save).toHaveBeenCalledWith({ subtitleAssMode: 'auto' });
        expect(save).toHaveBeenCalledWith({ autoSkipOutro: true });
        expect(save).toHaveBeenCalledWith({
          preferredAudioLanguage: 'spa',
          librarySortBy: 'DateCreated',
        });

        dispose();
        resolveSync?.();
      });
    });

    await done;
  });

  it('does not unconditionally enable isHdrActive in setPlatformInfo() when device has HDR capabilities', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      expect(store.state.isHdrActive).toBe(false);

      store.setPlatformInfo({
        platformId: 'webos',
        displayName: 'LG OLED TV',
        capabilities: {
          supportsDolbyVision: true,
          supportsHdr10Plus: true,
          supportsHdr10: true,
          supports4kHevcHw: true,
          isLowRamDevice: false,
          totalRamMb: 4096,
          supportsTrueHd: true,
          supportsDts: true,
          supportsAtmos: true,
          requiresMp4ForDolbyVision: true,
        },
      });

      expect(store.state.isHdrActive).toBe(false);
      expect(store.state.platformState.capabilities.supportsDolbyVision).toBe(true);
      expect(store.state.platformState.ramTier).toBe('HIGH');

      dispose();
    });
  });

  it('populates session userName and server name on setSession() and clears cleanly on logout', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });

      expect(store.state.session.isAuthenticated).toBe(false);
      expect(store.state.session.userName).toBeNull();
      expect(store.state.session.server).toBeNull();

      store.setSession(
        {
          serverId: 'srv-1',
          name: 'Jellyx Home Server',
          addresses: ['http://192.168.1.10:8096'],
          activeAddress: 'http://192.168.1.10:8096',
          isOfflinePlaceholder: false,
          user: {
            id: 'user-1',
            name: 'axel',
            accessToken: 'tok-abc',
          },
        },
        false,
      );

      expect(store.state.session.isAuthenticated).toBe(true);
      expect(store.state.session.userName).toBe('axel');
      expect(store.state.session.server?.name).toBe('Jellyx Home Server');
      expect(store.state.session.isOfflineFallback).toBe(false);

      store.setSession(null);
      expect(store.state.session.isAuthenticated).toBe(false);
      expect(store.state.session.userName).toBeNull();
      expect(store.state.session.server).toBeNull();

      store.setSession(
        {
          serverId: 'srv-1',
          name: 'Jellyx Home Server',
          addresses: ['http://192.168.1.10:8096'],
          activeAddress: 'http://192.168.1.10:8096',
          isOfflinePlaceholder: false,
          user: {
            id: 'user-1',
            name: 'axel',
            accessToken: 'tok-abc',
          },
        },
        false,
      );
      store.clearSession();
      expect(store.state.session.isAuthenticated).toBe(false);
      expect(store.state.session.userName).toBeNull();
      expect(store.state.session.server).toBeNull();
      expect(store.state.currentRoute.name).toBe('setup');

      dispose();
    });
  });
});
