import type { AppUpdateInfo } from '@jellyx/core';
import type {
  JellyfinClient,
  RatingsRepository,
  SessionEventManager,
  SetupRepository,
  SyncPlayGroupInfo,
} from '@jellyx/jellyfin';
import type { PlatformAdapter } from '@jellyx/platform';
import type { PlayerController } from './playerContracts';

/**
 * Optional OTA update coordinator injected by host TV/browser apps.
 */
export interface UiUpdaterService {
  readonly currentVersionName: string;
  readonly currentVersionCode: number;
  checkForUpdate(): Promise<AppUpdateInfo | null>;
  installUpdate?(info: AppUpdateInfo): Promise<void>;
}

/**
 * Optional SyncPlay coordinator injected by host apps or backed by JellyfinClient.
 */
export interface UiSyncPlayService {
  listGroups?(): Promise<SyncPlayGroupInfo[]>;
  createGroup?(name: string): Promise<SyncPlayGroupInfo | null>;
  joinGroup?(groupId: string): Promise<SyncPlayGroupInfo | null>;
  leaveGroup?(): Promise<void>;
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
}
