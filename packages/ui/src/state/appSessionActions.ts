import {
  mapKeyEventToAction,
  type DeepLinkIntent,
  type RemoteKeyAction,
} from '@jellyx/platform';
import type {
  JellyfinClient,
  SessionAlert,
  SessionEventManager,
  SetupRepository,
} from '@jellyx/jellyfin';
import type { UiServices } from '../serviceContracts';
import type { NavDirection, SpatialNavigationEngine } from '../spatial/spatialNav';
import type { AppStore } from './appStore';

export const CONCURRENT_FORCE_STOP_HEADER = 'Límite de pantallas alcanzado';
export const CONCURRENT_FORCE_STOP_MESSAGE =
  'Tu cuenta superó el límite de pantallas simultáneas autorizadas. La reproducción se detuvo.';

const DIRECTION_ACTIONS: ReadonlySet<string> = new Set([
  'UP',
  'DOWN',
  'LEFT',
  'RIGHT',
]);

export const BLOCKED_CONCURRENT_ACTIONS: ReadonlySet<string> = new Set([
  'PLAY',
  'PAUSE',
  'PLAY_PAUSE',
  'STOP',
  'REWIND',
  'FAST_FORWARD',
  'CHANNEL_UP',
  'CHANNEL_DOWN',
  'BACK',
  'EXIT',
]);

export function isTextInputElement(target: EventTarget | null): boolean {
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

export function handleAppResume(
  services: Pick<UiServices, 'session' | 'jellyfin'>,
  store: Pick<AppStore, 'state' | 'setPlatformInfo'>,
  intent?: unknown,
  onDeepLink?: (deepLink: DeepLinkIntent) => void,
): void {
  store.setPlatformInfo({ isSuspended: false });
  services.session?.resume();
  if (store.state.currentRoute.name !== 'setup') {
    void services.jellyfin.postCapabilities().catch(() => {});
  }
  if (intent && typeof intent === 'object' && 'kind' in intent) {
    onDeepLink?.(intent as DeepLinkIntent);
  }
}

export function handleAppSessionAlert(
  alert: SessionAlert,
  services: Pick<UiServices, 'player' | 'session' | 'jellyfin' | 'setup'>,
  store: Pick<AppStore, 'showConcurrentAlert' | 'clearSession'>,
): void {
  if (alert.kind === 'DisplayMessage') {
    if (alert.isConcurrentStreamBlock) {
      void services.player.forceStop?.(alert.text);
    }
    store.showConcurrentAlert({
      header: alert.header,
      text: alert.text,
      isBlocking: alert.isConcurrentStreamBlock,
    });
    return;
  }

  if (alert.kind === 'ForceStopPlayback') {
    void services.player.forceStop?.(CONCURRENT_FORCE_STOP_MESSAGE);
    store.showConcurrentAlert({
      header: CONCURRENT_FORCE_STOP_HEADER,
      text: CONCURRENT_FORCE_STOP_MESSAGE,
      isBlocking: true,
    });
    return;
  }

  if (alert.kind === 'SessionRevoked') {
    services.session?.stop();
    services.jellyfin.setAuth(undefined);
    void services.setup.clearUserCredentials?.().catch(() => undefined);
    void services.player.stop?.();
    store.clearSession();
  }
}

export function handleBlockingModalConfirm(
  services: Pick<UiServices, 'player'> & Partial<Pick<UiServices, 'platform'>>,
  store: Pick<AppStore, 'state' | 'dismissConcurrentAlert' | 'goBack'>,
): void {
  const wasBlocking = store.state.concurrentAlert.isBlocking;
  store.dismissConcurrentAlert(true);
  if (wasBlocking) {
    void services.player.stop?.();
    if (store.state.currentRoute.name === 'player') {
      store.goBack();
    }
    services.player.resetConcurrentBlock?.();
  }
}

export interface AppRemoteKeyDownOptions {
  readonly onPlayerAction?: (action: RemoteKeyAction) => boolean;
  readonly seekIncrementMs?: number;
}

export function handleAppRemoteKeyDown(
  event: Pick<KeyboardEvent, 'keyCode' | 'key' | 'target' | 'preventDefault' | 'stopPropagation'>,
  services: Pick<UiServices, 'platform' | 'player'>,
  store: Pick<AppStore, 'state' | 'goBack'>,
  nav: Pick<SpatialNavigationEngine, 'move' | 'activateCurrent'>,
  options?: AppRemoteKeyDownOptions,
): void {
  const action = mapKeyEventToAction(
    services.platform.id,
    event.keyCode,
    event.key,
  );
  if (action === 'NONE') return;

  // Strict non-evadible lock when ConcurrentScreenAlertModal is blocking
  if (store.state.concurrentAlert.visible && store.state.concurrentAlert.isBlocking) {
    if (BLOCKED_CONCURRENT_ACTIONS.has(action)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }

  const activeTextTarget = isTextInputElement(event.target)
    ? event.target
    : typeof document !== 'undefined' && isTextInputElement(document.activeElement)
      ? document.activeElement
      : null;
  const inTextInput = Boolean(activeTextTarget);

  if (inTextInput) {
    if (action === 'LEFT' || action === 'RIGHT' || action === 'SELECT') {
      return;
    }
    if (action === 'UP' || action === 'DOWN') {
      (activeTextTarget as { blur?: () => void }).blur?.();
      event.preventDefault();
      nav.move(action as NavDirection);
      return;
    }
    if (action === 'BACK') {
      if (event.key === 'Backspace' || event.keyCode === 8) {
        return;
      }
      (activeTextTarget as { blur?: () => void }).blur?.();
      event.preventDefault();
      return;
    }
  }

  if (
    store.state.currentRoute.name === 'player' &&
    services.platform.id === 'browser' &&
    event.key === ' '
  ) {
    event.preventDefault();
    if (!options?.onPlayerAction?.('PLAY_PAUSE')) {
      void services.player.togglePlayPause();
    }
    return;
  }

  if (
    store.state.currentRoute.name === 'player' &&
    options?.onPlayerAction &&
    (action === 'BACK' ||
      action === 'INFO' ||
      action === 'CHANNEL_UP' ||
      action === 'CHANNEL_DOWN' ||
      action === 'SELECT' ||
      DIRECTION_ACTIONS.has(action))
  ) {
    if (options.onPlayerAction(action)) {
      event.preventDefault();
      return;
    }
  }

  if (DIRECTION_ACTIONS.has(action)) {
    event.preventDefault();
    nav.move(action as NavDirection);
    return;
  }

  if (action === 'SELECT') {
    event.preventDefault();
    nav.activateCurrent();
    return;
  }

  if (action === 'BACK') {
    event.preventDefault();
    const handled = store.goBack();
    if (!handled && !store.state.concurrentAlert.visible) {
      return;
    }
    return;
  }

  if (action === 'EXIT') {
    event.preventDefault();
    void services.platform.exitApp();
    return;
  }

  // Media transport keys routed to PlayerController
  if (store.state.currentRoute.name === 'player') {
    const seekMs = options?.seekIncrementMs ?? 10_000;
    if (action === 'PLAY') {
      event.preventDefault();
      void services.player.play();
    } else if (action === 'PAUSE') {
      event.preventDefault();
      void services.player.pause();
    } else if (action === 'PLAY_PAUSE') {
      event.preventDefault();
      void services.player.togglePlayPause();
    } else if (action === 'STOP') {
      event.preventDefault();
      void services.player.stop();
      store.goBack();
    } else if (action === 'REWIND') {
      event.preventDefault();
      void services.player.seekBy(-seekMs);
    } else if (action === 'FAST_FORWARD') {
      event.preventDefault();
      void services.player.seekBy(seekMs);
    }
  }
}

export async function performManualLogout(params: {
  setup: Pick<SetupRepository, 'getCurrentServer' | 'removeServer'>;
  jellyfin?: Pick<JellyfinClient, 'setAuth'>;
  session?: Pick<SessionEventManager, 'stop'>;
  store: Pick<AppStore, 'clearSession'>;
  onLogout?: () => void | Promise<void>;
}): Promise<void> {
  params.session?.stop();
  params.jellyfin?.setAuth(undefined);
  const current = await params.setup.getCurrentServer().catch(() => null);
  if (current) {
    await params.setup.removeServer(current.serverId).catch(() => undefined);
  }
  await params.onLogout?.();
  params.store.clearSession();
}
