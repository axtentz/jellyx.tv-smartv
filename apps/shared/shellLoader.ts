import {
  extractSha256FromText,
  isUpdateNewer,
  parseGitHubReleaseListJson,
  parseUpdateManifestJson,
  type AppUpdateInfo,
  type UpdateTargetPlatform,
} from '@jellyx/core';
import type { KeyValueStore, TvPlatformId } from '@jellyx/platform';
import type { UiUpdaterService } from '@jellyx/ui';

export const SHELL_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_UPDATE_REPO = 'axtentz/jellyx.tv-smartv';

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const SHA256_INIT = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function utf8ToBytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
        i += 1;
        continue;
      }
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function toBytes(data: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (typeof data === 'string') {
    return utf8ToBytes(data);
  }
  if (data instanceof Uint8Array) {
    return data;
  }
  return new Uint8Array(data);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    out += (b >>> 4).toString(16) + (b & 0x0f).toString(16);
  }
  return out;
}

/**
 * Pure ES2017 SHA-256 implementation used as fallback when `crypto.subtle`
 * is unavailable (e.g. `file://` origins on Smart TVs or older Chromium builds).
 */
export function sha256HexPure(input: Uint8Array | ArrayBuffer | string): string {
  const bytes = toBytes(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;

  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const h = SHA256_INIT.slice();
  const w = new Int32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) | 0;
    }

    let a = h[0] ?? 0;
    let b = h[1] ?? 0;
    let c = h[2] ?? 0;
    let d = h[3] ?? 0;
    let e = h[4] ?? 0;
    let f = h[5] ?? 0;
    let g = h[6] ?? 0;
    let hh = h[7] ?? 0;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const k = SHA256_K[i] ?? 0;
      const wi = w[i] ?? 0;
      const temp1 = (hh + S1 + ch + k + wi) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    h[0] = ((h[0] ?? 0) + a) | 0;
    h[1] = ((h[1] ?? 0) + b) | 0;
    h[2] = ((h[2] ?? 0) + c) | 0;
    h[3] = ((h[3] ?? 0) + d) | 0;
    h[4] = ((h[4] ?? 0) + e) | 0;
    h[5] = ((h[5] ?? 0) + f) | 0;
    h[6] = ((h[6] ?? 0) + g) | 0;
    h[7] = ((h[7] ?? 0) + hh) | 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += ((h[i] ?? 0) >>> 0).toString(16).padStart(8, '0');
  }
  return hex;
}

/**
 * Computes lowercase SHA-256 hex using Web Crypto `crypto.subtle.digest` when
 * available, falling back to pure ES2017 SHA-256 in `file://` or restricted contexts.
 */
export async function computeSha256Hex(
  input: Uint8Array | ArrayBuffer | string,
  subtleOverride?: SubtleCrypto | null,
): Promise<string> {
  const bytes = toBytes(input);
  const subtle =
    subtleOverride !== undefined
      ? subtleOverride
      : typeof globalThis.crypto !== 'undefined' && globalThis.crypto
        ? globalThis.crypto.subtle
        : undefined;

  if (subtle && typeof subtle.digest === 'function') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await subtle.digest('SHA-256', copy.buffer);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // Fall back to pure ES2017 SHA-256 (common on file:// origins)
    }
  }

  return sha256HexPure(bytes);
}

export interface PersistedShellBundle {
  readonly versionName: string;
  readonly versionCode: number;
  readonly bundleUrl: string;
  readonly sha256: string;
  readonly payload: string;
  readonly savedAtMs: number;
}

interface ShellCheckCacheRecord {
  readonly checkedAtMs: number;
  readonly pendingUpdate: AppUpdateInfo | null;
}

interface BootMarkerRecord {
  readonly versionName: string;
  readonly startedAtMs: number;
}

export interface ShellInstallResult {
  readonly ok: boolean;
  readonly rolledBack: boolean;
  readonly reason:
    | 'installed'
    | 'disabled'
    | 'missing-url'
    | 'manual-install-required'
    | 'download-failed'
    | 'empty-payload'
    | 'sha256-mismatch'
    | 'persist-failed';
  readonly bundle?: PersistedShellBundle;
}

export type ShellFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ShellLoaderConfig {
  readonly platformId: TvPlatformId;
  readonly currentVersionName: string;
  readonly currentVersionCode?: number;
  readonly store: KeyValueStore;
  readonly remoteBundleEnabled?: boolean;
  readonly manifestUrl?: string;
  readonly updateRepo?: string;
  readonly checkIntervalMs?: number;
  readonly fetchFn?: ShellFetchFn;
  readonly nowMs?: () => number;
  readonly subtleCrypto?: SubtleCrypto | null;
}

function defaultFetch(): ShellFetchFn | undefined {
  if (typeof globalThis.fetch !== 'function') return undefined;
  return (input: string, init?: RequestInit) => globalThis.fetch(input, init);
}

function defaultNowMs(): number {
  return Date.now();
}

function mapTargetPlatform(platformId: TvPlatformId): UpdateTargetPlatform {
  if (platformId === 'titan') return 'vidaa';
  return platformId;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function isBinaryPackageUrl(url: string): boolean {
  const clean = url.trim().split('?')[0]?.split('#')[0]?.toLowerCase() ?? '';
  return (
    clean.endsWith('.wgt') ||
    clean.endsWith('.ipk') ||
    clean.endsWith('.apk') ||
    clean.endsWith('.zip')
  );
}

/**
 * Returns `true` when `info` points to a native TV package (`.wgt`/`.ipk`/`.apk`)
 * rather than an auto-installable UTF-8 JS shell bundle.
 */
export function isBinaryPackageUpdate(info: AppUpdateInfo): boolean {
  const bundleUrl = (info.bundleUrl ?? '').trim();
  if (bundleUrl.length > 0 && !isBinaryPackageUrl(bundleUrl)) {
    return false;
  }
  const packageUrl = (info.packageUrl ?? '').trim();
  const downloadUrl = (info.downloadUrl ?? '').trim();
  const apkUrl = (info.apkUrl ?? '').trim();
  return (
    isBinaryPackageUrl(bundleUrl) ||
    isBinaryPackageUrl(packageUrl) ||
    isBinaryPackageUrl(downloadUrl) ||
    isBinaryPackageUrl(apkUrl) ||
    (bundleUrl.length === 0 && packageUrl.length > 0)
  );
}

async function readResponseBytes(response: Response): Promise<Uint8Array> {
  if (typeof response.arrayBuffer === 'function') {
    const buf = await response.arrayBuffer();
    return new Uint8Array(buf);
  }
  const txt = await response.text();
  return utf8ToBytes(txt);
}

/**
 * 24-hour OTA Smart TV Shell-Loader with manifest validation, SHA-256 verification
 * (`crypto.subtle` + pure ES2017 fallback), `KeyValueStore` persistence, and
 * automatic rollback on integrity or boot failures.
 */
export class ShellLoader {
  readonly platformId: TvPlatformId;
  readonly currentVersionName: string;
  readonly currentVersionCode: number;

  private readonly store: KeyValueStore;
  private readonly remoteBundleEnabled: boolean;
  private readonly manifestUrl: string | undefined;
  private readonly updateRepo: string;
  private readonly checkIntervalMs: number;
  private readonly fetchFn: ShellFetchFn | undefined;
  private readonly nowMs: () => number;
  private readonly subtleCrypto: SubtleCrypto | null | undefined;

  private readonly activeBundleKey: string;
  private readonly previousBundleKey: string;
  private readonly lastCheckKey: string;
  private readonly bootMarkerKey: string;

  constructor(config: ShellLoaderConfig) {
    this.platformId = config.platformId;
    this.currentVersionName = config.currentVersionName;
    this.currentVersionCode = config.currentVersionCode ?? 0;
    this.store = config.store;
    this.remoteBundleEnabled = config.remoteBundleEnabled !== false;
    this.manifestUrl =
      config.manifestUrl && config.manifestUrl.trim().length > 0
        ? config.manifestUrl.trim()
        : undefined;
    this.updateRepo =
      config.updateRepo && config.updateRepo.trim().length > 0
        ? config.updateRepo.trim()
        : DEFAULT_UPDATE_REPO;
    this.checkIntervalMs = config.checkIntervalMs ?? SHELL_CHECK_INTERVAL_MS;
    this.fetchFn = config.fetchFn ?? defaultFetch();
    this.nowMs = config.nowMs ?? defaultNowMs;
    this.subtleCrypto = config.subtleCrypto;

    const suffix = config.platformId;
    this.activeBundleKey = `jellyx:shell:active:${suffix}`;
    this.previousBundleKey = `jellyx:shell:previous:${suffix}`;
    this.lastCheckKey = `jellyx:shell:lastCheck:${suffix}`;
    this.bootMarkerKey = `jellyx:shell:booting:${suffix}`;
  }

  isEnabled(): boolean {
    return this.remoteBundleEnabled;
  }

  async getActiveBundle(): Promise<PersistedShellBundle | null> {
    if (!this.remoteBundleEnabled) {
      return null;
    }
    return this.store.get<PersistedShellBundle>(this.activeBundleKey);
  }

  async getPreviousBundle(): Promise<PersistedShellBundle | null> {
    if (!this.remoteBundleEnabled) {
      return null;
    }
    return this.store.get<PersistedShellBundle>(this.previousBundleKey);
  }

  /**
   * Checks for an OTA update if the 24-hour interval has elapsed (or `force` is true).
   * Returns `null` immediately when `remoteBundleEnabled === false`.
   */
  async checkForUpdate(options?: { force?: boolean }): Promise<AppUpdateInfo | null> {
    if (!this.remoteBundleEnabled) {
      return null;
    }

    const now = this.nowMs();
    const force = options?.force === true;

    if (!force) {
      const cached = await this.store.get<ShellCheckCacheRecord>(this.lastCheckKey);
      if (cached && now - cached.checkedAtMs < this.checkIntervalMs) {
        const active = await this.getActiveBundle();
        const baselineName = active ? active.versionName : this.currentVersionName;
        const baselineCode = active ? active.versionCode : this.currentVersionCode;
        if (
          cached.pendingUpdate &&
          isUpdateNewer(
            cached.pendingUpdate.versionCode,
            cached.pendingUpdate.versionName,
            baselineCode,
            baselineName,
          )
        ) {
          return cached.pendingUpdate;
        }
        return null;
      }
    }

    if (!this.fetchFn) {
      return null;
    }

    const target = mapTargetPlatform(this.platformId);
    let updateInfo: AppUpdateInfo | null = null;

    if (this.manifestUrl) {
      updateInfo = await this.fetchManifestUpdate(this.manifestUrl, target);
    } else {
      updateInfo = await this.fetchGitHubReleaseUpdate(target);
    }

    const active = await this.getActiveBundle();
    const baselineName = active ? active.versionName : this.currentVersionName;
    const baselineCode = active ? active.versionCode : this.currentVersionCode;

    const validNewer =
      updateInfo &&
      isUpdateNewer(
        updateInfo.versionCode,
        updateInfo.versionName,
        baselineCode,
        baselineName,
      )
        ? updateInfo
        : null;

    await this.store.set<ShellCheckCacheRecord>(this.lastCheckKey, {
      checkedAtMs: now,
      pendingUpdate: validNewer,
    });

    return validNewer;
  }

  private async fetchManifestUpdate(
    url: string,
    target: UpdateTargetPlatform,
  ): Promise<AppUpdateInfo | null> {
    if (!this.fetchFn) return null;
    try {
      const res = await this.fetchFn(url, { method: 'GET' });
      if (!res.ok) return null;
      const text = await res.text();
      return parseUpdateManifestJson(text, target);
    } catch {
      return null;
    }
  }

  private async fetchGitHubReleaseUpdate(
    target: UpdateTargetPlatform,
  ): Promise<AppUpdateInfo | null> {
    if (!this.fetchFn) return null;
    const apiUrl = `https://api.github.com/repos/${this.updateRepo}/releases`;
    try {
      const res = await this.fetchFn(apiUrl, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return null;
      const text = await res.text();
      const parsed = parseGitHubReleaseListJson(text, target);
      if (!parsed) return null;

      let sha256 = parsed.info.sha256 ?? null;
      if (!sha256 && parsed.sha256Url) {
        try {
          const shaRes = await this.fetchFn(parsed.sha256Url, { method: 'GET' });
          if (shaRes.ok) {
            const shaText = await shaRes.text();
            sha256 = extractSha256FromText(shaText);
          }
        } catch {
          // Non-fatal: continue without sidecar sha256 if fetch fails
        }
      }

      return {
        ...parsed.info,
        sha256,
      };
    } catch {
      return null;
    }
  }

  /**
   * Downloads, verifies SHA-256, and persists a remote shell bundle with automatic rollback.
   */
  async installUpdate(info: AppUpdateInfo): Promise<ShellInstallResult> {
    if (!this.remoteBundleEnabled) {
      return { ok: false, rolledBack: false, reason: 'disabled' };
    }

    if (isBinaryPackageUpdate(info)) {
      return { ok: false, rolledBack: false, reason: 'manual-install-required' };
    }

    const targetUrl = (info.bundleUrl ?? info.downloadUrl ?? '').trim();
    if (!targetUrl) {
      return { ok: false, rolledBack: false, reason: 'missing-url' };
    }

    if (!this.fetchFn) {
      return { ok: false, rolledBack: false, reason: 'download-failed' };
    }

    let bytes: Uint8Array;
    try {
      const res = await this.fetchFn(targetUrl, { method: 'GET' });
      if (!res.ok) {
        return { ok: false, rolledBack: false, reason: 'download-failed' };
      }
      bytes = await readResponseBytes(res);
    } catch {
      return { ok: false, rolledBack: false, reason: 'download-failed' };
    }

    if (bytes.byteLength === 0) {
      return { ok: false, rolledBack: false, reason: 'empty-payload' };
    }

    const actualSha256 = await computeSha256Hex(bytes, this.subtleCrypto);
    if (info.sha256 && info.sha256.trim().length > 0) {
      const expected = info.sha256.trim().toLowerCase();
      if (actualSha256.toLowerCase() !== expected) {
        return { ok: false, rolledBack: false, reason: 'sha256-mismatch' };
      }
    }

    const bundle: PersistedShellBundle = {
      versionName: info.versionName,
      versionCode: info.versionCode,
      bundleUrl: targetUrl,
      sha256: actualSha256,
      payload: decodeUtf8(bytes),
      savedAtMs: this.nowMs(),
    };

    const previous = await this.store.get<PersistedShellBundle>(this.activeBundleKey);
    try {
      if (previous) {
        await this.store.set(this.previousBundleKey, previous);
      }
      await this.store.set(this.activeBundleKey, bundle);
      await this.store.remove(this.bootMarkerKey);
      return { ok: true, rolledBack: false, reason: 'installed', bundle };
    } catch {
      await this.rollback();
      return { ok: false, rolledBack: true, reason: 'persist-failed' };
    }
  }

  /**
   * Marks the active remote bundle as booting; if `markBootSuccess()` is not called
   * before the next startup, `recoverFromPendingBootIfNeeded()` rolls it back automatically.
   */
  async beginBootVerification(): Promise<PersistedShellBundle | null> {
    if (!this.remoteBundleEnabled) {
      return null;
    }
    const active = await this.getActiveBundle();
    if (!active) return null;

    const existingMarker = await this.store.get<BootMarkerRecord>(this.bootMarkerKey);
    if (existingMarker && existingMarker.versionName === active.versionName) {
      // Previous boot never completed `markBootSuccess()` -> automatic rollback!
      await this.rollback();
      return null;
    }

    await this.store.set<BootMarkerRecord>(this.bootMarkerKey, {
      versionName: active.versionName,
      startedAtMs: this.nowMs(),
    });
    return active;
  }

  async markBootSuccess(): Promise<void> {
    if (!this.remoteBundleEnabled) return;
    await this.store.remove(this.bootMarkerKey);
  }

  /**
   * Restores the previous good bundle (or removes the active bundle to fall back
   * to the embedded store shell if no prior bundle exists).
   */
  async rollback(): Promise<PersistedShellBundle | null> {
    if (!this.remoteBundleEnabled) {
      return null;
    }
    const previous = await this.store.get<PersistedShellBundle>(this.previousBundleKey);
    await this.store.remove(this.bootMarkerKey);

    if (previous) {
      await this.store.set(this.activeBundleKey, previous);
      await this.store.remove(this.previousBundleKey);
      return previous;
    }

    await this.store.remove(this.activeBundleKey);
    return null;
  }

  /**
   * Adapts `ShellLoader` to `@jellyx/ui` `UiUpdaterService`.
   */
  toUiUpdaterService(): UiUpdaterService {
    return {
      currentVersionName: this.currentVersionName,
      currentVersionCode: this.currentVersionCode,
      checkForUpdate: (opts?: { force?: boolean }) => this.checkForUpdate(opts),
      installUpdate: async (info: AppUpdateInfo) => {
        const result = await this.installUpdate(info);
        if (
          !result.ok &&
          result.reason !== 'disabled' &&
          result.reason !== 'manual-install-required'
        ) {
          throw new Error(`OTA install failed: ${result.reason}`);
        }
      },
    };
  }
}
