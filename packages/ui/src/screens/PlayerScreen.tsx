import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  untrack,
  type Component,
} from 'solid-js';
import {
  computeProgramProgress,
  mapBaseItemToChannel,
  sortLiveTvChannels,
  type JellyxChannel,
} from '@jellyx/core';
import type { BaseItemDto, JellyfinClient, SyncPlayGroupInfo } from '@jellyx/jellyfin';
import { ItemCard } from '../components/ItemCard';
import {
  IconArrowLeft,
  IconBookmark,
  IconCheck,
  IconClosedCaption,
  IconGauge,
  IconHeart,
  IconInfo,
  IconLibrary,
  IconMaximize,
  IconMinimize,
  IconPause,
  IconPictureInPicture,
  IconPlay,
  IconRotateCcw,
  IconSkipBack,
  IconSkipForward,
  IconSpeaker,
  IconTv,
  IconVolume,
  IconWatchParty,
  IconX,
} from '../components/JellyxIcons';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import type { RemoteKeyAction } from '@jellyx/platform';
import type {
  PlaybackChapterMarker,
  PlaybackRequest,
  PlayerController,
  PlayerControllerSnapshot,
} from '../playerContracts';
import type { UiSyncPlayService, UiTelemetryService } from '../serviceContracts';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { useAppStore } from '../state/appStore';
import { formatDurationMs } from '../utils/uiHelpers';

export interface PlayerScreenProps {
  readonly request: PlaybackRequest;
  readonly player: PlayerController;
  readonly jellyfin: JellyfinClient;
  readonly syncPlay?: UiSyncPlayService;
  readonly telemetry?: UiTelemetryService;
  readonly seekIncrementMs?: number;
  readonly registerKeyHandler?: (
    handler: (action: RemoteKeyAction) => boolean,
  ) => () => void;
  readonly onExit: () => void;
}

type ActivePlayerOverlay =
  | 'none'
  | 'audio'
  | 'subtitles'
  | 'channels'
  | 'episodes'
  | 'chapters'
  | 'speed'
  | 'syncplay';

const LANGUAGE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  es: ['es', 'spa', 'esp', 'spanish', 'español', 'espanol', 'castellano', 'latino'],
  spa: ['es', 'spa', 'esp', 'spanish', 'español', 'espanol', 'castellano', 'latino'],
  en: ['en', 'eng', 'english', 'inglés', 'ingles'],
  eng: ['en', 'eng', 'english', 'inglés', 'ingles'],
  ja: ['ja', 'jpn', 'jap', 'japanese', 'japonés', 'japones'],
  jpn: ['ja', 'jpn', 'jap', 'japanese', 'japonés', 'japones'],
};

function matchesPreferredLanguage(
  track: { readonly language?: string | null; readonly label: string },
  preferred: string,
): boolean {
  const normPref = preferred.trim().toLowerCase();
  if (!normPref) return false;
  const aliases = LANGUAGE_ALIASES[normPref] ?? [normPref];
  const lang = (track.language ?? '').trim().toLowerCase();
  if (lang) {
    for (const alias of aliases) {
      if (lang === alias || lang.startsWith(`${alias}-`) || lang.startsWith(`${alias}_`)) {
        return true;
      }
    }
    if (normPref.length <= 3 && lang.startsWith(normPref)) {
      return true;
    }
  }
  const label = track.label.trim().toLowerCase();
  if (label) {
    for (const alias of aliases) {
      if (alias.length >= 4 && label.includes(alias)) {
        return true;
      }
      if (alias.length <= 3) {
        const re = new RegExp(`\\b${alias}\\b`, 'i');
        if (re.test(label)) return true;
      }
    }
  }
  return false;
}

type VideoZoomMode = 'contain' | 'fill' | 'zoom219';

const NEXT_EPISODE_COUNTDOWN_SECONDS = 10;
const LIVE_EPG_REFRESH_MS = 60_000;
const PLAYBACK_SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const;

const ZOOM_MODES: readonly {
  readonly id: VideoZoomMode;
  readonly label: string;
  readonly title: string;
  readonly objectFit: 'contain' | 'fill' | 'cover';
  readonly transform?: string;
}[] = [
  { id: 'contain', label: 'FIT', title: 'Ajustar', objectFit: 'contain' },
  { id: 'fill', label: 'FILL', title: 'Rellenar', objectFit: 'fill' },
  { id: 'zoom219', label: 'ZOOM', title: 'Zoom 21:9', objectFit: 'cover', transform: 'scale(1.33)' },
];

function mapChannelDto(d: BaseItemDto): JellyxChannel {
  const cur = d.CurrentProgram;
  return mapBaseItemToChannel({
    id: d.Id,
    name: d.Name,
    channelNumber: d.ChannelNumber ?? null,
    isFavorite: d.UserData?.IsFavorite ?? false,
    tags: d.Tags ?? null,
    genres: d.Genres ?? null,
    userData: d.UserData
      ? {
          isFavorite: d.UserData.IsFavorite,
          played: d.UserData.Played,
          playbackPositionTicks: d.UserData.PlaybackPositionTicks,
        }
      : null,
    currentProgram: cur
      ? {
          id: cur.Id,
          name: cur.Name ?? null,
          overview: cur.Overview ?? null,
          startDate: cur.StartDate ?? null,
          endDate: cur.EndDate ?? null,
          channelId: cur.ChannelId ?? d.Id,
        }
      : null,
  });
}

function resolveChapterAt(
  chapters: readonly PlaybackChapterMarker[],
  positionMs: number,
): PlaybackChapterMarker | null {
  if (chapters.length === 0) return null;
  let current: PlaybackChapterMarker | null = null;
  for (const ch of chapters) {
    if (ch.startPositionMs <= positionMs) {
      current = ch;
    } else {
      break;
    }
  }
  return current;
}

export const PlayerScreen: Component<PlayerScreenProps> = (props) => {
  const store = useAppStore();

  const [snapshot, setSnapshot] = createSignal<PlayerControllerSnapshot>(
    props.player.getSnapshot(),
  );
  const [currentRequest, setCurrentRequest] = createSignal<PlaybackRequest>(props.request);
  const [isMounted, setIsMounted] = createSignal(false);
  const [osdVisible, setOsdVisible] = createSignal(true);
  const [telemetryVisible, setTelemetryVisible] = createSignal(false);
  const [activeOverlay, setActiveOverlay] = createSignal<ActivePlayerOverlay>('none');
  const [loadError, setLoadError] = createSignal<string | null>(null);

  // Interactive seekbar scrubbing state
  const [isScrubbing, setIsScrubbing] = createSignal(false);
  const [scrubPositionMs, setScrubPositionMs] = createSignal<number | null>(null);
  const [hoverPositionMs, setHoverPositionMs] = createSignal<number | null>(null);
  const [seekbarFocused, setSeekbarFocused] = createSignal(false);

  // Controls state
  const [zoomMode, setZoomMode] = createSignal<VideoZoomMode>('contain');
  const [playbackRate, setPlaybackRate] = createSignal<number>(
    props.player.getSnapshot().playbackRate || 1,
  );
  const [isFavorite, setIsFavorite] = createSignal(false);
  const [isFullscreen, setIsFullscreen] = createSignal(false);
  const [isFloatingMini, setIsFloatingMini] = createSignal(
    Boolean(props.player.isFloatingMiniPlayer?.()),
  );
  const [isNativePip, setIsNativePip] = createSignal(false);

  // Channels & EPG state
  const [channels, setChannels] = createSignal<JellyxChannel[]>([]);
  const [channelCategory, setChannelCategory] = createSignal<string>('Todos');

  // Episodes & Seasons state
  const [seasons, setSeasons] = createSignal<BaseItemDto[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = createSignal<string | null>(
    props.request.seasonId ?? null,
  );
  const [episodes, setEpisodes] = createSignal<BaseItemDto[]>([]);
  const [rolloverNextEp, setRolloverNextEp] = createSignal<{
    episode: BaseItemDto;
    seasonId: string;
  } | null>(null);

  // Recommendations & transient feedback toast
  const [similarItems, setSimilarItems] = createSignal<BaseItemDto[]>([]);
  const [toastText, setToastText] = createSignal<string | null>(null);

  // SyncPlay / Watch Party state
  const [syncPlayGroups, setSyncPlayGroups] = createSignal<SyncPlayGroupInfo[]>([]);
  const [activeSyncPlayGroup, setActiveSyncPlayGroup] =
    createSignal<SyncPlayGroupInfo | null>(null);
  const [syncPlayGroupName, setSyncPlayGroupName] = createSignal('');
  const [syncPlayLoading, setSyncPlayLoading] = createSignal(false);
  const [syncPlayError, setSyncPlayError] = createSignal<string | null>(null);

  // 10s Auto-Next pre-end & ended countdown state
  const [endedCountdown, setEndedCountdown] = createSignal<number>(
    NEXT_EPISODE_COUNTDOWN_SECONDS,
  );
  const [endedCancelled, setEndedCancelled] = createSignal(false);
  const [autoNextActive, setAutoNextActive] = createSignal(false);
  const [autoNextDismissed, setAutoNextDismissed] = createSignal(false);
  const [autoNextCountdown, setAutoNextCountdown] = createSignal<number>(
    NEXT_EPISODE_COUNTDOWN_SECONDS,
  );

  let playerRootEl: HTMLDivElement | undefined;
  let videoEl: HTMLVideoElement | undefined;
  let canvasEl: HTMLCanvasElement | undefined;
  let seekbarEl: HTMLDivElement | undefined;
  let episodesDrawerEl: HTMLDivElement | undefined;
  let channelsDrawerEl: HTMLDivElement | undefined;

  let osdTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let autoNextTimer: ReturnType<typeof setInterval> | null = null;
  let epgRefreshTimer: ReturnType<typeof setInterval> | null = null;
  let trapCleanup: (() => void) | null = null;
  let dragActive = false;
  let lastLoadedKey: string | null = null;
  let appliedAudioPrefItemId: string | null = null;
  let appliedSubPrefItemId: string | null = null;
  const autoSkippedSegments = new Set<string>();
  const reportedErrors = new Set<string>();

  const hasFloatingMiniSupport = () =>
    typeof props.player.setFloatingMiniPlayer === 'function';

  const canUseNativePip = () =>
    typeof document !== 'undefined' &&
    Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled) &&
    !isAvPlay();

  const reportPlaybackErrorOnce = (message: string, reqOverride?: PlaybackRequest): void => {
    const trimmed = message.trim();
    if (!trimmed || !props.telemetry) return;
    const req = reqOverride ?? currentRequest();
    const key = `${req.itemId}:${trimmed}`;
    if (reportedErrors.has(key)) return;
    reportedErrors.add(key);
    void props.telemetry.reportPlaybackError({
      message: trimmed,
      itemId: req.itemId,
      itemKind: req.itemKind,
      sourceUrl: req.sourceUrl,
      engine: snapshot().telemetry.engine,
    });
  };

  const buildLoadRequest = (req: PlaybackRequest): PlaybackRequest => {
    const prefAudio =
      req.preferredAudioLanguage ?? store.state.preferences.preferredAudioLanguage;
    const prefSub =
      req.preferredSubtitleLanguage ?? store.state.preferences.preferredSubtitleLanguage;
    return {
      ...req,
      subtitleMode: req.subtitleMode ?? store.state.subtitleAssMode,
      preferredAudioLanguage:
        prefAudio && prefAudio.trim().length > 0 ? prefAudio.trim() : null,
      preferredSubtitleLanguage:
        prefSub && prefSub.trim().length > 0 ? prefSub.trim() : null,
    };
  };

  const syncNotifyPlayPause = (wasPlaying: boolean): void => {
    if (!activeSyncPlayGroup() || !props.syncPlay) return;
    if (wasPlaying) {
      void props.syncPlay.sendPause?.();
    } else {
      void props.syncPlay.sendUnpause?.();
    }
  };

  const syncNotifySeek = (targetMs: number): void => {
    if (!activeSyncPlayGroup() || !props.syncPlay) return;
    void props.syncPlay.sendSeek?.(Math.max(0, Math.round(targetMs)));
  };

  const togglePlayPauseWithSync = (): void => {
    const wasPlaying = snapshot().isPlaying;
    void props.player.togglePlayPause();
    syncNotifyPlayPause(wasPlaying);
  };

  const seekToWithSync = (targetMs: number): void => {
    const clamped = Math.max(0, Math.min(snapshot().durationMs || targetMs, targetMs));
    void props.player.seekTo(clamped);
    syncNotifySeek(clamped);
  };

  const seekByWithSync = (deltaMs: number): void => {
    const targetMs = Math.max(
      0,
      Math.min(
        snapshot().durationMs || snapshot().positionMs + deltaMs,
        snapshot().positionMs + deltaMs,
      ),
    );
    void props.player.seekBy(deltaMs);
    syncNotifySeek(targetMs);
  };

  const seekIncMs = () => props.seekIncrementMs ?? 10_000;
  const seekIncLabelSec = () => Math.round(seekIncMs() / 1000);
  const isPlayingMemo = createMemo(() => snapshot().isPlaying);
  const playerStateMemo = createMemo(() => snapshot().state);
  const playerEngineMemo = createMemo(() => snapshot().telemetry.engine);
  const isLiveTvMemo = createMemo(() => snapshot().isLiveTv);
  const activeSegmentTypeMemo = createMemo(() => snapshot().activeSegment?.type ?? null);
  const isBlockedMemo = createMemo(() => Boolean(snapshot().isBlockedByConcurrentLimit));

  const isAvPlay = () =>
    playerEngineMemo() === 'AVPLAY_TIZEN' ||
    playerEngineMemo() === 'LIBMPV_DESKTOP';
  const isEndedOverlayVisible = () =>
    playerStateMemo() === 'ENDED' && !isLiveTvMemo() && !endedCancelled();
  const isErrorOverlayVisible = () =>
    (playerStateMemo() === 'ERROR' || loadError() !== null) &&
    !isBlockedMemo();

  const chapters = createMemo<readonly PlaybackChapterMarker[]>(
    () => currentRequest().chapters ?? [],
  );

  const displayPositionMs = createMemo(() => {
    const scrub = scrubPositionMs();
    if (scrub !== null) return scrub;
    return snapshot().positionMs;
  });

  const currentChapter = createMemo(() =>
    resolveChapterAt(chapters(), displayPositionMs()),
  );

  const tooltipPositionMs = createMemo(() => {
    if (isScrubbing() && scrubPositionMs() !== null) return scrubPositionMs();
    if (hoverPositionMs() !== null) return hoverPositionMs();
    if (seekbarFocused() && scrubPositionMs() !== null) return scrubPositionMs();
    return null;
  });

  const tooltipChapter = createMemo(() => {
    const pos = tooltipPositionMs();
    if (pos === null) return null;
    return resolveChapterAt(chapters(), pos);
  });

  const activeZoomSpec = createMemo(
    () => ZOOM_MODES.find((z) => z.id === zoomMode()) ?? ZOOM_MODES[0]!,
  );

  // Episode navigation helpers (with automatic next-season rollover)
  const currentEpisodeIndex = createMemo(() =>
    episodes().findIndex((e) => e.Id === currentRequest().itemId),
  );

  const prevEpisode = createMemo<BaseItemDto | null>(() => {
    const idx = currentEpisodeIndex();
    if (idx <= 0) return null;
    return episodes()[idx - 1] ?? null;
  });

  const nextEpisode = createMemo<BaseItemDto | null>(() => {
    const idx = currentEpisodeIndex();
    if (idx >= 0 && idx + 1 < episodes().length) {
      return episodes()[idx + 1] ?? null;
    }
    const rollover = rolloverNextEp();
    if (rollover) return rollover.episode;
    return null;
  });

  const hasNextEpisode = createMemo(
    () => Boolean(nextEpisode() || currentRequest().nextEpisodeId),
  );

  const nextEpisodeLabel = createMemo(() => {
    const ep = nextEpisode();
    if (ep) {
      const sNum = ep.ParentIndexNumber;
      const eNum = ep.IndexNumber;
      const prefix =
        sNum != null && eNum != null
          ? `T${sNum} · E${eNum} `
          : eNum != null
            ? `E${eNum} `
            : '';
      return `${prefix}${ep.Name}`;
    }
    return currentRequest().nextEpisodeTitle ?? 'Siguiente episodio';
  });

  // Channel categories & filtered list
  const channelCategories = createMemo<string[]>(() => {
    const set = new Set<string>();
    for (const ch of channels()) {
      if (ch.group && ch.group.trim().length > 0) {
        set.add(ch.group);
      }
    }
    return ['Todos', 'Favoritos', ...Array.from(set)];
  });

  const filteredChannels = createMemo<JellyxChannel[]>(() => {
    const cat = channelCategory();
    const list = channels();
    if (cat === 'Todos') return list;
    if (cat === 'Favoritos') return list.filter((c) => c.favorite);
    return list.filter((c) => c.group === cat);
  });

  const scheduleOsdHide = (): void => {
    if (osdTimer !== null) {
      clearTimeout(osdTimer);
      osdTimer = null;
    }
    setOsdVisible(true);
    const shouldStayVisible = untrack(
      () =>
        activeOverlay() !== 'none' ||
        !isPlayingMemo() ||
        isScrubbing() ||
        isEndedOverlayVisible() ||
        isErrorOverlayVisible(),
    );
    if (shouldStayVisible) {
      return;
    }
    osdTimer = setTimeout(() => {
      osdTimer = null;
      if (
        activeOverlay() === 'none' &&
        isPlayingMemo() &&
        !isScrubbing() &&
        !isEndedOverlayVisible() &&
        !isErrorOverlayVisible()
      ) {
        setOsdVisible(false);
      }
    }, 5000);
  };

  const commitScrubSeek = (targetMs: number): void => {
    const clamped = Math.max(0, Math.min(snapshot().durationMs || targetMs, targetMs));
    setIsScrubbing(false);
    setScrubPositionMs(null);
    seekToWithSync(clamped);
    scheduleOsdHide();
  };

  const clientXToPositionMs = (clientX: number): number | null => {
    if (!seekbarEl) return null;
    const duration = snapshot().durationMs;
    if (duration <= 0) return null;
    const rect = seekbarEl.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * duration);
  };

  const handleSeekPointerDown = (ev: MouseEvent): void => {
    if (snapshot().isLiveTv || snapshot().durationMs <= 0) return;
    ev.stopPropagation();
    const pos = clientXToPositionMs(ev.clientX);
    if (pos === null) return;
    dragActive = true;
    setIsScrubbing(true);
    setScrubPositionMs(pos);
    scheduleOsdHide();
  };

  const handleSeekMouseMove = (ev: MouseEvent): void => {
    if (snapshot().isLiveTv || snapshot().durationMs <= 0) return;
    const pos = clientXToPositionMs(ev.clientX);
    if (pos !== null) {
      setHoverPositionMs(pos);
      if (dragActive) {
        setScrubPositionMs(pos);
      }
    }
  };

  const handleSeekMouseLeave = (): void => {
    if (!dragActive) {
      setHoverPositionMs(null);
    }
  };

  const cycleZoomMode = (): void => {
    const idx = ZOOM_MODES.findIndex((z) => z.id === zoomMode());
    const next = ZOOM_MODES[(idx + 1) % ZOOM_MODES.length]!;
    setZoomMode(next.id);
    void props.player.setZoomMode?.(next.id);
    scheduleOsdHide();
  };

  const showToast = (text: string): void => {
    setToastText(text);
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      setToastText(null);
      toastTimer = null;
    }, 1500);
  };

  const adjustVolume = (delta: number): void => {
    const snap = snapshot();
    const domMuted = !isAvPlay() && videoEl ? Boolean(videoEl.muted) : snap.isMuted;
    const domVol =
      !isAvPlay() && videoEl && typeof videoEl.volume === 'number' && Number.isFinite(videoEl.volume)
        ? videoEl.volume
        : snap.volume;
    const cur = domMuted ? 0 : domVol;
    const next = Math.max(0, Math.min(1, Math.round((cur + delta) * 100) / 100));
    props.player.setVolume?.(next);
    if (delta > 0 && next > 0 && domMuted) {
      props.player.setMuted?.(false);
    }
    const pct = Math.round(next * 100);
    showToast(pct === 0 ? 'Silenciado' : `Volumen ${pct}%`);
    scheduleOsdHide();
  };

  const toggleMute = (): void => {
    const snap = snapshot();
    const nextMuted = !snap.isMuted;
    props.player.setMuted?.(nextMuted);
    const pct = Math.round((snap.volume ?? 1) * 100);
    showToast(nextMuted ? 'Silenciado' : `Volumen ${pct}%`);
    scheduleOsdHide();
  };

  const toggleFullscreen = (): void => {
    if (props.player.toggleFullscreen) {
      void Promise.resolve(props.player.toggleFullscreen())
        .then(() => setIsFullscreen((prev) => !prev))
        .catch(() => undefined);
      scheduleOsdHide();
      return;
    }
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    } else if (playerRootEl?.requestFullscreen) {
      void playerRootEl.requestFullscreen().catch(() => undefined);
    }
    scheduleOsdHide();
  };

  const exitFloatingMiniPlayer = async (): Promise<void> => {
    if (!hasFloatingMiniSupport() || !isFloatingMini()) return;
    try {
      const result = await props.player.setFloatingMiniPlayer?.(false);
      setIsFloatingMini(typeof result === 'boolean' ? result : false);
      scheduleOsdHide();
    } catch {
      setIsFloatingMini(false);
    }
  };

  const toggleFloatingMiniPlayer = async (): Promise<void> => {
    if (hasFloatingMiniSupport()) {
      const next = !isFloatingMini();
      try {
        const result = await props.player.setFloatingMiniPlayer?.(next);
        const active = typeof result === 'boolean' ? result : next;
        setIsFloatingMini(active);
        if (active) {
          setActiveOverlay('none');
          setTelemetryVisible(false);
        } else {
          showToast('Ventana restaurada');
        }
        scheduleOsdHide();
      } catch {
        // Ignore host errors when toggling floating mode.
      }
      return;
    }
    if (canUseNativePip() && videoEl) {
      const doc = document as Document & {
        pictureInPictureElement?: Element | null;
        exitPictureInPicture?: () => Promise<void>;
      };
      if (doc.pictureInPictureElement) {
        void doc.exitPictureInPicture?.().catch(() => undefined);
      } else if (typeof videoEl.requestPictureInPicture === 'function') {
        void videoEl.requestPictureInPicture().catch(() => undefined);
      }
    }
  };

  const toggleFavorite = async (): Promise<void> => {
    const itemId = currentRequest().itemId;
    const nextFav = !isFavorite();
    setIsFavorite(nextFav);
    try {
      await props.jellyfin.setFavorite?.(itemId, nextFav);
      if (currentRequest().isLiveTv) {
        setChannels((prev) =>
          sortLiveTvChannels(
            prev.map((ch) => (ch.id === itemId ? { ...ch, favorite: nextFav } : ch)),
          ),
        );
      }
    } catch {
      setIsFavorite(!nextFav);
    }
    scheduleOsdHide();
  };

  const toggleChannelFavorite = async (
    ch: JellyxChannel,
    ev: MouseEvent,
  ): Promise<void> => {
    ev.stopPropagation();
    const nextFav = !ch.favorite;
    setChannels((prev) =>
      sortLiveTvChannels(
        prev.map((item) => (item.id === ch.id ? { ...item, favorite: nextFav } : item)),
      ),
    );
    if (ch.id === currentRequest().itemId) {
      setIsFavorite(nextFav);
    }
    try {
      await props.jellyfin.setFavorite?.(ch.id, nextFav);
    } catch {
      setChannels((prev) =>
        sortLiveTvChannels(
          prev.map((item) =>
            item.id === ch.id ? { ...item, favorite: !nextFav } : item,
          ),
        ),
      );
      if (ch.id === currentRequest().itemId) {
        setIsFavorite(!nextFav);
      }
    }
  };

  const selectSpeed = (rate: number): void => {
    setPlaybackRate(rate);
    props.player.setPlaybackRate?.(rate);
    setActiveOverlay('none');
    scheduleOsdHide();
  };

  const refreshSyncPlayGroups = async (): Promise<void> => {
    const svc = props.syncPlay;
    if (!svc?.listGroups) return;
    setSyncPlayLoading(true);
    setSyncPlayError(null);
    try {
      const list = await svc.listGroups();
      const safeList = Array.isArray(list) ? list : [];
      setSyncPlayGroups(safeList);
      const current = activeSyncPlayGroup();
      if (current) {
        const refreshed = safeList.find((g) => g.GroupId === current.GroupId);
        if (refreshed) {
          setActiveSyncPlayGroup(refreshed);
        }
      }
    } catch (err) {
      setSyncPlayError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudieron cargar los grupos.',
      );
    } finally {
      setSyncPlayLoading(false);
    }
  };

  const handleCreateSyncPlayGroup = async (): Promise<void> => {
    const svc = props.syncPlay;
    if (!svc?.createGroup) return;
    const rawName = syncPlayGroupName().trim();
    const name = rawName || `Sala ${currentRequest().title}`.slice(0, 48);
    setSyncPlayLoading(true);
    setSyncPlayError(null);
    try {
      const created = await svc.createGroup(name);
      if (created) {
        setActiveSyncPlayGroup(created);
        setSyncPlayGroupName('');
        showToast(`Watch Party: ${created.GroupName}`);
      }
      await refreshSyncPlayGroups();
    } catch (err) {
      setSyncPlayError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudo crear el grupo.',
      );
    } finally {
      setSyncPlayLoading(false);
    }
  };

  const handleJoinSyncPlayGroup = async (groupId: string): Promise<void> => {
    const svc = props.syncPlay;
    if (!svc?.joinGroup) return;
    setSyncPlayLoading(true);
    setSyncPlayError(null);
    try {
      const joined = await svc.joinGroup(groupId);
      if (joined) {
        setActiveSyncPlayGroup(joined);
        showToast(`Unido a ${joined.GroupName}`);
      }
      await refreshSyncPlayGroups();
    } catch (err) {
      setSyncPlayError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudo unir al grupo.',
      );
    } finally {
      setSyncPlayLoading(false);
    }
  };

  const handleLeaveSyncPlayGroup = async (): Promise<void> => {
    const svc = props.syncPlay;
    if (!svc?.leaveGroup) return;
    setSyncPlayLoading(true);
    setSyncPlayError(null);
    try {
      await svc.leaveGroup();
      setActiveSyncPlayGroup(null);
      showToast('Saliste del grupo');
      await refreshSyncPlayGroups();
    } catch (err) {
      setSyncPlayError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudo salir del grupo.',
      );
    } finally {
      setSyncPlayLoading(false);
    }
  };

  const skipCurrentSegment = (seg: {
    readonly type: 'INTRO' | 'OUTRO';
    readonly startMs: number;
    readonly endMs: number;
  }): void => {
    if (props.player.skipActiveSegment) {
      void props.player.skipActiveSegment();
      return;
    }
    void props.player.seekTo(seg.endMs);
  };

  const loadChannels = async (): Promise<void> => {
    try {
      const dtos = await props.jellyfin.getLiveTvChannels();
      const mapped = dtos.map(mapChannelDto);
      const sorted = sortLiveTvChannels(mapped);
      setChannels(sorted);
      const cur = sorted.find((c) => c.id === currentRequest().itemId);
      if (cur) setIsFavorite(cur.favorite);
    } catch {
      // Keep previous channel list on transient refresh failures
    }
  };

  const loadSeasonEpisodes = async (
    seriesId: string,
    seasonId: string | undefined,
  ): Promise<void> => {
    try {
      const eps = await props.jellyfin.getEpisodes(seriesId, seasonId);
      setEpisodes(eps);
    } catch {
      // Ignore transient errors
    }
  };

  const playEpisode = async (
    ep: BaseItemDto,
    seasonIdOverride?: string | null,
  ): Promise<void> => {
    setActiveOverlay('none');
    setAutoNextActive(false);
    setAutoNextDismissed(false);
    setEndedCancelled(false);
    const req = currentRequest();
    const list = episodes();
    const idx = list.findIndex((item) => item.Id === ep.Id);
    const afterNext = idx >= 0 ? list[idx + 1] : undefined;
    const url = props.jellyfin.getDirectStreamUrl(
      ep.Id,
      ep.MediaSources?.[0]?.Id ?? ep.Id,
    );
    const targetSeasonId = seasonIdOverride ?? ep.SeasonId ?? req.seasonId ?? null;
    if (targetSeasonId) setSelectedSeasonId(targetSeasonId);

    const nextReq: PlaybackRequest = {
      ...req,
      itemId: ep.Id,
      itemKind: ep.Type || 'Episode',
      title: ep.Name,
      subtitle:
        ep.SeriesName && ep.ParentIndexNumber != null && ep.IndexNumber != null
          ? `${ep.SeriesName} · T${ep.ParentIndexNumber} E${ep.IndexNumber}`
          : req.subtitle,
      seasonId: targetSeasonId,
      mediaSourceId: ep.MediaSources?.[0]?.Id ?? null,
      playSessionId: null,
      liveStreamId: null,
      segments: undefined,
      sourceUrl: url,
      startPositionMs: 0,
      durationMs: ep.RunTimeTicks ? Math.round(ep.RunTimeTicks / 10_000) : undefined,
      nextEpisodeId: afterNext?.Id ?? null,
      nextEpisodeTitle: afterNext?.Name ?? null,
      chapters: (ep.Chapters ?? []).map((c) => ({
        startPositionMs: Math.round((c.StartPositionTicks ?? 0) / 10_000),
        name: c.Name ?? null,
      })),
    };
    const isSameItem = ep.Id === props.request.itemId;
    setCurrentRequest(nextReq);
    setIsFavorite(Boolean(ep.UserData?.IsFavorite));
    setLoadError(null);
    store.navigate({ name: 'player', request: nextReq }, { replace: true });
    if (isSameItem) {
      try {
        await props.player.load(buildLoadRequest(nextReq));
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'No se pudo cargar este episodio.';
        setLoadError(msg);
        reportPlaybackErrorOnce(msg, nextReq);
      }
    }
  };

  const playPrevEpisode = (): void => {
    const prev = prevEpisode();
    if (prev) {
      void playEpisode(prev);
    }
  };

  const playNextEpisode = (): void => {
    if (autoNextTimer !== null) {
      clearInterval(autoNextTimer);
      autoNextTimer = null;
    }
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    setAutoNextActive(false);

    const idx = currentEpisodeIndex();
    if (idx >= 0 && idx + 1 < episodes().length) {
      const ep = episodes()[idx + 1]!;
      void playEpisode(ep);
      return;
    }

    const rollover = rolloverNextEp();
    if (rollover) {
      void playEpisode(rollover.episode, rollover.seasonId);
      return;
    }

    const req = currentRequest();
    const nextId = req.nextEpisodeId;
    if (!nextId) {
      props.onExit();
      return;
    }
    const nextEp = episodes().find((e) => e.Id === nextId);
    if (nextEp) {
      void playEpisode(nextEp);
      return;
    }
    const url = props.jellyfin.getDirectStreamUrl(nextId, nextId);
    store.navigate(
      {
        name: 'player',
        request: {
          ...req,
          itemId: nextId,
          title: req.nextEpisodeTitle ?? 'Siguiente episodio',
          sourceUrl: url,
          startPositionMs: 0,
          nextEpisodeId: null,
          nextEpisodeTitle: null,
        },
      },
      { replace: true },
    );
  };

  const stepLiveChannel = (delta: 1 | -1): void => {
    const list = channels();
    if (list.length === 0) return;
    const curId = currentRequest().itemId;
    const curIdx = list.findIndex((c) => c.id === curId);
    const nextIdx =
      curIdx >= 0
        ? (curIdx + delta + list.length) % list.length
        : delta > 0
          ? 0
          : list.length - 1;
    const nextChannel = list[nextIdx];
    if (nextChannel) {
      void switchChannel(nextChannel);
    }
  };

  const reloadCurrentStream = (): void => {
    const req = currentRequest();
    setLoadError(null);
    showToast('Recargando señal');
    scheduleOsdHide();
    void props.player
      .load(buildLoadRequest(req))
      .catch((err) => {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'No se pudo recargar la señal.';
        setLoadError(msg);
        reportPlaybackErrorOnce(msg, req);
      });
  };

  const handleRemoteAction = (action: RemoteKeyAction): boolean => {
    if (action === 'BACK') {
      if (isFloatingMini()) {
        void exitFloatingMiniPlayer();
        return true;
      }
      if (activeOverlay() !== 'none') {
        setActiveOverlay('none');
        scheduleOsdHide();
        return true;
      }
      if (autoNextActive()) {
        setAutoNextDismissed(true);
        setAutoNextActive(false);
        if (autoNextTimer !== null) {
          clearInterval(autoNextTimer);
          autoNextTimer = null;
        }
        scheduleOsdHide();
        return true;
      }
      if (isEndedOverlayVisible()) {
        setEndedCancelled(true);
        if (countdownTimer !== null) {
          clearInterval(countdownTimer);
          countdownTimer = null;
        }
        scheduleOsdHide();
        return true;
      }
      return false;
    }

    if (action === 'INFO') {
      setTelemetryVisible((v) => !v);
      return true;
    }

    if (action === 'CHANNEL_UP' || action === 'CHANNEL_DOWN') {
      if (currentRequest().isLiveTv || snapshot().isLiveTv) {
        stepLiveChannel(action === 'CHANNEL_UP' ? 1 : -1);
        return true;
      }
      return false;
    }

    // Browser keyboard playback controls: intercept before SpatialNav when no overlay is open
    if (
      store.state.platformState.platformId === 'browser' &&
      activeOverlay() === 'none' &&
      !isEndedOverlayVisible() &&
      !isErrorOverlayVisible()
    ) {
      if (action === 'PLAY_PAUSE') {
        const wasPlaying = snapshot().isPlaying;
        togglePlayPauseWithSync();
        showToast(wasPlaying ? 'Pausado' : 'Reproduciendo');
        scheduleOsdHide();
        return true;
      }
      if (action === 'UP') {
        adjustVolume(0.05);
        return true;
      }
      if (action === 'DOWN') {
        adjustVolume(-0.05);
        return true;
      }
      if (action === 'LEFT') {
        if (!snapshot().isLiveTv) {
          seekByWithSync(-seekIncMs());
          showToast(`-${seekIncLabelSec()}s`);
          scheduleOsdHide();
        }
        return true;
      }
      if (action === 'RIGHT') {
        if (!snapshot().isLiveTv) {
          seekByWithSync(seekIncMs());
          showToast(`+${seekIncLabelSec()}s`);
          scheduleOsdHide();
        }
        return true;
      }
    }

    // D-pad Left/Right scrubbing while seekbar has focus
    if (
      activeOverlay() === 'none' &&
      !snapshot().isLiveTv &&
      seekbarFocus.isFocused() &&
      (action === 'LEFT' || action === 'RIGHT')
    ) {
      const duration = snapshot().durationMs;
      if (duration > 0) {
        const base = scrubPositionMs() ?? snapshot().positionMs;
        const delta = action === 'LEFT' ? -seekIncMs() : seekIncMs();
        const nextPos = Math.max(0, Math.min(duration, base + delta));
        setScrubPositionMs(nextPos);
        seekToWithSync(nextPos);
      }
      scheduleOsdHide();
      return true;
    }

    if (
      activeOverlay() === 'none' &&
      !isEndedOverlayVisible() &&
      !isErrorOverlayVisible()
    ) {
      if (!osdVisible()) {
        if (action === 'UP' || action === 'DOWN' || action === 'SELECT') {
          scheduleOsdHide();
          return true;
        }
        if (action === 'LEFT' || action === 'RIGHT') {
          if (!snapshot().isLiveTv) {
            const deltaMs = action === 'LEFT' ? -seekIncMs() : seekIncMs();
            seekByWithSync(deltaMs);
          } else {
            scheduleOsdHide();
          }
          return true;
        }
      } else if (
        action === 'UP' ||
        action === 'DOWN' ||
        action === 'LEFT' ||
        action === 'RIGHT' ||
        action === 'SELECT'
      ) {
        scheduleOsdHide();
      }
    }

    return false;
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
      if (next.playbackRate && next.playbackRate !== playbackRate()) {
        setPlaybackRate(next.playbackRate);
      }
    });
    const unsubSurfaceActivity = props.player.onSurfaceActivity?.(() => {
      scheduleOsdHide();
    });
    const unsubFloating = props.player.onFloatingMiniPlayerChange?.((active) => {
      setIsFloatingMini(active);
      if (active) {
        setActiveOverlay('none');
        setTelemetryVisible(false);
      }
      scheduleOsdHide();
    });
    const onEnterPip = () => setIsNativePip(true);
    const onLeavePip = () => setIsNativePip(false);
    if (videoEl) {
      videoEl.addEventListener('enterpictureinpicture', onEnterPip);
      videoEl.addEventListener('leavepictureinpicture', onLeavePip);
    }
    const unregisterKeys = props.registerKeyHandler?.(handleRemoteAction);

    const onWindowMouseMove = (ev: MouseEvent) => {
      if (!dragActive) return;
      const pos = clientXToPositionMs(ev.clientX);
      if (pos !== null) {
        setScrubPositionMs(pos);
      }
    };
    const onWindowMouseUp = (ev: MouseEvent) => {
      if (!dragActive) return;
      dragActive = false;
      const pos = clientXToPositionMs(ev.clientX) ?? scrubPositionMs();
      if (pos !== null) {
        commitScrubSeek(pos);
      } else {
        setIsScrubbing(false);
        setScrubPositionMs(null);
      }
    };
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const key = ev.key;
      if (key === 'Escape') {
        if (isFloatingMini()) {
          ev.preventDefault();
          void exitFloatingMiniPlayer();
          return;
        }
        if (activeOverlay() !== 'none') {
          ev.preventDefault();
          setActiveOverlay('none');
          scheduleOsdHide();
          return;
        }
        if (isEndedOverlayVisible() || isErrorOverlayVisible()) return;
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          ev.preventDefault();
          void document.exitFullscreen?.().catch(() => undefined);
          return;
        }
        ev.preventDefault();
        props.onExit();
        return;
      }

      if (isEndedOverlayVisible() || isErrorOverlayVisible()) return;
      if (activeOverlay() !== 'none') return;

      if (key === 'p' || key === 'P') {
        if (hasFloatingMiniSupport() || canUseNativePip()) {
          ev.preventDefault();
          void toggleFloatingMiniPlayer();
        }
        return;
      }

      if (isFloatingMini()) {
        if (key === ' ' || key === 'k' || key === 'K') {
          ev.preventDefault();
          togglePlayPauseWithSync();
          scheduleOsdHide();
        } else if (key === 'm' || key === 'M') {
          ev.preventDefault();
          toggleMute();
        }
        return;
      }

      if (key === ' ' || key === 'k' || key === 'K') {
        ev.preventDefault();
        const wasPlaying = snapshot().isPlaying;
        togglePlayPauseWithSync();
        showToast(wasPlaying ? 'Pausado' : 'Reproduciendo');
        scheduleOsdHide();
      } else if (key === 'ArrowUp') {
        ev.preventDefault();
        adjustVolume(0.05);
      } else if (key === 'ArrowDown') {
        ev.preventDefault();
        adjustVolume(-0.05);
      } else if (key === 'ArrowLeft') {
        if (!snapshot().isLiveTv) {
          ev.preventDefault();
          seekByWithSync(-seekIncMs());
          showToast(`-${seekIncLabelSec()}s`);
          scheduleOsdHide();
        }
      } else if (key === 'ArrowRight') {
        if (!snapshot().isLiveTv) {
          ev.preventDefault();
          seekByWithSync(seekIncMs());
          showToast(`+${seekIncLabelSec()}s`);
          scheduleOsdHide();
        }
      } else if (key === 'f' || key === 'F') {
        ev.preventDefault();
        toggleFullscreen();
      } else if (key === 'm' || key === 'M') {
        ev.preventDefault();
        toggleMute();
      } else if (key === 'i' || key === 'I') {
        ev.preventDefault();
        setTelemetryVisible((v) => !v);
      } else if (key === 'a' || key === 'A') {
        ev.preventDefault();
        setActiveOverlay('audio');
        scheduleOsdHide();
      } else if (key === 's' || key === 'S' || key === 'c' || key === 'C') {
        ev.preventDefault();
        setActiveOverlay('subtitles');
        scheduleOsdHide();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onWindowMouseMove);
      window.addEventListener('mouseup', onWindowMouseUp);
      window.addEventListener('keydown', onKeyDown);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', onFullscreenChange);
    }

    setIsMounted(true);

    onCleanup(() => {
      unsub();
      unsubSurfaceActivity?.();
      unsubFloating?.();
      if (videoEl) {
        videoEl.removeEventListener('enterpictureinpicture', onEnterPip);
        videoEl.removeEventListener('leavepictureinpicture', onLeavePip);
      }
      unregisterKeys?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('mousemove', onWindowMouseMove);
        window.removeEventListener('mouseup', onWindowMouseUp);
        window.removeEventListener('keydown', onKeyDown);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        document.documentElement.classList.remove('jx-avplay-transparent');
      }
      if (osdTimer !== null) clearTimeout(osdTimer);
      if (toastTimer !== null) clearTimeout(toastTimer);
      if (countdownTimer !== null) clearInterval(countdownTimer);
      if (autoNextTimer !== null) clearInterval(autoNextTimer);
      if (epgRefreshTimer !== null) clearInterval(epgRefreshTimer);
      if (trapCleanup) trapCleanup();
      lastLoadedKey = null;
      store.setHdrActive(false);
      if (props.player.isFloatingMiniPlayer?.()) {
        void props.player.setFloatingMiniPlayer?.(false);
      }
      props.player.setOsdLayout?.('hidden');
      void props.player.stop();
    });
  });

  // Reactive stream load / reload when props.request changes (never re-runs on snapshot ticks)
  createEffect(() => {
    if (!isMounted()) return;
    const req = props.request;
    const loadKey = `${req.itemId}|${req.mediaSourceId ?? ''}|${req.sourceUrl}`;
    if (lastLoadedKey === loadKey) return;
    lastLoadedKey = loadKey;
    untrack(() => {
      setCurrentRequest(req);
      setSelectedSeasonId(req.seasonId ?? null);
      setActiveOverlay('none');
      setEndedCancelled(false);
      setAutoNextActive(false);
      setAutoNextDismissed(false);
      setRolloverNextEp(null);
      setLoadError(null);
      appliedAudioPrefItemId = null;
      appliedSubPrefItemId = null;
      autoSkippedSegments.clear();
      scheduleOsdHide();
      void props.player
        .load(buildLoadRequest(req))
        .catch((err) => {
          const msg =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : 'No se pudo reproducir este contenido.';
          setLoadError(msg);
          reportPlaybackErrorOnce(msg, req);
        });
    });
  });

  // Report player-initiated ERROR states to telemetry (deduped per itemId + message)
  createEffect(() => {
    const snap = snapshot();
    if (snap.state !== 'ERROR' || snap.isBlockedByConcurrentLimit) return;
    reportPlaybackErrorOnce(
      snap.errorMessage || 'Error desconocido de reproducción.',
      currentRequest(),
    );
  });

  // Client-side preferred audio & subtitle language preselection (once per itemId)
  createEffect(() => {
    const snap = snapshot();
    const req = currentRequest();
    if (snap.isLiveTv || req.isLiveTv) return;
    if (snap.telemetry.engine === 'LIBMPV_DESKTOP') return;

    const itemId = req.itemId;
    const prefAudio = (
      req.preferredAudioLanguage ??
      store.state.preferences.preferredAudioLanguage ??
      ''
    )
      .trim()
      .toLowerCase();

    if (
      appliedAudioPrefItemId !== itemId &&
      req.audioTrackIndex == null &&
      snap.audioTracks.length > 0
    ) {
      appliedAudioPrefItemId = itemId;
      if (prefAudio && prefAudio !== 'original') {
        const match = snap.audioTracks.find((t) => matchesPreferredLanguage(t, prefAudio));
        if (match && match.index !== snap.activeAudioTrackIndex) {
          void props.player.selectAudioTrack(match.index);
        }
      }
    }

    const prefSub = (
      req.preferredSubtitleLanguage ??
      store.state.preferences.preferredSubtitleLanguage ??
      ''
    )
      .trim()
      .toLowerCase();

    if (appliedSubPrefItemId !== itemId && req.subtitleTrackIndex == null) {
      if (prefSub === 'off') {
        if (
          snap.subtitleTracks.length > 0 ||
          snap.state === 'READY' ||
          snap.state === 'PLAYING'
        ) {
          appliedSubPrefItemId = itemId;
          if (snap.activeSubtitleTrackIndex !== null) {
            void props.player.selectSubtitleTrack(null);
          }
        }
      } else if (prefSub && snap.subtitleTracks.length > 0) {
        appliedSubPrefItemId = itemId;
        const candidates = snap.subtitleTracks.filter((t) =>
          matchesPreferredLanguage(t, prefSub),
        );
        const match = candidates.find((t) => !t.isForced) ?? candidates[0];
        if (match && match.index !== snap.activeSubtitleTrackIndex) {
          void props.player.selectSubtitleTrack(match.index);
        }
      }
    }
  });

  // Auto-skip Intro / Outro based on user preferences (deduped by itemId:type:startMs)
  createEffect(() => {
    const snap = snapshot();
    const seg = snap.activeSegment;
    if (!seg || snap.isLiveTv || snap.state === 'ENDED' || snap.state === 'ERROR') {
      return;
    }
    const key = `${currentRequest().itemId}:${seg.type}:${seg.startMs}`;
    if (autoSkippedSegments.has(key)) return;

    const prefs = store.state.preferences;
    if (seg.type === 'INTRO' && prefs.autoSkipIntro) {
      autoSkippedSegments.add(key);
      skipCurrentSegment(seg);
      showToast('Intro omitida');
    } else if (seg.type === 'OUTRO' && prefs.autoSkipOutro) {
      autoSkippedSegments.add(key);
      if (hasNextEpisode()) {
        playNextEpisode();
      } else {
        skipCurrentSegment(seg);
        showToast('Créditos omitidos');
      }
    }
  });

  // Refresh SyncPlay groups when modal opens
  createEffect(() => {
    if (activeOverlay() === 'syncplay' && props.syncPlay) {
      void refreshSyncPlayGroups();
    }
  });

  // Keep OSD visible when paused and auto-hide after 5s when playing
  createEffect(() => {
    const playing = isPlayingMemo();
    const overlayOpen = activeOverlay() !== 'none';
    const ended = isEndedOverlayVisible();
    const errored = isErrorOverlayVisible();
    if (!playing || overlayOpen || ended || errored) {
      if (osdTimer !== null) {
        clearTimeout(osdTimer);
        osdTimer = null;
      }
      setOsdVisible(true);
    } else if (osdVisible()) {
      scheduleOsdHide();
    }
  });

  // Sync native LIBMPV_DESKTOP OSD layout geometry with React/Solid overlay visibility
  createEffect(() => {
    if (playerEngineMemo() !== 'LIBMPV_DESKTOP') return;
    if (isErrorOverlayVisible() || isEndedOverlayVisible()) {
      props.player.setOsdLayout?.('hidden');
      return;
    }
    if (isFloatingMini()) {
      if (osdVisible() || !isPlayingMemo()) {
        props.player.setOsdLayout?.('docked', 52);
      } else {
        props.player.setOsdLayout?.('collapsed', 1);
      }
      return;
    }
    if (activeOverlay() !== 'none' || telemetryVisible()) {
      props.player.setOsdLayout?.('docked', 380);
    } else if (activeSegmentTypeMemo() !== null && !autoNextActive()) {
      if (osdVisible() || !isPlayingMemo()) {
        props.player.setOsdLayout?.('docked', 166);
      } else {
        props.player.setOsdLayout?.('docked', 56);
      }
    } else if (osdVisible() || !isPlayingMemo()) {
      props.player.setOsdLayout?.('docked', 122);
    } else {
      props.player.setOsdLayout?.('collapsed', 1);
    }
  });

  // Toggle transparent root for AVPlay hardware plane underneath WebView
  createEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('jx-avplay-transparent', isAvPlay());
  });

  // Bind HDR OLED dimming per active stream
  createEffect(() => {
    const snap = snapshot();
    const isActiveStream =
      snap.state !== 'IDLE' && snap.state !== 'ENDED' && snap.state !== 'ERROR';
    store.setHdrActive(isActiveStream && Boolean(snap.telemetry.hdrMode));
  });

  // Load Live TV channels + 60s EPG refresh interval
  createEffect(() => {
    const isLive = currentRequest().isLiveTv;
    if (epgRefreshTimer !== null) {
      clearInterval(epgRefreshTimer);
      epgRefreshTimer = null;
    }
    if (!isLive) return;
    if (channels().length === 0) {
      void loadChannels();
    }
    epgRefreshTimer = setInterval(() => {
      void loadChannels();
    }, LIVE_EPG_REFRESH_MS);
  });

  // Load seasons & episodes for series playback
  createEffect(() => {
    const req = currentRequest();
    if (req.isLiveTv || !req.seriesId) return;
    const seriesId = req.seriesId;
    const seasonId = selectedSeasonId() ?? req.seasonId ?? undefined;
    void loadSeasonEpisodes(seriesId, seasonId);
    if (typeof props.jellyfin.getSeasons === 'function') {
      void props.jellyfin
        .getSeasons(seriesId)
        .then((list) => setSeasons(list))
        .catch(() => undefined);
    }
  });

  // Automatic season rollover when on last episode of current season
  createEffect(() => {
    const req = currentRequest();
    const eps = episodes();
    const allSeasons = seasons();
    if (req.isLiveTv || !req.seriesId || eps.length === 0) {
      setRolloverNextEp(null);
      return;
    }
    const idx = eps.findIndex((e) => e.Id === req.itemId);
    if (idx < 0 || idx + 1 < eps.length) {
      setRolloverNextEp(null);
      return;
    }
    const curSeasonId = selectedSeasonId() ?? req.seasonId;
    const seasonIdx = allSeasons.findIndex((s) => s.Id === curSeasonId);
    if (seasonIdx < 0 || seasonIdx + 1 >= allSeasons.length) {
      setRolloverNextEp(null);
      return;
    }
    const nextSeason = allSeasons[seasonIdx + 1]!;
    let cancelled = false;
    void props.jellyfin
      .getEpisodes(req.seriesId, nextSeason.Id)
      .then((nextEps) => {
        if (cancelled) return;
        const first = nextEps[0];
        if (first) {
          setRolloverNextEp({ episode: first, seasonId: nextSeason.Id });
        } else {
          setRolloverNextEp(null);
        }
      })
      .catch(() => {
        if (!cancelled) setRolloverNextEp(null);
      });
    onCleanup(() => {
      cancelled = true;
    });
  });

  // Centered auto-scroll when Episodes or Channels drawer opens
  createEffect(() => {
    const overlay = activeOverlay();
    if (overlay === 'episodes') {
      const idx = episodes().findIndex((e) => e.Id === currentRequest().itemId);
      const targetIdx = Math.max(0, idx - 2);
      setTimeout(() => {
        const rows = episodesDrawerEl?.querySelectorAll('[data-ep-row="true"]');
        const el = rows?.[targetIdx] as HTMLElement | undefined;
        el?.scrollIntoView?.({ block: 'start' });
      }, 30);
    } else if (overlay === 'channels') {
      const idx = filteredChannels().findIndex(
        (c) => c.id === currentRequest().itemId,
      );
      const targetIdx = Math.max(0, idx - 2);
      setTimeout(() => {
        const rows = channelsDrawerEl?.querySelectorAll('[data-ch-row="true"]');
        const el = rows?.[targetIdx] as HTMLElement | undefined;
        el?.scrollIntoView?.({ block: 'start' });
      }, 30);
    }
  });

  // Focus trap for modal/drawer/ended/error overlays inside player
  createEffect(() => {
    const overlay = activeOverlay();
    const endedOpen = isEndedOverlayVisible();
    const errorOpen = isErrorOverlayVisible();
    if (trapCleanup) {
      trapCleanup();
      trapCleanup = null;
    }
    if (overlay === 'audio') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-audio-trap',
        groups: ['player-audio-modal'],
        allowEscape: true,
      });
    } else if (overlay === 'subtitles') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-subtitles-trap',
        groups: ['player-subtitles-modal'],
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
    } else if (overlay === 'chapters') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-chapters-trap',
        groups: ['player-chapters-drawer'],
        allowEscape: true,
      });
    } else if (overlay === 'speed') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-speed-trap',
        groups: ['player-speed-modal'],
        allowEscape: true,
      });
    } else if (overlay === 'syncplay') {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-syncplay-trap',
        groups: ['player-syncplay-modal'],
        allowEscape: true,
      });
    } else if (endedOpen) {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-ended-trap',
        groups: ['player-ended'],
        initialFocusId: hasNextEpisode() ? 'player-ended-next' : 'player-ended-cancel',
        allowEscape: true,
        restoreFocusOnExit: true,
      });
    } else if (errorOpen) {
      trapCleanup = defaultSpatialNav.pushFocusTrap({
        trapId: 'player-error-trap',
        groups: ['player-error-modal'],
        initialFocusId: 'player-error-retry',
        allowEscape: true,
        restoreFocusOnExit: true,
      });
    }
  });

  // 10-second Pre-End Auto-Next countdown card (outro segment or last 10s)
  createEffect(() => {
    const snap = snapshot();
    const shouldShow =
      !snap.isLiveTv &&
      snap.state !== 'ENDED' &&
      snap.state !== 'IDLE' &&
      snap.state !== 'ERROR' &&
      hasNextEpisode() &&
      !autoNextDismissed() &&
      (snap.activeSegment?.type === 'OUTRO' ||
        (snap.durationMs > 15_000 &&
          snap.durationMs - snap.positionMs <= NEXT_EPISODE_COUNTDOWN_SECONDS * 1000 &&
          snap.durationMs - snap.positionMs > 0));

    if (!shouldShow) {
      if (autoNextActive()) {
        setAutoNextActive(false);
        if (autoNextTimer !== null) {
          clearInterval(autoNextTimer);
          autoNextTimer = null;
        }
      }
      return;
    }

    if (!autoNextActive()) {
      setAutoNextActive(true);
      setAutoNextCountdown(NEXT_EPISODE_COUNTDOWN_SECONDS);
      if (autoNextTimer !== null) clearInterval(autoNextTimer);
      autoNextTimer = setInterval(() => {
        setAutoNextCountdown((prev) => {
          if (prev <= 1) {
            if (autoNextTimer !== null) {
              clearInterval(autoNextTimer);
              autoNextTimer = null;
            }
            playNextEpisode();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
  });

  // Netflix-style PlaybackEndedOverlay countdown (10 s) + 4 similar items
  createEffect(() => {
    const isEnded = playerStateMemo() === 'ENDED' && !isLiveTvMemo();
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (!isEnded) {
      setEndedCancelled(false);
      setEndedCountdown(NEXT_EPISODE_COUNTDOWN_SECONDS);
      return;
    }

    const req = currentRequest();
    void props.jellyfin
      .getSimilarItems(req.itemId, 4)
      .then((list) => setSimilarItems(list.slice(0, 4)))
      .catch(() => setSimilarItems([]));

    if (hasNextEpisode() && !endedCancelled()) {
      setEndedCountdown(NEXT_EPISODE_COUNTDOWN_SECONDS);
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
    const nextReq: PlaybackRequest = {
      itemId: ch.id,
      itemKind: 'TvChannel',
      title: ch.displayName,
      subtitle: ch.currentProgram?.name ?? 'En vivo',
      sourceUrl,
      isLiveTv: true,
    };
    setCurrentRequest(nextReq);
    setIsFavorite(ch.favorite);
    setLoadError(null);
    try {
      await props.player.load(nextReq);
    } catch (err) {
      if (!snapshot().isBlockedByConcurrentLimit) {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'No se pudo sintonizar el canal.';
        setLoadError(msg);
        reportPlaybackErrorOnce(msg, nextReq);
      }
    }
  };

  const handleOsdButtonClick = (
    ev: MouseEvent & { currentTarget: HTMLButtonElement },
    btn: { onClick: (event?: MouseEvent) => void },
  ): void => {
    ev.stopPropagation();
    btn.onClick(ev);
    ev.currentTarget.blur();
  };

  // Focusable seekbar & OSD controls
  const seekbarFocus = useSpatialFocusable({
    id: 'player-seekbar',
    group: 'player-osd',
    onSelect: () => {
      const scrub = scrubPositionMs();
      if (scrub !== null) {
        commitScrubSeek(scrub);
      } else {
        togglePlayPauseWithSync();
      }
    },
  });
  createEffect(() => {
    setSeekbarFocused(seekbarFocus.isFocused());
  });

  const prevEpBtn = useSpatialFocusable({
    id: 'player-prev-ep',
    group: 'player-osd',
    onSelect: playPrevEpisode,
  });
  const playPauseBtn = useSpatialFocusable({
    id: 'player-play-pause',
    group: 'player-osd',
    onSelect: () => {
      scheduleOsdHide();
      togglePlayPauseWithSync();
    },
  });
  const nextEpBtn = useSpatialFocusable({
    id: 'player-next-ep',
    group: 'player-osd',
    onSelect: playNextEpisode,
  });
  const chDownBtn = useSpatialFocusable({
    id: 'player-ch-down',
    group: 'player-osd',
    onSelect: () => {
      stepLiveChannel(-1);
      scheduleOsdHide();
    },
  });
  const chUpBtn = useSpatialFocusable({
    id: 'player-ch-up',
    group: 'player-osd',
    onSelect: () => {
      stepLiveChannel(1);
      scheduleOsdHide();
    },
  });
  const reloadBtn = useSpatialFocusable({
    id: 'player-reload-btn',
    group: 'player-osd',
    onSelect: reloadCurrentStream,
  });

  const drawerBtn = useSpatialFocusable({
    id: 'player-drawer-btn',
    group: 'player-osd',
    onSelect: () =>
      setActiveOverlay((o) => {
        if (currentRequest().isLiveTv) return o === 'channels' ? 'none' : 'channels';
        return o === 'episodes' ? 'none' : 'episodes';
      }),
  });
  const audioBtn = useSpatialFocusable({
    id: 'player-audio-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'audio' ? 'none' : 'audio')),
  });
  const subtitlesBtn = useSpatialFocusable({
    id: 'player-subtitles-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'subtitles' ? 'none' : 'subtitles')),
  });
  const speedBtn = useSpatialFocusable({
    id: 'player-speed-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'speed' ? 'none' : 'speed')),
  });
  const zoomBtn = useSpatialFocusable({
    id: 'player-zoom-btn',
    group: 'player-osd',
    onSelect: cycleZoomMode,
  });
  const favoriteBtn = useSpatialFocusable({
    id: 'player-favorite-btn',
    group: 'player-osd',
    onSelect: () => void toggleFavorite(),
  });
  const muteBtn = useSpatialFocusable({
    id: 'player-mute-btn',
    group: 'player-osd',
    onSelect: toggleMute,
  });
  const chaptersBtn = useSpatialFocusable({
    id: 'player-chapters-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'chapters' ? 'none' : 'chapters')),
  });
  const fullscreenBtn = useSpatialFocusable({
    id: 'player-fullscreen-btn',
    group: 'player-osd',
    onSelect: toggleFullscreen,
  });
  const pipBtn = useSpatialFocusable({
    id: 'player-pip-btn',
    group: 'player-osd',
    onSelect: () => void toggleFloatingMiniPlayer(),
  });
  const telemetryBtn = useSpatialFocusable({
    id: 'player-telemetry-btn',
    group: 'player-osd',
    onSelect: () => setTelemetryVisible((v) => !v),
  });
  const syncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-btn',
    group: 'player-osd',
    onSelect: () => setActiveOverlay((o) => (o === 'syncplay' ? 'none' : 'syncplay')),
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
        skipCurrentSegment(seg);
        return;
      }
      if (props.player.skipActiveSegment) {
        void props.player.skipActiveSegment();
      }
    },
  });

  // Auto-next card buttons
  const autoNextPlayBtn = useSpatialFocusable({
    id: 'player-autonext-play',
    group: 'player-osd',
    onSelect: playNextEpisode,
  });
  const autoNextDismissBtn = useSpatialFocusable({
    id: 'player-autonext-dismiss',
    group: 'player-osd',
    onSelect: () => {
      setAutoNextDismissed(true);
      setAutoNextActive(false);
      if (autoNextTimer !== null) {
        clearInterval(autoNextTimer);
        autoNextTimer = null;
      }
    },
  });

  // Overlay close buttons
  const closeAudioBtn = useSpatialFocusable({
    id: 'player-audio-close',
    group: 'player-audio-modal',
    onSelect: () => setActiveOverlay('none'),
  });
  const closeSubtitlesBtn = useSpatialFocusable({
    id: 'player-subtitles-close',
    group: 'player-subtitles-modal',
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
  const closeChaptersBtn = useSpatialFocusable({
    id: 'player-chapters-close',
    group: 'player-chapters-drawer',
    onSelect: () => setActiveOverlay('none'),
  });
  const closeSpeedBtn = useSpatialFocusable({
    id: 'player-speed-close',
    group: 'player-speed-modal',
    onSelect: () => setActiveOverlay('none'),
  });
  const closeSyncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-close',
    group: 'player-syncplay-modal',
    onSelect: () => setActiveOverlay('none'),
  });
  const refreshSyncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-refresh',
    group: 'player-syncplay-modal',
    onSelect: () => void refreshSyncPlayGroups(),
  });
  const createSyncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-create',
    group: 'player-syncplay-modal',
    onSelect: () => void handleCreateSyncPlayGroup(),
  });
  const leaveSyncPlayBtn = useSpatialFocusable({
    id: 'player-syncplay-leave',
    group: 'player-syncplay-modal',
    onSelect: () => void handleLeaveSyncPlayGroup(),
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
    onSelect: () => store.toggleMyList(currentRequest().itemId),
  });

  // Playback Error Overlay controls
  const errorRetryBtn = useSpatialFocusable({
    id: 'player-error-retry',
    group: 'player-error-modal',
    onSelect: () => {
      const req = currentRequest();
      setLoadError(null);
      scheduleOsdHide();
      void props.player
        .load(buildLoadRequest(req))
        .catch((err) => {
          const msg =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : 'No se pudo reproducir este contenido.';
          setLoadError(msg);
          reportPlaybackErrorOnce(msg, req);
        });
    },
  });
  const errorBackBtn = useSpatialFocusable({
    id: 'player-error-back',
    group: 'player-error-modal',
    onSelect: () => props.onExit(),
  });

  const progressPct = createMemo(() => {
    const snap = snapshot();
    if (snap.durationMs <= 0) return 0;
    return Math.max(0, Math.min(100, (displayPositionMs() / snap.durationMs) * 100));
  });

  const bufferPct = createMemo(() => {
    const snap = snapshot();
    if (snap.durationMs <= 0) return 0;
    return Math.max(0, Math.min(100, (snap.bufferedMs / snap.durationMs) * 100));
  });

  const tooltipPct = createMemo(() => {
    const pos = tooltipPositionMs();
    const dur = snapshot().durationMs;
    if (pos === null || dur <= 0) return 0;
    return Math.max(2, Math.min(98, (pos / dur) * 100));
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div
      ref={playerRootEl}
      class="jx-player-root"
      onMouseMove={scheduleOsdHide}
      onClick={scheduleOsdHide}
    >
      {/* Video / AVPlay Surface */}
      <video
        ref={videoEl}
        class="jx-player-video"
        style={{
          display: isAvPlay() ? 'none' : undefined,
          'object-fit': activeZoomSpec().objectFit,
          transform: activeZoomSpec().transform,
        }}
        playsinline
      />

      {/* JASSUB ASS/SSA Canvas */}
      <canvas ref={canvasEl} class="jx-player-ass-canvas" />

      {/* Calibrated Subtitle Overlay (HDR OLED #D8D8D8 via --jx-subtitle-color) */}
      <Show when={!isFloatingMini() ? snapshot().activeSubtitleCue : null}>
        {(cue) => (
          <div class="jx-subtitle-overlay">
            <span class="jx-subtitle-cue">{cue().text}</span>
          </div>
        )}
      </Show>

      {/* Buffering / Loading Spinner */}
      <Show when={!isFloatingMini() && (snapshot().isBuffering || snapshot().state === 'LOADING')}>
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

      {/* Keyboard / Action Feedback Toast */}
      <Show when={!isFloatingMini() ? toastText() : null}>
        {(text) => (
          <div
            class="jx-player-toast"
            role="status"
            aria-live="polite"
            style={{
              position: 'absolute',
              top: '72px',
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '8px 16px',
              'border-radius': '999px',
              'background-color': 'rgba(11, 14, 20, 0.88)',
              border: '1px solid var(--jx-outline-variant)',
              color: '#ffffff',
              'font-size': '14px',
              'font-weight': '700',
              'pointer-events': 'none',
              'z-index': 25,
            }}
          >
            {text()}
          </div>
        )}
      </Show>

      {/* Skip Intro / Outro Button */}
      <Show when={!isFloatingMini() && !autoNextActive() && activeOverlay() === 'none' ? snapshot().activeSegment : null}>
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
              <span class="jx-icon-inline">
                <IconSkipForward size={16} />
                {seg().type === 'INTRO' ? 'Saltar intro' : 'Saltar créditos'}
              </span>
            </button>
          </div>
        )}
      </Show>

      {/* 10s Pre-End Auto-Next Countdown Card */}
      <Show when={!isFloatingMini() && autoNextActive() && !isEndedOverlayVisible()}>
        <div
          class="jx-player-autonext-card"
          role="dialog"
          aria-label="Siguiente episodio"
          style={{
            position: 'absolute',
            right: '40px',
            bottom: osdVisible() ? '168px' : '48px',
            width: '360px',
            padding: '16px 18px',
            'border-radius': '14px',
            'background-color': 'rgba(11, 14, 20, 0.94)',
            border: '1px solid var(--jx-outline-variant)',
            color: 'var(--jx-hud-text-color)',
            'z-index': 18,
          }}
        >
          <div
            style={{
              'font-size': '12px',
              'font-weight': '800',
              color: 'var(--jx-primary)',
              'margin-bottom': '4px',
            }}
          >
            SIGUIENTE EPISODIO EN {autoNextCountdown()}S
          </div>
          <div
            style={{
              'font-size': '16px',
              'font-weight': '800',
              'margin-bottom': '12px',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {nextEpisodeLabel()}
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              ref={autoNextPlayBtn.setRef}
              type="button"
              class={`jx-btn jx-btn--primary ${
                autoNextPlayBtn.isFocused() ? 'jx-btn--focused' : ''
              }`}
              style={{ flex: 1, padding: '8px 12px', 'font-size': '13px' }}
              onMouseEnter={autoNextPlayBtn.onMouseEnter}
              onClick={autoNextPlayBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconPlay size={14} />
                Reproducir ({autoNextCountdown()}s)
              </span>
            </button>
            <button
              ref={autoNextDismissBtn.setRef}
              type="button"
              class={`jx-btn ${
                autoNextDismissBtn.isFocused() ? 'jx-btn--focused' : ''
              }`}
              style={{ padding: '8px 10px', display: 'inline-flex', 'align-items': 'center' }}
              aria-label="Ocultar aviso"
              onMouseEnter={autoNextDismissBtn.onMouseEnter}
              onClick={autoNextDismissBtn.onClick}
            >
              <IconX size={16} />
            </button>
          </div>
        </div>
      </Show>

      {/* TechnicalTelemetryHud (ⓘ) */}
      <Show when={!isFloatingMini() && telemetryVisible()}>
        {(() => {
          const stats = () => {
            const snap = snapshot();
            const t = snap.telemetry;
            const activeAudioTrack =
              snap.audioTracks.find((a) => a.index === snap.activeAudioTrackIndex) ??
              snap.audioTracks[0] ??
              null;

            const estadoMotorParts = [
              snap.state,
              t.engine,
              t.isDirectPlay ? 'Direct Play' : 'Transcodificación',
            ];
            if (t.container) {
              estadoMotorParts.push(t.container.toUpperCase());
            }

            const videoParts: string[] = [];
            videoParts.push(t.codecVideo ? t.codecVideo.toUpperCase() : '—');
            if (t.resolution) videoParts.push(t.resolution);
            if (t.fps != null && t.fps > 0) {
              videoParts.push(`${Number.isInteger(t.fps) ? t.fps : t.fps.toFixed(2)} fps`);
            }
            videoParts.push(t.hdrMode ? t.hdrMode : 'SDR');
            if (t.videoBitrateBps != null && t.videoBitrateBps > 0) {
              videoParts.push(`${(t.videoBitrateBps / 1_000_000).toFixed(2)} Mbps`);
            }

            const audioCodec = t.codecAudio
              ? t.codecAudio.toUpperCase()
              : activeAudioTrack?.codec
                ? activeAudioTrack.codec.toUpperCase()
                : activeAudioTrack
                  ? 'AUDIO'
                  : '—';
            const rawChannels = t.audioChannels ?? activeAudioTrack?.channels ?? null;
            const channelsLabel =
              rawChannels == null
                ? null
                : rawChannels === 1
                  ? '1.0'
                  : rawChannels === 2
                    ? '2.0'
                    : rawChannels === 6
                      ? '5.1'
                      : rawChannels === 8
                        ? '7.1'
                        : `${rawChannels}ch`;
            const rawAudioBps = t.audioBitrateBps ?? activeAudioTrack?.bitrate ?? null;
            const audioParts: string[] = [audioCodec];
            if (channelsLabel) audioParts.push(channelsLabel);
            if (rawAudioBps != null && rawAudioBps > 0) {
              audioParts.push(`${Math.round(rawAudioBps / 1000)} kbps`);
            }

            return {
              estadoMotor: estadoMotorParts.join(' · '),
              video: videoParts.join(' · '),
              audio: audioParts.join(' · '),
              buffer: `${t.bufferAheadSec.toFixed(1)} s`,
              bandwidth:
                t.bandwidthEstimateBps != null && t.bandwidthEstimateBps > 0
                  ? `${(t.bandwidthEstimateBps / 1_000_000).toFixed(1)} Mbps`
                  : null,
              liveLatency:
                snap.isLiveTv && t.liveLatencySec !== null
                  ? `${t.liveLatencySec.toFixed(1)} s`
                  : null,
              reconnectCount: t.reconnectCount,
              decodedFrames: t.decodedFrames,
              droppedFrames: t.droppedFrames,
              subtitleRenderMode: t.subtitleRenderMode,
              playbackRate: snap.playbackRate,
              ramTier: t.ramTier,
            };
          };

          return (
            <div
              class="jx-telemetry-hud"
              role="status"
              aria-label="Estadísticas de reproducción"
              onClick={(ev) => ev.stopPropagation()}
            >
              <div class="jx-telemetry-header">
                <div class="jx-telemetry-title jx-icon-inline">
                  <IconInfo size={14} />
                  ESTADÍSTICAS DE REPRODUCCIÓN
                </div>
                <button
                  type="button"
                  class="jx-telemetry-close"
                  data-testid="player-telemetry-close"
                  aria-label="Cerrar estadísticas"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setTelemetryVisible(false);
                  }}
                >
                  <IconX size={14} />
                </button>
              </div>

              <div class="jx-telemetry-row">
                <span class="jx-telemetry-label">Estado / Motor</span>
                <span class="jx-telemetry-value">{stats().estadoMotor}</span>
              </div>

              <div class="jx-telemetry-row">
                <span class="jx-telemetry-label">Video</span>
                <span class="jx-telemetry-value">{stats().video}</span>
              </div>

              <div class="jx-telemetry-row">
                <span class="jx-telemetry-label">Audio</span>
                <span class="jx-telemetry-value">{stats().audio}</span>
              </div>

              <div class="jx-telemetry-row">
                <span class="jx-telemetry-label">Red / Buffer</span>
                <span class="jx-telemetry-value jx-telemetry-value--mono">
                  Buffer {stats().buffer}
                  <Show when={stats().bandwidth}>
                    <span> · BW {stats().bandwidth}</span>
                  </Show>
                  <Show when={stats().liveLatency}>
                    <span> · Lat {stats().liveLatency}</span>
                  </Show>
                  <span> · Reconn {stats().reconnectCount}</span>
                </span>
              </div>

              <div class="jx-telemetry-row">
                <span class="jx-telemetry-label">Frames / Sistema</span>
                <span class="jx-telemetry-value jx-telemetry-value--mono">
                  Dec {stats().decodedFrames} · Drop {stats().droppedFrames} · Sub{' '}
                  {stats().subtitleRenderMode} · {stats().playbackRate}x · RAM {stats().ramTier}
                </span>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* Compact Floating Mini-Player Bar (44-52px) */}
      <Show
        when={
          isFloatingMini() &&
          (osdVisible() || !snapshot().isPlaying) &&
          !isEndedOverlayVisible() &&
          !isErrorOverlayVisible()
        }
      >
        <div
          class="jx-player-mini-bar"
          data-testid="player-mini-bar"
          onClick={(ev) => ev.stopPropagation()}
        >
          <div class="jx-player-mini-progress">
            <div
              class="jx-player-mini-progress-fill"
              style={{
                width: `${snapshot().isLiveTv ? 100 : progressPct()}%`,
              }}
            />
          </div>
          <div
            class="jx-player-mini-drag"
            data-testid="player-mini-drag"
            title="Arrastrar ventana"
            onMouseDown={(ev) => {
              if (ev.button === 0) {
                props.player.startWindowDrag?.();
              }
            }}
            onDblClick={() => void exitFloatingMiniPlayer()}
          >
            <span class="jx-player-mini-title">{currentRequest().title}</span>
            <Show when={currentRequest().subtitle}>
              <span class="jx-player-mini-subtitle">{currentRequest().subtitle}</span>
            </Show>
          </div>
          <div class="jx-player-mini-actions">
            <button
              type="button"
              class="jx-player-mini-btn jx-player-mini-btn--primary"
              data-testid="player-mini-play-pause"
              title={snapshot().isPlaying ? 'Pausar' : 'Reproducir'}
              aria-label={snapshot().isPlaying ? 'Pausar' : 'Reproducir'}
              onClick={() => {
                togglePlayPauseWithSync();
                scheduleOsdHide();
              }}
            >
              {snapshot().isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
            </button>
            <button
              type="button"
              class="jx-player-mini-btn"
              data-testid="player-mini-mute"
              title={snapshot().isMuted ? 'Activar sonido' : 'Silenciar'}
              aria-label={snapshot().isMuted ? 'Activar sonido' : 'Silenciar'}
              onClick={toggleMute}
            >
              <IconVolume
                size={14}
                muted={snapshot().isMuted || snapshot().volume === 0}
              />
            </button>
            <button
              type="button"
              class="jx-player-mini-btn"
              data-testid="player-mini-restore"
              title="Restaurar ventana (P)"
              aria-label="Restaurar ventana"
              onClick={() => void exitFloatingMiniPlayer()}
            >
              <IconMaximize size={14} />
            </button>
            <button
              type="button"
              class="jx-player-mini-btn"
              data-testid="player-mini-close"
              title="Cerrar reproductor"
              aria-label="Cerrar reproductor"
              onClick={() => props.onExit()}
            >
              <IconX size={14} />
            </button>
          </div>
        </div>
      </Show>

      {/* Minimal Bottom OSD matching VideoPlayerControlsLayout.kt (2 lines) */}
      <Show when={!isFloatingMini() && osdVisible() && activeOverlay() === 'none' && !isEndedOverlayVisible() && !isErrorOverlayVisible()}>
        <div class="jx-player-osd">
          {/* Line 1: Back + Title + Subtitle (left) | Material3 TV circular actions (right) */}
          <div
            class="jx-player-osd-header"
            style={{
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'space-between',
              'margin-bottom': '12px',
            }}
          >
            <div style={{ display: 'flex', 'align-items': 'center', flex: 1, 'min-width': 0, 'padding-right': '16px' }}>
              <button
                ref={exitBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${exitBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                style={{ 'margin-right': '12px' }}
                title="Volver"
                aria-label="Volver"
                onMouseEnter={exitBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, exitBtn)}
              >
                <IconArrowLeft size={18} />
              </button>
              <div style={{ flex: 1, 'min-width': 0 }}>
                <div style={{ display: 'flex', 'align-items': 'center' }}>
                  <div
                    style={{
                      'font-size': '22px',
                      'font-weight': '600',
                      color: '#FFFFFF',
                      'line-height': '1.2',
                      'white-space': 'nowrap',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                    }}
                  >
                    {currentRequest().title}
                  </div>
                  <Show when={snapshot().isLiveTv}>
                    <span
                      class="jx-live-badge"
                      style={{ 'margin-left': '10px', padding: '2px 8px', 'font-size': '11px' }}
                    >
                      <span class="jx-live-dot" style={{ width: '6px', height: '6px', 'margin-right': '5px' }} />
                      EN VIVO
                    </span>
                  </Show>
                </div>
                <Show when={currentRequest().subtitle || (!snapshot().isLiveTv && currentChapter()?.name)}>
                  <div
                    style={{
                      'font-size': '13px',
                      color: 'rgba(255, 255, 255, 0.75)',
                      'margin-top': '2px',
                      'white-space': 'nowrap',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                    }}
                  >
                    <Show when={currentRequest().subtitle}>{currentRequest().subtitle}</Show>
                    <Show when={currentRequest().subtitle && !snapshot().isLiveTv && currentChapter()?.name}>
                      <span> · </span>
                    </Show>
                    <Show when={!snapshot().isLiveTv && currentChapter()?.name}>
                      <span style={{ color: 'var(--jx-primary)', 'font-weight': '600' }}>
                        {currentChapter()?.name}
                      </span>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>

            <div
              class="jx-player-action-row"
              style={{
                display: 'flex',
                'align-items': 'center',
                'justify-content': 'flex-end',
                'flex-wrap': 'nowrap',
                'margin-top': 0,
                'flex-shrink': 0,
              }}
            >
              {/* 1. SkipBack */}
              <Show when={prevEpisode()}>
                <button
                  ref={prevEpBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${prevEpBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  title="Episodio anterior"
                  aria-label="Episodio anterior"
                  onMouseEnter={prevEpBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, prevEpBtn)}
                >
                  <IconSkipBack size={18} />
                </button>
              </Show>

              {/* 2. SkipForward */}
              <Show when={hasNextEpisode()}>
                <button
                  ref={nextEpBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${nextEpBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  title="Siguiente episodio"
                  aria-label="Siguiente episodio"
                  onMouseEnter={nextEpBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, nextEpBtn)}
                >
                  <IconSkipForward size={18} />
                </button>
              </Show>

              {/* 3. Info */}
              <button
                ref={telemetryBtn.setRef}
                type="button"
                data-testid="player-telemetry-btn"
                aria-pressed={telemetryVisible()}
                class={`jx-player-icon-btn ${telemetryVisible() ? 'jx-player-icon-btn--active' : ''} ${
                  telemetryBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                }`}
                title="Estadísticas técnicas"
                aria-label="Estadísticas técnicas"
                onMouseEnter={telemetryBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, telemetryBtn)}
              >
                <IconInfo size={18} />
              </button>

              {/* 4. Live TV only */}
              <Show when={currentRequest().isLiveTv}>
                <button
                  ref={chDownBtn.setRef}
                  type="button"
                  class={`jx-player-ch-pill ${chDownBtn.isFocused() ? 'jx-player-ch-pill--focused' : ''}`}
                  title="Canal anterior"
                  aria-label="Canal anterior"
                  onMouseEnter={chDownBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, chDownBtn)}
                >
                  CH-
                </button>
                <button
                  ref={chUpBtn.setRef}
                  type="button"
                  class={`jx-player-ch-pill ${chUpBtn.isFocused() ? 'jx-player-ch-pill--focused' : ''}`}
                  title="Canal siguiente"
                  aria-label="Canal siguiente"
                  onMouseEnter={chUpBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, chUpBtn)}
                >
                  CH+
                </button>
                <button
                  ref={drawerBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${activeOverlay() === 'channels' ? 'jx-player-icon-btn--active' : ''} ${
                    drawerBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  title="Canales"
                  aria-label="Canales"
                  onMouseEnter={drawerBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, drawerBtn)}
                >
                  <IconTv size={18} />
                </button>
                <button
                  ref={reloadBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${reloadBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  title="Recargar señal"
                  aria-label="Recargar señal"
                  onMouseEnter={reloadBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, reloadBtn)}
                >
                  <IconRotateCcw size={18} />
                </button>
              </Show>

              {/* 5. Audio */}
              <button
                ref={audioBtn.setRef}
                type="button"
                data-testid="player-audio-btn"
                class={`jx-player-icon-btn ${activeOverlay() === 'audio' ? 'jx-player-icon-btn--active' : ''} ${
                  audioBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                }`}
                title="Audio"
                aria-label="Audio"
                onMouseEnter={audioBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, audioBtn)}
              >
                <IconSpeaker size={18} />
              </button>

              {/* 6. Subtitles */}
              <button
                ref={subtitlesBtn.setRef}
                type="button"
                data-testid="player-subtitles-btn"
                class={`jx-player-icon-btn ${activeOverlay() === 'subtitles' ? 'jx-player-icon-btn--active' : ''} ${
                  subtitlesBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                }`}
                title="Subtítulos"
                aria-label="Subtítulos"
                onMouseEnter={subtitlesBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, subtitlesBtn)}
              >
                <IconClosedCaption size={18} />
              </button>

              {/* 7. Speed (VOD only) */}
              <Show when={!snapshot().isLiveTv}>
                <button
                  ref={speedBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${activeOverlay() === 'speed' ? 'jx-player-icon-btn--active' : ''} ${
                    speedBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  title={`Velocidad (${playbackRate()}x)`}
                  aria-label={`Velocidad de reproducción ${playbackRate()}x`}
                  onMouseEnter={speedBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, speedBtn)}
                >
                  <IconGauge size={18} />
                  <Show when={Math.abs(playbackRate() - 1) > 0.01}>
                    <span class="jx-player-speed-badge">{playbackRate()}x</span>
                  </Show>
                </button>
              </Show>

              {/* 8. Resize tonal pill */}
              <button
                ref={zoomBtn.setRef}
                type="button"
                class={`jx-player-resize-pill ${zoomBtn.isFocused() ? 'jx-player-resize-pill--focused' : ''}`}
                title={`Formato de video: ${activeZoomSpec().title}`}
                aria-label={`Formato de video: ${activeZoomSpec().title}`}
                onMouseEnter={zoomBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, zoomBtn)}
              >
                {activeZoomSpec().label}
              </button>

              {/* 9. Favorite */}
              <button
                ref={favoriteBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${isFavorite() ? 'jx-player-icon-btn--danger' : ''} ${
                  favoriteBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                }`}
                title={isFavorite() ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                aria-label={isFavorite() ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                onMouseEnter={favoriteBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, favoriteBtn)}
              >
                <IconHeart size={18} filled={isFavorite()} />
              </button>

              {/* 10. Episodes (series) */}
              <Show when={!currentRequest().isLiveTv && episodes().length > 0}>
                <button
                  ref={drawerBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${activeOverlay() === 'episodes' ? 'jx-player-icon-btn--active' : ''} ${
                    drawerBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  title="Episodios"
                  aria-label="Episodios"
                  onMouseEnter={drawerBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, drawerBtn)}
                >
                  <IconLibrary size={18} />
                </button>
              </Show>

              {/* 11. Chapters */}
              <Show when={chapters().length > 0}>
                <button
                  ref={chaptersBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${activeOverlay() === 'chapters' ? 'jx-player-icon-btn--active' : ''} ${
                    chaptersBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  title="Capítulos"
                  aria-label="Capítulos"
                  onMouseEnter={chaptersBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, chaptersBtn)}
                >
                  <IconBookmark size={18} />
                </button>
              </Show>

              {/* 12. Watch Party (VOD only) */}
              <Show when={props.syncPlay && !currentRequest().isLiveTv}>
                <button
                  ref={syncPlayBtn.setRef}
                  type="button"
                  data-testid="player-syncplay-btn"
                  aria-pressed={activeOverlay() === 'syncplay' || Boolean(activeSyncPlayGroup())}
                  class={`jx-player-icon-btn ${
                    activeOverlay() === 'syncplay' || activeSyncPlayGroup()
                      ? 'jx-player-icon-btn--active'
                      : ''
                  } ${syncPlayBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  title="Watch Party / SyncPlay"
                  aria-label="Watch Party / SyncPlay"
                  onMouseEnter={syncPlayBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, syncPlayBtn)}
                >
                  <IconWatchParty size={18} />
                </button>
              </Show>

              {/* 13. Subtle vertical hairline divider */}
              <div class="jx-player-action-divider" aria-hidden="true" />

              {/* 14. Slim inline Volume */}
              <div class="jx-player-volume-wrap">
                <button
                  ref={muteBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${muteBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  style={{ width: '32px', height: '32px' }}
                  title={snapshot().isMuted ? 'Activar sonido' : 'Silenciar'}
                  aria-label={snapshot().isMuted ? 'Activar sonido' : 'Silenciar'}
                  onMouseEnter={muteBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, muteBtn)}
                >
                  <IconVolume
                    size={16}
                    muted={snapshot().isMuted || snapshot().volume === 0}
                  />
                </button>
                <input
                  type="range"
                  class="jx-player-volume-slider"
                  min={0}
                  max={1}
                  step={0.05}
                  value={snapshot().isMuted ? 0 : snapshot().volume}
                  style={{
                    '--jx-vol-pct': `${Math.round((snapshot().isMuted ? 0 : snapshot().volume) * 100)}%`,
                  }}
                  aria-label="Volumen"
                  onInput={(ev) => {
                    const v = Number(ev.currentTarget.value);
                    props.player.setVolume?.(v);
                    if (v > 0 && snapshot().isMuted) {
                      props.player.setMuted?.(false);
                    }
                    scheduleOsdHide();
                  }}
                />
              </div>

              {/* 15. PiP / Ventana flotante */}
              <Show when={hasFloatingMiniSupport() || canUseNativePip()}>
                <button
                  ref={pipBtn.setRef}
                  type="button"
                  data-testid="player-pip-btn"
                  aria-pressed={isFloatingMini() || isNativePip()}
                  class={`jx-player-icon-btn ${
                    isFloatingMini() || isNativePip() ? 'jx-player-icon-btn--active' : ''
                  } ${pipBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                  title="Ventana flotante (P)"
                  aria-label="Ventana flotante"
                  onMouseEnter={pipBtn.onMouseEnter}
                  onClick={(ev) => handleOsdButtonClick(ev, pipBtn)}
                >
                  <IconPictureInPicture size={18} />
                </button>
              </Show>

              {/* 16. Fullscreen */}
              <button
                ref={fullscreenBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${fullscreenBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                title={isFullscreen() ? 'Salir de pantalla completa' : 'Pantalla completa'}
                aria-label={isFullscreen() ? 'Salir de pantalla completa' : 'Pantalla completa'}
                onMouseEnter={fullscreenBtn.onMouseEnter}
                onClick={(ev) => handleOsdButtonClick(ev, fullscreenBtn)}
              >
                {isFullscreen() ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
              </button>
            </div>
          </div>

          {/* Line 2: VideoPlayerSeeker — Circular Play/Pause left | Timestamps + Seekbar right */}
          <div style={{ display: 'flex', 'align-items': 'center' }}>
            <button
              ref={playPauseBtn.setRef}
              type="button"
              class={`jx-player-play-btn ${playPauseBtn.isFocused() ? 'jx-player-play-btn--focused' : ''}`}
              style={{ 'margin-right': '14px' }}
              title={snapshot().isPlaying ? 'Pausar' : 'Reproducir'}
              aria-label={snapshot().isPlaying ? 'Pausar' : 'Reproducir'}
              onMouseEnter={playPauseBtn.onMouseEnter}
              onClick={(ev) => handleOsdButtonClick(ev, playPauseBtn)}
            >
              {snapshot().isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
            </button>

            <div style={{ flex: 1, 'min-width': 0 }}>
              <Show
                when={snapshot().isLiveTv}
                fallback={
                  <div style={{ position: 'relative' }}>
                    <div
                      style={{
                        display: 'flex',
                        'justify-content': 'space-between',
                        'margin-bottom': '6px',
                        'font-size': '13px',
                        'font-weight': '500',
                        'font-variant-numeric': 'tabular-nums',
                        color: '#FFFFFF',
                      }}
                    >
                      <span>{formatDurationMs(displayPositionMs())}</span>
                      <span>{formatDurationMs(snapshot().durationMs)}</span>
                    </div>

                    {/* Scrub / Hover Preview Tooltip */}
                    <Show when={snapshot().durationMs > 0 ? tooltipPositionMs() : null}>
                      {(pos) => (
                        <div
                          class="jx-player-seek-tooltip"
                          style={{
                            position: 'absolute',
                            left: `${tooltipPct()}%`,
                            bottom: '28px',
                            transform: 'translateX(-50%)',
                            padding: '4px 10px',
                            'border-radius': '6px',
                            'background-color': 'rgba(11, 14, 20, 0.96)',
                            border: '1px solid var(--jx-outline-variant)',
                            color: '#ffffff',
                            'font-size': '12px',
                            'font-weight': '700',
                            'white-space': 'nowrap',
                            'pointer-events': 'none',
                            'z-index': 15,
                          }}
                        >
                          {formatDurationMs(pos())}
                          <Show when={tooltipChapter()?.name}>
                            <span> · {tooltipChapter()?.name}</span>
                          </Show>
                        </div>
                      )}
                    </Show>

                    {/* Interactive Focusable Seekbar */}
                    <div
                      ref={(el) => {
                        seekbarEl = el;
                        seekbarFocus.setRef(el);
                      }}
                      role="slider"
                      tabindex={0}
                      aria-label="Barra de progreso"
                      aria-valuemin={0}
                      aria-valuemax={Math.max(0, snapshot().durationMs)}
                      aria-valuenow={Math.round(displayPositionMs())}
                      class={`jx-player-seekbar ${
                        seekbarFocus.isFocused() ? 'jx-player-seekbar--focused' : ''
                      } ${isScrubbing() ? 'jx-player-seekbar--scrubbing' : ''}`}
                      onMouseEnter={() => seekbarFocus.onMouseEnter()}
                      onMouseDown={handleSeekPointerDown}
                      onMouseMove={handleSeekMouseMove}
                      onMouseLeave={handleSeekMouseLeave}
                    >
                      <div class="jx-player-seek-track">
                        <div
                          class="jx-player-seek-buffered"
                          style={{ width: `${bufferPct()}%` }}
                        />
                        <div
                          class="jx-player-seek-fill"
                          style={{ width: `${progressPct()}%` }}
                        />

                        {/* Chapter marker ticks */}
                        <For each={chapters()}>
                          {(ch) => {
                            const pct = () =>
                              snapshot().durationMs > 0
                                ? Math.max(
                                    0,
                                    Math.min(
                                      100,
                                      (ch.startPositionMs / snapshot().durationMs) * 100,
                                    ),
                                  )
                                : 0;
                            return (
                              <Show when={ch.startPositionMs > 0}>
                                <div
                                  class="jx-player-chapter-tick"
                                  title={ch.name ?? formatDurationMs(ch.startPositionMs)}
                                  style={{ left: `${pct()}%` }}
                                />
                              </Show>
                            );
                          }}
                        </For>

                        {/* Seekbar thumb */}
                        <div
                          class="jx-player-seek-thumb"
                          style={{ left: `${progressPct()}%` }}
                        />
                      </div>
                    </div>
                  </div>
                }
              >
                {/* LivePlayerBufferBar */}
                <div>
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      'justify-content': 'space-between',
                      'margin-bottom': '6px',
                      'font-size': '12px',
                      'font-weight': '600',
                    }}
                  >
                    <span style={{ display: 'inline-flex', 'align-items': 'center', color: '#FCA5A5' }}>
                      <span
                        class="jx-live-dot"
                        style={{ width: '6px', height: '6px', 'margin-right': '6px' }}
                      />
                      Señal en directo
                    </span>
                    <span style={{ color: 'rgba(230, 232, 238, 0.8)' }}>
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
            </div>
          </div>
        </div>
      </Show>

      {/* AudioTrackSelectorModal */}
      <Show when={activeOverlay() === 'audio'}>
        <div
          class="jx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Pistas de audio"
          onClick={(ev) => ev.stopPropagation()}
        >
          <div class="jx-modal" style={{ 'max-width': '520px' }}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
              <h2 style={{ margin: 0, 'font-size': '20px' }} class="jx-icon-inline">
                <IconSpeaker size={20} />
                Audio
              </h2>
              <button
                ref={closeAudioBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${closeAudioBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                style={{ width: '32px', height: '32px' }}
                aria-label="Cerrar"
                onMouseEnter={closeAudioBtn.onMouseEnter}
                onClick={closeAudioBtn.onClick}
              >
                <IconX size={16} />
              </button>
            </div>

            <Show
              when={snapshot().audioTracks.length > 0}
              fallback={
                <div style={{ 'font-size': '14px', opacity: 0.7 }}>
                  No hay pistas de audio adicionales disponibles.
                </div>
              }
            >
              <For each={snapshot().audioTracks}>
                {(track) => {
                  const tBtn = useSpatialFocusable({
                    id: `track-audio-${track.index}`,
                    group: 'player-audio-modal',
                    onSelect: () => {
                      void props.player.selectAudioTrack(track.index);
                      setActiveOverlay('none');
                    },
                  });
                  const isActive = () => snapshot().activeAudioTrackIndex === track.index;
                  const meta = () => {
                    const parts: string[] = [];
                    if (track.language) parts.push(track.language.toUpperCase());
                    if (track.codec) parts.push(track.codec.toUpperCase());
                    if (track.channels != null && track.channels > 0) {
                      parts.push(
                        track.channels === 1
                          ? '1.0'
                          : track.channels === 2
                            ? '2.0'
                            : track.channels === 6
                              ? '5.1'
                              : track.channels === 8
                                ? '7.1'
                                : `${track.channels}ch`,
                      );
                    }
                    return parts.join(' · ');
                  };
                  return (
                    <button
                      ref={tBtn.setRef}
                      type="button"
                      class={`jx-platform-chip ${
                        isActive() ? 'jx-platform-chip--active' : ''
                      } ${tBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                      style={{
                        width: '100%',
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'space-between',
                        gap: '10px',
                        'margin-bottom': '6px',
                        'text-align': 'left',
                      }}
                      onMouseEnter={tBtn.onMouseEnter}
                      onClick={tBtn.onClick}
                    >
                      <span class="jx-icon-inline">
                        <Show when={isActive()}>
                          <IconCheck size={14} />
                        </Show>
                        {track.label}
                      </span>
                      <Show when={meta()}>
                        <span style={{ 'font-size': '12px', opacity: 0.78 }}>{meta()}</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </Show>
          </div>
        </div>
      </Show>

      {/* SubtitleTrackSelectorModal */}
      <Show when={activeOverlay() === 'subtitles'}>
        <div
          class="jx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Subtítulos"
          onClick={(ev) => ev.stopPropagation()}
        >
          <div class="jx-modal" style={{ 'max-width': '520px' }}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
              <h2 style={{ margin: 0, 'font-size': '20px' }} class="jx-icon-inline">
                <IconClosedCaption size={20} />
                Subtítulos
              </h2>
              <button
                ref={closeSubtitlesBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${closeSubtitlesBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                style={{ width: '32px', height: '32px' }}
                aria-label="Cerrar"
                onMouseEnter={closeSubtitlesBtn.onMouseEnter}
                onClick={closeSubtitlesBtn.onClick}
              >
                <IconX size={16} />
              </button>
            </div>

            {(() => {
              const offBtn = useSpatialFocusable({
                id: 'track-sub-off',
                group: 'player-subtitles-modal',
                onSelect: () => {
                  void props.player.selectSubtitleTrack(null);
                  setActiveOverlay('none');
                },
              });
              const isOff = () => snapshot().activeSubtitleTrackIndex === null;
              return (
                <button
                  ref={offBtn.setRef}
                  type="button"
                  class={`jx-platform-chip ${
                    isOff() ? 'jx-platform-chip--active' : ''
                  } ${offBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                  style={{
                    width: '100%',
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'space-between',
                    'margin-bottom': '6px',
                    'text-align': 'left',
                  }}
                  onMouseEnter={offBtn.onMouseEnter}
                  onClick={offBtn.onClick}
                >
                  <span class="jx-icon-inline">
                    <Show when={isOff()}>
                      <IconCheck size={14} />
                    </Show>
                    Desactivados
                  </span>
                </button>
              );
            })()}
            <For each={snapshot().subtitleTracks}>
              {(track) => {
                const sBtn = useSpatialFocusable({
                  id: `track-sub-${track.index}`,
                  group: 'player-subtitles-modal',
                  onSelect: () => {
                    void props.player.selectSubtitleTrack(track.index);
                    setActiveOverlay('none');
                  },
                });
                const isActive = () => snapshot().activeSubtitleTrackIndex === track.index;
                const tags = () => {
                  const parts: string[] = [];
                  if (track.language) parts.push(track.language.toUpperCase());
                  if (track.isForced) parts.push('Forzado');
                  if (track.isExternal) parts.push('Externo');
                  return parts.join(' · ');
                };
                return (
                  <button
                    ref={sBtn.setRef}
                    type="button"
                    class={`jx-platform-chip ${
                      isActive() ? 'jx-platform-chip--active' : ''
                    } ${sBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{
                      width: '100%',
                      display: 'flex',
                      'align-items': 'center',
                      'justify-content': 'space-between',
                      gap: '10px',
                      'margin-bottom': '6px',
                      'text-align': 'left',
                    }}
                    onMouseEnter={sBtn.onMouseEnter}
                    onClick={sBtn.onClick}
                  >
                    <span class="jx-icon-inline">
                      <Show when={isActive()}>
                        <IconCheck size={14} />
                      </Show>
                      {track.label}
                    </span>
                    <Show when={tags()}>
                      <span style={{ 'font-size': '12px', opacity: 0.78 }}>{tags()}</span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      {/* Playback Speed Modal */}
      <Show when={activeOverlay() === 'speed'}>
        <div class="jx-modal-backdrop" role="dialog" aria-modal="true" aria-label="Velocidad de reproducción">
          <div class="jx-modal" style={{ 'max-width': '420px' }}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px' }}>
              <h2 style={{ margin: 0, 'font-size': '20px' }} class="jx-icon-inline">
                <IconGauge size={20} />
                Velocidad de reproducción
              </h2>
              <button
                ref={closeSpeedBtn.setRef}
                type="button"
                class={`jx-player-icon-btn ${closeSpeedBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
                style={{ width: '32px', height: '32px' }}
                aria-label="Cerrar"
                onMouseEnter={closeSpeedBtn.onMouseEnter}
                onClick={closeSpeedBtn.onClick}
              >
                <IconX size={16} />
              </button>
            </div>
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '8px' }}>
              <For each={PLAYBACK_SPEEDS}>
                {(rate) => {
                  const spBtn = useSpatialFocusable({
                    id: `speed-${rate}`,
                    group: 'player-speed-modal',
                    onSelect: () => selectSpeed(rate),
                  });
                  const active = () => Math.abs(playbackRate() - rate) < 0.01;
                  return (
                    <button
                      ref={spBtn.setRef}
                      type="button"
                      class={`jx-platform-chip ${
                        active() ? 'jx-platform-chip--active' : ''
                      } ${spBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                      onMouseEnter={spBtn.onMouseEnter}
                      onClick={spBtn.onClick}
                    >
                      {rate === 1.0 ? '1.0x (Normal)' : `${rate}x`}
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </div>
      </Show>

      {/* SyncPlay / Watch Party Modal */}
      <Show when={activeOverlay() === 'syncplay' && props.syncPlay}>
        <div
          class="jx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Watch Party / SyncPlay"
          onClick={(ev) => ev.stopPropagation()}
        >
          <div class="jx-modal" style={{ 'max-width': '520px' }}>
            <div
              style={{
                display: 'flex',
                'justify-content': 'space-between',
                'align-items': 'center',
                'margin-bottom': '14px',
              }}
            >
              <h2 style={{ margin: 0, 'font-size': '20px' }} class="jx-icon-inline">
                <IconWatchParty size={20} />
                Watch Party / SyncPlay
              </h2>
              <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                <button
                  ref={refreshSyncPlayBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${
                    refreshSyncPlayBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  style={{ width: '32px', height: '32px' }}
                  title="Actualizar grupos"
                  aria-label="Actualizar grupos"
                  disabled={syncPlayLoading()}
                  onMouseEnter={refreshSyncPlayBtn.onMouseEnter}
                  onClick={refreshSyncPlayBtn.onClick}
                >
                  <IconRotateCcw size={16} />
                </button>
                <button
                  ref={closeSyncPlayBtn.setRef}
                  type="button"
                  class={`jx-player-icon-btn ${
                    closeSyncPlayBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''
                  }`}
                  style={{ width: '32px', height: '32px' }}
                  title="Cerrar"
                  aria-label="Cerrar"
                  onMouseEnter={closeSyncPlayBtn.onMouseEnter}
                  onClick={closeSyncPlayBtn.onClick}
                >
                  <IconX size={16} />
                </button>
              </div>
            </div>

            <Show when={activeSyncPlayGroup()}>
              {(group) => (
                <div
                  style={{
                    padding: '12px 14px',
                    'border-radius': '10px',
                    'background-color': 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid var(--jx-primary)',
                    'margin-bottom': '14px',
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'space-between',
                    gap: '12px',
                  }}
                >
                  <div style={{ 'min-width': 0 }}>
                    <div
                      style={{
                        'font-size': '11px',
                        'font-weight': '800',
                        color: 'var(--jx-primary)',
                        'text-transform': 'uppercase',
                        'letter-spacing': '0.04em',
                      }}
                    >
                      Grupo activo
                    </div>
                    <div
                      style={{
                        'font-size': '15px',
                        'font-weight': '700',
                        overflow: 'hidden',
                        'text-overflow': 'ellipsis',
                        'white-space': 'nowrap',
                      }}
                    >
                      {group().GroupName}
                    </div>
                    <div style={{ 'font-size': '12px', opacity: 0.78 }}>
                      {group().Participants.length}{' '}
                      {group().Participants.length === 1 ? 'participante' : 'participantes'}
                      <Show when={group().State}>
                        <span> · {group().State}</span>
                      </Show>
                    </div>
                  </div>
                  <button
                    ref={leaveSyncPlayBtn.setRef}
                    type="button"
                    class={`jx-btn ${
                      leaveSyncPlayBtn.isFocused() ? 'jx-btn--focused' : ''
                    }`}
                    style={{ 'flex-shrink': 0, padding: '8px 12px', 'font-size': '13px' }}
                    disabled={syncPlayLoading()}
                    onMouseEnter={leaveSyncPlayBtn.onMouseEnter}
                    onClick={leaveSyncPlayBtn.onClick}
                  >
                    Salir del grupo
                  </button>
                </div>
              )}
            </Show>

            <Show when={syncPlayError()}>
              {(err) => (
                <div
                  style={{
                    padding: '8px 12px',
                    'border-radius': '8px',
                    'background-color': 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid var(--jx-error)',
                    color: 'var(--jx-error)',
                    'font-size': '13px',
                    'margin-bottom': '12px',
                  }}
                >
                  {err()}
                </div>
              )}
            </Show>

            <div style={{ display: 'flex', gap: '8px', 'margin-bottom': '16px' }}>
              <input
                type="text"
                class="jx-input"
                placeholder="Nombre del grupo"
                aria-label="Nombre del grupo"
                value={syncPlayGroupName()}
                style={{ flex: 1, 'min-width': 0 }}
                onInput={(ev) => setSyncPlayGroupName(ev.currentTarget.value)}
                onKeyDown={(ev) => {
                  ev.stopPropagation();
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    void handleCreateSyncPlayGroup();
                  }
                }}
              />
              <button
                ref={createSyncPlayBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  createSyncPlayBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                style={{ 'flex-shrink': 0, padding: '8px 14px', 'font-size': '13px' }}
                disabled={syncPlayLoading()}
                onMouseEnter={createSyncPlayBtn.onMouseEnter}
                onClick={createSyncPlayBtn.onClick}
              >
                Crear grupo
              </button>
            </div>

            <div
              style={{
                'font-size': '12px',
                'font-weight': '700',
                'text-transform': 'uppercase',
                'letter-spacing': '0.04em',
                opacity: 0.72,
                'margin-bottom': '8px',
              }}
            >
              Grupos activos
            </div>

            <Show
              when={syncPlayGroups().length > 0}
              fallback={
                <div style={{ 'font-size': '14px', opacity: 0.7 }}>
                  {syncPlayLoading()
                    ? 'Buscando grupos...'
                    : 'No hay grupos activos disponibles.'}
                </div>
              }
            >
              <For each={syncPlayGroups()}>
                {(group) => {
                  const isJoined = () =>
                    activeSyncPlayGroup()?.GroupId === group.GroupId;
                  const joinBtn = useSpatialFocusable({
                    id: `syncplay-join-${group.GroupId}`,
                    group: 'player-syncplay-modal',
                    onSelect: () => {
                      if (!isJoined()) {
                        void handleJoinSyncPlayGroup(group.GroupId);
                      }
                    },
                  });
                  return (
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'space-between',
                        gap: '10px',
                        padding: '10px 12px',
                        'border-radius': '8px',
                        'background-color': isJoined()
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--jx-outline-variant)',
                        'margin-bottom': '8px',
                      }}
                    >
                      <div style={{ 'min-width': 0 }}>
                        <div
                          style={{
                            'font-size': '14px',
                            'font-weight': '700',
                            overflow: 'hidden',
                            'text-overflow': 'ellipsis',
                            'white-space': 'nowrap',
                          }}
                        >
                          {group.GroupName}
                        </div>
                        <div style={{ 'font-size': '12px', opacity: 0.72 }}>
                          {group.Participants.length}{' '}
                          {group.Participants.length === 1
                            ? 'participante'
                            : 'participantes'}
                        </div>
                      </div>
                      <button
                        ref={joinBtn.setRef}
                        type="button"
                        class={`jx-platform-chip ${
                          isJoined() ? 'jx-platform-chip--active' : ''
                        } ${joinBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                        style={{ 'flex-shrink': 0 }}
                        disabled={syncPlayLoading() || isJoined()}
                        onMouseEnter={joinBtn.onMouseEnter}
                        onClick={joinBtn.onClick}
                      >
                        {isJoined() ? 'Activo' : 'Unirse'}
                      </button>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </div>
      </Show>

      {/* Chapters Drawer */}
      <Show when={activeOverlay() === 'chapters'}>
        <div
          class="jx-drawer-overlay jx-player-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Capítulos"
          style={{ display: 'flex', 'flex-direction': 'column', overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '14px', 'flex-shrink': 0 }}>
            <h2 style={{ margin: 0, 'font-size': '20px' }} class="jx-icon-inline">
              <IconBookmark size={20} />
              Capítulos
            </h2>
            <button
              ref={closeChaptersBtn.setRef}
              type="button"
              class={`jx-player-icon-btn ${closeChaptersBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
              style={{ width: '32px', height: '32px' }}
              aria-label="Cerrar"
              onMouseEnter={closeChaptersBtn.onMouseEnter}
              onClick={closeChaptersBtn.onClick}
            >
              <IconX size={16} />
            </button>
          </div>
          <div class="jx-drawer-list" style={{ flex: 1, 'min-height': 0, 'overflow-y': 'auto', 'padding-right': '4px' }}>
          <For each={chapters()}>
            {(ch, idx) => {
              const chBtn = useSpatialFocusable({
                id: `drawer-chap-${idx()}`,
                group: 'player-chapters-drawer',
                onSelect: () => {
                  setActiveOverlay('none');
                  seekToWithSync(ch.startPositionMs);
                },
              });
              const isCurrent = () =>
                currentChapter()?.startPositionMs === ch.startPositionMs;
              return (
                <button
                  ref={chBtn.setRef}
                  type="button"
                  class={`jx-channel-row ${
                    isCurrent()
                      ? 'jx-channel-row--selected jx-player-drawer-item--active'
                      : ''
                  } ${chBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                  style={{ width: '100%', 'text-align': 'left', 'margin-bottom': '6px' }}
                  onMouseEnter={chBtn.onMouseEnter}
                  onClick={chBtn.onClick}
                >
                  <span class="jx-channel-num">{formatDurationMs(ch.startPositionMs)}</span>
                  <span style={{ 'font-weight': '700' }}>
                    {ch.name ?? `Capítulo ${idx() + 1}`}
                  </span>
                </button>
              );
            }}
          </For>
          </div>
        </div>
      </Show>

      {/* Upgraded LiveChannelDrawerOverlay (Category Pills, EPG Progress, Favorite, Centered Scroll) */}
      <Show when={activeOverlay() === 'channels'}>
        <div
          ref={channelsDrawerEl}
          class="jx-drawer-overlay jx-player-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Canales en vivo"
          style={{ width: '420px', display: 'flex', 'flex-direction': 'column', overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '12px', 'flex-shrink': 0 }}>
            <h2 style={{ margin: 0, 'font-size': '20px' }}>Canales en vivo</h2>
            <button
              ref={closeChannelsBtn.setRef}
              type="button"
              class={`jx-player-icon-btn ${closeChannelsBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
              style={{ width: '32px', height: '32px' }}
              aria-label="Cerrar"
              onMouseEnter={closeChannelsBtn.onMouseEnter}
              onClick={closeChannelsBtn.onClick}
            >
              <IconX size={16} />
            </button>
          </div>

          {/* Category filter pills */}
          <div
            class="jx-player-pill-bar"
            style={{
              display: 'flex',
              'flex-wrap': 'wrap',
              gap: '6px',
              'margin-bottom': '12px',
            }}
          >
            <For each={channelCategories()}>
              {(cat) => {
                const catBtn = useSpatialFocusable({
                  id: `drawer-ch-cat-${cat}`,
                  group: 'player-channels-drawer',
                  onSelect: () => setChannelCategory(cat),
                });
                const active = () => channelCategory() === cat;
                return (
                  <button
                    ref={catBtn.setRef}
                    type="button"
                    class={`jx-platform-chip ${
                      active() ? 'jx-platform-chip--active' : ''
                    } ${catBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ padding: '5px 10px', 'font-size': '12px' }}
                    onMouseEnter={catBtn.onMouseEnter}
                    onClick={catBtn.onClick}
                  >
                    {cat}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="jx-drawer-list" style={{ flex: 1, 'min-height': 0, 'overflow-y': 'auto', 'padding-right': '4px' }}>
          <For each={filteredChannels()}>
            {(ch) => {
              const chBtn = useSpatialFocusable({
                id: `drawer-ch-${ch.id}`,
                group: 'player-channels-drawer',
                onSelect: () => void switchChannel(ch),
              });
              const prog = () => ch.currentProgram;
              const progPct = () => {
                const p = prog();
                if (!p) return null;
                const ratio = computeProgramProgress(p.startDate, p.endDate);
                return ratio === null ? null : Math.round(ratio * 100);
              };
              const isSelected = () => ch.id === currentRequest().itemId;
              return (
                <div
                  data-ch-row="true"
                  class={`jx-channel-row ${
                    isSelected()
                      ? 'jx-channel-row--selected jx-player-drawer-item--active'
                      : ''
                  } ${chBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                  style={{
                    width: '100%',
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'space-between',
                    gap: '8px',
                    'margin-bottom': '6px',
                    padding: '8px 10px',
                    cursor: 'pointer',
                  }}
                >
                  <button
                    ref={chBtn.setRef}
                    type="button"
                    style={{
                      flex: 1,
                      display: 'flex',
                      'flex-direction': 'column',
                      'align-items': 'flex-start',
                      background: 'transparent',
                      border: 'none',
                      color: 'inherit',
                      'text-align': 'left',
                      cursor: 'pointer',
                      padding: 0,
                      overflow: 'hidden',
                    }}
                    onMouseEnter={chBtn.onMouseEnter}
                    onClick={chBtn.onClick}
                  >
                    <div style={{ display: 'flex', 'align-items': 'center', width: '100%' }}>
                      <span class="jx-channel-num">{ch.channelNumber ?? 'TV'}</span>
                      <span
                        style={{
                          'font-weight': '700',
                          overflow: 'hidden',
                          'text-overflow': 'ellipsis',
                          'white-space': 'nowrap',
                        }}
                      >
                        {ch.displayName}
                      </span>
                    </div>
                    <Show when={prog()?.name}>
                      <div
                        style={{
                          'font-size': '12px',
                          opacity: 0.78,
                          'margin-top': '3px',
                          width: '100%',
                          overflow: 'hidden',
                          'text-overflow': 'ellipsis',
                          'white-space': 'nowrap',
                        }}
                      >
                        {prog()?.name}
                      </div>
                    </Show>
                    <Show when={progPct() !== null}>
                      <div
                        style={{
                          width: '100%',
                          height: '3px',
                          'border-radius': '2px',
                          'background-color': 'rgba(255,255,255,0.2)',
                          'margin-top': '4px',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${progPct()}%`,
                            height: '100%',
                            'background-color': 'var(--jx-primary)',
                          }}
                        />
                      </div>
                    </Show>
                  </button>
                  <button
                    type="button"
                    aria-label={ch.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: ch.favorite ? '#F43F5E' : 'rgba(255,255,255,0.45)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      'align-items': 'center',
                      'justify-content': 'center',
                      padding: '4px',
                    }}
                    onClick={(ev) => void toggleChannelFavorite(ch, ev)}
                  >
                    <IconHeart size={16} filled={ch.favorite} />
                  </button>
                </div>
              );
            }}
          </For>
          </div>
        </div>
      </Show>

      {/* EpisodeSelectorDrawerOverlay (Centered active item + Season switcher) */}
      <Show when={activeOverlay() === 'episodes'}>
        <div
          ref={episodesDrawerEl}
          class="jx-drawer-overlay jx-player-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Episodios"
          style={{ width: '420px', display: 'flex', 'flex-direction': 'column', overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '12px', 'flex-shrink': 0 }}>
            <h2 style={{ margin: 0, 'font-size': '20px' }}>Episodios</h2>
            <button
              ref={closeEpisodesBtn.setRef}
              type="button"
              class={`jx-player-icon-btn ${closeEpisodesBtn.isFocused() ? 'jx-player-icon-btn--focused' : ''}`}
              style={{ width: '32px', height: '32px' }}
              aria-label="Cerrar"
              onMouseEnter={closeEpisodesBtn.onMouseEnter}
              onClick={closeEpisodesBtn.onClick}
            >
              <IconX size={16} />
            </button>
          </div>

          <Show when={seasons().length > 1}>
            <div
              class="jx-player-pill-bar"
              style={{
                display: 'flex',
                'flex-wrap': 'wrap',
                gap: '6px',
                'margin-bottom': '12px',
              }}
            >
              <For each={seasons()}>
                {(s) => {
                  const sBtn = useSpatialFocusable({
                    id: `drawer-season-${s.Id}`,
                    group: 'player-episodes-drawer',
                    onSelect: () => {
                      setSelectedSeasonId(s.Id);
                      const seriesId = currentRequest().seriesId;
                      if (seriesId) {
                        void loadSeasonEpisodes(seriesId, s.Id);
                      }
                    },
                  });
                  const active = () =>
                    (selectedSeasonId() ?? currentRequest().seasonId) === s.Id;
                  return (
                    <button
                      ref={sBtn.setRef}
                      type="button"
                      class={`jx-platform-chip ${
                        active() ? 'jx-platform-chip--active' : ''
                      } ${sBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                      style={{ padding: '5px 10px', 'font-size': '12px' }}
                      onMouseEnter={sBtn.onMouseEnter}
                      onClick={sBtn.onClick}
                    >
                      {s.Name || `T${s.IndexNumber ?? ''}`}
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>

          <div class="jx-drawer-list" style={{ flex: 1, 'min-height': 0, 'overflow-y': 'auto', 'padding-right': '4px' }}>
          <For each={episodes()}>
            {(ep, idx) => {
              const epBtn = useSpatialFocusable({
                id: `drawer-ep-${ep.Id}`,
                group: 'player-episodes-drawer',
                onSelect: () => void playEpisode(ep),
              });
              const isSelected = () => ep.Id === currentRequest().itemId;
              return (
                <button
                  ref={epBtn.setRef}
                  data-ep-row="true"
                  type="button"
                  class={`jx-channel-row ${
                    isSelected()
                      ? 'jx-channel-row--selected jx-player-drawer-item--active'
                      : ''
                  } ${epBtn.isFocused() ? 'jx-channel-row--focused' : ''}`}
                  style={{ width: '100%', 'text-align': 'left', 'margin-bottom': '6px' }}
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
        </div>
      </Show>

      {/* Netflix-style PlaybackEndedOverlay */}
      <Show when={isEndedOverlayVisible()}>
        <div class="jx-ended-overlay" role="dialog" aria-label="Reproducción finalizada">
          <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '24px' }}>
            <div>
              <div style={{ 'font-size': '13px', 'font-weight': '800', color: 'var(--jx-primary)' }}>
                {hasNextEpisode()
                  ? `SIGUIENTE EPISODIO EN ${endedCountdown()} S`
                  : 'REPRODUCCIÓN FINALIZADA'}
              </div>
              <h2 style={{ margin: '6px 0 0 0', 'font-size': '32px', 'font-weight': '900' }}>
                {hasNextEpisode() ? nextEpisodeLabel() : currentRequest().title}
              </h2>
            </div>

            <div style={{ display: 'flex', 'align-items': 'center' }}>
              <Show when={hasNextEpisode()}>
                <button
                  ref={endedNextBtn.setRef}
                  type="button"
                  class={`jx-btn jx-btn--primary ${
                    endedNextBtn.isFocused() ? 'jx-btn--focused' : ''
                  }`}
                  onMouseEnter={endedNextBtn.onMouseEnter}
                  onClick={endedNextBtn.onClick}
                >
                  <span class="jx-icon-inline">
                    <IconPlay size={16} />
                    Reproducir ahora ({endedCountdown()}s)
                  </span>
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
                <Show when={store.isInMyList(currentRequest().itemId)} fallback="+ Mi Lista">
                  <span class="jx-icon-inline">
                    <IconCheck size={16} />
                    En Mi Lista
                  </span>
                </Show>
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

      {/* Playback Error Overlay */}
      <Show when={isErrorOverlayVisible()}>
        <div
          class="jx-modal-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-label="Error de reproducción"
        >
          <div class="jx-modal">
            <h2 style={{ margin: '0 0 10px 0', 'font-size': '24px', color: 'var(--jx-error)' }}>
              Error de reproducción
            </h2>
            <p
              style={{
                margin: '0 0 20px 0',
                'font-size': '15px',
                color: 'var(--jx-on-surface-variant)',
              }}
            >
              {loadError() ?? snapshot().errorMessage ?? 'No se pudo reproducir este contenido.'}
            </p>
            <div style={{ display: 'flex' }}>
              <button
                ref={errorRetryBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  errorRetryBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                style={{ flex: 1 }}
                onMouseEnter={errorRetryBtn.onMouseEnter}
                onClick={errorRetryBtn.onClick}
              >
                Reintentar
              </button>
              <button
                ref={errorBackBtn.setRef}
                type="button"
                class={`jx-btn ${errorBackBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                style={{ 'margin-left': '12px', flex: 1 }}
                onMouseEnter={errorBackBtn.onMouseEnter}
                onClick={errorBackBtn.onClick}
              >
                Volver
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
};
