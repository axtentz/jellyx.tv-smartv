import { createRoot } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import {
  JellyfinClient,
  MemoryKeyValueStore,
  SetupRepository,
  type HttpFetchFn,
} from '@jellyx/jellyfin';
import { createAppStore } from '../state/appStore';
import {
  CONCURRENT_FORCE_STOP_HEADER,
  CONCURRENT_FORCE_STOP_MESSAGE,
  handleAppRemoteKeyDown,
  handleAppResume,
  handleAppSessionAlert,
  handleBlockingModalConfirm,
  performManualLogout,
} from '../state/appSessionActions';
import { SpatialNavigationEngine } from '../spatial/spatialNav';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('UI session enforcement (ForceStopPlayback, SessionRevoked, key lock, logout)', () => {
  it('opens blocking modal and calls forceStop on ForceStopPlayback, and resets block only on modal confirm', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      store.navigate({
        name: 'player',
        request: {
          itemId: 'mov-1',
          itemKind: 'Movie',
          title: 'Movie 1',
          sourceUrl: 'https://jf.test/video.mp4',
          isLiveTv: false,
        },
      });
      expect(store.state.currentRoute.name).toBe('player');

      const forceStop = vi.fn();
      const resetConcurrentBlock = vi.fn();
      const exitApp = vi.fn(async () => undefined);

      handleAppSessionAlert(
        { kind: 'ForceStopPlayback' },
        {
          player: { forceStop, resetConcurrentBlock } as never,
          session: undefined,
          jellyfin: {} as never,
          setup: {} as never,
        },
        store,
      );

      expect(forceStop).toHaveBeenCalledWith(CONCURRENT_FORCE_STOP_MESSAGE);
      expect(store.state.concurrentAlert).toEqual({
        visible: true,
        header: CONCURRENT_FORCE_STOP_HEADER,
        text: CONCURRENT_FORCE_STOP_MESSAGE,
        isBlocking: true,
      });

      // Confirm modal -> dismisses alert, exits PlayerScreen via goBack, resets concurrent block, calls exitApp
      handleBlockingModalConfirm(
        {
          player: { resetConcurrentBlock } as never,
          platform: { exitApp } as never,
        },
        store,
      );

      expect(store.state.concurrentAlert.visible).toBe(false);
      expect(store.state.currentRoute.name).toBe('home');
      expect(resetConcurrentBlock).toHaveBeenCalledTimes(1);
      expect(exitApp).toHaveBeenCalledTimes(1);

      dispose();
    });
  });

  it('blocks all playback and navigation keys when blocking ConcurrentScreenAlertModal is visible', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      store.navigate({
        name: 'player',
        request: {
          itemId: 'ch-1',
          itemKind: 'TvChannel',
          title: 'Channel 1',
          sourceUrl: 'https://jf.test/live.m3u8',
          isLiveTv: true,
        },
      });
      store.showConcurrentAlert({
        header: CONCURRENT_FORCE_STOP_HEADER,
        text: CONCURRENT_FORCE_STOP_MESSAGE,
        isBlocking: true,
      });

      const player = {
        play: vi.fn(),
        pause: vi.fn(),
        togglePlayPause: vi.fn(),
        stop: vi.fn(),
        seekBy: vi.fn(),
      };
      const platform = {
        id: 'tizen' as const,
        exitApp: vi.fn(),
      };
      const nav = new SpatialNavigationEngine();

      // Tizen key codes for PLAY, PAUSE, PLAY_PAUSE, STOP, REWIND, FAST_FORWARD, CHANNEL_UP, CHANNEL_DOWN, BACK, EXIT
      const blockedCases: Array<{ keyCode: number; key: string }> = [
        { keyCode: 415, key: 'MediaPlay' },
        { keyCode: 19, key: 'MediaPause' },
        { keyCode: 10252, key: 'MediaPlayPause' },
        { keyCode: 413, key: 'MediaStop' },
        { keyCode: 412, key: 'MediaRewind' },
        { keyCode: 417, key: 'MediaFastForward' },
        { keyCode: 427, key: 'ChannelUp' },
        { keyCode: 428, key: 'ChannelDown' },
        { keyCode: 10009, key: 'XF86Back' },
        { keyCode: 10182, key: 'Exit' },
      ];

      for (const tc of blockedCases) {
        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        handleAppRemoteKeyDown(
          {
            keyCode: tc.keyCode,
            key: tc.key,
            target: null,
            preventDefault,
            stopPropagation,
          },
          { platform: platform as never, player: player as never },
          store,
          nav,
        );
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
      }

      expect(player.play).not.toHaveBeenCalled();
      expect(player.pause).not.toHaveBeenCalled();
      expect(player.togglePlayPause).not.toHaveBeenCalled();
      expect(player.stop).not.toHaveBeenCalled();
      expect(player.seekBy).not.toHaveBeenCalled();
      expect(platform.exitApp).not.toHaveBeenCalled();
      expect(store.state.concurrentAlert.visible).toBe(true);

      dispose();
    });
  });

  it('purges credentials, stops session & player, and clears auth on SessionRevoked while preserving server record', async () => {
    const fetchMock: HttpFetchFn = async (url) => {
      if (url.endsWith('/System/Info/Public')) {
        return jsonResponse({ Id: 'srv-1', ServerName: 'Jellyx' });
      }
      if (url.endsWith('/Users/AuthenticateByName')) {
        return jsonResponse({
          AccessToken: 'tok-live',
          ServerId: 'srv-1',
          User: { Id: 'usr-1', Name: 'Axel' },
        });
      }
      return jsonResponse({});
    };

    const jellyfin = new JellyfinClient({
      deviceName: 'TV',
      deviceId: 'd1',
      fetchFn: fetchMock,
    });
    const setup = new SetupRepository(jellyfin, new MemoryKeyValueStore());
    await setup.addServer('https://tv.jellyx.test');
    const server = await setup.login('Axel', 'secret');

    const sessionStop = vi.fn();
    const forceStop = vi.fn();

    await new Promise<void>((resolve) => {
      createRoot(async (dispose) => {
        const store = createAppStore({ initialRoute: { name: 'home' } });
        store.setSession(server, false);

        handleAppSessionAlert(
          { kind: 'SessionRevoked', reason: 'Token revocado' },
          {
            player: { forceStop } as never,
            session: { stop: sessionStop } as never,
            jellyfin,
            setup,
          },
          store,
        );

        await Promise.resolve();
        await Promise.resolve();

        expect(sessionStop).toHaveBeenCalledTimes(1);
        expect(forceStop).toHaveBeenCalledWith('Token revocado');
        expect(jellyfin.getAccessToken()).toBeUndefined();
        expect(jellyfin.getUserId()).toBeUndefined();
        expect(store.state.session.isAuthenticated).toBe(false);
        expect(store.state.currentRoute.name).toBe('setup');

        const persisted = await setup.getCurrentServer();
        expect(persisted?.serverId).toBe('srv-1');
        expect(persisted?.activeAddress).toBe('https://tv.jellyx.test');
        expect(persisted?.user).toBeUndefined();

        dispose();
        resolve();
      });
    });
  });

  it('re-registers capabilities on resume and stops session + clears auth on manual logout', async () => {
    const postCapabilities = vi.fn(async () => undefined);
    const sessionResume = vi.fn();
    const sessionStop = vi.fn();
    const setAuth = vi.fn();
    const removeServer = vi.fn(async () => undefined);

    await new Promise<void>((resolve) => {
      createRoot(async (dispose) => {
        const store = createAppStore({ initialRoute: { name: 'settings' } });
        store.setPlatformInfo({ isSuspended: true });

        handleAppResume(
          {
            session: { resume: sessionResume } as never,
            jellyfin: { postCapabilities } as never,
          },
          store,
        );

        expect(store.state.platformState.isSuspended).toBe(false);
        expect(sessionResume).toHaveBeenCalledTimes(1);
        expect(postCapabilities).toHaveBeenCalledTimes(1);

        await performManualLogout({
          setup: {
            getCurrentServer: async () => ({
              serverId: 'srv-1',
              name: 'Jellyx',
              addresses: ['https://tv.jellyx.test'],
              activeAddress: 'https://tv.jellyx.test',
              isOfflinePlaceholder: false,
            }),
            removeServer,
          },
          jellyfin: { setAuth },
          session: { stop: sessionStop },
          store,
        });

        expect(sessionStop).toHaveBeenCalledTimes(1);
        expect(setAuth).toHaveBeenCalledWith(undefined);
        expect(removeServer).toHaveBeenCalledWith('srv-1');
        expect(store.state.currentRoute.name).toBe('setup');
        expect(store.state.session.isAuthenticated).toBe(false);

        dispose();
        resolve();
      });
    });
  });
});
