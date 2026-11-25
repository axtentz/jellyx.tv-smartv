export interface FailoverResolutionResult<T> {
  server: T | null;
  activeUrl: string | null;
  candidateUrls: string[];
  isOfflineFallback: boolean;
  offlineServerId: string | null;
}

/**
 * Normalizes a Jellyfin server URL by trimming whitespace, lowercasing the scheme
 * (`http`/`https`), and stripping trailing slashes.
 */
export function normalizeServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing.replace(/^(https?):\/\//i, (_, scheme: string) =>
    `${scheme.toLowerCase()}://`,
  );
}

/**
 * Produces an ordered, deduplicated list of candidate server URLs (primary -> secondary -> extras).
 */
export function selectServerFailoverUrls(
  primaryUrl?: string | null,
  fallbackUrl?: string | null,
  extraUrls: readonly string[] = [],
): string[] {
  const rawList: string[] = [];
  if (primaryUrl) rawList.push(primaryUrl);
  if (fallbackUrl) rawList.push(fallbackUrl);
  for (let i = 0; i < extraUrls.length; i += 1) {
    rawList.push(extraUrls[i]!);
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const normalized = normalizeServerUrl(rawList[i]!);
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

// --- Pure ES2017 UTF-8 + MD5 -> RFC 4122 UUIDv3 (matches Java UUID.nameUUIDFromBytes) ---

function utf8Encode(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let codePoint = str.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

const MD5_S: readonly number[] = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K: readonly number[] = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

function md5Bytes(inputBytes: readonly number[]): number[] {
  const padded = [...inputBytes];
  const origBitLen = inputBytes.length * 8;
  padded.push(0x80);
  while (padded.length % 64 !== 56) {
    padded.push(0);
  }
  const lowBits = origBitLen >>> 0;
  const highBits = Math.floor(origBitLen / 0x100000000) >>> 0;
  for (let i = 0; i < 4; i += 1) padded.push((lowBits >>> (i * 8)) & 0xff);
  for (let i = 0; i < 4; i += 1) padded.push((highBits >>> (i * 8)) & 0xff);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padded.length; offset += 64) {
    const M: number[] = [];
    for (let j = 0; j < 16; j += 1) {
      const idx = offset + j * 4;
      M.push(
        (padded[idx]! |
          (padded[idx + 1]! << 8) |
          (padded[idx + 2]! << 16) |
          (padded[idx + 3]! << 24)) >>>
          0,
      );
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i += 1) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (F + A + MD5_K[i]! + M[g]!) >>> 0;
      const s = MD5_S[i]!;
      const rotated = ((sum << s) | (sum >>> (32 - s))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotated) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out: number[] = [];
  const words = [a0, b0, c0, d0];
  for (let w = 0; w < 4; w += 1) {
    const word = words[w]!;
    out.push(
      word & 0xff,
      (word >>> 8) & 0xff,
      (word >>> 16) & 0xff,
      (word >>> 24) & 0xff,
    );
  }
  return out;
}

function toHexByte(b: number): string {
  const hex = (b & 0xff).toString(16);
  return hex.length === 1 ? `0${hex}` : hex;
}

/**
 * Generates a deterministic RFC 4122 UUIDv3 offline placeholder ID matching
 * `UUID.nameUUIDFromBytes("jellyx-seed:<normalizedUrl>")` in `SetupRepositoryImpl.kt`.
 */
export function createDeterministicOfflineServerId(primaryUrl: string): string {
  const normalized = normalizeServerUrl(primaryUrl);
  const digest = md5Bytes(utf8Encode(`jellyx-seed:${normalized}`));
  digest[6] = (digest[6]! & 0x0f) | 0x30; // version 3
  digest[8] = (digest[8]! & 0x3f) | 0x80; // IETF variant

  const hex = digest.map(toHexByte).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Executes primary -> secondary server failover probing and returns a deterministic
 * offline placeholder ID when all candidate URLs are unreachable.
 */
export async function resolveFailoverServer<T>(
  rawUrls: readonly string[],
  probeServer: (url: string) => Promise<T>,
): Promise<FailoverResolutionResult<T>> {
  const candidateUrls = selectServerFailoverUrls(
    rawUrls[0],
    rawUrls[1],
    rawUrls.slice(2),
  );

  if (candidateUrls.length === 0) {
    return {
      server: null,
      activeUrl: null,
      candidateUrls: [],
      isOfflineFallback: false,
      offlineServerId: null,
    };
  }

  for (let i = 0; i < candidateUrls.length; i += 1) {
    const url = candidateUrls[i]!;
    try {
      const server = await probeServer(url);
      return {
        server,
        activeUrl: url,
        candidateUrls,
        isOfflineFallback: false,
        offlineServerId: null,
      };
    } catch {
      // Try next failover candidate
    }
  }

  const primaryUrl = candidateUrls[0]!;
  return {
    server: null,
    activeUrl: primaryUrl,
    candidateUrls,
    isOfflineFallback: true,
    offlineServerId: createDeterministicOfflineServerId(primaryUrl),
  };
}
