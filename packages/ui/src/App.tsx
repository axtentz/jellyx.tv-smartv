import {
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
} from 'solid-js';
import type { DeepLinkIntent, RemoteKeyAction } from '@jellyx/platform';
import { AppUpdateModal } from './components/AppUpdateModal';
import { ConcurrentScreenAlertModal } from './components/ConcurrentScreenAlertModal';
import { JellyxStartupSplash } from './components/JellyxStartupSplash';
import { GenresScreen } from './screens/GenresScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ItemDetailScreen } from './screens/ItemDetailScreen';
import { LibrariesScreen } from './screens/LibrariesScreen';
import { LiveTvScreen } from './screens/LiveTvScreen';
import { MainShell } from './screens/MainShell';
import { PlayerScreen } from './screens/PlayerScreen';
import { SearchScreen } from './screens/SearchScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SetupScreen } from './screens/SetupScreen';
import type { UiServices } from './serviceContracts';
import {
  defaultSpatialNav,
  type SpatialNavigationEngine,
} from './spatial/spatialNav';
import { AppStoreProvider, createAppStore, type AppRoute } from './state/appStore';
import {
  CONCURRENT_FORCE_STOP_HEADER,
  CONCURRENT_FORCE_STOP_MESSAGE,
  handleAppRemoteKeyDown,
  handleAppResume,
  handleAppSessionAlert,
  handleBlockingModalConfirm,
} from './state/appSessionActions';
import { buildCssVarsFromTheme } from './utils/uiHelpers';

export interface JellyxSmartTvAppProps {
  readonly services: UiServices;
  readonly initialRoute?: AppRoute;
  readonly skipSplash?: boolean;
  readonly nav?: SpatialNavigationEngine;
}

export const JellyxSmartTvApp: Component<JellyxSmartTvAppProps> = (props) => {
  const nav = props.nav ?? defaultSpatialNav;

  const store = createAppStore({
    initialRoute: props.initialRoute ?? { name: 'setup' },
    platformId: props.services.platform.id,
    displayName: props.services.platform.displayName,
    preferences: props.services.preferences,
    splashVisible: props.skipSplash !== true,
  });

  const [isInstallingUpdate, setIsInstallingUpdate] = createSignal(false);
  const seekIncrementMs = createMemo(() => {
    const sec = store.state.preferences.seekIncrementSec;
    return typeof sec === 'number' && Number.isFinite(sec) && sec > 0
      ? Math.round(sec * 1000)
      : 10_000;
  });

  let playerKeyHandler: ((action: RemoteKeyAction) => boolean) | null = null;
  const registerPlayerKeyHandler = (
    handler: (action: RemoteKeyAction) => boolean,
  ): (() => void) => {
    playerKeyHandler = handler;
    return () => {
      if (playerKeyHandler === handler) {
        playerKeyHandler = null;
      }
    };
  };

  const rootStyle = createMemo(() => buildCssVarsFromTheme(store.resolvedTheme()));

  const handleDeepLink = (intent: DeepLinkIntent | null | undefined): void => {
    if (!intent) return;
    if (intent.kind === 'search' && intent.query) {
      store.openPlatformShortcut(intent.query);
      return;
    }
    if ((intent.kind === 'movie' || intent.kind === 'show') && intent.itemId) {
      store.navigate({
        name: 'detail',
        itemId: intent.itemId,
        itemKind: intent.kind === 'show' ? 'Series' : 'Movie',
      });
      return;
    }
    if (intent.kind === 'channel') {
      store.selectTab('livetv');
    }
  };

  const resolveCurrentUserName = async (
    baseUrl: string,
    accessToken: string,
  ): Promise<string | null> => {
    const client = props.services.jellyfin as typeof props.services.jellyfin & {
      getCurrentUser?: () => Promise<{ Name?: string } | null>;
    };
    if (typeof client.getCurrentUser === 'function') {
      const me = await client.getCurrentUser().catch(() => null);
      if (me?.Name && me.Name.trim().length > 0) {
        return me.Name.trim();
      }
    }
    if (typeof fetch !== 'function' || !baseUrl || !accessToken) {
      return null;
    }
    try {
      const normalized = baseUrl.replace(/\/+$/, '');
      const res = await fetch(`${normalized}/Users/Me`, {
        headers: {
          'X-Emby-Token': accessToken,
          Accept: 'application/json',
        },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { Name?: unknown };
      return typeof data.Name === 'string' && data.Name.trim().length > 0
        ? data.Name.trim()
        : null;
    } catch {
      return null;
    }
  };

  const hydrateSessionFromSetup = async (): Promise<
    Awaited<ReturnType<typeof props.services.setup.getCurrentServer>>
  > => {
    const server = await props.services.setup.getCurrentServer().catch(() => null);
    if (!server) return null;

    store.setSession(server, Boolean(server.isOfflinePlaceholder));

    let resolvedUserName = server.user?.name;
    if (
      server.user?.accessToken &&
      (!server.user.name || server.user.name.trim().length === 0)
    ) {
      const resolvedName = await resolveCurrentUserName(
        server.activeAddress,
        server.user.accessToken,
      );
      if (resolvedName) {
        resolvedUserName = resolvedName;
        store.setSession(
          {
            ...server,
            user: {
              ...server.user,
              name: resolvedName,
            },
          },
          Boolean(server.isOfflinePlaceholder),
        );
      }
    }

    if (server.user?.accessToken) {
      props.services.telemetry?.notifyUserAuthenticated(resolvedUserName);
    }

    return server;
  };

  // Ensure native docked OSD and floating mini-player exit whenever leaving the player route.
  createEffect(() => {
    const routeName = store.state.currentRoute.name;
    if (routeName !== 'player') {
      props.services.player.setOsdLayout?.('hidden');
      if (props.services.player.isFloatingMiniPlayer?.()) {
        void props.services.player.setFloatingMiniPlayer?.(false);
      }
    }
  });

  onMount(() => {
    const cleanups: Array<() => void> = [];

    // 0. Hydrate persisted session immediately (including hard reloads onto home)
    void hydrateSessionFromSetup();

    // 1. Detect hardware capabilities & RAM profile
    void props.services.platform
      .getCapabilities()
      .then((caps) => {
        store.setPlatformInfo({
          platformId: props.services.platform.id,
          displayName: props.services.platform.displayName,
          capabilities: caps,
        });
      })
      .catch(() => undefined);

    // 2. Register TV remote keys (Tizen / webOS)
    void props.services.platform.registerRemoteKeys?.().catch(() => undefined);

    // 3. Magic Remote pointer cursor synchronization
    if (props.services.platform.onMagicRemoteCursorChange) {
      cleanups.push(
        props.services.platform.onMagicRemoteCursorChange((visible) => {
          store.setMagicRemoteVisible(visible);
        }),
      );
    }

    // 4. Lifecycle suspend / resume / deep links
    const lifecycleCallbacks = {
      onSuspend: () => {
        store.setPlatformInfo({ isSuspended: true });
        if (props.services.platform.id === 'browser') {
          return;
        }
        props.services.session?.suspend();
        if (store.state.currentRoute.name === 'player') {
          if (props.services.player.suspend) {
            void props.services.player.suspend();
          } else {
            void props.services.player.pause();
          }
        }
      },
      onResume: (intent?: unknown) => {
        handleAppResume(props.services, store, intent, handleDeepLink);
      },
      onDeepLink: (intent: unknown) => {
        if (intent && typeof intent === 'object' && 'kind' in intent) {
          handleDeepLink(intent as DeepLinkIntent);
        }
      },
      onExit: () => {
        props.services.session?.stop();
        void props.services.player.dispose();
      },
    };

    if (props.services.lifecycle) {
      cleanups.push(props.services.lifecycle.bind(lifecycleCallbacks));
    } else {
      cleanups.push(props.services.platform.bindLifecycle(lifecycleCallbacks));
    }

    // 5. Session alerts (Concurrent Screen Block, ForceStop, SessionRevoked)
    if (props.services.session) {
      cleanups.push(
        props.services.session.onAlert((alert) => {
          handleAppSessionAlert(alert, props.services, store);
        }),
      );
    }

    // 5b. Sync player-initiated concurrent limit block (e.g. HTTP 403 / PlaybackInfo.ErrorCode)
    let wasBlockedByConcurrentLimit = Boolean(
      props.services.player.getSnapshot().isBlockedByConcurrentLimit,
    );
    cleanups.push(
      props.services.player.subscribe((snap) => {
        const isBlocked = Boolean(snap.isBlockedByConcurrentLimit);
        if (isBlocked && !wasBlockedByConcurrentLimit && !store.state.concurrentAlert.visible) {
          store.showConcurrentAlert({
            header: CONCURRENT_FORCE_STOP_HEADER,
            text: snap.errorMessage || CONCURRENT_FORCE_STOP_MESSAGE,
            isBlocking: true,
          });
        }
        wasBlockedByConcurrentLimit = isBlocked;
      }),
    );

    // 6. Launch deep link + silent OTA update check
    void props.services.platform
      .getLaunchDeepLink()
      .then((intent) => handleDeepLink(intent))
      .catch(() => undefined);

    if (props.services.updater) {
      void props.services.updater
        .checkForUpdate()
        .then((info) => {
          if (info) store.setUpdateInfo(info);
        })
        .catch(() => undefined);
    }

    // 7. Global TV D-pad & Remote key capture
    const onKeyDown = (event: KeyboardEvent): void => {
      handleAppRemoteKeyDown(event, props.services, store, nav, {
        onPlayerAction: (action) => playerKeyHandler?.(action) ?? false,
        seekIncrementMs: seekIncrementMs(),
      });
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKeyDown, true);
      cleanups.push(() => window.removeEventListener('keydown', onKeyDown, true));
    }

    onCleanup(() => {
      for (let i = 0; i < cleanups.length; i += 1) {
        cleanups[i]?.();
      }
    });
  });

  const handleAuthenticated = async (): Promise<void> => {
    const server = await hydrateSessionFromSetup();
    if (server?.user?.accessToken) {
      props.services.telemetry?.notifyUserAuthenticated(server.user.name);
      if (props.services.session) {
        props.services.session.setCredentials(server.activeAddress, server.user.accessToken);
        props.services.session.start();
      }
    }
    void props.services.jellyfin.postCapabilities().catch(() => undefined);
    store.navigate({ name: 'home' }, { replace: true });
  };

  const handleInstallUpdate = async (): Promise<void> => {
    const info = store.state.updateInfo;
    if (!info || !props.services.updater?.installUpdate) return;
    setIsInstallingUpdate(true);
    try {
      await props.services.updater.installUpdate(info);
    } finally {
      setIsInstallingUpdate(false);
    }
  };

  const isMainShellRoute = () => {
    const name = store.state.currentRoute.name;
    return (
      name === 'home' ||
      name === 'search' ||
      name === 'libraries' ||
      name === 'livetv' ||
      name === 'genres'
    );
  };

  return (
    <AppStoreProvider value={store}>
      <div
        class={`jx-app-root ${
          store.state.platformState.magicRemoteVisible ? 'jx-app-root--magic-cursor' : ''
        }`}
        style={rootStyle()}
      >
        <Show when={store.state.splashVisible}>
          <JellyxStartupSplash onComplete={() => store.hideSplash()} />
        </Show>

        <Switch>
          <Match when={store.state.currentRoute.name === 'setup'}>
            <SetupScreen
              jellyfin={props.services.jellyfin}
              setup={props.services.setup}
              onAuthenticated={() => void handleAuthenticated()}
            />
          </Match>

          <Match when={isMainShellRoute()}>
            <MainShell>
              <Switch>
                <Match when={store.state.currentRoute.name === 'home'}>
                  <HomeScreen
                    jellyfin={props.services.jellyfin}
                    ratings={props.services.ratings}
                  />
                </Match>
                <Match when={store.state.currentRoute.name === 'search'}>
                  <SearchScreen
                    jellyfin={props.services.jellyfin}
                    ratings={props.services.ratings}
                  />
                </Match>
                <Match when={store.state.currentRoute.name === 'libraries'}>
                  <LibrariesScreen
                    jellyfin={props.services.jellyfin}
                    ratings={props.services.ratings}
                    initialLibraryId={
                      store.state.currentRoute.name === 'libraries'
                        ? store.state.currentRoute.libraryId
                        : undefined
                    }
                  />
                </Match>
                <Match when={store.state.currentRoute.name === 'livetv'}>
                  <LiveTvScreen jellyfin={props.services.jellyfin} />
                </Match>
                <Match when={store.state.currentRoute.name === 'genres'}>
                  <GenresScreen
                    jellyfin={props.services.jellyfin}
                    ratings={props.services.ratings}
                    initialGenre={
                      store.state.currentRoute.name === 'genres'
                        ? store.state.currentRoute.selectedGenre
                        : undefined
                    }
                  />
                </Match>
              </Switch>
            </MainShell>
          </Match>

          <Match when={store.state.currentRoute.name === 'detail'}>
            <Show
              when={
                store.state.currentRoute.name === 'detail'
                  ? store.state.currentRoute
                  : null
              }
            >
              {(route) => (
                <ItemDetailScreen
                  itemId={route().itemId}
                  itemKind={route().itemKind}
                  jellyfin={props.services.jellyfin}
                  ratings={props.services.ratings}
                />
              )}
            </Show>
          </Match>

          <Match when={store.state.currentRoute.name === 'player'}>
            <Show
              when={
                store.state.currentRoute.name === 'player'
                  ? store.state.currentRoute.request.itemId
                  : null
              }
              keyed
            >
              {(_itemId: string) => (
                <Show
                  when={
                    store.state.currentRoute.name === 'player'
                      ? store.state.currentRoute
                      : null
                  }
                >
                  {(route) => (
                    <PlayerScreen
                      request={route().request}
                      player={props.services.player}
                      jellyfin={props.services.jellyfin}
                      syncPlay={props.services.syncPlay}
                      telemetry={props.services.telemetry}
                      seekIncrementMs={seekIncrementMs()}
                      registerKeyHandler={registerPlayerKeyHandler}
                      onExit={() => store.goBack()}
                    />
                  )}
                </Show>
              )}
            </Show>
          </Match>

          <Match when={store.state.currentRoute.name === 'settings'}>
            <SettingsScreen
              setup={props.services.setup}
              jellyfin={props.services.jellyfin}
              session={props.services.session}
              updater={props.services.updater}
              telemetry={props.services.telemetry}
            />
          </Match>
        </Switch>

        <Show when={!store.state.updateDismissed ? store.state.updateInfo : null}>
          {(info) => (
            <AppUpdateModal
              update={info()}
              isInstalling={isInstallingUpdate()}
              nav={nav}
              onInstall={() => void handleInstallUpdate()}
              onDismiss={() => store.dismissUpdate()}
            />
          )}
        </Show>

        <Show when={store.state.concurrentAlert.visible}>
          <ConcurrentScreenAlertModal
            header={store.state.concurrentAlert.header}
            message={store.state.concurrentAlert.text}
            isBlocking={store.state.concurrentAlert.isBlocking}
            nav={nav}
            onConfirm={() => {
              handleBlockingModalConfirm(props.services, store);
            }}
          />
        </Show>
      </div>
    </AppStoreProvider>
  );
};
