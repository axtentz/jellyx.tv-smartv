export const JELLYFIN_PACKAGE_VERSION = "0.1.7" as const;

export type {
  AuthResult,
  BaseItemDto,
  ChapterInfoDto,
  CodecProfileDto,
  ContainerProfileDto,
  DeviceCapabilities,
  DeviceProfileDto,
  DirectPlayProfileDto,
  HttpFetchFn,
  ItemsQueryResult,
  JellyfinSessionInfo,
  JellyfinSystemInfo,
  JellyfinUserConfiguration,
  JellyfinUserDto,
  KeyValueStore,
  LiveTvChannelDto,
  LiveTvProgramDto,
  MediaSegment,
  MediaSegmentDto,
  MediaSourceDto,
  MediaStreamDto,
  NameGuidPairDto,
  PersonInfoDto,
  PlatformId,
  PlaybackInfoRequest,
  PlaybackInfoResponse,
  PlaybackProgressInfoDto,
  PlaybackStartInfoDto,
  PlaybackStopInfoDto,
  ProfileConditionDto,
  QuickConnectResult,
  RamTier,
  RatingSummary,
  RottenTomatoesStatus,
  SegmentType,
  ServerRecord,
  ServerUserRecord,
  SessionAlert,
  SubtitleProfileDto,
  SyncPlayCommand,
  SyncPlayCommandType,
  SyncPlayEvent,
  SyncPlayGroupInfo,
  TranscodingProfileDto,
  UserItemDataDto,
  WebSocketFactory,
  WebSocketLike,
} from "./types";

export {
  buildBrowserDeviceProfile,
  buildPlatformDeviceProfile,
  buildTizenDeviceProfile,
  buildVidaaDeviceProfile,
  buildWebOsDeviceProfile,
} from "./deviceProfiles";

export {
  JellyfinClient,
  JellyfinHttpError,
} from "./jellyfinClient";
export type {
  DirectStreamUrlOptions,
  GetLiveTvProgramsOptions,
  GetPlaybackInfoOptions,
  ImageUrlOptions,
  ItemsFilterOptions,
  JellyfinClientConfig,
} from "./jellyfinClient";

export { SessionEventManager } from "./sessionEventManager";
export type {
  RawSocketMessage,
  SessionEventManagerConfig,
} from "./sessionEventManager";

export {
  MemoryKeyValueStore,
  SetupRepository,
  buildDeterministicOfflineServerId,
} from "./setupRepository";
export type { SetupConfig } from "./setupRepository";

export {
  RATINGS_CACHE_TTL_MS,
  RatingsRepository,
} from "./ratingsRepository";
export type {
  EnrichedRatingsRequest,
  RatingsRepositoryConfig,
} from "./ratingsRepository";

export {
  DEFAULT_CONSERVATIVE_BPS,
  DEFAULT_PROBE_TIMEOUT_MS,
  MAX_PROBE_BYTES,
  MIN_VALID_PROBE_BYTES,
  NetworkBandwidthEstimator,
} from "./networkBandwidthEstimator";
export type {
  BandwidthProbeOptions,
  NavigatorConnectionLike,
  NetworkBandwidthEstimatorConfig,
} from "./networkBandwidthEstimator";
