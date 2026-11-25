export type TvPlatformId = 'tizen' | 'webos' | 'vidaa' | 'titan' | 'browser';

export type RamProfileTier = 'LOW' | 'MEDIUM' | 'HIGH';

export type RemoteKeyAction =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'SELECT'
  | 'BACK'
  | 'PLAY'
  | 'PAUSE'
  | 'PLAY_PAUSE'
  | 'STOP'
  | 'REWIND'
  | 'FAST_FORWARD'
  | 'CHANNEL_UP'
  | 'CHANNEL_DOWN'
  | 'INFO'
  | 'EXIT'
  | 'RED'
  | 'GREEN'
  | 'YELLOW'
  | 'BLUE'
  | 'NONE';

export type DeepLinkKind =
  | 'movie'
  | 'show'
  | 'episode'
  | 'channel'
  | 'search'
  | 'unknown';

export interface DeepLinkIntent {
  kind: DeepLinkKind;
  itemId?: string;
  query?: string;
  raw?: string;
}

export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Hardware and codec capabilities of the host TV / browser.
 * Structurally compatible with @jellyx/core DeviceCapabilities.
 */
export interface PlatformCapabilities {
  supportsDolbyVision: boolean;
  supportsHdr10Plus: boolean;
  supportsHdr10: boolean;
  supports4kHevcHw: boolean;
  isLowRamDevice: boolean;
  totalRamMb: number;
  supportsTrueHd: boolean;
  supportsDts: boolean;
  supportsAtmos: boolean;
  requiresMp4ForDolbyVision: boolean;
}

export interface LifecycleCallbacks {
  onSuspend?: () => void | Promise<void>;
  onResume?: (intent?: DeepLinkIntent | null) => void | Promise<void>;
  onDeepLink?: (intent: DeepLinkIntent) => void | Promise<void>;
  onExit?: () => void | Promise<void>;
}

export interface PlatformKeyRegistrationResult {
  registered: string[];
  failed: string[];
}

export interface SmartHubPreviewEntry {
  title: string;
  subtitle?: string;
  imageUrl?: string;
  itemId?: string;
  deepLink?: string;
}

export type MagicRemoteCursorListener = (visible: boolean) => void;

export type BrowserPresetId =
  | 'default'
  | 'low-ram-sdr'
  | 'samsung-hdr10'
  | 'lg-oled-dv';

export interface PlatformAdapter {
  readonly id: TvPlatformId;
  readonly displayName: string;
  getCapabilities(): Promise<PlatformCapabilities>;
  getDeviceId(): Promise<string>;
  getDeviceName(): Promise<string>;
  mapKey(keyCode: number, key?: string): RemoteKeyAction;
  registerRemoteKeys?(): Promise<PlatformKeyRegistrationResult>;
  unregisterRemoteKeys?(): Promise<void>;
  parseDeepLink(input?: unknown): DeepLinkIntent | null;
  getLaunchDeepLink(): Promise<DeepLinkIntent | null>;
  createStorage(dbName?: string): KeyValueStore;
  bindLifecycle(callbacks: LifecycleCallbacks): () => void;
  exitApp(): Promise<void>;
  setSmartHubPreview?(entries: SmartHubPreviewEntry[]): Promise<boolean>;
  handleVoiceIntent?(payload: unknown): DeepLinkIntent | null;
  onMagicRemoteCursorChange?(listener: MagicRemoteCursorListener): () => void;
}

export interface PlatformFactoryOptions {
  platform?: TvPlatformId;
  preset?: BrowserPresetId;
  capabilitiesOverride?: Partial<PlatformCapabilities>;
  globalObj?: Record<string, unknown>;
  dbName?: string;
}
