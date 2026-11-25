import type {
  AppUpdateInfo,
  AppUpdateManifest,
  ReleaseAsset,
  TvPlatformId,
} from './types';

export type UpdateTargetPlatform = TvPlatformId | 'tv' | 'mobile';

export interface GitHubAssetDto {
  name?: string;
  browser_download_url?: string;
}

export interface GitHubReleaseDto {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubAssetDto[];
}

export interface ParsedGitHubRelease {
  info: AppUpdateInfo;
  sha256Url: string | null;
}

const SHA256_REGEX = /\b[a-fA-F0-9]{64}\b/;
const MANIFEST_PLATFORM_KEYS = ['tv', 'mobile', 'tizen', 'webos', 'vidaa'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePlatform(
  platform: UpdateTargetPlatform | boolean,
): UpdateTargetPlatform {
  if (platform === true) return 'tv';
  if (platform === false) return 'mobile';
  return platform;
}

function stripVersionPrefix(version: string): string {
  const trimmed = version.trim();
  if (trimmed.length > 0 && (trimmed.charAt(0) === 'v' || trimmed.charAt(0) === 'V')) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function parseNumericParts(version: string): number[] {
  const withoutPrefix = stripVersionPrefix(version);
  const dashIdx = withoutPrefix.indexOf('-');
  const core = dashIdx >= 0 ? withoutPrefix.slice(0, dashIdx) : withoutPrefix;
  return core.split('.').map((segment) => {
    const match = /^\d+/.exec(segment);
    if (!match) return 0;
    const parsed = parseInt(match[0], 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
}

/**
 * Compares two semantic version strings (`-1` if remote < current, `0` equal, `1` remote > current).
 */
export function compareSemver(remote: string, current: string): number {
  const remoteParts = parseNumericParts(remote);
  const currentParts = parseNumericParts(current);
  const maxLen = Math.max(remoteParts.length, currentParts.length);

  for (let i = 0; i < maxLen; i += 1) {
    const r = remoteParts[i] ?? 0;
    const c = currentParts[i] ?? 0;
    if (r < c) return -1;
    if (r > c) return 1;
  }
  return 0;
}

/**
 * Returns `true` when remote versionCode or semantic version is newer than current.
 */
export function isUpdateNewer(
  remoteCode: number,
  remoteName: string,
  currentCode: number,
  currentName: string,
): boolean {
  if (remoteCode > 0 && remoteCode > currentCode) {
    return true;
  }
  return compareSemver(remoteName, currentName) > 0;
}

function selectApkForAndroid(
  assets: readonly ReleaseAsset[],
  isTv: boolean,
): ReleaseAsset | null {
  const apkAssets = assets.filter(
    (asset) =>
      asset.name.toLowerCase().endsWith('.apk') &&
      asset.downloadUrl.trim().length > 0,
  );
  if (apkAssets.length === 0) return null;

  const primaryTokens = isTv ? ['tv'] : ['mobile', 'phone'];
  const excludedTokens = isTv ? ['mobile', 'phone'] : ['tv'];

  const exactMatch = apkAssets.find((asset) => {
    const lower = asset.name.toLowerCase();
    return (
      primaryTokens.some((tok) => lower.indexOf(tok) >= 0) &&
      !excludedTokens.some((tok) => lower.indexOf(tok) >= 0)
    );
  });
  if (exactMatch) return exactMatch;

  const primaryMatch = apkAssets.find((asset) => {
    const lower = asset.name.toLowerCase();
    return primaryTokens.some((tok) => lower.indexOf(tok) >= 0);
  });
  if (primaryMatch) return primaryMatch;

  return apkAssets.length === 1 ? apkAssets[0]! : null;
}

function selectPackageOrBundleAsset(
  assets: readonly ReleaseAsset[],
  preferredExt: string | null,
  platformToken: string,
): ReleaseAsset | null {
  const nonSidecarAssets = assets.filter((asset) => {
    const lower = asset.name.toLowerCase();
    return (
      asset.downloadUrl.trim().length > 0 &&
      !lower.endsWith('.sha256') &&
      lower.indexOf('sha256') < 0
    );
  });

  if (preferredExt) {
    const extMatches = nonSidecarAssets.filter((asset) =>
      asset.name.toLowerCase().endsWith(preferredExt),
    );
    if (extMatches.length > 0) {
      const tagged = extMatches.find(
        (asset) => asset.name.toLowerCase().indexOf(platformToken) >= 0,
      );
      return tagged ?? extMatches[0]!;
    }
  }

  return (
    nonSidecarAssets.find(
      (asset) => asset.name.toLowerCase().indexOf(platformToken) >= 0,
    ) ?? null
  );
}

/**
 * Selects the matching release asset for `tizen` (`.wgt`), `webos` (`.ipk`),
 * `vidaa`/`titan`, `browser`, or `tv`/`mobile` (`.apk`).
 */
export function selectAssetForPlatform(
  assets: readonly ReleaseAsset[],
  platform: UpdateTargetPlatform | boolean,
): ReleaseAsset | null {
  const target = normalizePlatform(platform);

  switch (target) {
    case 'tizen':
      return selectPackageOrBundleAsset(assets, '.wgt', 'tizen');
    case 'webos':
      return selectPackageOrBundleAsset(assets, '.ipk', 'webos');
    case 'vidaa':
      return selectPackageOrBundleAsset(assets, null, 'vidaa');
    case 'titan':
      return selectPackageOrBundleAsset(assets, null, 'titan');
    case 'browser':
      return selectPackageOrBundleAsset(assets, null, 'browser');
    case 'tv':
      return selectApkForAndroid(assets, true);
    case 'mobile':
      return selectApkForAndroid(assets, false);
  }
}

/**
 * Selects the `.sha256` sidecar asset corresponding to `assetName`.
 */
export function selectSha256Asset(
  assets: readonly ReleaseAsset[],
  assetName: string,
): ReleaseAsset | null {
  const expectedSidecar = `${assetName}.sha256`.toLowerCase();
  const exact = assets.find(
    (asset) =>
      asset.name.toLowerCase() === expectedSidecar &&
      asset.downloadUrl.trim().length > 0,
  );
  if (exact) return exact;

  return (
    assets.find(
      (asset) =>
        asset.name.toLowerCase().indexOf('sha256') >= 0 &&
        asset.downloadUrl.trim().length > 0,
    ) ?? null
  );
}

export const selectSha256AssetForApk = selectSha256Asset;

/**
 * Extracts a 64-character hex SHA-256 digest from a checksum file or text block.
 */
export function extractSha256FromText(
  text: string,
  assetName?: string | null,
): string | null {
  if (assetName && assetName.trim().length > 0) {
    const lines = text.split(/\r?\n/);
    const lowerAsset = assetName.toLowerCase();
    const matchedLine = lines.find(
      (line) => line.toLowerCase().indexOf(lowerAsset) >= 0,
    );
    if (matchedLine) {
      const lineMatch = SHA256_REGEX.exec(matchedLine);
      if (lineMatch) {
        return lineMatch[0].toLowerCase();
      }
    }
  }

  const fallbackMatch = SHA256_REGEX.exec(text);
  return fallbackMatch ? fallbackMatch[0].toLowerCase() : null;
}

function parsePlatformUpdateEntry(
  raw: unknown,
  platform: UpdateTargetPlatform,
): AppUpdateInfo | null {
  if (!isRecord(raw)) return null;
  const versionName =
    typeof raw.versionName === 'string' ? raw.versionName.trim() : '';
  if (versionName.length === 0) return null;

  const packageUrl =
    typeof raw.packageUrl === 'string' && raw.packageUrl.trim().length > 0
      ? raw.packageUrl.trim()
      : null;
  const bundleUrl =
    typeof raw.bundleUrl === 'string' && raw.bundleUrl.trim().length > 0
      ? raw.bundleUrl.trim()
      : null;
  const apkUrl =
    typeof raw.apkUrl === 'string' && raw.apkUrl.trim().length > 0
      ? raw.apkUrl.trim()
      : null;

  const isAndroid = platform === 'tv' || platform === 'mobile';
  const downloadUrl = isAndroid
    ? apkUrl ?? packageUrl ?? bundleUrl
    : packageUrl ?? bundleUrl ?? apkUrl;

  if (!downloadUrl) return null;

  const versionCode =
    typeof raw.versionCode === 'number' && Number.isFinite(raw.versionCode)
      ? Math.trunc(raw.versionCode)
      : 0;

  const sha256 =
    typeof raw.sha256 === 'string' && raw.sha256.trim().length > 0
      ? raw.sha256.trim().toLowerCase()
      : null;

  const releaseNotes =
    typeof raw.releaseNotes === 'string' ? raw.releaseNotes : '';

  const mandatory = typeof raw.mandatory === 'boolean' ? raw.mandatory : false;

  return {
    versionName,
    versionCode,
    packageUrl,
    bundleUrl,
    apkUrl,
    downloadUrl,
    sha256,
    releaseNotes,
    mandatory,
  };
}

/**
 * Parses a multi-platform or single-platform update manifest JSON payload for `platform`.
 */
export function parseUpdateManifestJson(
  rawJson: string | Record<string, unknown>,
  platform: UpdateTargetPlatform | boolean,
): AppUpdateInfo | null {
  const target = normalizePlatform(platform);
  let parsed: unknown = rawJson;
  if (typeof rawJson === 'string') {
    if (rawJson.trim().length === 0) return null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return null;
    }
  }

  if (!isRecord(parsed)) return null;

  const hasPlatformKeys = MANIFEST_PLATFORM_KEYS.some((key) =>
    Object.prototype.hasOwnProperty.call(parsed, key),
  );
  if (hasPlatformKeys) {
    const manifest = parsed as Record<string, unknown>;
    return parsePlatformUpdateEntry(manifest[target], target);
  }

  return parsePlatformUpdateEntry(parsed, target);
}

/**
 * Parses a full multi-platform `AppUpdateManifest` structure.
 */
export function parseFullUpdateManifest(
  rawJson: string | Record<string, unknown>,
): AppUpdateManifest | null {
  let parsed: unknown = rawJson;
  if (typeof rawJson === 'string') {
    if (rawJson.trim().length === 0) return null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return null;
    }
  }

  if (!isRecord(parsed)) return null;

  const manifest: AppUpdateManifest = {
    tv: parsePlatformUpdateEntry(parsed.tv, 'tv'),
    mobile: parsePlatformUpdateEntry(parsed.mobile, 'mobile'),
    tizen: parsePlatformUpdateEntry(parsed.tizen, 'tizen'),
    webos: parsePlatformUpdateEntry(parsed.webos, 'webos'),
    vidaa: parsePlatformUpdateEntry(parsed.vidaa, 'vidaa'),
  };

  if (
    !manifest.tv &&
    !manifest.mobile &&
    !manifest.tizen &&
    !manifest.webos &&
    !manifest.vidaa
  ) {
    return null;
  }

  return manifest;
}

function mapGitHubRelease(
  release: unknown,
  platform: UpdateTargetPlatform,
): ParsedGitHubRelease | null {
  if (!isRecord(release)) return null;
  if (release.draft === true || release.prerelease === true) {
    return null;
  }

  const rawAssets = Array.isArray(release.assets) ? release.assets : [];
  const mappedAssets: ReleaseAsset[] = [];
  for (let i = 0; i < rawAssets.length; i += 1) {
    const rawAsset = rawAssets[i];
    if (!isRecord(rawAsset)) continue;
    const name = typeof rawAsset.name === 'string' ? rawAsset.name : '';
    const downloadUrl =
      typeof rawAsset.browser_download_url === 'string'
        ? rawAsset.browser_download_url
        : typeof rawAsset.downloadUrl === 'string'
          ? rawAsset.downloadUrl
          : '';
    mappedAssets.push({ name, downloadUrl });
  }

  const asset = selectAssetForPlatform(mappedAssets, platform);
  if (!asset) return null;

  const shaAsset = selectSha256Asset(mappedAssets, asset.name);
  const tagName = typeof release.tag_name === 'string' ? release.tag_name : '';
  const cleanVersionName = stripVersionPrefix(tagName);
  if (cleanVersionName.length === 0) return null;

  const releaseNotes =
    typeof release.body === 'string' ? release.body.trim() : '';

  const isAndroid = platform === 'tv' || platform === 'mobile';
  const info: AppUpdateInfo = {
    versionName: cleanVersionName,
    versionCode: 0,
    apkUrl: isAndroid ? asset.downloadUrl : null,
    packageUrl:
      platform === 'tizen' || platform === 'webos' ? asset.downloadUrl : null,
    bundleUrl:
      platform === 'vidaa' || platform === 'titan' || platform === 'browser'
        ? asset.downloadUrl
        : null,
    downloadUrl: asset.downloadUrl,
    sha256: null,
    releaseNotes,
    mandatory: false,
  };

  return {
    info,
    sha256Url: shaAsset ? shaAsset.downloadUrl : null,
  };
}

/**
 * Parses a single GitHub Release JSON payload for `platform`.
 */
export function parseGitHubReleaseJson(
  rawJson: string | GitHubReleaseDto,
  platform: UpdateTargetPlatform | boolean,
): ParsedGitHubRelease | null {
  const target = normalizePlatform(platform);
  let parsed: unknown = rawJson;
  if (typeof rawJson === 'string') {
    if (rawJson.trim().length === 0) return null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return null;
    }
  }
  return mapGitHubRelease(parsed, target);
}

/**
 * Parses a GitHub Releases list JSON payload, skipping drafts/prereleases and
 * returning the first stable release containing an asset for `platform`.
 */
export function parseGitHubReleaseListJson(
  rawJson: string | readonly GitHubReleaseDto[],
  platform: UpdateTargetPlatform | boolean,
): ParsedGitHubRelease | null {
  const target = normalizePlatform(platform);
  let parsed: unknown = rawJson;
  if (typeof rawJson === 'string') {
    if (rawJson.trim().length === 0) return null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return null;
    }
  }

  if (!Array.isArray(parsed)) return null;
  for (let i = 0; i < parsed.length; i += 1) {
    const mapped = mapGitHubRelease(parsed[i], target);
    if (mapped) return mapped;
  }
  return null;
}
