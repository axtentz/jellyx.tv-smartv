import { createContext, useContext } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import {
  getPerformanceBudget,
  resolveRamProfile,
  resolveThemeTokens,
  StreamingPlatformCatalog,
  type AccentColorId,
  type AppUpdateInfo,
  type PerformanceBudget,
  type RamProfileTier,
  type ResolvedThemeTokens,
  type ThemeMode,
  type TvPlatformId,
} from '@jellyx/core';
import type { ServerRecord } from '@jellyx/jellyfin';
import type { PlatformCapabilities } from '@jellyx/platform';
import type { PlaybackRequest, SubtitleRenderPreference } from '../playerContracts';

export type MainTabId = 'search' | 'home' | 'libraries' | 'livetv' | 'genres';

export type AppRoute =
  | { readonly name: 'setup' }
  | { readonly name: 'home' }
  | {
      readonly name: 'search';
      readonly prefilledQuery?: string;
      readonly isPlatform?: boolean;
      readonly nonce?: number;
    }
  | {
      readonly name: 'libraries';
      readonly libraryId?: string;
      readonly libraryName?: string;
      readonly collectionType?: string;
    }
  | { readonly name: 'livetv' }
  | { readonly name: 'genres'; readonly selectedGenre?: string }
  | { readonly name: 'detail'; readonly itemId: string; readonly itemKind: string }
  | { readonly name: 'player'; readonly request: PlaybackRequest }
  | { readonly name: 'settings' };

export interface ConcurrentAlertState {
  visible: boolean;
  header: string;
  text: string;
  isBlocking: boolean;
}

export interface SessionState {
  server: ServerRecord | null;
  isAuthenticated: boolean;
  isOfflineFallback: boolean;
  userName: string | null;
}

export interface PlatformRuntimeState {
  platformId: TvPlatformId;
  displayName: string;
  capabilities: PlatformCapabilities;
  ramTier: RamProfileTier;
  performanceBudget: PerformanceBudget;
  magicRemoteVisible: boolean;
  isSuspended: boolean;
}

export interface AppStoreState {
  themeMode: ThemeMode;
  accent: AccentColorId;
  isHdrActive: boolean;
  currentRoute: AppRoute;
  backStack: AppRoute[];
  activeTab: MainTabId;
  tabBeforeSearch: MainTabId;
  isPlatformFilterLocked: boolean;
  searchQuery: string;
  activePlatformId: string | null;
  session: SessionState;
  concurrentAlert: ConcurrentAlertState;
  updateInfo: AppUpdateInfo | null;
  updateDismissed: boolean;
  subtitleAssMode: SubtitleRenderPreference;
  platformState: PlatformRuntimeState;
  myListIds: string[];
  splashVisible: boolean;
  isLoading: boolean;
}

export interface AppStoreInitialOptions {
  readonly themeMode?: ThemeMode;
  readonly accent?: AccentColorId;
  readonly isHdrActive?: boolean;
  readonly initialRoute?: AppRoute;
  readonly subtitleAssMode?: SubtitleRenderPreference;
  readonly platformId?: TvPlatformId;
  readonly displayName?: string;
  readonly capabilities?: PlatformCapabilities;
  readonly splashVisible?: boolean;
}

const DEFAULT_CAPABILITIES: PlatformCapabilities = {
  supportsDolbyVision: false,
  supportsHdr10Plus: false,
  supportsHdr10: false,
  supports4kHevcHw: false,
  isLowRamDevice: false,
  totalRamMb: 2048,
  supportsTrueHd: false,
  supportsDts: false,
  supportsAtmos: false,
  requiresMp4ForDolbyVision: false,
};

function routeToMainTab(route: AppRoute): MainTabId | null {
  switch (route.name) {
    case 'search':
      return 'search';
    case 'home':
      return 'home';
    case 'libraries':
      return 'libraries';
    case 'livetv':
      return 'livetv';
    case 'genres':
      return 'genres';
    default:
      return null;
  }
}

function buildInitialPlatformState(
  options: AppStoreInitialOptions,
): PlatformRuntimeState {
  const caps = options.capabilities ?? DEFAULT_CAPABILITIES;
  const ramTier = resolveRamProfile(caps.totalRamMb, caps.isLowRamDevice);
  return {
    platformId: options.platformId ?? 'browser',
    displayName: options.displayName ?? 'Smart TV Browser',
    capabilities: caps,
    ramTier,
    performanceBudget: getPerformanceBudget(ramTier),
    magicRemoteVisible: false,
    isSuspended: false,
  };
}

export function createAppStore(options: AppStoreInitialOptions = {}) {
  const initialRoute: AppRoute = options.initialRoute ?? { name: 'setup' };
  const initialTab: MainTabId = routeToMainTab(initialRoute) ?? 'home';

  const [state, setState] = createStore<AppStoreState>({
    themeMode: options.themeMode ?? 'dark',
    accent: options.accent ?? 'jellyfin',
    isHdrActive: options.isHdrActive ?? false,
    currentRoute: initialRoute,
    backStack: [],
    activeTab: initialTab,
    tabBeforeSearch: initialTab === 'search' ? 'home' : initialTab,
    isPlatformFilterLocked: false,
    searchQuery: '',
    activePlatformId: null,
    session: {
      server: null,
      isAuthenticated: false,
      isOfflineFallback: false,
      userName: null,
    },
    concurrentAlert: {
      visible: false,
      header: '',
      text: '',
      isBlocking: false,
    },
    updateInfo: null,
    updateDismissed: false,
    subtitleAssMode: options.subtitleAssMode ?? 'auto',
    platformState: buildInitialPlatformState(options),
    myListIds: [],
    splashVisible: options.splashVisible ?? false,
    isLoading: false,
  });

  const resolvedTheme = (): ResolvedThemeTokens =>
    resolveThemeTokens({
      mode: state.themeMode,
      accent: state.accent,
      isHdrActive: state.isHdrActive,
    });

  const setThemeMode = (mode: ThemeMode): void => {
    setState('themeMode', mode);
  };

  const setAccent = (accent: AccentColorId): void => {
    setState('accent', accent);
  };

  const setHdrActive = (active: boolean): void => {
    setState('isHdrActive', active);
  };

  const setSubtitleAssMode = (mode: SubtitleRenderPreference): void => {
    setState('subtitleAssMode', mode);
  };

  const navigate = (
    route: AppRoute,
    navOptions: { replace?: boolean } = {},
  ): void => {
    if (state.concurrentAlert.visible && state.concurrentAlert.isBlocking) {
      return;
    }

    if (!navOptions.replace) {
      setState('backStack', [...state.backStack, { ...state.currentRoute }]);
    }
    setState('currentRoute', reconcile({ ...route }));

    const tab = routeToMainTab(route);
    if (tab) {
      if (tab === 'search' && state.activeTab !== 'search') {
        setState('tabBeforeSearch', state.activeTab);
      }
      setState('activeTab', tab);
    }
  };

  const selectTab = (tab: MainTabId): void => {
    if (state.concurrentAlert.visible && state.concurrentAlert.isBlocking) {
      return;
    }

    if (tab === 'search' && state.activeTab !== 'search') {
      setState('tabBeforeSearch', state.activeTab);
    }
    setState('activeTab', tab);

    const routeMap: Record<MainTabId, AppRoute> = {
      search: { name: 'search' },
      home: { name: 'home' },
      libraries: { name: 'libraries' },
      livetv: { name: 'livetv' },
      genres: { name: 'genres' },
    };

    const nextRoute = routeMap[tab];
    if (state.currentRoute.name !== nextRoute.name) {
      setState('currentRoute', reconcile({ ...nextRoute }));
    }
  };

  const openPlatformShortcut = (platformIdOrQuery: string): void => {
    if (state.concurrentAlert.visible && state.concurrentAlert.isBlocking) {
      return;
    }

    const spec =
      StreamingPlatformCatalog.findById(platformIdOrQuery) ??
      StreamingPlatformCatalog.findByQuery(platformIdOrQuery);

    if (state.activeTab !== 'search') {
      setState('tabBeforeSearch', state.activeTab);
    }

    const queryText = spec ? spec.displayLabel : platformIdOrQuery.trim();
    const platformId = spec ? spec.id : null;

    setState('activePlatformId', platformId);
    setState('searchQuery', queryText);
    setState('isPlatformFilterLocked', true);
    setState('activeTab', 'search');
    setState('backStack', [...state.backStack, { ...state.currentRoute }]);
    setState(
      'currentRoute',
      reconcile({
        name: 'search',
        prefilledQuery: queryText,
        isPlatform: true,
        nonce: Date.now(),
      }),
    );
  };

  const unlockPlatformFilter = (): void => {
    setState('isPlatformFilterLocked', false);
    setState('activePlatformId', null);
    setState('searchQuery', '');
  };

  const setSearchQuery = (query: string): void => {
    if (state.isPlatformFilterLocked) {
      return;
    }
    setState('searchQuery', query);
    const matched = StreamingPlatformCatalog.findByQuery(query);
    setState('activePlatformId', matched ? matched.id : null);
  };

  /**
   * Handles Back navigation.
   * Returns `false` when blocked (e.g. non-evadible `ConcurrentScreenAlertModal`)
   * or when back stack is empty at root.
   */
  const goBack = (): boolean => {
    if (state.concurrentAlert.visible) {
      if (state.concurrentAlert.isBlocking) {
        // Non-evadible: Back is strictly blocked
        return false;
      }
      setState('concurrentAlert', 'visible', false);
      return true;
    }

    if (state.updateInfo && !state.updateDismissed) {
      if (state.updateInfo.mandatory) {
        return false;
      }
      setState('updateDismissed', true);
      return true;
    }

    if (state.currentRoute.name === 'search' && state.activeTab === 'search' && state.backStack.length === 0) {
      const targetTab = state.tabBeforeSearch === 'search' ? 'home' : state.tabBeforeSearch;
      selectTab(targetTab);
      return true;
    }

    if (state.backStack.length === 0) {
      return false;
    }

    const nextStack = state.backStack.slice(0, state.backStack.length - 1);
    const prevRoute = state.backStack[state.backStack.length - 1];
    if (!prevRoute) {
      return false;
    }

    setState('backStack', nextStack);
    setState('currentRoute', reconcile({ ...prevRoute }));

    const prevTab = routeToMainTab(prevRoute);
    if (prevTab) {
      setState('activeTab', prevTab);
    }
    return true;
  };

  const showConcurrentAlert = (payload: {
    header: string;
    text: string;
    isBlocking: boolean;
  }): void => {
    setState('concurrentAlert', {
      visible: true,
      header: payload.header,
      text: payload.text,
      isBlocking: payload.isBlocking,
    });
  };

  const dismissConcurrentAlert = (confirmedByActionButton = false): boolean => {
    if (!state.concurrentAlert.visible) {
      return true;
    }
    if (state.concurrentAlert.isBlocking && !confirmedByActionButton) {
      return false;
    }
    setState('concurrentAlert', {
      visible: false,
      header: '',
      text: '',
      isBlocking: false,
    });
    return true;
  };

  const setUpdateInfo = (info: AppUpdateInfo | null): void => {
    setState('updateInfo', info);
    setState('updateDismissed', false);
  };

  const dismissUpdate = (): boolean => {
    if (state.updateInfo?.mandatory) {
      return false;
    }
    setState('updateDismissed', true);
    return true;
  };

  const setSession = (
    server: ServerRecord | null,
    isOfflineFallback = false,
  ): void => {
    setState('session', {
      server,
      isAuthenticated: Boolean(server?.user?.accessToken),
      isOfflineFallback,
      userName: server?.user?.name ?? null,
    });
  };

  const clearSession = (): void => {
    setState('session', {
      server: null,
      isAuthenticated: false,
      isOfflineFallback: false,
      userName: null,
    });
    setState('backStack', []);
    setState('currentRoute', reconcile({ name: 'setup' }));
  };

  const setPlatformInfo = (patch: {
    platformId?: TvPlatformId;
    displayName?: string;
    capabilities?: PlatformCapabilities;
    isSuspended?: boolean;
  }): void => {
    const nextCaps = patch.capabilities ?? state.platformState.capabilities;
    const nextRamTier = resolveRamProfile(nextCaps.totalRamMb, nextCaps.isLowRamDevice);
    setState('platformState', {
      platformId: patch.platformId ?? state.platformState.platformId,
      displayName: patch.displayName ?? state.platformState.displayName,
      capabilities: nextCaps,
      ramTier: nextRamTier,
      performanceBudget: getPerformanceBudget(nextRamTier),
      magicRemoteVisible: state.platformState.magicRemoteVisible,
      isSuspended: patch.isSuspended ?? state.platformState.isSuspended,
    });
    if (
      patch.capabilities &&
      (nextCaps.supportsDolbyVision || nextCaps.supportsHdr10 || nextCaps.supportsHdr10Plus)
    ) {
      setState('isHdrActive', true);
    }
  };

  const setMagicRemoteVisible = (visible: boolean): void => {
    setState('platformState', 'magicRemoteVisible', visible);
  };

  const toggleMyList = (itemId: string): boolean => {
    const exists = state.myListIds.indexOf(itemId) >= 0;
    if (exists) {
      setState(
        'myListIds',
        state.myListIds.filter((id) => id !== itemId),
      );
      return false;
    }
    setState('myListIds', [...state.myListIds, itemId]);
    return true;
  };

  const isInMyList = (itemId: string): boolean => {
    return state.myListIds.indexOf(itemId) >= 0;
  };

  const hideSplash = (): void => {
    setState('splashVisible', false);
  };

  const setLoading = (loading: boolean): void => {
    setState('isLoading', loading);
  };

  return {
    state,
    resolvedTheme,
    setThemeMode,
    setAccent,
    setHdrActive,
    setSubtitleAssMode,
    navigate,
    selectTab,
    openPlatformShortcut,
    unlockPlatformFilter,
    setSearchQuery,
    goBack,
    showConcurrentAlert,
    dismissConcurrentAlert,
    setUpdateInfo,
    dismissUpdate,
    setSession,
    clearSession,
    setPlatformInfo,
    setMagicRemoteVisible,
    toggleMyList,
    isInMyList,
    hideSplash,
    setLoading,
  };
}

export type AppStore = ReturnType<typeof createAppStore>;

const AppStoreContext = createContext<AppStore | undefined>(undefined);

export const AppStoreProvider = AppStoreContext.Provider;

export function useAppStore(): AppStore {
  const ctx = useContext(AppStoreContext);
  if (!ctx) {
    throw new Error('useAppStore must be used inside AppStoreProvider');
  }
  return ctx;
}
