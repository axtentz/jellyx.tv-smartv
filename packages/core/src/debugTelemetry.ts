// Pure-JS ES2017 SHA-256 + RFC 2104 HMAC-SHA256 + Debug Telemetry Client (schema 1.0).
// Zero Node or WebCrypto dependencies so it runs on Samsung Tizen Chromium 68 (file://) and browsers.

const EVENTS_PATH = '/v1/events';
const DEFAULT_RING_CAPACITY = 150;
const MAX_LOG_LINE_LEN = 2000;
const MAX_ITEM_NAME_LEN = 256;
const MAX_ERROR_MESSAGE_LEN = 2048;
export const DEFAULT_TELEMETRY_COOLDOWN_MS = 30 * 60 * 1000;

// SHA-256 round constants (first 32 bits of fractional parts of cube roots of first 64 primes)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const HEX = '0123456789abcdef';

function utf8Bytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
        i += 1;
        out.push(
          0xf0 | (c >> 18),
          0x80 | ((c >> 12) & 0x3f),
          0x80 | ((c >> 6) & 0x3f),
          0x80 | (c & 0x3f),
        );
      } else {
        out.push(0xef, 0xbf, 0xbd);
      }
    } else if (c >= 0xd800 && c <= 0xdfff) {
      out.push(0xef, 0xbf, 0xbd);
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? utf8Bytes(input) : input;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i] as number;
    out += HEX[(v >>> 4) & 0x0f] as string;
    out += HEX[v & 0x0f] as string;
  }
  return out;
}

export function sha256Bytes(input: string | Uint8Array): Uint8Array {
  const msg = toBytes(input);
  const len = msg.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg, 0);
  buf[len] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15] as number;
      const y = w[i - 2] as number;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (K[i] as number) + (w[i] as number)) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function sha256Hex(input: string | Uint8Array): string {
  return bytesToHex(sha256Bytes(input));
}

export function hmacSha256Bytes(key: string | Uint8Array, message: string | Uint8Array): Uint8Array {
  let k = toBytes(key);
  if (k.length > 64) {
    k = sha256Bytes(k);
  }
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    const b = i < k.length ? (k[i] as number) : 0;
    ipad[i] = b ^ 0x36;
    opad[i] = b ^ 0x5c;
  }
  const msg = toBytes(message);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(ipad, 0);
  inner.set(msg, 64);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(64 + 32);
  outer.set(opad, 0);
  outer.set(innerHash, 64);
  return sha256Bytes(outer);
}

export function hmacSha256Hex(key: string | Uint8Array, message: string | Uint8Array): string {
  return bytesToHex(hmacSha256Bytes(key, message));
}

export function hashTelemetryDeviceId(rawId: string): string {
  return sha256Hex(rawId).slice(0, 24);
}

function generateUuidV4(randomBytes?: (length: number) => Uint8Array): string {
  if (randomBytes) {
    const b = randomBytes(16);
    b[6] = ((b[6] as number) & 0x0f) | 0x40;
    b[8] = ((b[8] as number) & 0x3f) | 0x80;
    const h = bytesToHex(b);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  let t = Date.now();
  let s = '';
  for (let i = 0; i < 36; i += 1) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      s += '-';
    } else if (i === 14) {
      s += '4';
    } else {
      const r = (t + Math.random() * 16) % 16 | 0;
      t = Math.floor(t / 16);
      s += HEX[i === 19 ? (r & 0x3) | 0x8 : r] as string;
    }
  }
  return s;
}

function formatUtcTimestamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}Z`
  );
}

function formatLogTimestamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  const p3 = (n: number): string => (n < 10 ? `00${n}` : n < 100 ? `0${n}` : `${n}`);
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p3(d.getUTCMilliseconds())}`
  );
}

// --- Sanitizer & Ring Buffer ---

const HEADER_SECRET_REGEX =
  /\b(X-Emby-Token|Authorization|X-JellyXTV-Signature|X-JellyXTV-Secret|X-MediaBrowser-Token)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|(?:Bearer|Basic|Token)\s+[^\s,;]+|[^\s,;]+)/gi;

const QUERY_SECRET_REGEX =
  /([?&](?:api_key|ApiKey|X-Emby-Token|token|password)=)([^&\s]+)/gi;

const JSON_SECRET_REGEX =
  /("(?:api_key|ApiKey|token|password|secret|X-Emby-Token|Authorization|X-JellyXTV-Signature)"\s*:\s*")([^"]*)(")/gi;

export const DebugLogSanitizer = {
  sanitize(input: string): string {
    if (!input) return input;
    let out = input.replace(HEADER_SECRET_REGEX, '$1$2[REDACTED]');
    out = out.replace(QUERY_SECRET_REGEX, '$1[REDACTED]');
    out = out.replace(JSON_SECRET_REGEX, '$1[REDACTED]$3');
    return out;
  },
};

export class SanitizedRingLogBuffer {
  private readonly capacity: number;
  private readonly items: string[] = [];

  constructor(capacity: number = DEFAULT_RING_CAPACITY) {
    this.capacity = capacity > 0 ? capacity : DEFAULT_RING_CAPACITY;
  }

  append(entry: string): void {
    if (!entry) return;
    const lines = entry.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = (lines[i] as string).replace(/\s+$/, '');
      if (!rawLine) continue;
      const bounded =
        rawLine.length > MAX_LOG_LINE_LEN ? `${rawLine.slice(0, MAX_LOG_LINE_LEN)}...` : rawLine;
      const sanitized = DebugLogSanitizer.sanitize(bounded);
      if (this.items.length >= this.capacity) {
        this.items.shift();
      }
      this.items.push(sanitized);
    }
  }

  snapshot(): string[] {
    return this.items.slice();
  }

  clear(): void {
    this.items.length = 0;
  }
}

// --- Circuit Breaker (30m default on 401/403) ---

export interface TelemetryCircuitBreakerOptions {
  readonly cooldownMs?: number;
  readonly loadBlockedUntilMs?: () => number;
  readonly saveBlockedUntilMs?: (untilMs: number) => void;
}

export class TelemetryCircuitBreaker {
  static readonly DEFAULT_COOLDOWN_MS = DEFAULT_TELEMETRY_COOLDOWN_MS;
  private readonly cooldownMs: number;
  private readonly saveBlockedUntilMs: (untilMs: number) => void;
  private blockedUntilMs: number;

  constructor(options: TelemetryCircuitBreakerOptions = {}) {
    this.cooldownMs = options.cooldownMs ?? DEFAULT_TELEMETRY_COOLDOWN_MS;
    this.saveBlockedUntilMs = options.saveBlockedUntilMs ?? (() => undefined);
    const loaded = options.loadBlockedUntilMs ? options.loadBlockedUntilMs() : 0;
    this.blockedUntilMs = typeof loaded === 'number' && isFinite(loaded) ? loaded : 0;
  }

  isOpen(nowMs: number = Date.now()): boolean {
    return nowMs < this.blockedUntilMs;
  }

  remainingCooldownMs(nowMs: number = Date.now()): number {
    const rem = this.blockedUntilMs - nowMs;
    return rem > 0 ? rem : 0;
  }

  remainingCooldownMinutes(nowMs: number = Date.now()): number {
    const rem = this.remainingCooldownMs(nowMs);
    if (rem <= 0) return 0;
    return Math.max(1, Math.floor((rem + 59_999) / 60_000));
  }

  tripOnAuthFailure(nowMs: number = Date.now()): void {
    const until = nowMs + this.cooldownMs;
    this.blockedUntilMs = until;
    this.saveBlockedUntilMs(until);
  }

  reset(): void {
    this.blockedUntilMs = 0;
    this.saveBlockedUntilMs(0);
  }
}

// --- Signer ---

export interface SignedTelemetryHeaders {
  readonly timestampSec: number;
  readonly nonce: string;
  readonly signatureHex: string;
  readonly bodySha256Hex: string;
}

export interface SignTelemetryRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string | Uint8Array;
  readonly secret: string;
  readonly timestampSec?: number;
  readonly nonce?: string;
  readonly randomBytes?: (length: number) => Uint8Array;
}

export const DebugTelemetrySigner = {
  sha256Hex,
  hmacSha256Hex,
  buildCanonical(
    method: string,
    path: string,
    timestampSec: number,
    nonce: string,
    bodySha256Hex: string,
  ): string {
    return `${method}\n${path}\n${timestampSec}\n${nonce}\n${bodySha256Hex}`;
  },
  sign(req: SignTelemetryRequest): SignedTelemetryHeaders {
    const bodySha = sha256Hex(req.body);
    const timestampSec =
      req.timestampSec !== undefined ? req.timestampSec : Math.floor(Date.now() / 1000);
    const nonce = req.nonce !== undefined ? req.nonce : generateUuidV4(req.randomBytes);
    const canonical = DebugTelemetrySigner.buildCanonical(
      req.method,
      req.path,
      timestampSec,
      nonce,
      bodySha,
    );
    const signatureHex = hmacSha256Hex(req.secret, canonical);
    return {
      timestampSec,
      nonce,
      signatureHex,
      bodySha256Hex: bodySha,
    };
  },
};

// --- Types & Client (schema 1.0) ---

export type TelemetrySeverity = 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export interface TelemetryPlaybackContext {
  readonly itemId?: string | null;
  readonly itemName?: string | null;
  readonly playMethod?: string | null;
  readonly videoCodec?: string | null;
  readonly audioCodec?: string | null;
  readonly isDolbyVision?: boolean;
}

export interface TelemetryErrorContext {
  readonly code: string;
  readonly message: string;
  readonly domain: string;
  readonly httpStatus?: number | null;
  readonly isFatal?: boolean;
}

export type TelemetryManualReportResult =
  | { readonly kind: 'sent' }
  | { readonly kind: 'ignored_by_allowlist' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'missing_credentials' }
  | { readonly kind: 'circuit_breaker_open'; readonly remainingMinutes: number }
  | { readonly kind: 'failed'; readonly reason: string };

export interface TelemetryStatus {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly circuitBreakerOpen: boolean;
  readonly remainingCooldownMinutes: number;
  readonly lastResult?: string | null;
}

export interface TelemetryFetchResponse {
  readonly status: number;
  text(): Promise<string>;
}

export type TelemetryFetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<TelemetryFetchResponse>;

export interface DebugTelemetryConfig {
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly keyId: string;
  readonly secret: string;
  readonly platform: string;
  readonly isTv: boolean;
  readonly appVersion: string;
  readonly deviceId?: string;
  readonly deviceName?: string;
  readonly deviceModel?: string;
  readonly os?: string;
  readonly osVersion?: string;
  readonly usernameProvider?: () => Promise<string | null | undefined> | string | null | undefined;
  readonly fetchFn?: TelemetryFetchFn;
  readonly randomBytes?: (length: number) => Uint8Array;
  readonly ringBuffer?: SanitizedRingLogBuffer;
  readonly circuitBreaker?: TelemetryCircuitBreaker;
  readonly nowMs?: () => number;
}

export interface BuildTelemetryPayloadParams {
  readonly severity: TelemetrySeverity;
  readonly eventType: string;
  readonly username?: string | null;
  readonly playback?: TelemetryPlaybackContext | null;
  readonly error?: TelemetryErrorContext | null;
  readonly clientLogs?: readonly string[];
  readonly stacktrace?: string | null;
  readonly eventId?: string;
  readonly timestampUtc?: string;
}

export interface TelemetryEventPayload {
  schema_version: '1.0';
  event_id: string;
  timestamp_utc: string;
  severity: TelemetrySeverity;
  event_type: string;
  app: {
    name: 'JellyXTV';
    version: string;
    platform: string;
    debug_build: true;
    channel: 'debug';
  };
  device: {
    device_id: string;
    device_name: string;
    model: string;
    os: string;
    os_version: string;
    is_tv: boolean;
  };
  user: {
    username: string;
  };
  playback?: {
    item_id?: string;
    item_name?: string;
    play_method?: string;
    video_codec?: string;
    audio_codec?: string;
    is_dolby_vision: boolean;
  };
  error?: {
    code: string;
    message: string;
    domain: string;
    http_status?: number;
    is_fatal: boolean;
  };
  client_logs: string[];
  stacktrace?: string;
}

export class DebugTelemetryClient {
  readonly config: DebugTelemetryConfig;
  readonly ringBuffer: SanitizedRingLogBuffer;
  readonly circuitBreaker: TelemetryCircuitBreaker;
  private readonly nowMs: () => number;
  private readonly fetchFn?: TelemetryFetchFn;
  private readonly randomBytes?: (length: number) => Uint8Array;
  private readonly deviceId: string;
  private authenticatedSessionPingSent = false;
  private lastKnownUsername: string | null = null;
  private lastResult: string | null = null;

  constructor(config: DebugTelemetryConfig) {
    this.config = config;
    this.ringBuffer = config.ringBuffer ?? new SanitizedRingLogBuffer(DEFAULT_RING_CAPACITY);
    this.circuitBreaker = config.circuitBreaker ?? new TelemetryCircuitBreaker();
    this.nowMs = config.nowMs ?? (() => Date.now());
    this.fetchFn = config.fetchFn;
    this.randomBytes = config.randomBytes;
    this.deviceId = config.deviceId ? config.deviceId : 'unknown';
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  isConfigured(): boolean {
    return (
      this.config.baseUrl.trim().length > 0 &&
      this.config.keyId.trim().length > 0 &&
      this.config.secret.trim().length > 0
    );
  }

  getStatus(): TelemetryStatus {
    const now = this.nowMs();
    const open = this.circuitBreaker.isOpen(now);
    return {
      enabled: this.config.enabled,
      configured: this.isConfigured(),
      circuitBreakerOpen: open,
      remainingCooldownMinutes: open ? this.circuitBreaker.remainingCooldownMinutes(now) : 0,
      lastResult: this.lastResult,
    };
  }

  log(level: string, tag: string, message: string): void {
    const safeTag = tag && tag.trim().length > 0 ? tag.trim() : 'Jellyx';
    this.ringBuffer.append(`${formatLogTimestamp(this.nowMs())} ${level}/${safeTag}: ${message}`);
  }

  private async resolveUsernameSafe(): Promise<string | null> {
    if (!this.config.usernameProvider) return this.lastKnownUsername;
    try {
      const resolved = await this.config.usernameProvider();
      if (typeof resolved === 'string' && resolved.trim().length > 0) {
        this.lastKnownUsername = resolved.trim();
        return this.lastKnownUsername;
      }
    } catch {
      // Ignore username lookup errors
    }
    return this.lastKnownUsername;
  }

  buildEventPayload(params: BuildTelemetryPayloadParams): TelemetryEventPayload {
    const username =
      params.username && params.username.trim().length > 0 ? params.username.trim() : 'unknown';
    const logs = params.clientLogs ? params.clientLogs.slice(-DEFAULT_RING_CAPACITY) : [];
    const sanitizedLogs: string[] = [];
    for (let i = 0; i < logs.length; i += 1) {
      sanitizedLogs.push(DebugLogSanitizer.sanitize(logs[i] as string));
    }

    const payload: TelemetryEventPayload = {
      schema_version: '1.0',
      event_id: params.eventId ?? generateUuidV4(this.randomBytes),
      timestamp_utc: params.timestampUtc ?? formatUtcTimestamp(this.nowMs()),
      severity: params.severity,
      event_type: params.eventType,
      app: {
        name: 'JellyXTV',
        version: this.config.appVersion,
        platform: this.config.platform,
        debug_build: true,
        channel: 'debug',
      },
      device: {
        device_id: this.deviceId,
        device_name: this.config.deviceName ?? '',
        model: this.config.deviceModel ?? '',
        os: this.config.os ?? this.config.platform,
        os_version: this.config.osVersion ?? '',
        is_tv: this.config.isTv,
      },
      user: {
        username,
      },
      client_logs: sanitizedLogs,
    };

    if (params.playback) {
      const pb = params.playback;
      const outPb: NonNullable<TelemetryEventPayload['playback']> = {
        is_dolby_vision: Boolean(pb.isDolbyVision),
      };
      if (pb.itemId) outPb.item_id = pb.itemId;
      if (pb.itemName) outPb.item_name = pb.itemName.slice(0, MAX_ITEM_NAME_LEN);
      if (pb.playMethod) outPb.play_method = pb.playMethod;
      if (pb.videoCodec) outPb.video_codec = pb.videoCodec;
      if (pb.audioCodec) outPb.audio_codec = pb.audioCodec;
      payload.playback = outPb;
    }

    if (params.error) {
      const err = params.error;
      const outErr: NonNullable<TelemetryEventPayload['error']> = {
        code: err.code,
        message: DebugLogSanitizer.sanitize(err.message).slice(0, MAX_ERROR_MESSAGE_LEN),
        domain: err.domain,
        is_fatal: Boolean(err.isFatal),
      };
      if (typeof err.httpStatus === 'number' && err.httpStatus >= 100 && err.httpStatus <= 599) {
        outErr.http_status = err.httpStatus;
      }
      payload.error = outErr;
    }

    if (params.stacktrace && params.stacktrace.trim().length > 0) {
      payload.stacktrace = DebugLogSanitizer.sanitize(params.stacktrace);
    }

    return payload;
  }

  buildEventPayloadJson(params: BuildTelemetryPayloadParams): string {
    return JSON.stringify(this.buildEventPayload(params));
  }

  async postEvent(payloadJson: string): Promise<TelemetryManualReportResult> {
    if (!this.config.enabled) {
      this.lastResult = 'disabled';
      return { kind: 'disabled' };
    }
    if (!this.isConfigured()) {
      this.lastResult = 'missing_credentials';
      return { kind: 'missing_credentials' };
    }
    const now = this.nowMs();
    if (this.circuitBreaker.isOpen(now)) {
      const mins = this.circuitBreaker.remainingCooldownMinutes(now);
      this.lastResult = `circuit_breaker_open:${mins}`;
      return { kind: 'circuit_breaker_open', remainingMinutes: mins };
    }
    if (!this.fetchFn) {
      this.lastResult = 'failed:no_fetch';
      return { kind: 'failed', reason: 'fetch unavailable' };
    }

    const signed = DebugTelemetrySigner.sign({
      method: 'POST',
      path: EVENTS_PATH,
      body: payloadJson,
      secret: this.config.secret,
      timestampSec: Math.floor(now / 1000),
      randomBytes: this.randomBytes,
    });

    const base = this.config.baseUrl.replace(/\/+$/, '');
    const url = `${base}${EVENTS_PATH}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-JellyXTV-Key-Id': this.config.keyId,
      'X-JellyXTV-Timestamp': String(signed.timestampSec),
      'X-JellyXTV-Nonce': signed.nonce,
      'X-JellyXTV-Signature': signed.signatureHex,
    };

    try {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers,
        body: payloadJson,
      });

      if (res.status === 200 || res.status === 201 || res.status === 202) {
        let status: string | undefined;
        try {
          const parsed = JSON.parse(await res.text()) as { status?: unknown };
          if (typeof parsed.status === 'string') {
            status = parsed.status.toLowerCase();
          }
        } catch {
          // Non-JSON 2xx still counts as sent
        }
        if (status === 'ignored') {
          this.lastResult = 'ignored_by_allowlist';
          return { kind: 'ignored_by_allowlist' };
        }
        this.lastResult = 'sent';
        return { kind: 'sent' };
      }

      if (res.status === 401 || res.status === 403) {
        this.circuitBreaker.tripOnAuthFailure(this.nowMs());
        const mins = this.circuitBreaker.remainingCooldownMinutes(this.nowMs());
        this.lastResult = `circuit_breaker_open:${mins}`;
        return { kind: 'circuit_breaker_open', remainingMinutes: mins };
      }

      const reason = `HTTP ${res.status}`;
      this.lastResult = `failed:${reason}`;
      return { kind: 'failed', reason };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const reason = DebugLogSanitizer.sanitize(raw);
      this.lastResult = `failed:${reason}`;
      return { kind: 'failed', reason };
    }
  }

  async sendSessionStartPing(
    resolvedUsername?: string | null,
  ): Promise<TelemetryManualReportResult | null> {
    if (!this.config.enabled) return null;
    const username =
      resolvedUsername !== undefined ? resolvedUsername : await this.resolveUsernameSafe();
    const payload = this.buildEventPayloadJson({
      severity: 'INFO',
      eventType: 'debug_session_start',
      username,
      clientLogs: [
        `debug_session_start platform=${this.config.platform} version=${this.config.appVersion} isTv=${this.config.isTv}`,
      ],
    });
    const result = await this.postEvent(payload);
    if (
      username &&
      username.trim().length > 0 &&
      username.toLowerCase() !== 'unknown' &&
      (result.kind === 'sent' || result.kind === 'ignored_by_allowlist')
    ) {
      this.authenticatedSessionPingSent = true;
    }
    return result;
  }

  async notifyUserAuthenticated(): Promise<TelemetryManualReportResult | null> {
    if (!this.config.enabled || this.authenticatedSessionPingSent) return null;
    const username = await this.resolveUsernameSafe();
    if (!username || username.toLowerCase() === 'unknown') return null;
    this.authenticatedSessionPingSent = true;
    const result = await this.sendSessionStartPing(username);
    if (!result || (result.kind !== 'sent' && result.kind !== 'ignored_by_allowlist')) {
      this.authenticatedSessionPingSent = false;
    }
    return result;
  }

  async reportPlaybackError(
    playback: TelemetryPlaybackContext | null,
    error: TelemetryErrorContext,
    stacktrace?: string | null,
  ): Promise<TelemetryManualReportResult | null> {
    if (!this.config.enabled) return null;
    const username = await this.resolveUsernameSafe();
    const payload = this.buildEventPayloadJson({
      severity: error.isFatal ? 'FATAL' : 'ERROR',
      eventType: 'playback_error',
      username,
      playback,
      error,
      clientLogs: this.ringBuffer.snapshot(),
      stacktrace: stacktrace ?? null,
    });
    return this.postEvent(payload);
  }

  async reportError(
    error: TelemetryErrorContext,
    stacktrace?: string | null,
    eventType: string = 'app_error',
  ): Promise<TelemetryManualReportResult | null> {
    if (!this.config.enabled) return null;
    const username = await this.resolveUsernameSafe();
    const payload = this.buildEventPayloadJson({
      severity: error.isFatal ? 'FATAL' : 'ERROR',
      eventType,
      username,
      error,
      clientLogs: this.ringBuffer.snapshot(),
      stacktrace: stacktrace ?? null,
    });
    return this.postEvent(payload);
  }

  async sendManualReport(note?: string): Promise<TelemetryManualReportResult> {
    if (!this.config.enabled) return { kind: 'disabled' };
    if (!this.isConfigured()) return { kind: 'missing_credentials' };
    const now = this.nowMs();
    if (this.circuitBreaker.isOpen(now)) {
      return {
        kind: 'circuit_breaker_open',
        remainingMinutes: this.circuitBreaker.remainingCooldownMinutes(now),
      };
    }
    const username = await this.resolveUsernameSafe();
    const trimmedNote = note ? note.trim() : '';
    const payload = this.buildEventPayloadJson({
      severity: 'INFO',
      eventType: 'manual_debug_report',
      username,
      error: trimmedNote
        ? {
            code: 'MANUAL_REPORT',
            message: trimmedNote,
            domain: 'app',
            isFatal: false,
          }
        : null,
      clientLogs: this.ringBuffer.snapshot(),
    });
    return this.postEvent(payload);
  }
}
