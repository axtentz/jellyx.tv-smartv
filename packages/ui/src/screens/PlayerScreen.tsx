import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
} from 'solid-js';
import {
  JELLYX_CONSTANTS,
  mapBaseItemToChannel,
  sortLiveTvChannels,
  type JellyxChannel,
} from '@jellyx/core';
import type { BaseItemDto, JellyfinClient, SyncPlayGroupInfo } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import type {
  PlaybackRequest,
  PlayerController,
  PlayerControllerSnapshot,
} from '../playerContracts';
import type { UiSyncPlayService } from '../serviceContracts';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { useAppStore } from '../state/appStore';
import { formatDurationMs } from '../utils/uiHelpers';

export interface PlayerScreenProps {
  readonly request: PlaybackRequest;
  readonly player: PlayerController;
  readonly jellyfin: JellyfinClient;
  readonly syncPlay?: UiSyncPlayService;
  readonly onExit: () => void;
}

type ActivePlayerOverlay =
  | 'none'
  | 'tracks'
  | 'channels'
  | 'episodes'
  | 'syncplay';

export const PlayerScreen: Component<PlayerScreenProps> = (props) => {
  const store = useAppStore();

  const [snapshot, setSnapshot] = createSignal<PlayerControllerSnapshot>(
    props.player.getSnapshot(),
  );
  const [osdVisible, setOsdVisible] = createSignal(true);
  const [telemetryVisible, setTelemetryVisible] = createSignal(false);
  const [activeOverlay, setActiveOverlay] = createSignal<ActivePlayerOverlay>('none');

  const [channels, setChannels] = createSignal<JellyxChannel[]>([]);
  const [episodes, setEpisodes] = createSignal<BaseItemDto[]>([]);
  const [similarItems, setSimilarItems] = createSignal<BaseItemDto[]>([]);
  const [syncGroups, setSyncGroups] = createSignal<SyncPlayGroupInfo[]>([]);
  const [endedCountdown, setEndedCountdown] = createSignal<number>(
    JELLYX_CONSTANTS.segments.tvNextEpisodeFallbackSec,
  );
  const [endedCancelled, setEndedCancelled] = createSignal(false);

  let videoEl: HTMLVideoElement | undefined;
  let canvasEl: HTMLCanvasElement | undefined;
  let osdTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let trapCleanup: (() => void) | null = null;

  const scheduleOsdHide = (): void => {
    if (osdTimer !== null) clearTimeout(osdTimer);
    setOsdVisible(true);
    osdTimer = setTimeout(() => {
      if (activeOverlay() === 'none' && snapshot().isPlaying) {
        setOsdVisible(false);
      }
    }, 5500);
  };

  onMount(() => {
    if (videoEl) {
      void props.player.attachSurface?.(videoEl);
    }
    if (canvasEl) {
      void props.player.attachSubtitleCanvas?.(canvasEl);
    }

    const unsub = props.player.subscribe((next) => {
      setSnapshot(next);
    });

    void props.player
      .load({
        ...props.request,
        subtitleMode: props.request.subtitleMode ?? store.state.subtitleAssMode,
      })
      .catch(() => undefined);

    scheduleOsdHide();

    onCleanup(() => {
      unsub();
      if (osdTimer !== null) clearTimeout(osdTimer);
      if (countdownTimer !== null) clearInterval(countdownTimer);
      if (trapCleanup) trapCleanup();
      void props.player.stop();
    });
  });

  // Load drawers / similar data lazily
  createEffect(() => {
    const req = props.request;
    if (req.isLiveTv) {
      void props.jellyfin
        .getLiveTvChannels()
        .then((dtos) => {
          const mapped = dtos.map((d) =>
            mapBaseItemToChannel({
              id: d.Id,
              name: d.Name,
              channelNumber: d.ChannelNumber ?? null,
              isFavorite: d.UserData?.IsFavorite ?? false,
            }),
          );
          setChannels(sortLiveTvChannels(mapped));
        })
        .catch(() => undefined);
    } else if (req.seriesId) {
      void props.jellyfin
        .getEpisodes(req.seriesId, req.seasonId ?? undefined)
        .then((eps) => setEpisodes(eps))
        .catch(() => undefined);
    }
  });

  // Focus trap for modal/drawer overlays inside player
  createEffect(() => {
    const overlay = activeOverlay();
    if (trapCleanup) {
      trapCleanup();
      trapCleanup = null;
    }
    if (overlay === 'tracks') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-tracks-trap',
        groups: ['player-tracks-modal'],
        allowEscape: true,
      });
    } else if (overlay === 'channels') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-channels-trap',
        groups: ['player-channels-drawer'],
        allowEscape: true,
      });
    } else if (overlay === 'episodes') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-episodes-trap',
        groups: ['player-episodes-drawer'],
        allowEscape: true,
      });
    } else if (overlay === 'syncplay') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-syncplay-trap',
        groups: ['player-syncplay-modal'],
        allowEscape: true,
      });
    }
  });

  const playNextEpisode = (): void => {
    const nextId = props.request.nextEpisodeId;
    if (!nextId) {
      props.onExit();
      return;
    }
    const nextEp = episodes().find((e) => e.Id === nextId);
    const url = props.jellyfin.getDirectStreamUrl(
      nextId,
      nextEp?.MediaSources?.[0]?.Id ?? nextId,
    );
    const nextIdx = nextEp ? episodes().indexOf(nextEp) : -1;
    const afterNext = nextIdx >= 0 ? episodes()[nextIdx + 1] : undefined;

    store.navigate(
      {
        name: 'player',
        request: {
          ...props.request,
          itemId: nextId,
          title: nextEp?.Name ?? props.request.nextEpisodeTitle ?? 'Siguiente episodio',
          sourceUrl: url,
          startPositionMs: 0,
          nextEpisodeId: afterNext?.Id ?? null,
          nextEpisodeTitle: afterNext?.Name ?? null,
        },
      },
      { replace: true },
    );
  };

  // Netflix-style PlaybackEndedOverlay countdown (30 s) + 4 similar items
  createEffect(() => {
    const isEnded = snapshot().state === 'ENDED' && !snapshot().isLiveTv;
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (!isEnded) {
      setEndedCancelled(false);
      setEndedCountdown(JELLYX_CONSTANTS.segments.tvNextEpisodeFallbackSec);
      return;
    }

    void props.jellyfin
      .getSimilarItems(props.request.itemId, 4)
      .then((list) => setSimilarItems(list.slice(0, 4)))
      .catch(() => setSimilarItems([]));

    if (props.request.nextEpisodeId && !endedCancelled()) {
      setEndedCountdown(JELLYX_CONSTANTS.segments.tvNextEpisodeFallbackSec);
      countdownTimer = setInterval(() => {
        setEndedCountdown((prev) => {
          if (prev <= 1) {
            if (countdownTimer !== null) clearInterval(countdownTimer);
            playNextEpisode();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
  });

  const switchChannel = async (ch: JellyxChannel): Promise<void> => {
    setActiveOverlay('none');
    let sourceUrl = '';
    try {
      const info = await props.jellyfin.getPlaybackInfo(ch.id, {
        autoOpenLiveStream: true,
      });
      const first = info.MediaSources[0];
      if (first) {
        sourceUrl =
          first.DirectStreamUrl ??
          first.TranscodingUrl ??
          props.jellyfin.getDirectStreamUrl(ch.id, first.Id, {
            liveStreamId: first.LiveStreamId,
            playSessionId: info.PlaySessionId,
          });
      }
    } catch {
      sourceUrl = props.jellyfin.getDirectStreamUrl(ch.id, ch.id);
    }
    try {
      await props.player.load({
        itemId: ch.id,
        itemKind: 'TvChannel',
        title: ch.displayName,
        subtitle: ch.currentProgram?.name ?? 'En vivo',
        sourceUrl,
        isLiveTv: true,
      });
    } catch {
      // Blocked or failed channel load is handled by PlayerController/App alert state
    }
  };

  const openSyncPlay = async (): Promise<void> => {
    setActiveOverlay('syncplay');
    if (props.syncPlay?.listGroups) {
      const groups = await props.syncPlay.listGroups().catch(() => []);
      setSyncGroups(groups);
    }
  };

  // Focusable OSD Controls
  const playPauseBtn = useSpatialFocusable({
    id: 'player-play-pause',
    group: 'player-osd',
    onSelect: () => {
      scheduleOsdHide();
      void props.player.togglePlayPause();
    },
  });
  const rewindBtn = useSpatialFocusable({
    id: 'player-rewind',
    group: 'player-osd',
    onSelect: () => {
      scheduleOsdHide();
      void props.player.seekBy(-10_000);
    },
  });
  const ffBtn = useSpatialFocusable({
    id: 'player-ff',
    group: 'player-osd',
    onSelect: () => {
      scheduleOsdHide();
      void props.player.seekBy(10_000);
    },
  });
  const tracksBtn = useSpatialFocusable({
    id: 'player-tracks-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'tracks' ? 'none' : 'tracks')),
  });
  const drawerBtn = useSpatialFocusable({
    id: 'player-drawer-btn',
    group: 'player-osd',
    onSelect: () =>
      setActiveOverlay((o) => {
        if (props.request.isLiveTv) return o === 'channels' ? 'none' : 'channels';
        return o === 'episodes' ? 'none' : 'episodes';
      }),
  });
  const syncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-btn',
    group: 'player-osd',
    onSelect: () => void openSyncPlay(),
  });
  const telemetryBtn = useSpatialFocusable({
    id: 'player-telemetry-btn',
    group: 'player-osd',
    onSelect: () => setTelemetryVisible((v) => !v),
  });
  const exitBtn = useSpatialFocusable({
    id: 'player-exit-btn',
    group: 'player-osd',
    onSelect: () => props.onExit(),
  });
  const skipSegmentBtn = useSpatialFocusable({
    id: 'player-skip-segment',
    group: 'player-skip',
    onSelect: () => {
      const seg = snapshot().activeSegment;
      if (seg) {
        void props.player.seekTo(seg.endMs);
      }
    },
  });

  // Track modal close
  const closeTracksBtn = useSpatialFocusable({
    id: 'player-tracks-close',
    group: 'player-tracks-modal',
    onSelect: () => setActiveOverlay('none'),
  });
  const closeChannelsBtn = useSpatialFocusable({
    id: 'player-channels-close',
    group: 'player-channels-drawer',
    onSelect: () => setActiveOverlay('none'),
  });
  const closeEpisodesBtn = useSpatialFocusable({
    id: 'player-episodes-close',
    group: 'player-episodes-drawer',
    onSelect: () => setActiveOverlay('none'),
  });
  const createSyncBtn = useSpatialFocusable({
    id: 'player-syncplay-create',
    group: 'player-syncplay-modal',
    onSelect: async () => {
      if (props.syncPlay?.createGroup) {
        await props.syncPlay.createGroup(`Sala ${store.state.session.userName ?? 'TV'}`);
        const groups = (await props.syncPlay.listGroups?.().catch(() => [])) ?? [];
        setSyncGroups(groups);
      }
    },
  });
  const closeSyncBtn = useSpatialFocusable({
    id: 'player-syncplay-close',
    group: 'player-syncplay-modal',
    onSelect: () => setActiveOverlay('none'),
  });

  // PlaybackEndedOverlay controls
  const endedNextBtn = useSpatialFocusable({
    id: 'player-ended-next',
    group: 'player-ended',
    onSelect: playNextEpisode,
  });
  const endedCancelBtn = useSpatialFocusable({
    id: 'player-ended-cancel',
    group: 'player-ended',
    onSelect: () => {
      setEndedCancelled(true);
      if (countdownTimer !== null) clearInterval(countdownTimer);
      props.onExit();
    },
  });
  const endedMyListBtn = useSpatialFocusable({
    id: 'player-ended-mylist',
    group: 'player-ended',
    onSelect: () => store.toggleMyList(props.request.itemId),
  });

  const progressPct = createMemo(() => {
    const snap = snapshot();
    if (snap.durationMs <= 0) return 0;
    return Math.max(0, Math.min(100, (snap.positionMs / snap.durationMs) * 100));
  });

  const bufferPct = createMemo(() => {
    const snap = snapshot();
    if (snap.durationMs <= 0) return 0;
    return Math.max(0, Math.min(100, (snap.bufferedMs / snap.durationMs) * 100));
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div
      class="jx-player-root"
      onMouseMove={scheduleOsdHide}
      onClick={scheduleOsdHide}
    >
      {/* Video / AVPlay Surface */}
      <video ref={videoEl} class="jx-player-video" playsinline />

      {/* JASSUB ASS/SSA Canvas */}
      <canvas ref={canvasEl} class="jx-player-ass-canvas" />

      {/* Calibrated Subtitle Overlay (HDR OLED #D8D8D8 via --jx-subtitle-color) */}
      <Show when={snapshot().activeSubtitleCue}>
        {(cue) => (
          <div class="jx-subtitle-overlay">
            <span class="jx-subtitle-cue">{cue().text}</span>
          </div>
        )}
      </Show>

      {/* Buffering / Loading Spinner */}
      <Show when={snapshot().isBuffering || snapshot().state === 'LOADING'}>
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate3d(-50%, -50%, 0)',
            'z-index': 12,
          }}
        >
          <JellyxLoadingLogo size={64} />
        </div>
      </Show>

      {/* Skip Intro / Outro Button */}
      <Show when={snapshot().activeSegment}>
        {(seg) => (
          <div class="jx-skip-btn">
            <button
              ref={skipSegmentBtn.setRef}
              type="button"
              class={`jx-btn jx-btn--primary ${
                skipSegmentBtn.isFocused() ? 'jx-btn--focused' : ''
              }`}
              onMouseEnter={skipSegmentBtn.onMouseEnter}
              onClick={skipSegmentBtn.onClick}
            >
              ⏭ {seg().type === 'INTRO' ? 'Saltar intro' : 'Saltar créditos'}
            </button>
          </div>
        )}
      </Show>

      {/* TechnicalTelemetryHud (ⓘ) */}
      <Show when={telemetryVisible()}>
        <div class="jx-telemetry-hud" role="status" aria-label="Telemetría técnica">
          <div style={{ 'font-weight': '800', 'margin-bottom': '6px', color: 'var(--jx-primary)' }}>
            ⓘ TELEMETRÍA TÉCNICA
          </div>
          <div>Motor: {snapshot().telemetry.engine}</div>
          <div>
            Video: {snapshot().telemetry.codecVideo ?? '—'} ({snapshot().telemetry.resolution ?? '—'}){' '}
            {snapshot().telemetry.hdrMode ? `· ${snapshot().telemetry.hdrMode}` : ''}
          </div>
          <div>Audio: {snapshot().telemetry.codecAudio ?? '—'}</div>
          <div>
            Modo: {snapshot().telemetry.isDirectPlay ? 'Direct Play' : 'Transcodificación'} · Sub:{' '}
            {snapshot().telemetry.subtitleRenderMode}
          </div>
          <div>
            Buffer: {snapshot().telemetry.bufferAheadSec.toFixed(1)} s · Dropped:{' '}
            {snapshot().telemetry.droppedFrames} · RAM: {snapshot().telemetry.ramTier}
          </div>
          <Show when={snapshot().telemetry.liveLatencySec !== null}>
            <div>Latencia en vivo: {snapshot().telemetry.liveLatencySec?.toFixed(1)} s</div>
          </Show>
        </div>
      </Show>

      {/* Top Bar */}
      <Show when={osdVisible()}>
        <div class="jx-player-topbar">
          <div>
            <div style={{ 'font-size': '22px', 'font-weight': '800' }}>{props.request.title}</div>
            <Show when={props.request.subtitle}>
              <div style={{ 'font-size': '14px', opacity: 0.8 }}>{props.request.subtitle}</div>
            </Show>
          </div>

          <Show when={snapshot().isLiveTv}>
            <div class="jx-live-badge">● EN VIVO</div>
          </Show>
        </div>
      </Show>

      {/* Bottom OSD & LivePlayerBufferBar / Seekbar */}
      <Show when={osdVisible() && snapshot().state !== 'ENDED'}>
        <div class="jx-player-osd">
          <Show
            when={snapshot().isLiveTv}
            fallback={
              <div style={{ 'margin-bottom': '14px' }}>
                <div
                  style={{
                    position: 'relative',
                    height: '7px',
                    'border-radius': '4px',
                    'background-color': 'rgba(255,255,255,0.22)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      bottom: 0,
                      width: `${bufferPct()}%`,
                      'background-color': 'rgba(255,255,255,0.35)',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      bottom: 0,
                      width: `${progressPct()}%`,
                      'background-color': 'var(--jx-primary)',
                    }}
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    'justify-content': 'space-between',
                    'margin-top': '6px',
                    'font-size': '13px',
                  }}
                >
                  <span>{formatDurationMs(snapshot().positionMs)}</span>
                  <span>{formatDurationMs(snapshot().durationMs)}</span>
                </div>
              </div>
            }
          >
            {/* LivePlayerBufferBar */}
            <div style={{ 'margin-bottom': '14px' }}>
              <div style={{ display: 'flex', 'align-items': 'center', 'margin-bottom': '6px' }}>
                <span class="jx-live-badge" style={{ 'margin-right': '12px' }}>
                  ● EN VIVO
                </span>
                <span style={{ 'font-size': '13px' }}>
                  Buffer MSE: {snapshot().telemetry.bufferAheadSec.toFixed(1)} s
                </span>
              </div>
              <div
                style={{
                  height: '5px',
                  'border-radius': '4px',
                  'background-color': 'rgba(255,255,255,0.2)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, Math.max(8, snapshot().telemetry.bufferAheadSec * 5))}%`,
                    height: '100%',
                    'background-color': '#EF4444',
                  }}
                />
              </div>
            </div>
          </Show>

          <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between' }}>
            <div style={{ display: 'flex', 'align-items': 'center' }}>
              <button
                ref={playPauseBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  playPauseBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                onMouseEnter={playPauseBtn.onMouseEnter}
                onClick={playPauseBtn.onClick}
              >
                {snapshot().isPlaying ? '⏸ Pausa' : '▶ Reproducir'}
              </button>

              <Show when={!snapshot().isLiveTv}>
                <button
                  ref={rewindBtn.setRef}
                  type="button"
                  class={`jx-btn ${rewindBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                  style={{ 'margin-left': '10px' }}
                  onMouseEnter={rewindBtn.onMouseEnter}
                  onClick={rewindBtn.onClick}
                >
                  ↺ -10s
                </button>
                <button
                  ref={ffBtn.setRef}
                  type="button"
                  class={`jx-btn ${ffBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                  style={{ 'margin-left': '10px' }}
                  onMouseEnter={ffBtn.onMouseEnter}
                  onClick={ffBtn.onClick}
                >
                  +10s ↻
                </button>
              </Show>

              <button
                ref={tracksBtn.setRef}
                type="button"
                class={`jx-btn ${tracksBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '10px' }}
                onMouseEnter={tracksBtn.onMouseEnter}
                onClick={tracksBtn.onClick}
              >
                💬 Pistas
              </button>

              <Show when={props.request.isLiveTv || episodes().length > 0}>
                <button
                  ref={drawerBtn.setRef}
                  type="button"
                  class={`jx-btn ${drawerBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                  style={{ 'margin-left': '10px' }}
                  onMouseEnter={drawerBtn.onMouseEnter}
                  onClick={drawerBtn.onClick}
                >
                  {props.request.isLiveTv ? '📺 Canales' : '📑 Episodios'}
                </button>
              </Show>

              <button
                ref={syncPlayBtn.setRef}
                type="button"
                class={`jx-btn ${syncPlayBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '10px' }}
                onMouseEnter={syncPlayBtn.onMouseEnter}
                onClick={syncPlayBtn.onClick}
              >
                👥 SyncPlay
              </button>
            </div>

            <div style={{ display: 'flex', 'align-items': 'center' }}>
              <button
                ref={telemetryBtn.setRef}
                type="button"
                class={`jx-btn ${telemetryBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                onMouseEnter={telemetryBtn.onMouseEnter}
                onClick={telemetryBtn.onClick}
              >
                ⓘ
              </button>
              <button
                ref={exitBtn.setRef}
                type="button"
                class={`jx-btn ${exitBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '10px' }}
                onMouseEnter={exitBtn.onMouseEnter}
                onClick={exitBtn.onClick}
              >
                ✕ Salir
              </button>
            </div>
          </div>
        </div>
      </Show>

      {/* TrackSelectorModal */}
      <Show when={activeOverlay() === 'tracks'}>
        <div class="jx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Pistas de audio y subtítulos">
          <div class="jx-modal" style={{ 'max-width': '620px' }}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
              <h2 style={{ margin: 0, 'font-size': '22px' }}>Pistas de Audio y Subtítulos</h2>
              <button
                ref={closeTracksBtn.setRef}
                type="button"
                class={`jx-btn ${closeTracksBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                onMouseEnter={closeTracksBtn.onMouseEnter}
                onClick={closeTracksBtn.onClick}
              >
                Cerrar
              </button>
            </div>

            <div style={{ 'margin-bottom': '14px' }}>
              <div style={{ 'font-size': '13px', 'font-weight': '800', color: 'var(--jx-primary)', 'margin-bottom': '6px' }}>
                AUDIO
              </div>
              <For each={snapshot().audioTracks}>
                {(track) => {
                  const tBtn = useSpatialFocusable({
                    id: `track-audio-${track.index}`,
                    group: 'player-tracks-modal',
                    onSelect: () => {
                      void props.player.selectAudioTrack(track.index);
                    },
                  });
                  const isActive = () => snapshot().activeAudioTrackIndex === track.index;
                  return (
                    <button
                      ref={tBtn.setRef}
                      type="button"
                      class={`jx-platform-chip ${
                        isActive() ? 'jx-platform-chip--active' : ''
                      } ${tBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                      style={{ 'margin-bottom': '6px' }}
                      onMouseEnter={tBtn.onMouseEnter}
                      onClick={tBtn.onClick}
                    >
                      {track.label}
                    </button>
                  );
                }}
              </For>
            </div>

            <div>
              <div style={{ 'font-size': '13px', 'font-weight': '800', color: 'var(--jx-primary)', 'margin-bottom': '6px' }}>
                SUBTÍTULOS
              </div>
              {(() => {
                const offBtn = useSpatialFocusable({
                  id: 'track-sub-off',
                  group: 'player-tracks-modal',
                  onSelect: () => void props.player.selectSubtitleTrack(null),
                });
                return (
                  <button
                    ref={offBtn.setRef}
                    type="button"
                    class={`jx-platform-chip ${
                      snapshot().activeSubtitleTrackIndex === null
                        ? 'jx-platform-chip--active'
                        : ''
                    } ${offBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '6px' }}
                    onMouseEnter={offBtn.onMouseEnter}
                    onClick={offBtn.onClick}
                  >
                    Desactivados
                  </button>
                );
              })()}
              <For each={snapshot().subtitleTracks}>
                {(track) => {
                  const sBtn = useSpatialFocusable({
                    id: `track-sub-${track.index}`,
                    group: 'player-tracks-modal',
                    onSelect: () => {
                      void props.player.selectSubtitleTrack(track.index);
                    },
                  });
                  const isActive = () => snapshot().activeSubtitleTrackIndex === track.index;
                  return (
                    <button
                      ref={sBtn.setRef}
                      type="button"
                      class={`jx-platform-chip ${
                        isActive() ? 'jx-platform-chip--active' : ''
                      } ${sBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                      style={{ 'margin-bottom': '6px' }}
                      onMouseEnter={sBtn.onMouseEnter}
                      onClick={sBtn.onClick}
                    >
                      {track.label}
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </div>
      </Show>

      {/* LiveChannelDrawerOverlay */}
      <Show when={activeOverlay() === 'channels'}>
        <div class="jx-drawer-overlay" role="dialog" aria-modal="true" aria-label="Canales en vivo">
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
            <h2 style={{ margin: 0, 'font-size': '20px' }}>Canales en vivo</h2>
            <button
              ref={closeChannelsBtn.setRef}
              type="button"
              class={`jx-btn ${closeChannelsBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ padding: '6px 12px', 'font-size': '13px' }}
              onMouseEnter={closeChannelsBtn.onMouseEnter}
              onClick={closeChannelsBtn.onClick}
            >
              ✕
            </button>
          </div>
          <For each={channels()}>
            {(ch) => {
              const chBtn = useSpatialFocusable({
                id: `drawer-ch-${ch.id}`,
                group: 'player-channels-drawer',
                onSelect: () => void switchChannel(ch),
              });
              return (
                <button
                  ref={chBtn.setRef}
                  type="button"
                  class={`jx-channel-row ${
                    ch.id === props.request.itemId ? 'jx-channel-row--selected' : ''
                  } ${chBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                  style={{ width: '100%', 'text-align': 'left' }}
                  onMouseEnter={chBtn.onMouseEnter}
                  onClick={chBtn.onClick}
                >
                  <span class="jx-channel-num">{ch.channelNumber ?? 'TV'}</span>
                  <span style={{ 'font-weight': '700' }}>{ch.displayName}</span>
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      {/* EpisodeSelectorDrawerOverlay */}
      <Show when={activeOverlay() === 'episodes'}>
        <div class="jx-drawer-overlay" role="dialog" aria-modal="true" aria-label="Episodios">
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
            <h2 style={{ margin: 0, 'font-size': '20px' }}>Episodios</h2>
            <button
              ref={closeEpisodesBtn.setRef}
              type="button"
              class={`jx-btn ${closeEpisodesBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ padding: '6px 12px', 'font-size': '13px' }}
              onMouseEnter={closeEpisodesBtn.onMouseEnter}
              onClick={closeEpisodesBtn.onClick}
            >
              ✕
            </button>
          </div>
          <For each={episodes()}>
            {(ep, idx) => {
              const epBtn = useSpatialFocusable({
                id: `drawer-ep-${ep.Id}`,
                group: 'player-episodes-drawer',
                onSelect: async () => {
                  setActiveOverlay('none');
                  const next = episodes()[idx() + 1];
                  const url = props.jellyfin.getDirectStreamUrl(
                    ep.Id,
                    ep.MediaSources?.[0]?.Id ?? ep.Id,
                  );
                  await props.player.load({
                    ...props.request,
                    itemId: ep.Id,
                    title: ep.Name,
                    sourceUrl: url,
                    startPositionMs: 0,
                    nextEpisodeId: next?.Id ?? null,
                    nextEpisodeTitle: next?.Name ?? null,
                  });
                },
              });
              return (
                <button
                  ref={epBtn.setRef}
                  type="button"
                  class={`jx-channel-row ${
                    ep.Id === props.request.itemId ? 'jx-channel-row--selected' : ''
                  } ${epBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                  style={{ width: '100%', 'text-align': 'left' }}
                  onMouseEnter={epBtn.onMouseEnter}
                  onClick={epBtn.onClick}
                >
                  <span class="jx-channel-num">E{ep.IndexNumber ?? idx() + 1}</span>
                  <span style={{ 'font-weight': '700' }}>{ep.Name}</span>
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      {/* SyncPlayModal */}
      <Show when={activeOverlay() === 'syncplay'}>
        <div class="jx-modal-backdrop" role="dialog" aria-modal="true" aria-label="SyncPlay">
          <div class="jx-modal">
            <h2 style={{ margin: '0 0 10px 0', 'font-size': '22px' }}>👥 SyncPlay</h2>
            <p style={{ margin: '0 0 14px 0', 'font-size': '14px', color: 'var(--jx-on-surface-variant)' }}>
              Sincroniza la reproducción en tiempo real con otros dispositivos de tu servidor Jellyfin.
            </p>
            <div style={{ 'margin-bottom': '14px' }}>
              <For each={syncGroups()}>
                {(grp) => {
                  const gBtn = useSpatialFocusable({
                    id: `sync-grp-${grp.GroupId}`,
                    group: 'player-syncplay-modal',
                    onSelect: async () => {
                      await props.syncPlay?.joinGroup?.(grp.GroupId);
                      setActiveOverlay('none');
                    },
                  });
                  return (
                    <button
                      ref={gBtn.setRef}
                      type="button"
                      class={`jx-channel-row ${gBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                      style={{ width: '100%' }}
                      onMouseEnter={gBtn.onMouseEnter}
                      onClick={gBtn.onClick}
                    >
                      <span>{grp.GroupName} ({grp.Participants.length} participantes)</span>
                    </button>
                  );
                }}
              </For>
            </div>
            <div style={{ display: 'flex' }}>
              <button
                ref={createSyncBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  createSyncBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                style={{ flex: 1 }}
                onMouseEnter={createSyncBtn.onMouseEnter}
                onClick={createSyncBtn.onClick}
              >
                + Crear grupo
              </button>
              <button
                ref={closeSyncBtn.setRef}
                type="button"
                class={`jx-btn ${closeSyncBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '12px' }}
                onMouseEnter={closeSyncBtn.onMouseEnter}
                onClick={closeSyncBtn.onClick}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      </Show>

      {/* Netflix-style PlaybackEndedOverlay */}
      <Show when={snapshot().state === 'ENDED' && !snapshot().isLiveTv}>
        <div class="jx-ended-overlay" role="dialog" aria-label="Reproducción finalizada">
          <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '24px' }}>
            <div>
              <div style={{ 'font-size': '13px', 'font-weight': '800', color: 'var(--jx-primary)' }}>
                {props.request.nextEpisodeId
                  ? `SIGUIENTE EPISODIO EN ${endedCountdown()} S`
                  : 'REPRODUCCIÓN FINALIZADA'}
              </div>
              <h2 style={{ margin: '6px 0 0 0', 'font-size': '32px', 'font-weight': '900' }}>
                {props.request.nextEpisodeTitle ?? props.request.title}
              </h2>
            </div>

            <div style={{ display: 'flex', 'align-items': 'center' }}>
              <Show when={props.request.nextEpisodeId}>
                <button
                  ref={endedNextBtn.setRef}
                  type="button"
                  class={`jx-btn jx-btn--primary ${
                    endedNextBtn.isFocused() ? 'jx-btn--focused' : ''
                  }`}
                  onMouseEnter={endedNextBtn.onMouseEnter}
                  onClick={endedNextBtn.onClick}
                >
                  ▶ Reproducir ahora ({endedCountdown()}s)
                </button>
              </Show>

              <button
                ref={endedMyListBtn.setRef}
                type="button"
                class={`jx-btn ${endedMyListBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '12px' }}
                onMouseEnter={endedMyListBtn.onMouseEnter}
                onClick={endedMyListBtn.onClick}
              >
                {store.isInMyList(props.request.itemId) ? '✓ En Mi Lista' : '+ Mi Lista'}
              </button>

              <button
                ref={endedCancelBtn.setRef}
                type="button"
                class={`jx-btn ${endedCancelBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '12px' }}
                onMouseEnter={endedCancelBtn.onMouseEnter}
                onClick={endedCancelBtn.onClick}
              >
                Volver al catálogo
              </button>
            </div>
          </div>

          <Show when={similarItems().length > 0}>
            <div>
              <h3 style={{ margin: '0 0 14px 0', 'font-size': '20px' }}>Títulos recomendados</h3>
              <div style={{ display: 'flex' }}>
                <For each={similarItems()}>
                  {(sim, idx) => (
                    <div style={{ 'margin-right': '18px' }}>
                      <ItemCard
                        id={`ended-sim-${sim.Id}-${idx()}`}
                        group="player-ended"
                        item={sim}
                        client={props.jellyfin}
                        budget={budget()}
                        onSelect={(selected) =>
                          store.navigate(
                            {
                              name: 'detail',
                              itemId: selected.Id,
                              itemKind: selected.Type,
                            },
                            { replace: true },
                          )
                        }
                      />
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};
