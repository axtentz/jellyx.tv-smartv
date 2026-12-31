import constants from "../../../spec/constants.json";
import { buildPlatformDeviceProfile } from "./deviceProfiles";
import type {
  AuthResult,
  BaseItemDto,
  DeviceCapabilities,
  DeviceProfileDto,
  HttpFetchFn,
  ItemsQueryResult,
  JellyfinSystemInfo,
  LiveTvChannelDto,
  LiveTvProgramDto,
  MediaSegment,
  MediaSegmentDto,
  PlatformId,
  PlaybackInfoRequest,
  PlaybackInfoResponse,
  PlaybackProgressInfoDto,
  PlaybackStartInfoDto,
  PlaybackStopInfoDto,
  QueryFiltersDto,
  QuickConnectResult,
  RamTier,
  SegmentType,
  SyncPlayCommand,
  SyncPlayGroupInfo,
} from "./types";

const DEFAULT_TIMEOUT_MS = 10_000;
const LIVE_TV_PROGRAM_CHUNK_SIZE = 40;
const STUDIOS_DEFAULT_PAGE_SIZE = 200;
const STUDIOS_MAX_PAGES = 25;
const TICKS_PER_MS = 10_000;

export class JellyfinHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;
  readonly body: string;

  constructor(status: number, statusText: string, url: string, body: string) {
    super(`Jellyfin HTTP ${status} ${statusText} (${url})`);
    this.name = "JellyfinHttpError";
    this.status = status;
    this.statusText = statusText;
    this.url = url;
    this.body = body;
  }
}

export interface JellyfinClientConfig {
  baseUrl?: string;
  accessToken?: string;
  userId?: string;
  clientName?: string;
  deviceName: string;
  deviceId: string;
  version?: string;
  platformId?: PlatformId;
  capabilities?: DeviceCapabilities;
  ramTier?: RamTier;
  defaultTimeoutMs?: number;
  fetchFn?: HttpFetchFn;
  now?: () => Date;
}

export interface ItemsFilterOptions {
  userId?: string;
  parentId?: string;
  includeItemTypes?: string[];
  excludeItemTypes?: string[];
  recursive?: boolean;
  genres?: string[];
  studios?: string[];
  studioIds?: string[];
  tags?: string[];
  filters?: string[];
  sortBy?: string[];
  sortOrder?: string[];
  startIndex?: number;
  limit?: number;
  ids?: string[];
  fields?: string[];
  personIds?: string[];
  searchTerm?: string;
  maxPremiereDate?: string;
  minPremiereDate?: string;
}

export interface GetLiveTvProgramsOptions {
  userId?: string;
  channelIds?: string[];
  windowHours?: number;
  minEndDate?: Date;
  maxStartDate?: Date;
  limit?: number;
  fields?: string[];
}

export interface GetPlaybackInfoOptions {
  userId?: string;
  maxStreamingBitrate?: number;
  startTimeTicks?: number;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number;
  mediaSourceId?: string;
  liveStreamId?: string;
  enableDirectPlay?: boolean;
  enableDirectStream?: boolean;
  enableTranscoding?: boolean;
  allowVideoStreamCopy?: boolean;
  allowAudioStreamCopy?: boolean;
  autoOpenLiveStream?: boolean;
  deviceProfile?: DeviceProfileDto;
  platformId?: PlatformId;
  capabilities?: DeviceCapabilities;
}

export interface ImageUrlOptions {
  imageType?: "Primary" | "Backdrop" | "Thumb" | "Logo" | "Banner" | string;
  tag?: string;
  ramTier?: RamTier;
  maxWidth?: number;
  fillWidth?: number;
  fillHeight?: number;
  quality?: number;
  format?: "Webp" | "Jpg" | "Png" | string;
}

export interface DirectStreamUrlOptions {
  container?: string;
  playSessionId?: string;
  liveStreamId?: string;
  tag?: string;
}

interface IntroSkipperSegmentPayload {
  IntroStart?: number;
  IntroEnd?: number;
}

interface IntroSkipperResponsePayload {
  Introduction?: IntroSkipperSegmentPayload;
  Credits?: IntroSkipperSegmentPayload;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/["\r\n]/g, "").trim();
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function defaultFetch(): HttpFetchFn {
  if (typeof globalThis.fetch !== "function") {
    throw new Error("Global fetch is not available; provide fetchFn in JellyfinClientConfig.");
  }
  return (input: string, init?: RequestInit) => globalThis.fetch(input, init);
}

function buildQueryString(
  params: Record<string, string | number | boolean | string[] | undefined>
): string {
  const parts: string[] = [];
  const keys = Object.keys(params);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!key) continue;
    const val = params[key];
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      if (val.length === 0) continue;
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(val.join(","))}`);
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
    }
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

function mapSegmentType(raw?: string): SegmentType {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "INTRO") return "INTRO";
  if (upper === "OUTRO") return "OUTRO";
  if (upper === "RECAP") return "RECAP";
  if (upper === "PREVIEW") return "PREVIEW";
  if (upper === "COMMERCIAL") return "COMMERCIAL";
  return "UNKNOWN";
}

function parseChannelNumber(raw?: string): number {
  if (!raw) return Number.MAX_VALUE;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.MAX_VALUE;
}

export class JellyfinClient {
  private baseUrl: string;
  private accessToken: string | undefined;
  private userId: string | undefined;
  private readonly clientName: string;
  private readonly deviceName: string;
  private readonly deviceId: string;
  private readonly version: string;
  private platformId: PlatformId;
  private capabilities: DeviceCapabilities;
  private ramTier: RamTier;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: HttpFetchFn;
  private readonly now: () => Date;
  private unauthorizedHandler?: (error: JellyfinHttpError) => void;

  constructor(config: JellyfinClientConfig) {
    this.baseUrl = config.baseUrl ? normalizeBaseUrl(config.baseUrl) : "";
    this.accessToken = config.accessToken;
    this.userId = config.userId;
    this.clientName = config.clientName ?? "Jellyx SmartTV";
    this.deviceName = config.deviceName;
    this.deviceId = config.deviceId;
    this.version = config.version ?? constants.version;
    this.platformId = config.platformId ?? "browser";
    this.capabilities = config.capabilities ?? {};
    this.ramTier = config.ramTier ?? "MEDIUM";
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? defaultFetch();
    this.now = config.now ?? (() => new Date());
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBaseUrl(baseUrl: string): void {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  getAccessToken(): string | undefined {
    return this.accessToken;
  }

  getUserId(): string | undefined {
    return this.userId;
  }

  setAuth(accessToken: string | undefined, userId?: string): void {
    this.accessToken = accessToken;
    if (userId !== undefined) {
      this.userId = userId;
    } else if (accessToken === undefined) {
      this.userId = undefined;
    }
  }

  setUnauthorizedHandler(handler?: (error: JellyfinHttpError) => void): void {
    this.unauthorizedHandler = handler;
  }

  setPlatformProfile(
    platformId: PlatformId,
    capabilities?: DeviceCapabilities,
    ramTier?: RamTier
  ): void {
    this.platformId = platformId;
    if (capabilities !== undefined) {
      this.capabilities = capabilities;
    }
    if (ramTier !== undefined) {
      this.ramTier = ramTier;
    }
  }

  buildAuthorizationHeader(): string {
    const parts = [
      `Client="${sanitizeHeaderValue(this.clientName)}"`,
      `Device="${sanitizeHeaderValue(this.deviceName)}"`,
      `DeviceId="${sanitizeHeaderValue(this.deviceId)}"`,
      `Version="${sanitizeHeaderValue(this.version)}"`,
    ];
    if (this.accessToken) {
      parts.push(`Token="${sanitizeHeaderValue(this.accessToken)}"`);
    }
    return `MediaBrowser ${parts.join(", ")}`;
  }

  private requireBaseUrl(overrideBaseUrl?: string): string {
    const resolved = overrideBaseUrl ? normalizeBaseUrl(overrideBaseUrl) : this.baseUrl;
    if (!resolved) {
      throw new Error("Jellyfin baseUrl is not configured.");
    }
    return resolved;
  }

  private requireUserId(overrideUserId?: string): string {
    const resolved = overrideUserId ?? this.userId;
    if (!resolved) {
      throw new Error("Jellyfin userId is not configured.");
    }
    return resolved;
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      timeoutMs?: number;
      baseUrlOverride?: string;
      allowEmptyResponse?: boolean;
      skipUnauthorizedHandler?: boolean;
    } = {}
  ): Promise<T> {
    const base = this.requireBaseUrl(options.baseUrlOverride);
    const url = `${base}${path.startsWith("/") ? path : `/${path}`}`;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    if (controller && timeoutMs > 0) {
      timerId = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Emby-Authorization": this.buildAuthorizationHeader(),
    };
    if (this.accessToken) {
      headers["X-Emby-Token"] = this.accessToken;
    }

    const init: RequestInit = {
      method: options.method ?? "GET",
      headers,
      signal: controller ? controller.signal : undefined,
    };

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }

    try {
      const response = await this.fetchFn(url, init);
      if (!response.ok) {
        let errorBody = "";
        try {
          errorBody = await response.text();
        } catch {
          errorBody = "";
        }
        const httpError = new JellyfinHttpError(
          response.status,
          response.statusText,
          url,
          errorBody
        );
        if (response.status === 401 && !options.skipUnauthorizedHandler) {
          try {
            this.unauthorizedHandler?.(httpError);
          } catch {
            // Preserve the HTTP error if the handler throws.
          }
        }
        throw httpError;
      }

      if (options.allowEmptyResponse || response.status === 204) {
        const text = await response.text();
        if (!text) {
          return undefined as unknown as T;
        }
        return JSON.parse(text) as T;
      }

      return (await response.json()) as T;
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  }

  private async requestVoid(
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {}
  ): Promise<void> {
    await this.requestJson<void>(path, {
      method: options.method ?? "POST",
      body: options.body,
      timeoutMs: options.timeoutMs,
      allowEmptyResponse: true,
    });
  }

  // --- System & Authentication ---

  async getPublicSystemInfo(baseUrlOverride?: string): Promise<JellyfinSystemInfo> {
    return this.requestJson<JellyfinSystemInfo>("/System/Info/Public", {
      baseUrlOverride,
    });
  }

  async authenticateByName(username: string, password: string): Promise<AuthResult> {
    const result = await this.requestJson<AuthResult>("/Users/AuthenticateByName", {
      method: "POST",
      body: { Username: username, Pw: password },
      skipUnauthorizedHandler: true,
    });
    if (result.AccessToken) {
      this.accessToken = result.AccessToken;
    }
    if (result.User && result.User.Id) {
      this.userId = result.User.Id;
    }
    return result;
  }

  async isQuickConnectEnabled(): Promise<boolean> {
    return this.requestJson<boolean>("/QuickConnect/Enabled");
  }

  async initiateQuickConnect(): Promise<QuickConnectResult> {
    return this.requestJson<QuickConnectResult>("/QuickConnect/Initiate", {
      method: "POST",
    });
  }

  async getQuickConnectState(secret: string): Promise<QuickConnectResult> {
    const query = buildQueryString({ secret });
    return this.requestJson<QuickConnectResult>(`/QuickConnect/Connect${query}`);
  }

  async authenticateWithQuickConnect(secret: string): Promise<AuthResult> {
    const result = await this.requestJson<AuthResult>("/Users/AuthenticateWithQuickConnect", {
      method: "POST",
      body: { Secret: secret },
    });
    if (result.AccessToken) {
      this.accessToken = result.AccessToken;
    }
    if (result.User && result.User.Id) {
      this.userId = result.User.Id;
    }
    return result;
  }

  async postCapabilities(
    options: {
      playableMediaTypes?: string[];
      supportedCommands?: string[];
      supportsMediaControl?: boolean;
    } = {}
  ): Promise<void> {
    if (!this.accessToken) return;
    await this.requestVoid("/Sessions/Capabilities/Full", {
      method: "POST",
      body: {
        PlayableMediaTypes: options.playableMediaTypes ?? ["Video"],
        SupportedCommands: options.supportedCommands ?? [
          "VolumeUp",
          "VolumeDown",
          "ToggleMute",
          "SetAudioStreamIndex",
          "SetSubtitleStreamIndex",
          "Mute",
          "Unmute",
          "SetVolume",
          "DisplayMessage",
          "Play",
          "PlayState",
          "PlayNext",
          "PlayMediaSource",
        ],
        SupportsMediaControl: options.supportsMediaControl ?? true,
      },
    });
  }

  // --- Library & Discovery ---

  async getViews(userIdOverride?: string): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(userIdOverride);
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Users/${encodeURIComponent(userId)}/Views`
    );
    return result.Items ?? [];
  }

  async getResumeItems(
    options: { userId?: string; limit?: number; includeItemTypes?: string[]; fields?: string[] } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      Limit: options.limit ?? 12,
      IncludeItemTypes: options.includeItemTypes ?? ["Movie", "Episode"],
      Fields: options.fields ?? ["ProviderIds", "Overview"],
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Users/${encodeURIComponent(userId)}/Items/Resume${query}`
    );
    return result.Items ?? [];
  }

  async getNextUp(
    options: {
      userId?: string;
      seriesId?: string;
      limit?: number;
      enableResumable?: boolean;
      fields?: string[];
    } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      UserId: userId,
      SeriesId: options.seriesId,
      Limit: options.limit ?? 24,
      EnableResumable: options.enableResumable ?? false,
      Fields: options.fields ?? ["ProviderIds", "Overview"],
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(`/Shows/NextUp${query}`);
    return result.Items ?? [];
  }

  async getLatestMedia(
    parentId?: string,
    options: { userId?: string; limit?: number; fields?: string[] } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      ParentId: parentId,
      Limit: options.limit ?? constants.latestReleases.defaultLimit,
      Fields: options.fields ?? ["ProviderIds", "Overview"],
    });
    const result = await this.requestJson<BaseItemDto[]>(
      `/Users/${encodeURIComponent(userId)}/Items/Latest${query}`
    );
    return Array.isArray(result) ? result : [];
  }

  async getGenres(options: { userId?: string; parentId?: string } = {}): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      UserId: userId,
      ParentId: options.parentId,
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(`/Genres${query}`);
    return result.Items ?? [];
  }

  async getStudios(
    options: {
      userId?: string;
      parentId?: string;
      startIndex?: number;
      limit?: number;
      maxPages?: number;
    } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const isSinglePage =
      options.startIndex !== undefined || options.limit !== undefined;

    if (isSinglePage) {
      const query = buildQueryString({
        UserId: userId,
        ParentId: options.parentId,
        StartIndex: options.startIndex,
        Limit: options.limit,
        EnableTotalRecordCount: true,
      });
      const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
        `/Studios${query}`
      );
      return result.Items ?? [];
    }

    const pageSize = STUDIOS_DEFAULT_PAGE_SIZE;
    const maxPages = Math.max(1, options.maxPages ?? STUDIOS_MAX_PAGES);
    const collected: BaseItemDto[] = [];
    let startIndex = 0;

    for (let page = 0; page < maxPages; page += 1) {
      const query = buildQueryString({
        UserId: userId,
        ParentId: options.parentId,
        StartIndex: startIndex,
        Limit: pageSize,
        EnableTotalRecordCount: true,
      });
      const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
        `/Studios${query}`
      );
      const items = result.Items ?? [];
      if (items.length === 0) {
        break;
      }
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item) {
          collected.push(item);
        }
      }
      startIndex += items.length;
      const total = result.TotalRecordCount;
      if (typeof total === "number" && total >= 0) {
        if (collected.length >= total) {
          break;
        }
      } else if (items.length < pageSize) {
        break;
      }
    }

    return collected;
  }

  async getSuggestions(
    options: {
      userId?: string;
      limit?: number;
      type?: string[];
      fields?: string[];
    } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      Limit: options.limit ?? 12,
      Type: options.type ?? ["Movie", "Series"],
      Fields: options.fields ?? ["ProviderIds", "Overview"],
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Users/${encodeURIComponent(userId)}/Suggestions${query}`
    );
    return result.Items ?? [];
  }

  async getFavoriteItems(
    options: {
      userId?: string;
      limit?: number;
      includeItemTypes?: string[];
      fields?: string[];
    } = {}
  ): Promise<BaseItemDto[]> {
    return this.getItemsByFilter({
      userId: options.userId,
      filters: ["IsFavorite"],
      includeItemTypes: options.includeItemTypes ?? ["Movie", "Series", "Episode"],
      recursive: true,
      limit: options.limit ?? 50,
      fields: options.fields ?? ["ProviderIds", "Overview"],
    });
  }

  async getPerson(personId: string, userIdOverride?: string): Promise<BaseItemDto> {
    return this.getItem(personId, userIdOverride);
  }

  async getPersonItems(
    personIds: string | string[],
    options: Omit<ItemsFilterOptions, "personIds"> = {}
  ): Promise<BaseItemDto[]> {
    const ids = Array.isArray(personIds) ? personIds : [personIds];
    return this.getItemsByFilter({
      ...options,
      personIds: ids,
      recursive: options.recursive ?? true,
      includeItemTypes: options.includeItemTypes ?? ["Movie", "Series"],
      fields: options.fields ?? ["ProviderIds", "Overview"],
    });
  }

  async searchItems(
    queryTerm: string,
    options: Omit<ItemsFilterOptions, "searchTerm"> = {}
  ): Promise<BaseItemDto[]> {
    return this.getItemsByFilter({
      ...options,
      searchTerm: queryTerm,
      recursive: options.recursive ?? true,
      includeItemTypes: options.includeItemTypes ?? ["Movie", "Series"],
      fields: options.fields ?? ["ProviderIds"],
    });
  }

  async getItemsByFilter(filter: ItemsFilterOptions = {}): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(filter.userId);
    const fields = filter.fields
      ? filter.fields.includes("ProviderIds")
        ? filter.fields
        : [...filter.fields, "ProviderIds"]
      : ["ProviderIds"];
    const query = buildQueryString({
      ParentId: filter.parentId,
      IncludeItemTypes: filter.includeItemTypes,
      ExcludeItemTypes: filter.excludeItemTypes,
      Recursive: filter.recursive,
      Genres: filter.genres,
      Studios: filter.studios,
      StudioIds: filter.studioIds,
      Tags: filter.tags,
      Filters: filter.filters,
      SortBy: filter.sortBy,
      SortOrder: filter.sortOrder,
      StartIndex: filter.startIndex,
      Limit: filter.limit,
      Ids: filter.ids,
      Fields: fields,
      PersonIds: filter.personIds,
      SearchTerm: filter.searchTerm,
      MaxPremiereDate: filter.maxPremiereDate,
      MinPremiereDate: filter.minPremiereDate,
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Users/${encodeURIComponent(userId)}/Items${query}`
    );
    return result.Items ?? [];
  }

  async getQueryFilters(parentId?: string): Promise<QueryFiltersDto> {
    const query = buildQueryString({
      UserId: this.userId,
      ParentId: parentId,
    });
    try {
      return await this.requestJson<QueryFiltersDto>(`/Items/Filters${query}`);
    } catch {
      return this.requestJson<QueryFiltersDto>(`/Items/Filters/Legacy${query}`);
    }
  }

  async getItem(itemId: string, userIdOverride?: string): Promise<BaseItemDto> {
    const userId = this.requireUserId(userIdOverride);
    return this.requestJson<BaseItemDto>(
      `/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(itemId)}`
    );
  }

  async getSeasons(seriesId: string, userIdOverride?: string): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(userIdOverride);
    const query = buildQueryString({ UserId: userId });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Shows/${encodeURIComponent(seriesId)}/Seasons${query}`
    );
    return result.Items ?? [];
  }

  async getEpisodes(
    seriesId: string,
    seasonId?: string,
    options: {
      userId?: string;
      fields?: string[];
      startItemId?: string;
      limit?: number;
    } = {}
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      UserId: userId,
      SeasonId: seasonId,
      Fields: options.fields ?? ["Overview", "MediaSources"],
      StartItemId: options.startItemId,
      Limit: options.limit,
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Shows/${encodeURIComponent(seriesId)}/Episodes${query}`
    );
    return result.Items ?? [];
  }

  async getSimilarItems(
    itemId: string,
    limit = 12,
    userIdOverride?: string
  ): Promise<BaseItemDto[]> {
    const userId = this.requireUserId(userIdOverride);
    const query = buildQueryString({
      UserId: userId,
      Limit: limit,
    });
    const result = await this.requestJson<ItemsQueryResult<BaseItemDto>>(
      `/Items/${encodeURIComponent(itemId)}/Similar${query}`
    );
    return result.Items ?? [];
  }

  async markPlayed(itemId: string, played = true, userIdOverride?: string): Promise<void> {
    const userId = this.requireUserId(userIdOverride);
    const method = played ? "POST" : "DELETE";
    await this.requestVoid(
      `/Users/${encodeURIComponent(userId)}/PlayedItems/${encodeURIComponent(itemId)}`,
      { method }
    );
  }

  async setFavorite(itemId: string, favorite = true, userIdOverride?: string): Promise<void> {
    const userId = this.requireUserId(userIdOverride);
    const method = favorite ? "POST" : "DELETE";
    await this.requestVoid(
      `/Users/${encodeURIComponent(userId)}/FavoriteItems/${encodeURIComponent(itemId)}`,
      { method }
    );
  }

  // --- Live TV & EPG ---

  async getLiveTvChannel(
    channelId: string,
    userIdOverride?: string
  ): Promise<LiveTvChannelDto> {
    const userId = this.requireUserId(userIdOverride);
    const query = buildQueryString({ UserId: userId });
    return this.requestJson<LiveTvChannelDto>(
      `/LiveTv/Channels/${encodeURIComponent(channelId)}${query}`
    );
  }

  async getLiveTvChannels(
    options: { userId?: string; fields?: string[]; sort?: boolean } = {}
  ): Promise<LiveTvChannelDto[]> {
    const userId = this.requireUserId(options.userId);
    const query = buildQueryString({
      UserId: userId,
      AddCurrentProgram: true,
      EnableUserData: true,
      EnableImages: true,
      Fields: options.fields ?? ["Tags", "Genres", "Overview"],
    });
    const result = await this.requestJson<ItemsQueryResult<LiveTvChannelDto>>(
      `/LiveTv/Channels${query}`
    );
    const items = result.Items ? result.Items.slice() : [];
    if (options.sort === false) {
      return items;
    }
    items.sort((a, b) => {
      const aFav = a.UserData?.IsFavorite ? 1 : 0;
      const bFav = b.UserData?.IsFavorite ? 1 : 0;
      if (aFav !== bFav) {
        return bFav - aFav;
      }
      const aNum = parseChannelNumber(a.ChannelNumber);
      const bNum = parseChannelNumber(b.ChannelNumber);
      if (aNum !== bNum) {
        return aNum - bNum;
      }
      return (a.Name ?? "").toLowerCase().localeCompare((b.Name ?? "").toLowerCase());
    });
    return items;
  }

  async getLiveTvPrograms(options: GetLiveTvProgramsOptions = {}): Promise<LiveTvProgramDto[]> {
    const userId = this.requireUserId(options.userId);
    const nowDate = options.minEndDate ?? this.now();
    const windowHours = options.windowHours ?? constants.epg.windowHours;
    const maxStartDate =
      options.maxStartDate ?? new Date(nowDate.getTime() + windowHours * 60 * 60 * 1000);
    const minEndIso = nowDate.toISOString();
    const maxStartIso = maxStartDate.toISOString();
    const fields = options.fields ?? ["Overview"];

    const fetchChunk = async (channelIds?: string[]): Promise<LiveTvProgramDto[]> => {
      const query = buildQueryString({
        UserId: userId,
        ChannelIds: channelIds,
        HasAired: false,
        MinEndDate: minEndIso,
        MaxStartDate: maxStartIso,
        Limit: options.limit,
        EnableImages: false,
        EnableUserData: false,
        Fields: fields,
      });
      const result = await this.requestJson<ItemsQueryResult<LiveTvProgramDto>>(
        `/LiveTv/Programs${query}`
      );
      return result.Items ?? [];
    };

    const channelIds = options.channelIds;
    if (!channelIds || channelIds.length === 0) {
      return fetchChunk(undefined);
    }

    const allPrograms: LiveTvProgramDto[] = [];
    for (let i = 0; i < channelIds.length; i += LIVE_TV_PROGRAM_CHUNK_SIZE) {
      const chunk = channelIds.slice(i, i + LIVE_TV_PROGRAM_CHUNK_SIZE);
      const programs = await fetchChunk(chunk);
      for (let j = 0; j < programs.length; j += 1) {
        const prog = programs[j];
        if (prog) {
          allPrograms.push(prog);
        }
      }
    }
    return allPrograms;
  }

  async closeLiveStream(liveStreamId: string): Promise<void> {
    const query = buildQueryString({ liveStreamId });
    await this.requestVoid(`/LiveStreams/Close${query}`, { method: "POST" });
  }

  // --- Playback & Media URLs ---

  async getPlaybackInfo(
    itemId: string,
    options: GetPlaybackInfoOptions = {}
  ): Promise<PlaybackInfoResponse> {
    const userId = this.requireUserId(options.userId);
    const profile =
      options.deviceProfile ??
      buildPlatformDeviceProfile(
        options.platformId ?? this.platformId,
        options.capabilities ?? this.capabilities
      );

    const payload: PlaybackInfoRequest = {
      UserId: userId,
      MaxStreamingBitrate: options.maxStreamingBitrate ?? profile.MaxStreamingBitrate,
      StartTimeTicks: options.startTimeTicks,
      AudioStreamIndex: options.audioStreamIndex,
      SubtitleStreamIndex: options.subtitleStreamIndex,
      MediaSourceId: options.mediaSourceId,
      LiveStreamId: options.liveStreamId,
      EnableDirectPlay: options.enableDirectPlay ?? true,
      EnableDirectStream: options.enableDirectStream ?? true,
      EnableTranscoding: options.enableTranscoding ?? true,
      AllowVideoStreamCopy: options.allowVideoStreamCopy ?? true,
      AllowAudioStreamCopy: options.allowAudioStreamCopy ?? true,
      AutoOpenLiveStream: options.autoOpenLiveStream ?? true,
      DeviceProfile: profile,
    };

    return this.requestJson<PlaybackInfoResponse>(
      `/Items/${encodeURIComponent(itemId)}/PlaybackInfo`,
      {
        method: "POST",
        body: payload,
      }
    );
  }

  async reportPlaybackStart(info: PlaybackStartInfoDto): Promise<void> {
    await this.requestVoid("/Sessions/Playing", {
      method: "POST",
      body: {
        CanSeek: true,
        IsPaused: false,
        IsMuted: false,
        PlayMethod: "DirectPlay",
        RepeatMode: "RepeatNone",
        PlaybackOrder: "Default",
        ...info,
      },
    });
  }

  async reportPlaybackProgress(info: PlaybackProgressInfoDto): Promise<void> {
    await this.requestVoid("/Sessions/Playing/Progress", {
      method: "POST",
      body: {
        CanSeek: true,
        IsPaused: false,
        IsMuted: false,
        PlayMethod: "DirectPlay",
        RepeatMode: "RepeatNone",
        PlaybackOrder: "Default",
        ...info,
      },
    });
  }

  async reportPlaybackStopped(info: PlaybackStopInfoDto): Promise<void> {
    await this.requestVoid("/Sessions/Playing/Stopped", {
      method: "POST",
      body: {
        Failed: false,
        ...info,
      },
    });
  }

  getDirectStreamUrl(
    itemId: string,
    mediaSourceId: string,
    options: DirectStreamUrlOptions = {}
  ): string {
    const base = this.requireBaseUrl();
    const query = buildQueryString({
      Static: true,
      MediaSourceId: mediaSourceId,
      Container: options.container,
      PlaySessionId: options.playSessionId,
      LiveStreamId: options.liveStreamId,
      Tag: options.tag,
      api_key: this.accessToken,
    });
    return `${base}/Videos/${encodeURIComponent(itemId)}/stream${query}`;
  }

  getImageUrl(itemId: string, options: ImageUrlOptions = {}): string {
    const base = this.requireBaseUrl();
    const tier = options.ramTier ?? this.ramTier;
    const budget = constants.ramProfiles.budgets[tier];
    const imageType = options.imageType ?? "Primary";
    const maxWidth = options.maxWidth ?? options.fillWidth ?? budget.posterWidth;
    const quality = options.quality ?? budget.posterQuality;

    const query = buildQueryString({
      maxWidth,
      fillHeight: options.fillHeight,
      quality,
      format: options.format,
      tag: options.tag,
    });

    const imagePath =
      imageType === "Backdrop"
        ? "Backdrop/0"
        : encodeURIComponent(imageType);

    return `${base}/Items/${encodeURIComponent(itemId)}/Images/${imagePath}${query}`;
  }

  // --- Segments (Official API & IntroSkipper Plugin) ---

  async getMediaSegments(itemId: string): Promise<MediaSegment[]> {
    try {
      const response = await this.requestJson<ItemsQueryResult<MediaSegmentDto>>(
        `/MediaSegments/${encodeURIComponent(itemId)}`
      );
      const items = response.Items ?? [];
      const segments: MediaSegment[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const dto = items[i];
        if (!dto || dto.StartTicks === undefined || dto.EndTicks === undefined) continue;
        const startMs = Math.round(dto.StartTicks / TICKS_PER_MS);
        const endMs = Math.round(dto.EndTicks / TICKS_PER_MS);
        if (endMs > startMs) {
          segments.push({
            type: mapSegmentType(dto.Type),
            startMs,
            endMs,
            source: "official",
          });
        }
      }
      return segments;
    } catch {
      return [];
    }
  }

  async getIntroSkipperTimestamps(itemId: string): Promise<MediaSegment[]> {
    try {
      const payload = await this.requestJson<IntroSkipperResponsePayload>(
        `/Episode/${encodeURIComponent(itemId)}/IntroTimestamps`,
        {
          timeoutMs: constants.segments.introSkipperTimeoutMs,
        }
      );
      const segments: MediaSegment[] = [];

      if (
        payload.Introduction &&
        typeof payload.Introduction.IntroStart === "number" &&
        typeof payload.Introduction.IntroEnd === "number" &&
        payload.Introduction.IntroEnd > payload.Introduction.IntroStart
      ) {
        segments.push({
          type: "INTRO",
          startMs: Math.round(payload.Introduction.IntroStart * 1000),
          endMs: Math.round(payload.Introduction.IntroEnd * 1000),
          source: "introSkipper",
        });
      }

      if (
        payload.Credits &&
        typeof payload.Credits.IntroStart === "number" &&
        typeof payload.Credits.IntroEnd === "number" &&
        payload.Credits.IntroEnd > payload.Credits.IntroStart
      ) {
        segments.push({
          type: "OUTRO",
          startMs: Math.round(payload.Credits.IntroStart * 1000),
          endMs: Math.round(payload.Credits.IntroEnd * 1000),
          source: "introSkipper",
        });
      }

      return segments;
    } catch {
      return [];
    }
  }

  // --- SyncPlay ---

  async createSyncPlayGroup(groupName: string): Promise<void> {
    await this.requestVoid("/SyncPlay/New", {
      method: "POST",
      body: { GroupName: groupName },
    });
  }

  async joinSyncPlayGroup(groupId: string): Promise<void> {
    await this.requestVoid("/SyncPlay/Join", {
      method: "POST",
      body: { GroupId: groupId },
    });
  }

  async leaveSyncPlayGroup(): Promise<void> {
    await this.requestVoid("/SyncPlay/Leave", { method: "POST" });
  }

  async listSyncPlayGroups(): Promise<SyncPlayGroupInfo[]> {
    try {
      const groups = await this.requestJson<SyncPlayGroupInfo[]>("/SyncPlay/List");
      return Array.isArray(groups) ? groups : [];
    } catch {
      return [];
    }
  }

  async sendSyncPlayCommand(command: SyncPlayCommand): Promise<void> {
    switch (command.command) {
      case "Pause":
        await this.requestVoid("/SyncPlay/Pause", { method: "POST" });
        return;
      case "Unpause":
        await this.requestVoid("/SyncPlay/Unpause", { method: "POST" });
        return;
      case "Stop":
        await this.requestVoid("/SyncPlay/Stop", { method: "POST" });
        return;
      case "Seek":
        await this.requestVoid("/SyncPlay/Seek", {
          method: "POST",
          body: {
            PositionTicks: Math.max(0, Math.round(command.positionTicks ?? 0)),
          },
        });
        return;
      case "Buffering":
        await this.requestVoid("/SyncPlay/Buffering", {
          method: "POST",
          body: {
            When: command.when ?? this.now().toISOString(),
            PositionTicks: Math.max(0, Math.round(command.positionTicks ?? 0)),
            IsPlaying: false,
            PlaylistItemId: command.playlistItemId,
          },
        });
        return;
      case "Ready":
        await this.requestVoid("/SyncPlay/Ready", {
          method: "POST",
          body: {
            When: command.when ?? this.now().toISOString(),
            PositionTicks: Math.max(0, Math.round(command.positionTicks ?? 0)),
            IsPlaying: true,
            PlaylistItemId: command.playlistItemId,
          },
        });
        return;
    }
  }
}
