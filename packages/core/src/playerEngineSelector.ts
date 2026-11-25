import type { JellyxMediaStream, RamProfileTier, TvPlatformId } from './types';

export type WebPlayerEngine = 'AVPLAY_TIZEN' | 'MSE_LIVE_TV' | 'NATIVE_VIDEO';

export type SubtitleRenderMode = 'JASSUB' | 'VTT_LITE' | 'NATIVE_TEXT';

export type PlayerEngineDecision =
  | 'EXOPLAYER'
  | 'MPV_USER_PREFERENCE'
  | 'MPV_LIVE_TV'
  | 'MPV_ASS_SUBTITLES';

export interface SelectWebPlayerEngineInput {
  platform: TvPlatformId;
  isLiveTv: boolean;
  preferredBackend?: string | null;
}

export interface SelectSubtitleRenderModeInput {
  streams: readonly JellyxMediaStream[];
  ramTier: RamProfileTier;
  forceVttLite?: boolean;
}

export interface SelectLegacyEngineInput {
  configuredBackend: string;
  smartMpvForLiveTv: boolean;
  smartMpvForAssSubtitles: boolean;
  isLiveTv: boolean;
  hasAssSubtitles: boolean;
}

const ASS_CODECS: ReadonlySet<string> = new Set(['ass', 'ssa']);

/**
 * Detects whether any subtitle stream uses ASS/SSA either by codec or path extension.
 */
export function hasAssOrSsaSubtitles(streams: readonly JellyxMediaStream[]): boolean {
  return streams.some((stream) => {
    if (stream.type !== 'SUBTITLE') return false;
    const codec = stream.codec.trim().toLowerCase();
    if (ASS_CODECS.has(codec)) return true;

    const rawPath = stream.path ?? '';
    const qIdx = rawPath.indexOf('?');
    const cleanPath = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath).toLowerCase();
    return cleanPath.endsWith('.ass') || cleanPath.endsWith('.ssa');
  });
}

/**
 * Selects the Smart TV Web player backend (`AVPLAY_TIZEN`, `MSE_LIVE_TV`, or `NATIVE_VIDEO`).
 */
export function selectWebPlayerEngine(
  input: SelectWebPlayerEngineInput,
): WebPlayerEngine {
  const pref = (input.preferredBackend ?? '').trim().toUpperCase();
  if (pref === 'AVPLAY_TIZEN' || pref === 'AVPLAY') {
    return 'AVPLAY_TIZEN';
  }
  if (pref === 'MSE_LIVE_TV' || pref === 'MSE') {
    return 'MSE_LIVE_TV';
  }
  if (pref === 'NATIVE_VIDEO' || pref === 'NATIVE') {
    return 'NATIVE_VIDEO';
  }

  if (input.platform === 'tizen') {
    return 'AVPLAY_TIZEN';
  }
  if (input.isLiveTv) {
    return 'MSE_LIVE_TV';
  }
  return 'NATIVE_VIDEO';
}

/**
 * Selects subtitle rendering pipeline based on ASS/SSA presence and RAM profile tier.
 */
export function selectSubtitleRenderMode(
  input: SelectSubtitleRenderModeInput,
): SubtitleRenderMode {
  if (!hasAssOrSsaSubtitles(input.streams)) {
    return 'NATIVE_TEXT';
  }
  if (input.forceVttLite || input.ramTier === 'LOW') {
    return 'VTT_LITE';
  }
  return 'JASSUB';
}

/**
 * 1:1 port of Android `PlayerEngineSelector.selectEngine` for fixture parity verification.
 */
export function selectEngine(input: SelectLegacyEngineInput): PlayerEngineDecision {
  if (input.configuredBackend.trim().toLowerCase() === 'mpv') {
    return 'MPV_USER_PREFERENCE';
  }
  if (input.isLiveTv && input.smartMpvForLiveTv) {
    return 'MPV_LIVE_TV';
  }
  if (input.hasAssSubtitles && input.smartMpvForAssSubtitles) {
    return 'MPV_ASS_SUBTITLES';
  }
  return 'EXOPLAYER';
}

export function getPlayerEngineDirectLabel(decision: PlayerEngineDecision): string | null {
  switch (decision) {
    case 'MPV_LIVE_TV':
      return 'Live TV';
    case 'MPV_ASS_SUBTITLES':
      return 'ASS/SSA';
    default:
      return null;
  }
}
