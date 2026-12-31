/**
 * Clean Jellyfin wire DTOs, domain models, and injectable transport abstractions
 * for @jellyx/jellyfin (ES2017 strict, Chromium 68+ compatible).
 */

export type PlatformId = "tizen" | "webos" | "vidaa" | "browser";

export type RamTier = "LOW" | "MEDIUM" | "HIGH";

/**
 * Injectable fetch-compatible transport function for unit testing and custom shells.
 */
export type HttpFetchFn = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

/**
 * Minimal WebSocket-compatible interface for Chromium 68+ and mock testing.
 */
export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string; wasClean?: boolean }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/**
 * Injectable WebSocket factory for SessionEventManager.
 */
export type WebSocketFactory = (url: string) => WebSocketLike;

/**
 * Asynchronous or synchronous key-value storage abstraction.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null> | string | null;
  set(key: string, value: string): Promise<void> | void;
  remove(key: string): Promise<void> | void;
}

export interface JellyfinSystemInfo {
  Id: string;
  ServerName: string;
  Version?: string;
  ProductName?: string;
  OperatingSystem?: string;
  LocalAddress?: string;
  StartupWizardCompleted?: boolean;
}

export interface JellyfinUserConfiguration {
  AudioLanguagePreference?: string;
  PlayDefaultAudioTrack?: boolean;
  SubtitleLanguagePreference?: string;
  SubtitleMode?: string;
  DisplayMissingEpisodes?: boolean;
  RememberAudioSelections?: boolean;
  RememberSubtitleSelections?: boolean;
}

export interface JellyfinUserDto {
  Id: string;
  Name: string;
  ServerId?: string;
  HasPassword?: boolean;
  HasConfiguredPassword?: boolean;
  PrimaryImageTag?: string;
  Configuration?: JellyfinUserConfiguration;
}

export interface JellyfinSessionInfo {
  Id: string;
  UserId?: string;
  UserName?: string;
  Client?: string;
  DeviceId?: string;
  DeviceName?: string;
  ApplicationVersion?: string;
  IsActive?: boolean;
}

export interface AuthResult {
  User: JellyfinUserDto;
  SessionInfo?: JellyfinSessionInfo;
  AccessToken: string;
  ServerId: string;
}

export interface QuickConnectResult {
  Authenticated: boolean;
  Secret: string;
  Code: string;
  DateAdded?: string;
  AppName?: string;
  AppVersion?: string;
  DeviceName?: string;
  DeviceId?: string;
}

export interface MediaStreamDto {
  Codec?: string;
  CodecTag?: string;
  Language?: string;
  Title?: string;
  DisplayTitle?: string;
  Type: "Video" | "Audio" | "Subtitle" | "EmbeddedImage" | "Data" | string;
  Index: number;
  IsDefault?: boolean;
  IsForced?: boolean;
  IsExternal?: boolean;
  IsTextSubtitleStream?: boolean;
  SupportsExternalStream?: boolean;
  DeliveryMethod?: "Encode" | "Embed" | "External" | "Hls" | "Drop" | string;
  DeliveryUrl?: string;
  Path?: string;
  BitRate?: number;
  BitDepth?: number;
  Channels?: number;
  ChannelLayout?: string;
  SampleRate?: number;
  Width?: number;
  Height?: number;
  AverageFrameRate?: number;
  RealFrameRate?: number;
  VideoRange?: string;
  VideoRangeType?: string;
  VideoDoViTitle?: string;
  Profile?: string;
  Level?: number;
  PixelFormat?: string;
  ColorSpace?: string;
  ColorTransfer?: string;
  ColorPrimaries?: string;
  AspectRatio?: string;
}

export interface MediaSourceDto {
  Id: string;
  Name?: string;
  Path?: string;
  Protocol?: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  SupportsDirectPlay?: boolean;
  SupportsDirectStream?: boolean;
  SupportsTranscoding?: boolean;
  DirectStreamUrl?: string;
  TranscodingUrl?: string;
  TranscodingSubProtocol?: string;
  TranscodingContainer?: string;
  LiveStreamId?: string;
  MediaStreams?: MediaStreamDto[];
  DefaultAudioStreamIndex?: number;
  DefaultSubtitleStreamIndex?: number;
  ETag?: string;
  RequiresOpening?: boolean;
  RequiresClosing?: boolean;
  IsInfiniteStream?: boolean;
  VideoType?: string;
}

export interface ChapterInfoDto {
  StartPositionTicks: number;
  Name?: string;
  ImageTag?: string;
}

export interface UserItemDataDto {
  PlaybackPositionTicks?: number;
  PlayCount?: number;
  IsFavorite?: boolean;
  Played?: boolean;
  PlayedPercentage?: number;
  UnplayedItemCount?: number;
  Key?: string;
}

export interface NameGuidPairDto {
  Id: string;
  Name?: string;
}

export interface PersonInfoDto {
  Id: string;
  Name?: string;
  Role?: string;
  Type?: string;
  PrimaryImageTag?: string;
}

export interface LiveTvProgramDto {
  Id: string;
  Name: string;
  Overview?: string;
  ChannelId?: string;
  ChannelName?: string;
  StartDate?: string;
  EndDate?: string;
  EpisodeTitle?: string;
  SeriesName?: string;
  IsLive?: boolean;
  IsNews?: boolean;
  IsSports?: boolean;
  IsKids?: boolean;
  IsMovie?: boolean;
  IsSeries?: boolean;
  HasAired?: boolean;
  Genres?: string[];
  OfficialRating?: string;
  ImageTags?: Record<string, string>;
}

export interface BaseItemDto {
  Id: string;
  Name: string;
  OriginalTitle?: string;
  SortName?: string;
  Type: string;
  CollectionType?: string;
  Overview?: string;
  Taglines?: string[];
  Genres?: string[];
  Tags?: string[];
  Studios?: NameGuidPairDto[];
  People?: PersonInfoDto[];
  PremiereDate?: string;
  ProductionYear?: number;
  DateCreated?: string;
  RunTimeTicks?: number;
  OfficialRating?: string;
  CommunityRating?: number;
  CriticRating?: number;
  ProviderIds?: Record<string, string>;
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  ParentBackdropImageTags?: string[];
  ParentBackdropItemId?: string;
  SeriesPrimaryImageTag?: string;
  ParentThumbItemId?: string;
  ParentThumbImageTag?: string;
  SeriesId?: string;
  SeriesName?: string;
  SeasonId?: string;
  SeasonName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ChildCount?: number;
  RecursiveItemCount?: number;
  MediaSources?: MediaSourceDto[];
  MediaStreams?: MediaStreamDto[];
  Chapters?: ChapterInfoDto[];
  UserData?: UserItemDataDto;
  ChannelNumber?: string;
  CurrentProgram?: LiveTvProgramDto;
  HasSubtitles?: boolean;
  LocationType?: string;
  Path?: string;
}

export interface LiveTvChannelDto extends BaseItemDto {
  ChannelNumber?: string;
  ChannelType?: string;
  CurrentProgram?: LiveTvProgramDto;
  NextProgram?: LiveTvProgramDto;
}

export interface ItemsQueryResult<T> {
  Items: T[];
  TotalRecordCount?: number;
  StartIndex?: number;
}

export interface QueryFiltersDto {
  Genres?: string[];
  Tags?: string[];
  OfficialRatings?: string[];
  Years?: number[];
}

export interface DirectPlayProfileDto {
  Container: string;
  AudioCodec?: string;
  VideoCodec?: string;
  Type: "Video" | "Audio" | "Photo";
}

export interface ProfileConditionDto {
  Condition: "Equals" | "NotEquals" | "LessThanEqual" | "GreaterThanEqual" | "EqualsAny";
  Property: string;
  Value: string;
  IsRequired: boolean;
}

export interface ContainerProfileDto {
  Type: "Video" | "Audio" | "Photo";
  Container: string;
  Conditions: ProfileConditionDto[];
}

export interface CodecProfileDto {
  Type: "Video" | "VideoAudio" | "Audio";
  Codec?: string;
  Container?: string;
  Conditions: ProfileConditionDto[];
  ApplyConditions?: ProfileConditionDto[];
}

export interface TranscodingProfileDto {
  Container: string;
  Type: "Video" | "Audio" | "Photo";
  VideoCodec?: string;
  AudioCodec?: string;
  Protocol: "hls" | "http";
  EstimateContentLength?: boolean;
  EnableMpegtsM2TsMode?: boolean;
  TranscodeSeekInfo?: "Auto" | "Bytes";
  CopyTimestamps?: boolean;
  Context?: "Streaming" | "Static";
  EnableSubtitlesInManifest?: boolean;
  MinSegments?: number;
  SegmentLength?: number;
  BreakOnNonKeyFrames?: boolean;
  AllowVideoStreamCopy?: boolean;
  AllowAudioStreamCopy?: boolean;
  Conditions?: ProfileConditionDto[];
}

export interface SubtitleProfileDto {
  Format: string;
  Method: "Encode" | "Embed" | "External" | "Hls" | "Drop";
  DidlMode?: string;
  Language?: string;
  Container?: string;
}

export interface DeviceProfileDto {
  Name: string;
  Id?: string;
  MaxStreamingBitrate?: number;
  MaxStaticBitrate?: number;
  MusicStreamingTranscodingBitrate?: number;
  DirectPlayProfiles: DirectPlayProfileDto[];
  TranscodingProfiles: TranscodingProfileDto[];
  ContainerProfiles: ContainerProfileDto[];
  CodecProfiles: CodecProfileDto[];
  SubtitleProfiles: SubtitleProfileDto[];
}

export interface PlaybackInfoRequest {
  UserId?: string;
  MaxStreamingBitrate?: number;
  StartTimeTicks?: number;
  AudioStreamIndex?: number;
  SubtitleStreamIndex?: number;
  MediaSourceId?: string;
  LiveStreamId?: string;
  EnableDirectPlay?: boolean;
  EnableDirectStream?: boolean;
  EnableTranscoding?: boolean;
  AllowVideoStreamCopy?: boolean;
  AllowAudioStreamCopy?: boolean;
  AutoOpenLiveStream?: boolean;
  DeviceProfile?: DeviceProfileDto;
}

export interface PlaybackInfoResponse {
  MediaSources: MediaSourceDto[];
  PlaySessionId?: string;
  ErrorCode?: string;
}

export interface PlaybackStartInfoDto {
  ItemId: string;
  MediaSourceId?: string;
  PlaySessionId?: string;
  LiveStreamId?: string;
  CanSeek?: boolean;
  IsPaused?: boolean;
  IsMuted?: boolean;
  PositionTicks?: number;
  AudioStreamIndex?: number;
  SubtitleStreamIndex?: number;
  VolumeLevel?: number;
  PlayMethod?: "DirectPlay" | "DirectStream" | "Transcode";
  RepeatMode?: "RepeatNone" | "RepeatAll" | "RepeatOne";
  PlaybackOrder?: "Default" | "Shuffle";
}

export interface PlaybackProgressInfoDto extends PlaybackStartInfoDto {
  PositionTicks: number;
}

export interface PlaybackStopInfoDto {
  ItemId: string;
  MediaSourceId?: string;
  PlaySessionId?: string;
  LiveStreamId?: string;
  PositionTicks?: number;
  Failed?: boolean;
}

export interface DeviceCapabilities {
  supportsDolbyVision?: boolean;
  supportsHdr10?: boolean;
  supportsHdr10Plus?: boolean;
  supports4kHevcHw?: boolean;
  supportsAv1?: boolean;
  supportsDts?: boolean;
  supportsTrueHd?: boolean;
  supportsAc3?: boolean;
  supportsEac3?: boolean;
  maxStreamingBitrate?: number;
  totalRamMb?: number;
  isLowRamDevice?: boolean;
}

export type SegmentType = "INTRO" | "OUTRO" | "RECAP" | "PREVIEW" | "COMMERCIAL" | "UNKNOWN";

export interface MediaSegmentDto {
  Id?: string;
  ItemId?: string;
  Type?: string;
  StartTicks?: number;
  EndTicks?: number;
}

export interface MediaSegment {
  type: SegmentType;
  startMs: number;
  endMs: number;
  source: "official" | "introSkipper";
}

export type RottenTomatoesStatus = "FRESH" | "ROTTEN";

export interface RatingSummary {
  imdbRating: number | null;
  tmdbPercentage: number | null;
  rtCriticPercentage: number | null;
  rtCriticStatus: RottenTomatoesStatus | null;
  rtAudiencePercentage: number | null;
}

export type SessionAlert =
  | {
      kind: "DisplayMessage";
      header: string;
      text: string;
      timeoutMs: number | null;
      isConcurrentStreamBlock: boolean;
    }
  | {
      kind: "ForceStopPlayback";
    }
  | {
      kind: "SessionRevoked";
      reason: string;
    };

export type SyncPlayCommandType =
  | "Pause"
  | "Unpause"
  | "Stop"
  | "Seek"
  | "Buffering"
  | "Ready";

export interface SyncPlayCommand {
  command: SyncPlayCommandType;
  positionTicks?: number;
  when?: string;
  playlistItemId?: string;
}

export interface SyncPlayGroupInfo {
  GroupId: string;
  GroupName: string;
  State?: string;
  Participants: string[];
  LastUpdatedAt?: string;
}

export type SyncPlayEvent =
  | {
      kind: "Command";
      command: string;
      positionTicks: number | null;
      when?: string;
    }
  | {
      kind: "GroupUpdated";
      groupId: string;
      updateType?: string;
    };

export interface ServerUserRecord {
  id: string;
  name: string;
  accessToken: string;
}

export interface ServerRecord {
  serverId: string;
  name: string;
  addresses: string[];
  activeAddress: string;
  isOfflinePlaceholder: boolean;
  user?: ServerUserRecord;
}
