import { createRoot } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { getPerformanceBudget } from '@jellyx/core';
import { createAppStore } from '../state/appStore';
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
});
