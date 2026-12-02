import constants from "../../../spec/constants.json";
import { JellyfinClient } from "./jellyfinClient";
import type {
  AuthResult,
  JellyfinSystemInfo,
  KeyValueStore,
  ServerRecord,
} from "./types";

const STORAGE_SERVERS_KEY = "jellyx:setup:servers";
const STORAGE_CURRENT_SERVER_KEY = "jellyx:setup:currentServerId";
const STORAGE_DEFAULT_SEEDED_KEY = "jellyx:setup:defaultServerSeeded";

export interface SetupConfig {
  defaultServerUrl?: string;
  fallbackServerUrl?: string;
  defaultServerName?: string;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly map = new Map<string, string>();

  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.map.set(key, value);
  }

  remove(key: string): void {
    this.map.delete(key);
  }
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function uniqueUrls(urls: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < urls.length; i += 1) {
    const raw = urls[i];
    if (!raw) continue;
    const normalized = normalizeUrl(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function mergeAddresses(existing: string[], additions: string[]): string[] {
  return uniqueUrls([...existing, ...additions]);
}

/**
 * Computes a deterministic offline placeholder serverId (`offline-...`) from the primary URL.
 */
export function buildDeterministicOfflineServerId(primaryUrl: string): string {
  const input = `jellyx-seed:${normalizeUrl(primaryUrl)}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `offline-${part1}${part2}`;
}

export class SetupRepository {
  private readonly client: JellyfinClient;
  private readonly store: KeyValueStore;
  private readonly config: SetupConfig;
  private seedingPromise: Promise<boolean> | null = null;

  constructor(
    client: JellyfinClient,
    store: KeyValueStore = new MemoryKeyValueStore(),
    config: SetupConfig = {}
  ) {
    this.client = client;
    this.store = store;
    this.config = config;
  }

  async getServers(): Promise<ServerRecord[]> {
    const raw = await this.store.get(STORAGE_SERVERS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as ServerRecord[]) : [];
    } catch {
      return [];
    }
  }

  private async saveServers(servers: ServerRecord[]): Promise<void> {
    await this.store.set(STORAGE_SERVERS_KEY, JSON.stringify(servers));
  }

  async getCurrentServerId(): Promise<string | null> {
    return this.store.get(STORAGE_CURRENT_SERVER_KEY);
  }

  async getCurrentServer(): Promise<ServerRecord | null> {
    const currentId = await this.getCurrentServerId();
    if (!currentId) return null;
    const servers = await this.getServers();
    for (let i = 0; i < servers.length; i += 1) {
      const srv = servers[i];
      if (srv && srv.serverId === currentId) {
        return srv;
      }
    }
    return null;
  }

  async setCurrentServer(serverId: string): Promise<ServerRecord | null> {
    const servers = await this.getServers();
    let target: ServerRecord | null = null;
    for (let i = 0; i < servers.length; i += 1) {
      const srv = servers[i];
      if (srv && srv.serverId === serverId) {
        target = srv;
        break;
      }
    }
    if (!target) return null;

    await this.store.set(STORAGE_CURRENT_SERVER_KEY, target.serverId);
    this.client.setBaseUrl(target.activeAddress);
    this.client.setAuth(target.user?.accessToken, target.user?.id);
    return target;
  }

  async removeServer(serverId: string): Promise<void> {
    const servers = await this.getServers();
    const filtered = servers.filter((s) => s.serverId !== serverId);
    await this.saveServers(filtered);
    const currentId = await this.getCurrentServerId();
    if (currentId === serverId) {
      const next = filtered[0];
      if (next) {
        await this.setCurrentServer(next.serverId);
      } else {
        await this.store.remove(STORAGE_CURRENT_SERVER_KEY);
      }
    }
  }

  /**
   * Clears persisted user credentials from the target/current server while preserving
   * the server record and its configured addresses.
   */
  async clearUserCredentials(serverId?: string): Promise<void> {
    const targetId = serverId ?? (await this.getCurrentServerId());
    if (!targetId) {
      this.client.setAuth(undefined);
      return;
    }
    const servers = await this.getServers();
    let changed = false;
    const updated = servers.map((srv) => {
      if (srv.serverId !== targetId || !srv.user) {
        return srv;
      }
      changed = true;
      const { user: _removed, ...rest } = srv;
      return rest;
    });
    if (changed) {
      await this.saveServers(updated);
    }
    this.client.setAuth(undefined);
  }

  /**
   * Auto-seeds the pre-configured primary & fallback server URLs once.
   * Performs automatic failover from primary -> fallback; if both fail,
   * stores a deterministic `offline-...` placeholder server record.
   */
  async seedDefaultServer(): Promise<boolean> {
    if (this.seedingPromise) {
      return this.seedingPromise;
    }
    this.seedingPromise = this.performSeedDefaultServer();
    try {
      return await this.seedingPromise;
    } finally {
      this.seedingPromise = null;
    }
  }

  private async performSeedDefaultServer(): Promise<boolean> {
    const alreadySeeded = await this.store.get(STORAGE_DEFAULT_SEEDED_KEY);
    if (alreadySeeded === "true") {
      return false;
    }

    const urls = uniqueUrls([this.config.defaultServerUrl, this.config.fallbackServerUrl]);
    if (urls.length === 0) {
      return false;
    }

    const existingServers = await this.getServers();
    if (existingServers.length > 0) {
      await this.store.set(STORAGE_DEFAULT_SEEDED_KEY, "true");
      return false;
    }

    const defaultName =
      this.config.defaultServerName && this.config.defaultServerName.trim().length > 0
        ? this.config.defaultServerName.trim()
        : constants.session.defaultHeader;

    let resolvedInfo: JellyfinSystemInfo | null = null;
    let activeUrl: string | null = null;

    for (let i = 0; i < urls.length; i += 1) {
      const candidate = urls[i];
      if (!candidate) continue;
      try {
        const info = await this.client.getPublicSystemInfo(candidate);
        if (info && info.Id) {
          resolvedInfo = info;
          activeUrl = candidate;
          break;
        }
      } catch {
        // Failover to next URL
      }
    }

    const primaryUrl = urls[0] as string;
    const record: ServerRecord = resolvedInfo
      ? {
          serverId: resolvedInfo.Id,
          name: resolvedInfo.ServerName || defaultName,
          addresses: urls,
          activeAddress: activeUrl ?? primaryUrl,
          isOfflinePlaceholder: false,
        }
      : {
          serverId: buildDeterministicOfflineServerId(primaryUrl),
          name: defaultName,
          addresses: urls,
          activeAddress: primaryUrl,
          isOfflinePlaceholder: true,
        };

    await this.saveServers([record]);
    await this.store.set(STORAGE_CURRENT_SERVER_KEY, record.serverId);
    await this.store.set(STORAGE_DEFAULT_SEEDED_KEY, "true");
    this.client.setBaseUrl(record.activeAddress);
    return true;
  }

  /**
   * Adds or updates a server by probing one or more candidate URLs with failover.
   */
  async addServer(candidateUrls: string | string[]): Promise<ServerRecord> {
    const urls = uniqueUrls(Array.isArray(candidateUrls) ? candidateUrls : [candidateUrls]);
    if (urls.length === 0) {
      throw new Error("Server URL cannot be empty.");
    }

    let resolvedInfo: JellyfinSystemInfo | null = null;
    let activeUrl: string | null = null;
    let lastError: unknown = null;

    for (let i = 0; i < urls.length; i += 1) {
      const url = urls[i];
      if (!url) continue;
      try {
        const info = await this.client.getPublicSystemInfo(url);
        if (info && info.Id) {
          resolvedInfo = info;
          activeUrl = url;
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!resolvedInfo || !activeUrl) {
      throw lastError instanceof Error
        ? lastError
        : new Error("Unable to reach Jellyfin server at provided URL(s).");
    }

    const servers = await this.getServers();
    let existingIndex = -1;
    for (let i = 0; i < servers.length; i += 1) {
      if (servers[i]?.serverId === resolvedInfo.Id) {
        existingIndex = i;
        break;
      }
    }

    const existing = existingIndex >= 0 ? servers[existingIndex] : undefined;
    const record: ServerRecord = {
      serverId: resolvedInfo.Id,
      name: resolvedInfo.ServerName || existing?.name || constants.session.defaultHeader,
      addresses: mergeAddresses(existing?.addresses ?? [], urls),
      activeAddress: activeUrl,
      isOfflinePlaceholder: false,
      user: existing?.user,
    };

    if (existingIndex >= 0) {
      servers[existingIndex] = record;
    } else {
      servers.push(record);
    }

    await this.saveServers(servers);
    await this.store.set(STORAGE_CURRENT_SERVER_KEY, record.serverId);
    this.client.setBaseUrl(record.activeAddress);
    return record;
  }

  /**
   * Connects to a stored server using failover across its configured addresses.
   * Automatically reconciles an `offline-...` placeholder when a server responds.
   */
  async connectWithFailover(serverId?: string): Promise<ServerRecord> {
    const target = serverId
      ? (await this.getServers()).find((s) => s.serverId === serverId) ?? null
      : await this.getCurrentServer();

    if (!target) {
      throw new Error("No server configured for failover connection.");
    }

    const candidates = uniqueUrls([target.activeAddress, ...target.addresses]);
    let resolvedInfo: JellyfinSystemInfo | null = null;
    let workingUrl: string | null = null;
    let lastError: unknown = null;

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (!candidate) continue;
      try {
        const info = await this.client.getPublicSystemInfo(candidate);
        if (info && info.Id) {
          resolvedInfo = info;
          workingUrl = candidate;
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!resolvedInfo || !workingUrl) {
      throw lastError instanceof Error
        ? lastError
        : new Error("All configured server addresses failed.");
    }

    const updated = await this.reconcileServerIdentity(target.serverId, resolvedInfo.Id, {
      name: resolvedInfo.ServerName || target.name,
      activeAddress: workingUrl,
      addresses: candidates,
    });
    this.client.setBaseUrl(updated.activeAddress);
    if (updated.user) {
      this.client.setAuth(updated.user.accessToken, updated.user.id);
    }
    return updated;
  }

  /**
   * Authenticates with username/password and reconciles placeholder serverId if needed.
   */
  async login(username: string, password: string): Promise<ServerRecord> {
    const auth = await this.client.authenticateByName(username, password);
    return this.reconcileAuthResult(auth);
  }

  /**
   * Authenticates with Quick Connect secret and reconciles placeholder serverId if needed.
   */
  async loginWithQuickConnect(secret: string): Promise<ServerRecord> {
    const auth = await this.client.authenticateWithQuickConnect(secret);
    return this.reconcileAuthResult(auth);
  }

  /**
   * Reconciles a provisional `offline-...` serverId with the real `ServerId`
   * returned by Jellyfin on login, preserving stored addresses and active URL.
   */
  async reconcileAuthResult(auth: AuthResult): Promise<ServerRecord> {
    const current = await this.getCurrentServer();
    const realServerId = auth.ServerId;
    const activeAddress = normalizeUrl(
      this.client.getBaseUrl() || current?.activeAddress || ""
    );

    const updated = await this.reconcileServerIdentity(
      current?.serverId ?? realServerId,
      realServerId,
      {
        name: current?.name ?? this.config.defaultServerName ?? constants.session.defaultHeader,
        activeAddress,
        addresses: mergeAddresses(current?.addresses ?? [], activeAddress ? [activeAddress] : []),
        user: {
          id: auth.User.Id,
          name: auth.User.Name,
          accessToken: auth.AccessToken,
        },
      }
    );

    this.client.setAuth(auth.AccessToken, auth.User.Id);
    if (updated.activeAddress) {
      this.client.setBaseUrl(updated.activeAddress);
    }
    return updated;
  }

  private async reconcileServerIdentity(
    sourceServerId: string,
    realServerId: string,
    patch: {
      name: string;
      activeAddress: string;
      addresses: string[];
      user?: ServerRecord["user"];
    }
  ): Promise<ServerRecord> {
    const servers = await this.getServers();
    const sourceRecord = servers.find((s) => s.serverId === sourceServerId);
    const existingReal = servers.find((s) => s.serverId === realServerId);

    const mergedAddresses = mergeAddresses(
      mergeAddresses(existingReal?.addresses ?? [], sourceRecord?.addresses ?? []),
      patch.addresses
    );

    const reconciled: ServerRecord = {
      serverId: realServerId,
      name: patch.name || existingReal?.name || sourceRecord?.name || constants.session.defaultHeader,
      addresses: mergedAddresses,
      activeAddress: patch.activeAddress || existingReal?.activeAddress || mergedAddresses[0] || "",
      isOfflinePlaceholder: false,
      user: patch.user ?? existingReal?.user ?? sourceRecord?.user,
    };

    const nextServers = servers.filter(
      (s) => s.serverId !== sourceServerId && s.serverId !== realServerId
    );
    nextServers.push(reconciled);

    await this.saveServers(nextServers);
    await this.store.set(STORAGE_CURRENT_SERVER_KEY, realServerId);
    return reconciled;
  }
}
