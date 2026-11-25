import {
  Match,
  Show,
  Switch,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
} from 'solid-js';
import { mapKeyEventToAction, type DeepLinkIntent } from '@jellyx/platform';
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
  type NavDirection,
  type SpatialNavigationEngine,
} from './spatial/spatialNav';
import { AppStoreProvider, createAppStore, type AppRoute } from './state/appStore';
import { buildCssVarsFromTheme } from './utils/uiHelpers';

export interface JellyxSmartTvAppProps {
  readonly services: UiServices;
  readonly initialRoute?: AppRoute;
  readonly skipSplash?: boolean;
  readonly nav?: SpatialNavigationEngine;
}

const DIRECTION_ACTIONS: ReadonlySet<string> = new Set([
  'UP',
  'DOWN',
  'LEFT',
  'RIGHT',
]);

function isTextInputElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const tagName = (target as { tagName?: string }).tagName;
  if (!tagName) return false;
  const upper = tagName.toUpperCase();
  if (upper === 'TEXTAREA') return true;
  if (upper === 'INPUT') {
    const type = ((target as { type?: string }).type ?? 'text').toLowerCase();
    return type === 'text' || type === 'password' || type === 'url' || type === 'search';
  }
  return false;
}

export const JellyxSmartTvApp: Component<JellyxSmartTvAppProps> = (props) => {
  const nav = props.nav ?? defaultSpatialNav;

  const store = createAppStore({
    initialRoute: props.initialRoute ?? { name: 'setup' },
    platformId: props.services.platform.id,
    displayName: props.services.platform.displayName,
    splashVisible: props.skipSplash !== true,
  });

  const [isInstallingUpdate, setIsInstallingUpdate] = createSignal(false);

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

  onMount(() => {
    const cleanups: Array<() => void> = [];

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
        props.services.session?.suspend();
        if (store.state.currentRoute.name === 'player') {
          void props.services.player.pause();
        }
      },
      onResume: (intent?: unknown) => {
        store.setPlatformInfo({ isSuspended: false });
        props.services.session?.resume();
        if (intent && typeof intent === 'object' && 'kind' in intent) {
          handleDeepLink(intent as DeepLinkIntent);
        }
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
          if (alert.kind === 'DisplayMessage') {
            if (alert.isConcurrentStreamBlock) {
              void props.services.player.forceStop?.(alert.text);
            }
            store.showConcurrentAlert({
              header: alert.header,
              text: alert.text,
              isBlocking: alert.isConcurrentStreamBlock,
            });
          } else if (alert.kind === 'ForceStopPlayback') {
            void props.services.player.forceStop?.('Reproducción detenida por el servidor');
          } else if (alert.kind === 'SessionRevoked') {
            void props.services.player.stop();
            store.clearSession();
          }
        }),
      );
    }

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
      const action = mapKeyEventToAction(
        props.services.platform.id,
        event.keyCode,
        event.key,
      );
      if (action === 'NONE') return;

      // Strict non-evadible lock when ConcurrentScreenAlertModal is blocking
      if (store.state.concurrentAlert.visible && store.state.concurrentAlert.isBlocking) {
        if (action === 'BACK' || action === 'EXIT') {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      const inTextInput = isTextInputElement(event.target);

      if (DIRECTION_ACTIONS.has(action)) {
        if (inTextInput && (action === 'LEFT' || action === 'RIGHT')) {
          return;
        }
        event.preventDefault();
        nav.move(action as NavDirection);
        return;
      }

      if (action === 'SELECT') {
        if (inTextInput) {
          return;
        }
        event.preventDefault();
        nav.activateCurrent();
        return;
      }

      if (action === 'BACK') {
        event.preventDefault();
        const handled = store.goBack();
        if (!handled && !store.state.concurrentAlert.visible) {
          // At root without active traps
          return;
        }
        return;
      }

      if (action === 'EXIT') {
        event.preventDefault();
        void props.services.platform.exitApp();
        return;
      }

      // Media transport keys routed to PlayerController
      if (store.state.currentRoute.name === 'player') {
        if (action === 'PLAY') {
          event.preventDefault();
          void props.services.player.play();
        } else if (action === 'PAUSE') {
          event.preventDefault();
          void props.services.player.pause();
        } else if (action === 'PLAY_PAUSE') {
          event.preventDefault();
          void props.services.player.togglePlayPause();
        } else if (action === 'STOP') {
          event.preventDefault();
          void props.services.player.stop();
          store.goBack();
        } else if (action === 'REWIND') {
          event.preventDefault();
          void props.services.player.seekBy(-10_000);
        } else if (action === 'FAST_FORWARD') {
          event.preventDefault();
          void props.services.player.seekBy(10_000);
        }
      }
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
    const server = await props.services.setup.getCurrentServer().catch(() => null);
    if (server?.user?.accessToken && props.services.session) {
      props.services.session.setCredentials(server.activeAddress, server.user.accessToken);
      props.services.session.start();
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
                  <HomeScreen jellyfin={props.services.jellyfin} />
                </Match>
                <Match when={store.state.currentRoute.name === 'search'}>
                  <SearchScreen jellyfin={props.services.jellyfin} />
                </Match>
                <Match when={store.state.currentRoute.name === 'libraries'}>
                  <LibrariesScreen
                    jellyfin={props.services.jellyfin}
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
                  onExit={() => store.goBack()}
                />
              )}
            </Show>
          </Match>

          <Match when={store.state.currentRoute.name === 'settings'}>
            <SettingsScreen
              setup={props.services.setup}
              updater={props.services.updater}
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
              const wasBlocking = store.state.concurrentAlert.isBlocking;
              store.dismissConcurrentAlert(true);
              if (wasBlocking) {
                if (store.state.currentRoute.name === 'player') {
                  store.goBack();
                }
                void props.services.platform.exitApp();
              }
            }}
          />
        </Show>
      </div>
    </AppStoreProvider>
  );
};
