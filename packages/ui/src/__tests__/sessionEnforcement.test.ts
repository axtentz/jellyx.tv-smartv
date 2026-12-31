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
      const stop = vi.fn();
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

      // Confirm modal -> dismisses alert, stops playback, exits PlayerScreen via goBack, resets concurrent block, does NOT kill app
      handleBlockingModalConfirm(
        {
          player: { stop, resetConcurrentBlock } as never,
          platform: { exitApp } as never,
        },
        store,
      );

      expect(store.state.concurrentAlert.visible).toBe(false);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(store.state.currentRoute.name).toBe('home');
      expect(resetConcurrentBlock).toHaveBeenCalledTimes(1);
      expect(exitApp).not.toHaveBeenCalled();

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
    const stop = vi.fn();
    const forceStop = vi.fn();

    await new Promise<void>((resolve) => {
      createRoot(async (dispose) => {
        const store = createAppStore({ initialRoute: { name: 'home' } });
        store.setSession(server, false);

        handleAppSessionAlert(
          { kind: 'SessionRevoked', reason: 'Token revocado' },
          {
            player: { stop, forceStop } as never,
            session: { stop: sessionStop } as never,
            jellyfin,
            setup,
          },
          store,
        );

        await Promise.resolve();
        await Promise.resolve();

        expect(sessionStop).toHaveBeenCalledTimes(1);
        expect(stop).toHaveBeenCalledTimes(1);
        expect(forceStop).not.toHaveBeenCalled();
        expect(store.state.concurrentAlert.visible).toBe(false);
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

  it('does not call postCapabilities on handleAppResume while on setup route', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'setup' } });
      store.setPlatformInfo({ isSuspended: true });
      const postCapabilities = vi.fn(async () => undefined);
      const sessionResume = vi.fn();

      handleAppResume(
        {
          session: { resume: sessionResume } as never,
          jellyfin: { postCapabilities } as never,
        },
        store,
      );

      expect(store.state.platformState.isSuspended).toBe(false);
      expect(sessionResume).toHaveBeenCalledTimes(1);
      expect(postCapabilities).not.toHaveBeenCalled();

      dispose();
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

  it('blurs <input> and exits edit mode on BACK/UP/DOWN while preserving LEFT/RIGHT cursor movement inside input', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      store.navigate({ name: 'settings' });
      const nav = new SpatialNavigationEngine();
      const moveSpy = vi.spyOn(nav, 'move');
      const activateSpy = vi.spyOn(nav, 'activateCurrent');

      const inputBlur = vi.fn();
      const inputTarget = {
        tagName: 'INPUT',
        type: 'text',
        blur: inputBlur,
      } as unknown as EventTarget;

      // LEFT/RIGHT inside focused input are NOT intercepted by spatial nav
      const leftPrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 37,
          key: 'ArrowLeft',
          target: inputTarget,
          preventDefault: leftPrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: {} as never },
        store,
        nav,
      );
      expect(leftPrevent).not.toHaveBeenCalled();
      expect(moveSpy).not.toHaveBeenCalled();
      expect(inputBlur).not.toHaveBeenCalled();

      // Backspace inside focused input MUST NOT blur or preventDefault (allows deleting characters)
      const backspacePrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 8,
          key: 'Backspace',
          target: inputTarget,
          preventDefault: backspacePrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: {} as never },
        store,
        nav,
      );
      expect(backspacePrevent).not.toHaveBeenCalled();
      expect(inputBlur).not.toHaveBeenCalled();

      // Escape inside focused input blurs input and stays on current route
      const escapePrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 27,
          key: 'Escape',
          target: inputTarget,
          preventDefault: escapePrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: {} as never },
        store,
        nav,
      );
      expect(escapePrevent).toHaveBeenCalledTimes(1);
      expect(inputBlur).toHaveBeenCalledTimes(1);
      expect(store.state.currentRoute.name).toBe('settings');

      // TV BACK (10009) inside focused input blurs input and stays on current route
      const backPrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 10009,
          key: 'XF86Back',
          target: inputTarget,
          preventDefault: backPrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: {} as never },
        store,
        nav,
      );
      expect(backPrevent).toHaveBeenCalledTimes(1);
      expect(inputBlur).toHaveBeenCalledTimes(2);
      expect(store.state.currentRoute.name).toBe('settings');

      // DOWN inside focused input blurs input and moves spatial focus DOWN
      const downPrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 40,
          key: 'ArrowDown',
          target: inputTarget,
          preventDefault: downPrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: {} as never },
        store,
        nav,
      );
      expect(downPrevent).toHaveBeenCalledTimes(1);
      expect(inputBlur).toHaveBeenCalledTimes(3);
      expect(moveSpy).toHaveBeenCalledWith('DOWN');

      // SELECT when NOT in edit mode activates current focusable
      const selectPrevent = vi.fn();
      handleAppRemoteKeyDown(
        {
          keyCode: 13,
          key: 'Enter',
          target: null,
          preventDefault: selectPrevent,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: {} as never },
        store,
        nav,
      );
      expect(selectPrevent).toHaveBeenCalledTimes(1);
      expect(activateSpy).toHaveBeenCalledTimes(1);

      dispose();
    });
  });

  it('intercepts player BACK/OSD/INFO/CHANNEL keys via onPlayerAction and applies custom seekIncrementMs', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      store.navigate({
        name: 'player',
        request: {
          itemId: 'mov-9',
          itemKind: 'Movie',
          title: 'Movie 9',
          sourceUrl: 'https://jf.test/video.mp4',
          isLiveTv: false,
        },
      });
      const nav = new SpatialNavigationEngine();
      const moveSpy = vi.spyOn(nav, 'move');
      const seekBy = vi.fn();

      // When onPlayerAction handles BACK (e.g. closing an overlay), store.goBack() does not run
      const onPlayerAction = vi.fn((action: string) => action === 'BACK' || action === 'INFO' || action === 'LEFT');
      handleAppRemoteKeyDown(
        {
          keyCode: 10009,
          key: 'XF86Back',
          target: null,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: { seekBy } as never },
        store,
        nav,
        { onPlayerAction, seekIncrementMs: 15_000 },
      );
      expect(onPlayerAction).toHaveBeenCalledWith('BACK');
      expect(store.state.currentRoute.name).toBe('player');

      // INFO and LEFT handled by player without triggering spatial move
      handleAppRemoteKeyDown(
        {
          keyCode: 457,
          key: 'Info',
          target: null,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: { seekBy } as never },
        store,
        nav,
        { onPlayerAction, seekIncrementMs: 15_000 },
      );
      handleAppRemoteKeyDown(
        {
          keyCode: 37,
          key: 'ArrowLeft',
          target: null,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: { seekBy } as never },
        store,
        nav,
        { onPlayerAction, seekIncrementMs: 15_000 },
      );
      expect(onPlayerAction).toHaveBeenCalledWith('INFO');
      expect(onPlayerAction).toHaveBeenCalledWith('LEFT');
      expect(moveSpy).not.toHaveBeenCalled();

      // REWIND / FAST_FORWARD use custom seekIncrementMs
      handleAppRemoteKeyDown(
        {
          keyCode: 417,
          key: 'MediaFastForward',
          target: null,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: { seekBy } as never },
        store,
        nav,
        { onPlayerAction, seekIncrementMs: 15_000 },
      );
      expect(seekBy).toHaveBeenCalledWith(15_000);

      // When onPlayerAction returns false on BACK, store.goBack() exits player
      handleAppRemoteKeyDown(
        {
          keyCode: 10009,
          key: 'XF86Back',
          target: null,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'tizen' } as never, player: { seekBy } as never },
        store,
        nav,
        { onPlayerAction: () => false, seekIncrementMs: 15_000 },
      );
      expect(store.state.currentRoute.name).toBe('home');

      dispose();
    });
  });

  it('routes browser player Space key to PLAY_PAUSE without calling nav.activateCurrent()', () => {
    createRoot((dispose) => {
      const store = createAppStore({ initialRoute: { name: 'home' } });
      store.navigate({
        name: 'player',
        request: {
          itemId: 'mov-space',
          itemKind: 'Movie',
          title: 'Movie Space',
          sourceUrl: 'https://jf.test/video.mp4',
          isLiveTv: false,
        },
      });
      const nav = new SpatialNavigationEngine();
      const activateSpy = vi.spyOn(nav, 'activateCurrent');
      const togglePlayPause = vi.fn();

      // Case 1: onPlayerAction returns false -> falls back to services.player.togglePlayPause()
      const preventDefault1 = vi.fn();
      const onPlayerAction1 = vi.fn(() => false);
      handleAppRemoteKeyDown(
        {
          keyCode: 32,
          key: ' ',
          target: null,
          preventDefault: preventDefault1,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: { togglePlayPause } as never },
        store,
        nav,
        { onPlayerAction: onPlayerAction1 },
      );
      expect(preventDefault1).toHaveBeenCalledTimes(1);
      expect(onPlayerAction1).toHaveBeenCalledWith('PLAY_PAUSE');
      expect(togglePlayPause).toHaveBeenCalledTimes(1);
      expect(activateSpy).not.toHaveBeenCalled();

      // Case 2: onPlayerAction handles PLAY_PAUSE and returns true -> does not double-toggle
      const preventDefault2 = vi.fn();
      const onPlayerAction2 = vi.fn(() => true);
      handleAppRemoteKeyDown(
        {
          keyCode: 32,
          key: ' ',
          target: null,
          preventDefault: preventDefault2,
          stopPropagation: vi.fn(),
        },
        { platform: { id: 'browser' } as never, player: { togglePlayPause } as never },
        store,
        nav,
        { onPlayerAction: onPlayerAction2 },
      );
      expect(preventDefault2).toHaveBeenCalledTimes(1);
      expect(onPlayerAction2).toHaveBeenCalledWith('PLAY_PAUSE');
      expect(togglePlayPause).toHaveBeenCalledTimes(1);
      expect(activateSpy).not.toHaveBeenCalled();

      dispose();
    });
  });
});
