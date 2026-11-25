import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONSERVATIVE_BPS,
  MIN_VALID_PROBE_BYTES,
  NetworkBandwidthEstimator,
} from "../networkBandwidthEstimator";
import type { HttpFetchFn } from "../types";

describe("NetworkBandwidthEstimator", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses Level 1 passive navigator.connection.downlink and caps cellular or missing at 25 Mbps", () => {
    const missingEstimator = new NetworkBandwidthEstimator({
      getConnection: () => undefined,
    });
    expect(missingEstimator.getPassiveBandwidthBps()).toBe(DEFAULT_CONSERVATIVE_BPS);

    const wifiEstimator = new NetworkBandwidthEstimator({
      getConnection: () => ({ downlink: 85, type: "wifi", effectiveType: "4g" }),
    });
    expect(wifiEstimator.getPassiveBandwidthBps()).toBe(85_000_000);

    const cellularEstimator = new NetworkBandwidthEstimator({
      getConnection: () => ({ downlink: 70, type: "cellular", effectiveType: "4g" }),
    });
    expect(cellularEstimator.getPassiveBandwidthBps()).toBe(25_000_000);
  });

  it("prioritizes CORS-safe probeUrl before streamUrl and measures valid >= 256 KiB HTTP Range probe", async () => {
    const calledUrls: string[] = [];
    const seenHeaders: Array<HeadersInit | undefined> = [];
    let tickMs = 1000;

    const fetchMock: HttpFetchFn = async (url, init) => {
      calledUrls.push(url);
      seenHeaders.push(init?.headers);
      tickMs += 100; // 100 ms elapsed for 524,288 bytes -> ~41.94 Mbps
      return new Response(new Uint8Array(524_288), { status: 206 });
    };

    const estimator = new NetworkBandwidthEstimator({
      defaultProbeUrl: "/jellyx/probe",
      fetchFn: fetchMock,
      getConnection: () => ({ downlink: 10, type: "wifi" }),
      nowMs: () => tickMs,
    });

    const bps = await estimator.estimateBandwidthBps({
      streamUrl: "https://cdn.jellyx.test/movie.mkv",
    });

    expect(calledUrls).toEqual(["/jellyx/probe"]);
    expect((seenHeaders[0] as Record<string, string>).Range).toBe("bytes=0-1048575");
    expect(bps).toBe(Math.round((524_288 * 8 * 1000) / 100));
  });

  it("falls back cleanly to passive estimate on CORS error, insufficient bytes (< 256 KiB), or 350 ms timeout", async () => {
    // 1. CORS TypeError on both probeUrl and streamUrl -> falls back to passive
    const corsCalls: string[] = [];
    const corsEstimator = new NetworkBandwidthEstimator({
      fetchFn: async (url) => {
        corsCalls.push(url);
        throw new TypeError("Failed to fetch (CORS)");
      },
      getConnection: () => ({ downlink: 40, type: "ethernet" }),
    });
    const corsBps = await corsEstimator.estimateBandwidthBps({
      probeUrl: "/jellyx/probe",
      streamUrl: "https://other.jellyx.test/stream",
    });
    expect(corsCalls).toEqual(["/jellyx/probe", "https://other.jellyx.test/stream"]);
    expect(corsBps).toBe(40_000_000);

    // 2. Insufficient bytes (< 256 KiB) -> falls back to passive
    const smallEstimator = new NetworkBandwidthEstimator({
      fetchFn: async () => new Response(new Uint8Array(MIN_VALID_PROBE_BYTES - 1), { status: 206 }),
      getConnection: () => undefined,
    });
    const smallBps = await smallEstimator.estimateBandwidthBps({
      probeUrl: "/jellyx/probe",
    });
    expect(smallBps).toBe(DEFAULT_CONSERVATIVE_BPS);

    // 3. 350 ms timeout via AbortController -> falls back to passive
    vi.useFakeTimers();
    const slowEstimator = new NetworkBandwidthEstimator({
      fetchFn: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
      getConnection: () => ({ downlink: 18, type: "wifi" }),
    });

    const slowPromise = slowEstimator.estimateBandwidthBps({
      probeUrl: "/jellyx/probe",
    });
    await vi.advanceTimersByTimeAsync(350);
    await expect(slowPromise).resolves.toBe(18_000_000);
  });
});
