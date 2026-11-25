export type JellyxSourceType = 'REMOTE' | 'LOCAL';

export type MediaStreamType = 'VIDEO' | 'AUDIO' | 'SUBTITLE';

export type VideoRangeType =
  | 'SDR'
  | 'HDR10'
  | 'HDR10_PLUS'
  | 'DOVI'
  | 'DOVI_WITH_HDR10'
  | 'DOVI_WITH_HDR10_PLUS'
  | 'HLG';

export interface JellyxMediaStream {
  title?: string;
  displayTitle?: string | null;
  language?: string;
  type: MediaStreamType;
  codec: string;
  isExternal?: boolean;
  path?: string | null;
  channelLayout?: string | null;
  videoRangeType?: VideoRangeType | null;
  height?: number | null;
  width?: number | null;
  videoDoViTitle?: string | null;
  bitRate?: number | null;
  profile?: string | null;
  channels?: number | null;
  index?: number;
}

export interface JellyxSource {
  id: string;
  name: string;
  type: JellyxSourceType;
  path: string;
  size: number;
  mediaStreams: JellyxMediaStream[];
  downloadId?: number | null;
  bitrate?: number | null;
  liveStreamId?: string | null;
  container?: string | null;
}

export interface DeviceCapabilities {
  supportsDolbyVision: boolean;
  supportsHdr10Plus: boolean;
  supportsHdr10: boolean;
  supports4kHevcHw: boolean;
  isLowRamDevice: boolean;
  totalRamMb: number;
  supportsTrueHd?: boolean;
  supportsDts?: boolean;
  supportsAtmos?: boolean;
  requiresMp4ForDolbyVision?: boolean;
}

export type RamProfileTier = 'LOW' | 'MEDIUM' | 'HIGH';

export interface PerformanceBudget {
  tier: RamProfileTier;
  posterWidth: number;
  posterQuality: number;
  mseMaxBufferMb: number;
  mseMaxBufferSec: number;
  jassubCanvasHeight: number;
  jassubMemLimitMb: number;
  jassubGlyphLimit: number;
  jassubDefaultEnabled: boolean;
}

export type JellyxSegmentType = 'INTRO' | 'OUTRO';

export interface JellyxSegment {
  type: JellyxSegmentType;
  startMs: number;
  endMs: number;
}

export interface JellyxChapter {
  startPositionMs: number;
  name?: string | null;
}

export interface JellyxProgram {
  id: string;
  name: string;
  overview?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  channelId?: string | null;
}

export interface JellyxImages {
  primary?: string | null;
  backdrop?: string | null;
  logo?: string | null;
  showPrimary?: string | null;
  showBackdrop?: string | null;
  showLogo?: string | null;
}

export type RottenTomatoesStatus = 'FRESH' | 'ROTTEN';

export interface JellyxRatings {
  imdbRating?: number | null;
  tmdbPercentage?: number | null;
  rtCriticPercentage?: number | null;
  rtCriticStatus?: RottenTomatoesStatus | null;
  rtAudiencePercentage?: number | null;
}

export interface JellyxChannel {
  id: string;
  name: string;
  displayName: string;
  originalTitle?: string | null;
  overview: string;
  channelNumber?: string | null;
  currentProgram?: JellyxProgram | null;
  nextProgram?: JellyxProgram | null;
  group: string;
  played: boolean;
  favorite: boolean;
  canPlay: boolean;
  canDownload: boolean;
  sources: JellyxSource[];
  runtimeTicks: number;
  playbackPositionTicks: number;
  unplayedItemCount?: number | null;
  images: JellyxImages;
  chapters: JellyxChapter[];
}

export interface AppUpdateInfo {
  versionName: string;
  versionCode: number;
  bundleUrl?: string | null;
  packageUrl?: string | null;
  apkUrl?: string | null;
  downloadUrl: string;
  sha256?: string | null;
  releaseNotes: string;
  mandatory: boolean;
}

export interface AppUpdateManifest {
  tv?: AppUpdateInfo | null;
  mobile?: AppUpdateInfo | null;
  tizen?: AppUpdateInfo | null;
  webos?: AppUpdateInfo | null;
  vidaa?: AppUpdateInfo | null;
}

export interface ReleaseAsset {
  name: string;
  downloadUrl: string;
}

export type SessionAlertEvent =
  | {
      kind: 'DisplayMessage';
      header: string;
      text: string;
      timeoutMs: number | null;
      isConcurrentStreamBlock: boolean;
    }
  | {
      kind: 'ForceStopPlayback';
    }
  | {
      kind: 'SessionRevoked';
      reason: string;
    };

export type SyncPlaySendCommandType = 'Unpause' | 'Pause' | 'Stop' | 'Seek' | string;

export type SyncPlayEvent =
  | {
      kind: 'Command';
      command: SyncPlaySendCommandType;
      positionTicks: number | null;
    }
  | {
      kind: 'GroupUpdated';
      groupId: string;
    };

export type TvPlatformId = 'tizen' | 'webos' | 'vidaa' | 'titan' | 'browser';
