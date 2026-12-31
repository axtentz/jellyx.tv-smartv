import { For, Show, createEffect, createMemo, createSignal, onCleanup, type Component } from 'solid-js';
import { selectSource, type JellyxMediaStream, type JellyxSource } from '@jellyx/core';
import type {
  BaseItemDto,
  JellyfinClient,
  MediaStreamDto,
  PersonInfoDto,
  RatingSummary,
  RatingsRepository,
} from '@jellyx/jellyfin';
import { ActorsRow, getPersonInitials, getPersonPhotoUrl } from '../components/ActorsRow';
import { ItemCard } from '../components/ItemCard';
import {
  IconArrowLeft,
  IconCheck,
  IconFilm,
  IconGauge,
  IconPlay,
  IconRotateCcw,
  IconX,
} from '../components/JellyxIcons';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { RatingsRow } from '../components/RatingsRow';
import { VirtualGrid } from '../components/VirtualGrid';
import { VirtualRow } from '../components/VirtualRow';
import { useAppStore } from '../state/appStore';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import {
  baseItemToMediaSources,
  buildBackdropUrl,
  buildPosterUrl,
  formatRuntimeMinutes,
  mapMediaStreamDto,
} from '../utils/uiHelpers';

export interface ItemDetailScreenProps {
  readonly itemId: string;
  readonly itemKind: string;
  readonly jellyfin: JellyfinClient;
  readonly ratings: RatingsRepository;
}

interface TrailerMediaUrl {
  readonly Url?: string | null;
  readonly Name?: string | null;
}

type BaseItemWithTrailers = BaseItemDto & {
  readonly RemoteTrailers?: readonly TrailerMediaUrl[];
  readonly LocalTrailerCount?: number;
};

interface VideoBadge {
  readonly label: string;
  readonly tone: 'resolution' | 'codec' | 'hdr' | 'audio';
}

function resolveResolutionBadge(stream: JellyxMediaStream): string | null {
  const h = stream.height ?? 0;
  const w = stream.width ?? 0;
  if (h >= 1440 || w >= 2560) return '4K';
  if (h >= 900 || w >= 1600) return '1080p';
  if (h >= 600 || w >= 1100) return '720p';
  if (h > 0 || w > 0) return 'SD';
  return null;
}

function resolveVideoCodecBadge(codec: string): string | null {
  const lower = codec.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'hevc' || lower === 'h265') return 'HEVC';
  if (lower === 'av1') return 'AV1';
  if (lower === 'h264' || lower === 'avc') return 'H264';
  if (lower === 'vvc') return 'VVC';
  if (lower === 'vp9') return 'VP9';
  return codec.trim().toUpperCase();
}

function resolveHdrBadge(stream: JellyxMediaStream): string | null {
  if (stream.videoDoViTitle) return 'DoVi';
  switch (stream.videoRangeType) {
    case 'DOVI':
    case 'DOVI_WITH_HDR10':
    case 'DOVI_WITH_HDR10_PLUS':
      return 'DoVi';
    case 'HDR10_PLUS':
      return 'HDR10+';
    case 'HDR10':
      return 'HDR10';
    case 'HLG':
      return 'HLG';
    default:
      return null;
  }
}

function resolveAudioChannelBadge(stream: JellyxMediaStream): string | null {
  const layout = stream.channelLayout?.toLowerCase() ?? '';
  if (layout === '7.1' || stream.channels === 8) return '7.1';
  if (layout === '5.1' || stream.channels === 6) return '5.1';
  if (layout === '2.1' || stream.channels === 3) return '2.1';
  if (layout === 'stereo' || layout === '2.0' || stream.channels === 2) return '2.0';
  return null;
}

function resolveAudioCodecBadge(stream: JellyxMediaStream): string | null {
  const titleText = `${stream.displayTitle ?? ''} ${stream.title ?? ''} ${stream.profile ?? ''}`.toLowerCase();
  if (titleText.indexOf('atmos') >= 0) return 'Atmos';
  const lower = stream.codec.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'truehd') return 'TrueHD';
  if (lower === 'eac3') return 'DD+';
  if (lower === 'ac3') return 'AC3';
  if (lower === 'dts') return 'DTS';
  if (lower === 'aac') return 'AAC';
  if (lower === 'flac') return 'FLAC';
  if (lower === 'opus') return 'Opus';
  return null;
}

function extractVideoMetadataBadges(
  sourceStreams: readonly JellyxMediaStream[],
  fallbackRawStreams?: readonly MediaStreamDto[],
): VideoBadge[] {
  let streams = sourceStreams;
  if (streams.length === 0 && fallbackRawStreams && fallbackRawStreams.length > 0) {
    const mapped: JellyxMediaStream[] = [];
    for (let i = 0; i < fallbackRawStreams.length; i += 1) {
      const raw = fallbackRawStreams[i];
      if (!raw) continue;
      const m = mapMediaStreamDto(raw);
      if (m) mapped.push(m);
    }
    streams = mapped;
  }

  const badges: VideoBadge[] = [];
  const seen = new Set<string>();
  const pushBadge = (label: string | null, tone: VideoBadge['tone']): void => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    badges.push({ label, tone });
  };

  const videoStream = streams.find((s) => s.type === 'VIDEO');
  if (videoStream) {
    pushBadge(resolveResolutionBadge(videoStream), 'resolution');
    pushBadge(resolveVideoCodecBadge(videoStream.codec), 'codec');
    pushBadge(resolveHdrBadge(videoStream), 'hdr');
  }

  const audioStream = streams.find((s) => s.type === 'AUDIO');
  if (audioStream) {
    pushBadge(resolveAudioCodecBadge(audioStream), 'audio');
    pushBadge(resolveAudioChannelBadge(audioStream), 'audio');
  }

  return badges;
}

function badgeColorStyle(tone: VideoBadge['tone']): Record<string, string> {
  switch (tone) {
    case 'resolution':
      return { color: '#38BDF8', border: '1px solid rgba(56, 189, 248, 0.35)' };
    case 'hdr':
      return { color: '#FBBF24', border: '1px solid rgba(251, 191, 36, 0.35)' };
    case 'audio':
      return { color: '#34D399', border: '1px solid rgba(52, 211, 153, 0.35)' };
    case 'codec':
    default:
      return { color: 'var(--jx-on-surface)', border: '1px solid var(--jx-outline-variant)' };
  }
}

const VideoMetadataBar: Component<{ readonly badges: readonly VideoBadge[] }> = (props) => {
  return (
    <Show when={props.badges.length > 0}>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'flex-wrap': 'wrap',
          'margin-top': '8px',
        }}
        aria-label="Especificaciones de video y audio"
      >
        <For each={props.badges}>
          {(badge) => (
            <span
              class="jx-rating-badge"
              style={{
                ...badgeColorStyle(badge.tone),
                'padding': '3px 9px',
                'font-size': '12px',
                'letter-spacing': '0.02em',
              }}
            >
              {badge.label}
            </span>
          )}
        </For>
      </div>
    </Show>
  );
};

function filterPeopleByType(
  people: readonly PersonInfoDto[] | undefined,
  targetType: string,
): PersonInfoDto[] {
  if (!people || people.length === 0) return [];
  const lowerTarget = targetType.toLowerCase();
  const result: PersonInfoDto[] = [];
  for (let i = 0; i < people.length; i += 1) {
    const p = people[i];
    if (p && p.Name && p.Type?.toLowerCase() === lowerTarget) {
      result.push(p);
    }
  }
  return result;
}

export const ItemDetailScreen: Component<ItemDetailScreenProps> = (props) => {
  const store = useAppStore();

  const [item, setItem] = createSignal<BaseItemDto | null>(null);
  const [enrichedRatings, setEnrichedRatings] = createSignal<RatingSummary | null>(null);
  const [seasons, setSeasons] = createSignal<BaseItemDto[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = createSignal<string | null>(null);
  const [episodes, setEpisodes] = createSignal<BaseItemDto[]>([]);
  const [boxSetItems, setBoxSetItems] = createSignal<BaseItemDto[]>([]);
  const [similar, setSimilar] = createSignal<BaseItemDto[]>([]);
  const [sources, setSources] = createSignal<JellyxSource[]>([]);
  const [manualSourceIndex, setManualSourceIndex] = createSignal<number | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [isPlayed, setIsPlayed] = createSignal(false);
  const [isFavorite, setIsFavorite] = createSignal(false);
  const [trailerStatus, setTrailerStatus] = createSignal<string | null>(null);
  const [posterImgFailed, setPosterImgFailed] = createSignal(false);

  const [selectedPerson, setSelectedPerson] = createSignal<PersonInfoDto | null>(null);
  const [personDetail, setPersonDetail] = createSignal<BaseItemDto | null>(null);
  const [personItems, setPersonItems] = createSignal<BaseItemDto[]>([]);
  const [personLoading, setPersonLoading] = createSignal(false);
  const [personError, setPersonError] = createSignal<string | null>(null);
  const [personPhotoFailed, setPersonPhotoFailed] = createSignal(false);

  let loadSeq = 0;
  let personLoadSeq = 0;

  const loadEpisodesForSeason = async (
    seriesId: string,
    seasonId: string,
  ): Promise<void> => {
    setSelectedSeasonId(seasonId);
    try {
      const eps = await props.jellyfin.getEpisodes(seriesId, seasonId);
      setEpisodes(eps);
    } catch {
      setEpisodes([]);
    }
  };

  const loadDetail = async (id: string): Promise<void> => {
    const seq = ++loadSeq;
    setLoading(true);
    setError(null);
    setTrailerStatus(null);
    setPosterImgFailed(false);
    setManualSourceIndex(null);
    setBoxSetItems([]);
    setSeasons([]);
    setEpisodes([]);
    setSimilar([]);
    personLoadSeq += 1;
    setSelectedPerson(null);
    setPersonDetail(null);
    setPersonItems([]);
    setPersonError(null);
    setPersonLoading(false);
    store.setLoading(true);

    try {
      const dto = await props.jellyfin.getItem(id);
      if (seq !== loadSeq) return;

      setItem(dto);
      setIsPlayed(Boolean(dto.UserData?.Played));
      setIsFavorite(Boolean(dto.UserData?.IsFavorite));
      setSources(baseItemToMediaSources(props.jellyfin, dto));

      const native = props.ratings.extractNativeRatings(
        dto.CommunityRating,
        dto.CriticRating,
      );
      setEnrichedRatings(native);

      void props.ratings
        .getEnrichedRatings({
          itemId: dto.Id,
          communityRating: dto.CommunityRating,
          criticRating: dto.CriticRating,
          providerIds: dto.ProviderIds,
          isSeries: dto.Type === 'Series',
        })
        .then((r) => {
          if (seq === loadSeq) {
            setEnrichedRatings(r);
          }
        })
        .catch(() => undefined);

      if (dto.Type === 'Series') {
        const sList = await props.jellyfin.getSeasons(dto.Id).catch(() => [] as BaseItemDto[]);
        if (seq !== loadSeq) return;
        setSeasons(sList);
        if (sList[0]) {
          await loadEpisodesForSeason(dto.Id, sList[0].Id);
        } else {
          setEpisodes([]);
        }
      } else if (dto.Type === 'Season' && dto.SeriesId) {
        await loadEpisodesForSeason(dto.SeriesId, dto.Id);
      } else if (dto.Type === 'BoxSet') {
        const children = await props.jellyfin
          .getItemsByFilter({
            parentId: dto.Id,
            recursive: false,
            sortBy: ['PremiereDate', 'SortName'],
            sortOrder: ['Ascending'],
            fields: ['ProviderIds', 'Overview'],
          })
          .catch(() => [] as BaseItemDto[]);
        if (seq !== loadSeq) return;
        setBoxSetItems(children);
      }

      const sim = await props.jellyfin
        .getSimilarItems(dto.Id, 12)
        .catch(() => [] as BaseItemDto[]);
      if (seq !== loadSeq) return;
      setSimilar(sim);
    } catch (err) {
      if (seq !== loadSeq) return;
      setItem(null);
      setError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'No se pudieron cargar los detalles del título.',
      );
    } finally {
      if (seq === loadSeq) {
        setLoading(false);
        store.setLoading(false);
        queueMicrotask(() => {
          if (seq !== loadSeq) return;
          if (error()) {
            defaultSpatialNav.focusById('detail-retry-btn', { syncDom: true });
          } else if (item()) {
            defaultSpatialNav.focusById('detail-play-btn', { syncDom: true });
          }
        });
      }
    }
  };

  createEffect(() => {
    const id = props.itemId;
    void loadDetail(id);
  });

  const selectedSource = (): JellyxSource | null => {
    const list = sources();
    if (list.length === 0) return null;
    try {
      return selectSource({
        sources: list,
        capabilities: store.state.platformState.capabilities,
        manualSourceIndex: manualSourceIndex(),
      });
    } catch {
      return list[0] ?? null;
    }
  };

  const metadataBadges = createMemo(() => {
    const current = item();
    if (!current) return [];
    const srcStreams = selectedSource()?.mediaStreams ?? [];
    return extractVideoMetadataBadges(srcStreams, current.MediaStreams);
  });

  const hasResumePosition = () => {
    const current = item();
    if (!current || current.Type === 'BoxSet') return false;
    return (current.UserData?.PlaybackPositionTicks ?? 0) > 0;
  };

  const trailerInfo = createMemo(() => {
    const current = item() as BaseItemWithTrailers | null;
    if (!current) return { hasRemote: false, hasLocal: false, remoteUrl: null as string | null };
    const firstRemote = current.RemoteTrailers?.find((t) => Boolean(t?.Url?.trim()));
    const remoteUrl = firstRemote?.Url?.trim() ?? null;
    const hasLocal = (current.LocalTrailerCount ?? 0) > 0;
    return {
      hasRemote: Boolean(remoteUrl),
      hasLocal,
      remoteUrl,
    };
  });

  const hasTrailer = () => trailerInfo().hasRemote || trailerInfo().hasLocal;

  const playTargetItem = (
    target: BaseItemDto,
    idxInEpisodes?: number,
    startFromBeginning = false,
  ): void => {
    const targetSources = baseItemToMediaSources(props.jellyfin, target);
    let chosen: JellyxSource | null = null;
    if (target.Id === item()?.Id) {
      chosen = selectedSource();
    } else if (targetSources.length > 0) {
      try {
        chosen = selectSource({
          sources: targetSources,
          capabilities: store.state.platformState.capabilities,
        });
      } catch {
        chosen = targetSources[0] ?? null;
      }
    }

    const sourceUrl =
      chosen?.path ||
      props.jellyfin.getDirectStreamUrl(
        target.Id,
        target.MediaSources?.[0]?.Id ?? target.Id,
      );

    const nextEp =
      typeof idxInEpisodes === 'number' ? episodes()[idxInEpisodes + 1] : undefined;

    store.navigate({
      name: 'player',
      request: {
        itemId: target.Id,
        itemKind: target.Type,
        title: target.Name,
        subtitle:
          target.Type === 'Episode' && target.SeriesName
            ? `${target.SeriesName} · T${target.ParentIndexNumber ?? 1} E${target.IndexNumber ?? 1}`
            : null,
        mediaSourceId: chosen?.id ?? target.MediaSources?.[0]?.Id ?? null,
        sourceUrl,
        isLiveTv: false,
        startPositionMs: startFromBeginning
          ? 0
          : Math.trunc((target.UserData?.PlaybackPositionTicks ?? 0) / 10_000),
        durationMs: Math.trunc((target.RunTimeTicks ?? 0) / 10_000),
        subtitleMode: store.state.subtitleAssMode,
        seriesId: target.SeriesId ?? (item()?.Type === 'Series' ? item()?.Id : null),
        seasonId: target.SeasonId ?? selectedSeasonId(),
        nextEpisodeId: nextEp?.Id ?? null,
        nextEpisodeTitle: nextEp?.Name ?? null,
        backdropUrl: buildBackdropUrl(
          props.jellyfin,
          target,
          store.state.platformState.performanceBudget,
        ),
      },
    });
  };

  const handleMainPlay = (startFromBeginning = false): void => {
    const current = item();
    if (!current) return;
    if (current.Type === 'Series' || current.Type === 'Season') {
      const eps = episodes();
      const targetEp = startFromBeginning
        ? eps[0]
        : eps.find((e) => !e.UserData?.Played) ?? eps[0];
      if (targetEp) {
        const idx = eps.indexOf(targetEp);
        playTargetItem(targetEp, idx >= 0 ? idx : undefined, startFromBeginning);
      }
      return;
    }
    if (current.Type === 'BoxSet') {
      const firstChild = boxSetItems()[0];
      if (!firstChild) return;
      if (firstChild.Type === 'Series' || firstChild.Type === 'BoxSet') {
        store.navigate({
          name: 'detail',
          itemId: firstChild.Id,
          itemKind: firstChild.Type,
        });
      } else {
        playTargetItem(firstChild, undefined, startFromBeginning);
      }
      return;
    }
    playTargetItem(current, undefined, startFromBeginning);
  };

  const handlePlayTrailer = async (): Promise<void> => {
    const current = item();
    if (!current) return;
    setTrailerStatus(null);
    const info = trailerInfo();

    if (info.hasLocal) {
      try {
        const base = props.jellyfin.getBaseUrl();
        const userId = props.jellyfin.getUserId();
        if (base && userId && typeof fetch === 'function') {
          const headers: Record<string, string> = {
            Accept: 'application/json',
            'X-Emby-Authorization': props.jellyfin.buildAuthorizationHeader(),
          };
          const token = props.jellyfin.getAccessToken();
          if (token) {
            headers['X-Emby-Token'] = token;
          }
          const resp = await fetch(
            `${base}/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(current.Id)}/LocalTrailers`,
            { headers },
          );
          if (resp.ok) {
            const trailers = (await resp.json()) as BaseItemDto[];
            const firstLocal = Array.isArray(trailers) ? trailers[0] : undefined;
            if (firstLocal) {
              playTargetItem(firstLocal, undefined, true);
              return;
            }
          }
        }
      } catch {
        // Fall through to remote trailer if available
      }
    }

    if (info.remoteUrl) {
      if (/\.(mp4|m3u8|mkv|webm)(\?|$)/i.test(info.remoteUrl)) {
        store.navigate({
          name: 'player',
          request: {
            itemId: `${current.Id}-trailer`,
            itemKind: 'Trailer',
            title: `${current.Name} — Tráiler`,
            sourceUrl: info.remoteUrl,
            isLiveTv: false,
            startPositionMs: 0,
            subtitleMode: store.state.subtitleAssMode,
            backdropUrl: buildBackdropUrl(
              props.jellyfin,
              current,
              store.state.platformState.performanceBudget,
            ),
          },
        });
        return;
      }

      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        const opened = window.open(info.remoteUrl, '_blank', 'noopener,noreferrer');
        if (!opened) {
          setTrailerStatus(`Tráiler disponible en: ${info.remoteUrl}`);
        }
        return;
      }

      setTrailerStatus(`Tráiler disponible en: ${info.remoteUrl}`);
      return;
    }

    setTrailerStatus('No se pudo reproducir el tráiler.');
  };

  const handleToggleFavorite = async (): Promise<void> => {
    const current = item();
    if (!current) return;
    const next = !isFavorite();
    setIsFavorite(next);
    try {
      await props.jellyfin.setFavorite(current.Id, next);
    } catch {
      setIsFavorite(!next);
    }
  };

  const handleToggleWatched = async (): Promise<void> => {
    const current = item();
    if (!current) return;
    const next = !isPlayed();
    setIsPlayed(next);
    try {
      await props.jellyfin.markPlayed(current.Id, next);
    } catch {
      setIsPlayed(!next);
    }
  };

  const closePersonModal = (): void => {
    personLoadSeq += 1;
    setSelectedPerson(null);
    setPersonDetail(null);
    setPersonItems([]);
    setPersonError(null);
    setPersonLoading(false);
    setPersonPhotoFailed(false);
    queueMicrotask(() => {
      if (item()) {
        defaultSpatialNav.focusById('detail-play-btn', { syncDom: true });
      }
    });
  };

  const handleActorClick = async (person: PersonInfoDto): Promise<void> => {
    const seq = ++personLoadSeq;
    setSelectedPerson(person);
    setPersonDetail(null);
    setPersonItems([]);
    setPersonError(null);
    setPersonPhotoFailed(false);
    setPersonLoading(true);

    queueMicrotask(() => {
      if (seq === personLoadSeq) {
        defaultSpatialNav.focusById('person-modal-close-btn', { syncDom: true });
      }
    });

    try {
      const [detailRes, itemsRes] = await Promise.allSettled([
        props.jellyfin.getPerson(person.Id),
        props.jellyfin.getPersonItems(person.Id),
      ]);
      if (seq !== personLoadSeq) return;

      if (detailRes.status === 'fulfilled') {
        setPersonDetail(detailRes.value);
      }
      if (itemsRes.status === 'fulfilled') {
        setPersonItems(itemsRes.value);
      } else {
        setPersonError('No se pudo cargar la filmografía.');
      }
    } catch {
      if (seq !== personLoadSeq) return;
      setPersonError('No se pudo cargar la información del actor.');
    } finally {
      if (seq === personLoadSeq) {
        setPersonLoading(false);
      }
    }
  };

  createEffect(() => {
    if (!selectedPerson() || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const key = event.key;
      const code = event.keyCode;
      if (
        key === 'Escape' ||
        key === 'Back' ||
        key === 'GoBack' ||
        code === 27 ||
        code === 10009 ||
        code === 461
      ) {
        event.preventDefault();
        event.stopPropagation();
        closePersonModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown, true);
    });
  });

  const personModalCloseBtn = useSpatialFocusable({
    id: 'person-modal-close-btn',
    group: 'person-modal',
    disabled: () => !selectedPerson(),
    onSelect: () => closePersonModal(),
  });

  const retryBtn = useSpatialFocusable({
    id: 'detail-retry-btn',
    group: 'detail-error',
    disabled: () => !error(),
    onSelect: () => void loadDetail(props.itemId),
  });
  const errorBackBtn = useSpatialFocusable({
    id: 'detail-error-back-btn',
    group: 'detail-error',
    disabled: () => !error(),
    onSelect: () => store.goBack(),
  });
  const backBtn = useSpatialFocusable({
    id: 'detail-back-btn',
    group: 'detail-actions',
    disabled: () => loading() || !item(),
    onSelect: () => store.goBack(),
  });
  const playBtn = useSpatialFocusable({
    id: 'detail-play-btn',
    group: 'detail-actions',
    disabled: () => loading() || !item(),
    onSelect: () => handleMainPlay(false),
  });
  const restartBtn = useSpatialFocusable({
    id: 'detail-restart-btn',
    group: 'detail-actions',
    disabled: () => loading() || !hasResumePosition(),
    onSelect: () => handleMainPlay(true),
  });
  const trailerBtn = useSpatialFocusable({
    id: 'detail-trailer-btn',
    group: 'detail-actions',
    disabled: () => loading() || !hasTrailer(),
    onSelect: () => void handlePlayTrailer(),
  });
  const myListBtn = useSpatialFocusable({
    id: 'detail-mylist-btn',
    group: 'detail-actions',
    disabled: () => loading() || !item(),
    onSelect: () => void handleToggleFavorite(),
  });
  const playedBtn = useSpatialFocusable({
    id: 'detail-watched-btn',
    group: 'detail-actions',
    disabled: () => loading() || !item(),
    onSelect: () => void handleToggleWatched(),
  });
  const autoSourceBtn = useSpatialFocusable({
    id: 'detail-source-auto',
    group: 'detail-sources',
    disabled: () => loading() || sources().length <= 1,
    onSelect: () => setManualSourceIndex(null),
  });

  const budget = () => store.state.platformState.performanceBudget;

  return (
    <div class="jx-screen-body">
      <Show when={loading()}>
        <div style={{ display: 'flex', 'justify-content': 'center', padding: '80px 0' }}>
          <JellyxLoadingLogo size={54} label="Cargando detalles..." />
        </div>
      </Show>

      <Show when={!loading() && error()}>
        {(errMsg) => (
          <div class="jx-setup-card" role="alert">
            <h2 style={{ margin: '0 0 8px 0', color: 'var(--jx-error)' }}>
              Error al cargar el contenido
            </h2>
            <p style={{ margin: '0 0 18px 0', color: 'var(--jx-on-surface-variant)' }}>
              {errMsg()}
            </p>
            <div style={{ display: 'flex', 'align-items': 'center' }}>
              <button
                ref={retryBtn.setRef}
                type="button"
                class={`jx-btn jx-btn--primary ${
                  retryBtn.isFocused() ? 'jx-btn--focused' : ''
                }`}
                style={{ 'margin-right': '12px' }}
                onMouseEnter={retryBtn.onMouseEnter}
                onClick={retryBtn.onClick}
              >
                <span class="jx-icon-inline">
                  <IconRotateCcw size={16} />
                  Reintentar
                </span>
              </button>
              <button
                ref={errorBackBtn.setRef}
                type="button"
                class={`jx-btn ${errorBackBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                onMouseEnter={errorBackBtn.onMouseEnter}
                onClick={errorBackBtn.onClick}
              >
                <span class="jx-icon-inline">
                  <IconArrowLeft size={16} />
                  Volver
                </span>
              </button>
            </div>
          </div>
        )}
      </Show>

      <Show when={!loading() && !error() && item()}>
        {(current) => {
          const poster = () => buildPosterUrl(props.jellyfin, current(), budget(), 'Primary');
          const resumeMs = () =>
            Math.trunc((current().UserData?.PlaybackPositionTicks ?? 0) / 10_000);
          const directors = () => filterPeopleByType(current().People, 'Director');
          const writers = () => filterPeopleByType(current().People, 'Writer');
          const cast = () => filterPeopleByType(current().People, 'Actor').slice(0, 18);

          return (
            <div>
              <div style={{ display: 'flex', 'margin-bottom': '26px' }}>
                <div
                  style={{
                    width: '240px',
                    height: '355px',
                    'border-radius': '14px',
                    overflow: 'hidden',
                    'background-color': 'var(--jx-surface-container)',
                    border: '1px solid var(--jx-outline-variant)',
                    'margin-right': '28px',
                    'flex-shrink': 0,
                  }}
                >
                  <Show
                    when={!posterImgFailed() ? poster() : null}
                    fallback={<div class="jx-card-placeholder">{current().Name}</div>}
                  >
                    {(url) => (
                      <img
                        src={url()}
                        alt={current().Name}
                        style={{ width: '100%', height: '100%', 'object-fit': 'cover' }}
                        onError={() => setPosterImgFailed(true)}
                      />
                    )}
                  </Show>
                </div>

                <div style={{ flex: 1, 'min-width': 0 }}>
                  <div style={{ 'margin-bottom': '10px' }}>
                    <button
                      ref={backBtn.setRef}
                      type="button"
                      class={`jx-btn ${backBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ padding: '7px 14px', 'font-size': '13px' }}
                      onMouseEnter={backBtn.onMouseEnter}
                      onClick={backBtn.onClick}
                    >
                      <span class="jx-icon-inline">
                        <IconArrowLeft size={16} />
                        Volver
                      </span>
                    </button>
                  </div>

                  <h1 style={{ margin: '0 0 8px 0', 'font-size': '34px', 'font-weight': '900' }}>
                    {current().Name}
                  </h1>

                  <div
                    style={{
                      'font-size': '15px',
                      color: 'var(--jx-on-surface-variant)',
                      'margin-bottom': '8px',
                    }}
                  >
                    {[
                      current().ProductionYear ? String(current().ProductionYear) : null,
                      formatRuntimeMinutes(current().RunTimeTicks),
                      current().OfficialRating ?? null,
                      current().Genres?.slice(0, 3).join(' · ') ?? null,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </div>

                  <RatingsRow ratings={enrichedRatings()} />
                  <VideoMetadataBar badges={metadataBadges()} />

                  <Show when={current().Overview}>
                    <p
                      style={{
                        margin: '14px 0 20px 0',
                        'font-size': '16px',
                        'line-height': '1.5',
                        color: 'var(--jx-on-surface)',
                        'max-width': '820px',
                      }}
                    >
                      {current().Overview}
                    </p>
                  </Show>

                  <div style={{ display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                    <button
                      ref={playBtn.setRef}
                      type="button"
                      class={`jx-btn jx-btn--primary ${
                        playBtn.isFocused() ? 'jx-btn--focused' : ''
                      }`}
                      style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                      onMouseEnter={playBtn.onMouseEnter}
                      onClick={playBtn.onClick}
                    >
                      <span class="jx-icon-inline">
                        <IconPlay size={16} />
                        {resumeMs() > 0 ? 'Continuar' : 'Reproducir'}
                      </span>
                    </button>

                    <Show when={hasResumePosition()}>
                      <button
                        ref={restartBtn.setRef}
                        type="button"
                        class={`jx-btn ${restartBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                        style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                        onMouseEnter={restartBtn.onMouseEnter}
                        onClick={restartBtn.onClick}
                      >
                        <span class="jx-icon-inline">
                          <IconRotateCcw size={16} />
                          Desde el inicio
                        </span>
                      </button>
                    </Show>

                    <Show when={hasTrailer()}>
                      <button
                        ref={trailerBtn.setRef}
                        type="button"
                        class={`jx-btn ${trailerBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                        style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                        onMouseEnter={trailerBtn.onMouseEnter}
                        onClick={trailerBtn.onClick}
                      >
                        <span class="jx-icon-inline">
                          <IconFilm size={16} />
                          Tráiler
                        </span>
                      </button>
                    </Show>

                    <button
                      ref={myListBtn.setRef}
                      type="button"
                      class={`jx-btn ${myListBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ 'margin-right': '12px', 'margin-bottom': '8px' }}
                      onMouseEnter={myListBtn.onMouseEnter}
                      onClick={myListBtn.onClick}
                    >
                      <Show when={isFavorite()} fallback="+ Mi Lista">
                        <span class="jx-icon-inline">
                          <IconCheck size={16} />
                          En Mi Lista
                        </span>
                      </Show>
                    </button>

                    <button
                      ref={playedBtn.setRef}
                      type="button"
                      class={`jx-btn ${playedBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                      style={{ 'margin-bottom': '8px' }}
                      onMouseEnter={playedBtn.onMouseEnter}
                      onClick={playedBtn.onClick}
                    >
                      <Show when={isPlayed()} fallback="Marcar como visto">
                        <span class="jx-icon-inline">
                          <IconCheck size={16} />
                          Visto
                        </span>
                      </Show>
                    </button>
                  </div>

                  <Show when={trailerStatus()}>
                    {(msg) => (
                      <div
                        style={{
                          'margin-top': '8px',
                          'font-size': '13px',
                          color: 'var(--jx-on-surface-variant)',
                        }}
                      >
                        {msg()}
                      </div>
                    )}
                  </Show>

                  {/* Director / Writers */}
                  <Show when={directors().length > 0 || writers().length > 0}>
                    <div
                      style={{
                        'margin-top': '16px',
                        padding: '12px 14px',
                        'border-radius': '10px',
                        'background-color': 'var(--jx-surface-container-low)',
                        border: '1px solid var(--jx-outline-variant)',
                        'max-width': '820px',
                      }}
                    >
                      <Show when={directors().length > 0}>
                        <div
                          style={{
                            'font-size': '13px',
                            'margin-bottom': writers().length > 0 ? '6px' : '0',
                          }}
                        >
                          <span style={{ color: 'var(--jx-on-surface-variant)', 'font-weight': '700' }}>
                            Dirección:{' '}
                          </span>
                          <span>{directors().map((p) => p.Name).join(', ')}</span>
                        </div>
                      </Show>
                      <Show when={writers().length > 0}>
                        <div style={{ 'font-size': '13px' }}>
                          <span style={{ color: 'var(--jx-on-surface-variant)', 'font-weight': '700' }}>
                            Guion:{' '}
                          </span>
                          <span>{writers().map((p) => p.Name).join(', ')}</span>
                        </div>
                      </Show>
                    </div>
                  </Show>

                  {/* Smart Source Selector */}
                  <Show when={sources().length > 1}>
                    <div style={{ 'margin-top': '16px' }}>
                      <div
                        style={{
                          'font-size': '12px',
                          'font-weight': '800',
                          color: 'var(--jx-primary)',
                          'margin-bottom': '8px',
                        }}
                      >
                        SELECTOR DE FUENTE ({manualSourceIndex() === null ? 'Automático SmartSource' : 'Manual'})
                      </div>
                      <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
                        <button
                          ref={autoSourceBtn.setRef}
                          type="button"
                          class={`jx-platform-chip ${
                            manualSourceIndex() === null ? 'jx-platform-chip--active' : ''
                          } ${autoSourceBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                          onMouseEnter={autoSourceBtn.onMouseEnter}
                          onClick={autoSourceBtn.onClick}
                        >
                          <span class="jx-icon-inline">
                            <IconGauge size={14} />
                            Automático ({selectedSource()?.name ?? 'Óptima'})
                          </span>
                        </button>
                        <For each={sources()}>
                          {(src, idx) => {
                            const srcBtn = useSpatialFocusable({
                              id: `detail-source-${src.id}-${idx()}`,
                              group: 'detail-sources',
                              onSelect: () => setManualSourceIndex(idx()),
                            });
                            return (
                              <button
                                ref={srcBtn.setRef}
                                type="button"
                                class={`jx-platform-chip ${
                                  manualSourceIndex() === idx()
                                    ? 'jx-platform-chip--active'
                                    : ''
                                } ${srcBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                                onMouseEnter={srcBtn.onMouseEnter}
                                onClick={srcBtn.onClick}
                              >
                                {src.name}
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </div>
                  </Show>
                </div>
              </div>

              {/* Cast Visual Row */}
              <ActorsRow
                actors={cast()}
                client={props.jellyfin}
                onActorClick={(person) => void handleActorClick(person)}
              />

              {/* BoxSet Collection Children Grid */}
              <Show when={current().Type === 'BoxSet'}>
                <section class="jx-row-section">
                  <h2 class="jx-row-title">Colección ({boxSetItems().length})</h2>
                  <Show
                    when={boxSetItems().length > 0}
                    fallback={
                      <div style={{ color: 'var(--jx-on-surface-variant)', padding: '16px 0' }}>
                        Esta colección no contiene títulos disponibles.
                      </div>
                    }
                  >
                    <VirtualGrid
                      items={boxSetItems()}
                      budget={budget()}
                      viewportHeight={460}
                      renderItem={(child, idx, onFocused) => (
                        <ItemCard
                          id={`detail-boxset-${child.Id}-${idx}`}
                          group="detail-boxset"
                          item={child}
                          client={props.jellyfin}
                          budget={budget()}
                          onFocus={onFocused}
                          onSelect={(selected) =>
                            store.navigate({
                              name: 'detail',
                              itemId: selected.Id,
                              itemKind: selected.Type,
                            })
                          }
                        />
                      )}
                    />
                  </Show>
                </section>
              </Show>

              {/* Seasons & Episodes */}
              <Show when={seasons().length > 0}>
                <div style={{ 'margin-bottom': '16px' }}>
                  <h2 class="jx-row-title">Temporadas</h2>
                  <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
                    <For each={seasons()}>
                      {(season) => {
                        const sBtn = useSpatialFocusable({
                          id: `detail-season-${season.Id}`,
                          group: 'detail-seasons',
                          onSelect: () =>
                            void loadEpisodesForSeason(current().Id, season.Id),
                        });
                        return (
                          <button
                            ref={sBtn.setRef}
                            type="button"
                            class={`jx-platform-chip ${
                              selectedSeasonId() === season.Id
                                ? 'jx-platform-chip--active'
                                : ''
                            } ${sBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                            onMouseEnter={sBtn.onMouseEnter}
                            onClick={sBtn.onClick}
                          >
                            {season.Name}
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>

              <Show when={episodes().length > 0}>
                <div style={{ 'margin-bottom': '26px' }}>
                  <h2 class="jx-row-title">Episodios ({episodes().length})</h2>
                  <VirtualRow
                    items={episodes()}
                    budget={budget()}
                    itemWidth={280}
                    height={262}
                    renderItem={(ep, idx, onFocused) => (
                      <ItemCard
                        id={`detail-ep-${ep.Id}-${idx}`}
                        group="detail-episodes"
                        item={ep}
                        client={props.jellyfin}
                        budget={budget()}
                        landscape
                        onFocus={onFocused}
                        onSelect={(selected) => playTargetItem(selected, idx)}
                      />
                    )}
                  />
                </div>
              </Show>

              <Show when={similar().length > 0}>
                <section class="jx-row-section">
                  <h2 class="jx-row-title">Títulos similares</h2>
                  <VirtualRow
                    items={similar()}
                    budget={budget()}
                    renderItem={(sim, idx, onFocused) => (
                      <ItemCard
                        id={`detail-sim-${sim.Id}-${idx}`}
                        group="detail-similar"
                        item={sim}
                        client={props.jellyfin}
                        budget={budget()}
                        onFocus={onFocused}
                        onSelect={(selected) =>
                          store.navigate({
                            name: 'detail',
                            itemId: selected.Id,
                            itemKind: selected.Type,
                          })
                        }
                      />
                    )}
                  />
                </section>
              </Show>
            </div>
          );
        }}
      </Show>

      {/* Actor Filmography Modal */}
      <Show when={selectedPerson()}>
        {(person) => {
          const modalPhotoUrl = () => {
            const detailTag = personDetail()?.ImageTags?.Primary;
            const tag =
              typeof detailTag === 'string' && detailTag.trim().length > 0
                ? detailTag
                : person().PrimaryImageTag;
            return getPersonPhotoUrl(props.jellyfin, {
              Id: person().Id,
              PrimaryImageTag: tag,
            });
          };
          const modalName = () => personDetail()?.Name ?? person().Name ?? 'Actor';
          const modalBio = () => (personDetail()?.Overview ?? '').trim();

          return (
            <div
              class="jx-modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={modalName()}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  closePersonModal();
                }
              }}
            >
              <div class="jx-modal jx-person-modal">
                <div class="jx-person-modal-header">
                  <div class="jx-person-modal-photo-wrap">
                    <Show
                      when={!personPhotoFailed() ? modalPhotoUrl() : null}
                      fallback={
                        <div class="jx-actor-fallback jx-person-modal-fallback" aria-hidden="true">
                          {getPersonInitials(modalName())}
                        </div>
                      }
                    >
                      {(url) => (
                        <img
                          class="jx-actor-photo"
                          src={url()}
                          alt={modalName()}
                          onError={() => setPersonPhotoFailed(true)}
                        />
                      )}
                    </Show>
                  </div>

                  <div class="jx-person-modal-meta">
                    <div class="jx-person-modal-title-row">
                      <h2 class="jx-person-modal-name">{modalName()}</h2>
                      <button
                        ref={personModalCloseBtn.setRef}
                        type="button"
                        class={`jx-btn ${
                          personModalCloseBtn.isFocused() ? 'jx-btn--focused' : ''
                        }`}
                        style={{ padding: '8px 16px', 'font-size': '14px', 'flex-shrink': 0 }}
                        onMouseEnter={personModalCloseBtn.onMouseEnter}
                        onClick={personModalCloseBtn.onClick}
                      >
                        <span class="jx-icon-inline">
                          <IconX size={16} />
                          Cerrar
                        </span>
                      </button>
                    </div>
                    <Show when={person().Role}>
                      <div class="jx-person-modal-role">{person().Role}</div>
                    </Show>
                    <Show when={modalBio()}>
                      <p class="jx-person-modal-bio">{modalBio()}</p>
                    </Show>
                  </div>
                </div>

                <div class="jx-person-modal-body">
                  <h3 class="jx-person-modal-section-title">
                    Filmografía ({personItems().length})
                  </h3>

                  <Show when={personLoading()}>
                    <div style={{ display: 'flex', 'justify-content': 'center', padding: '40px 0' }}>
                      <JellyxLoadingLogo size={36} label="Cargando filmografía..." />
                    </div>
                  </Show>

                  <Show when={!personLoading() && personError()}>
                    {(msg) => (
                      <div style={{ color: 'var(--jx-error)', padding: '16px 0' }}>
                        {msg()}
                      </div>
                    )}
                  </Show>

                  <Show when={!personLoading() && !personError() && personItems().length === 0}>
                    <div style={{ color: 'var(--jx-on-surface-variant)', padding: '16px 0' }}>
                      No se encontraron películas ni series en la biblioteca.
                    </div>
                  </Show>

                  <Show when={!personLoading() && personItems().length > 0}>
                    <div class="jx-person-modal-grid">
                      <For each={personItems()}>
                        {(film, idx) => (
                          <div class="jx-person-modal-grid-item">
                            <ItemCard
                              id={`person-modal-item-${film.Id}-${idx()}`}
                              group="person-modal-items"
                              item={film}
                              client={props.jellyfin}
                              budget={budget()}
                              onSelect={(selected) => {
                                closePersonModal();
                                store.navigate({
                                  name: 'detail',
                                  itemId: selected.Id,
                                  itemKind: selected.Type,
                                });
                              }}
                            />
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </div>
            </div>
          );
        }}
      </Show>
    </div>
  );
};
