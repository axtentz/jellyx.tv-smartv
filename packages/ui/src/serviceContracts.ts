import type { AccentColorId, AppUpdateInfo, ThemeMode } from '@jellyx/core';
import type {
  JellyfinClient,
  RatingsRepository,
  SessionEventManager,
  SetupRepository,
  SyncPlayGroupInfo,
} from '@jellyx/jellyfin';
import type { PlatformAdapter } from '@jellyx/platform';
import type { PlayerController, SubtitleRenderPreference } from './playerContracts';

export interface UserPreferences {
  readonly themeMode: ThemeMode;
  readonly accent: AccentColorId;
  readonly subtitleAssMode: SubtitleRenderPreference;
  readonly preferredAudioLanguage: string;
  readonly preferredSubtitleLanguage: string;
  readonly homeShowContinueWatching: boolean;
  readonly homeShowNextUp: boolean;
  readonly homeShowFavorites: boolean;
  readonly homeShowLatest: boolean;
  readonly homeShowLiveTv: boolean;
  readonly seekIncrementSec: number;
  readonly autoSkipIntro: boolean;
  readonly autoSkipOutro: boolean;
  readonly librarySortBy: string;
  readonly librarySortOrder: 'Ascending' | 'Descending';
}

export interface UiPreferencesService {
  load(): Promise<Partial<UserPreferences>>;
  save(patch: Partial<UserPreferences>): Promise<void>;
}

/**
 * Optional OTA update coordinator injected by host TV/browser apps.
 */
export interface UiUpdaterService {
  readonly currentVersionName: string;
  readonly currentVersionCode: number;
  checkForUpdate(options?: { force?: boolean }): Promise<AppUpdateInfo | null>;
  installUpdate?(
    info: AppUpdateInfo,
    options?: { onProgress?: (pct: number) => void },
  ): Promise<void>;
}

/**
 * Optional SyncPlay coordinator injected by host apps or backed by JellyfinClient.
 */
export interface UiSyncPlayService {
  listGroups?(): Promise<SyncPlayGroupInfo[]>;
  createGroup?(name: string): Promise<SyncPlayGroupInfo | null>;
  joinGroup?(groupId: string): Promise<SyncPlayGroupInfo | null>;
  leaveGroup?(): Promise<void>;
  sendPause?(): Promise<void>;
  sendUnpause?(): Promise<void>;
  sendSeek?(positionMs: number): Promise<void>;
}

/**
 * Optional lifecycle coordinator (can wrap PlatformAdapter.bindLifecycle).
 */
export interface UiLifecycleService {
  bind(callbacks: {
    onSuspend?: () => void | Promise<void>;
    onResume?: (intent?: unknown) => void | Promise<void>;
    onDeepLink?: (intent: unknown) => void | Promise<void>;
    onExit?: () => void | Promise<void>;
  }): () => void;
}

export interface UiTelemetryStatus {
  readonly enabled: boolean;
  readonly endpoint?: string | null;
  readonly lastSentAt?: string | null;
  readonly lastError?: string | null;
  readonly queueSize?: number;
  readonly [key: string]: unknown;
}

export interface UiTelemetryReportResult {
  readonly ok: boolean;
  readonly message: string;
  readonly [key: string]: unknown;
}

export interface UiTelemetryPlaybackErrorDetails {
  readonly message: string;
  readonly itemId?: string | null;
  readonly itemKind?: string | null;
  readonly sourceUrl?: string | null;
  readonly engine?: string | null;
  readonly extra?: Record<string, unknown>;
}

/**
 * Optional debug telemetry service (e.g. OCI diagnostics in Desktop).
 */
export interface UiTelemetryService {
  isEnabled(): boolean;
  getStatus(): Promise<UiTelemetryStatus>;
  sendManualReport(note?: string): Promise<UiTelemetryReportResult>;
  notifyUserAuthenticated(username?: string): void;
  reportPlaybackError(details: UiTelemetryPlaybackErrorDetails): Promise<void> | void;
  reportError(
    error: string | Error,
    context?: Record<string, unknown>,
  ): Promise<void> | void;
}

/**
 * Root service container injected into `JellyxSmartTvApp`.
 */
export interface UiServices {
  readonly platform: PlatformAdapter;
  readonly jellyfin: JellyfinClient;
  readonly setup: SetupRepository;
  readonly ratings: RatingsRepository;
  readonly player: PlayerController;
  readonly session?: SessionEventManager;
  readonly lifecycle?: UiLifecycleService;
  readonly updater?: UiUpdaterService;
  readonly syncPlay?: UiSyncPlayService;
  readonly preferences?: UiPreferencesService;
  readonly telemetry?: UiTelemetryService;
}
