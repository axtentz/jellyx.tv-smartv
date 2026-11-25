import constants from "../../../spec/constants.json";
import type { HttpFetchFn } from "./types";

export const DEFAULT_CONSERVATIVE_BPS = constants.networkProbe.defaultConservativeBps;
export const MIN_VALID_PROBE_BYTES = constants.networkProbe.minValidProbeBytes;
export const MAX_PROBE_BYTES = constants.networkProbe.maxProbeBytes;
export const DEFAULT_PROBE_TIMEOUT_MS = constants.networkProbe.timeoutMs;

export interface NavigatorConnectionLike {
  downlink?: number;
  effectiveType?: string;
  type?: string;
}

export interface NetworkBandwidthEstimatorConfig {
  fetchFn?: HttpFetchFn;
  defaultProbeUrl?: string;
  timeoutMs?: number;
  getConnection?: () => NavigatorConnectionLike | undefined;
  nowMs?: () => number;
}

export interface BandwidthProbeOptions {
  probeUrl?: string;
  streamUrl?: string;
  timeoutMs?: number;
}

function defaultFetch(): HttpFetchFn | undefined {
  if (typeof globalThis.fetch !== "function") {
    return undefined;
  }
  return (input: string, init?: RequestInit) => globalThis.fetch(input, init);
}

function defaultGetConnection(): NavigatorConnectionLike | undefined {
  if (typeof globalThis.navigator === "undefined") {
    return undefined;
  }
  const nav = globalThis.navigator as Navigator & {
    connection?: NavigatorConnectionLike;
    mozConnection?: NavigatorConnectionLike;
    webkitConnection?: NavigatorConnectionLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

function defaultNowMs(): number {
  if (typeof globalThis.performance !== "undefined" && typeof globalThis.performance.now === "function") {
    return globalThis.performance.now();
  }
  return Date.now();
}

function isValidProbeTarget(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return lower.startsWith("http://") || lower.startsWith("https://") || trimmed.startsWith("/");
}

function isCellularConnection(conn: NavigatorConnectionLike): boolean {
  const type = (conn.type ?? "").toLowerCase();
  if (type === "cellular") return true;
  const effective = (conn.effectiveType ?? "").toLowerCase();
  return effective === "slow-2g" || effective === "2g" || effective === "3g";
}

async function readUpToMaxBytes(response: Response, maxBytes: number): Promise<number> {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    let totalBytes = 0;
    try {
      while (totalBytes < maxBytes) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (chunk.value) {
          totalBytes += chunk.value.byteLength;
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancel errors after reading enough bytes.
      }
    }
    return Math.min(totalBytes, maxBytes);
  }

  const buffer = await response.arrayBuffer();
  return Math.min(buffer.byteLength, maxBytes);
}

export class NetworkBandwidthEstimator {
  private readonly fetchFn: HttpFetchFn | undefined;
  private readonly defaultProbeUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly getConnection: () => NavigatorConnectionLike | undefined;
  private readonly nowMs: () => number;

  constructor(config: NetworkBandwidthEstimatorConfig = {}) {
    this.fetchFn = config.fetchFn ?? defaultFetch();
    this.defaultProbeUrl = config.defaultProbeUrl;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    this.getConnection = config.getConnection ?? defaultGetConnection;
    this.nowMs = config.nowMs ?? defaultNowMs;
  }

  /**
   * Level 1 passive bandwidth estimation from `navigator.connection.downlink`,
   * capped conservatively at 25 Mbps when unavailable or on cellular links.
   */
  getPassiveBandwidthBps(): number {
    const conn = this.getConnection();
    if (!conn || typeof conn.downlink !== "number" || !Number.isFinite(conn.downlink) || conn.downlink <= 0) {
      return DEFAULT_CONSERVATIVE_BPS;
    }
    const bps = Math.round(conn.downlink * 1_000_000);
    if (isCellularConnection(conn)) {
      return Math.min(bps, DEFAULT_CONSERVATIVE_BPS);
    }
    return bps;
  }

  /**
   * Estimates available bandwidth in bps:
   * 1. Tries Level 2 HTTP Range micro-probe (350 ms, bytes=0-1048575, min 256 KiB),
   *    prioritizing CORS-safe `probeUrl` before `streamUrl`.
   * 2. Falls back cleanly to Level 1 passive estimation on timeout, CORS error,
   *    HTTP failure, or insufficient probe payload.
   */
  async estimateBandwidthBps(options?: BandwidthProbeOptions | string): Promise<number> {
    const passiveBps = this.getPassiveBandwidthBps();
    if (!this.fetchFn) {
      return passiveBps;
    }

    const opts: BandwidthProbeOptions =
      typeof options === "string" ? { streamUrl: options } : options ?? {};

    const candidates: string[] = [];
    const preferredProbeUrl = opts.probeUrl ?? this.defaultProbeUrl;
    if (isValidProbeTarget(preferredProbeUrl)) {
      candidates.push(preferredProbeUrl.trim());
    }
    if (isValidProbeTarget(opts.streamUrl)) {
      const streamTrimmed = opts.streamUrl.trim();
      if (candidates.indexOf(streamTrimmed) === -1) {
        candidates.push(streamTrimmed);
      }
    }

    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    for (let i = 0; i < candidates.length; i += 1) {
      const targetUrl = candidates[i];
      if (!targetUrl) continue;
      const probedBps = await this.measureHttpRangeProbeBps(targetUrl, timeoutMs);
      if (probedBps !== null && probedBps > 0) {
        return probedBps;
      }
    }

    return passiveBps;
  }

  private async measureHttpRangeProbeBps(url: string, timeoutMs: number): Promise<number | null> {
    if (!this.fetchFn) return null;

    const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    if (controller && timeoutMs > 0) {
      timerId = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
    }

    const startMs = this.nowMs();
    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: {
          Range: `bytes=0-${MAX_PROBE_BYTES - 1}`,
        },
        signal: controller ? controller.signal : undefined,
      });

      if (!response.ok) {
        return null;
      }

      const totalBytes = await readUpToMaxBytes(response, MAX_PROBE_BYTES);
      if (totalBytes < MIN_VALID_PROBE_BYTES) {
        return null;
      }

      const elapsedMs = Math.max(this.nowMs() - startMs, 1);
      return Math.round((totalBytes * 8 * 1000) / elapsedMs);
    } catch {
      return null;
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  }
}
