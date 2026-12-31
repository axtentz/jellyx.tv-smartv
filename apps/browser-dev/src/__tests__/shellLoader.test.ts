import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '@jellyx/platform';
import {
  SHELL_CHECK_INTERVAL_MS,
  ShellLoader,
  computeSha256Hex,
  sha256HexPure,
} from '../../../shared/shellLoader';

function nodeSha256(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/javascript' },
  });
}

describe('shellLoader SHA-256 (ES2017 pure + crypto.subtle fallback)', () => {
  it('matches Node crypto SHA-256 for empty, short, UTF-8, and multi-block payloads', () => {
    const samples: Array<string | Uint8Array> = [
      '',
      'abc',
      'Jellyx.tv Smart TV 0.1.7 — Tizen/webOS/VIDAA',
      'a'.repeat(200),
      new Uint8Array([0, 1, 2, 127, 128, 255, 42, 99, 200]),
    ];

    for (const sample of samples) {
      expect(sha256HexPure(sample)).toBe(nodeSha256(sample));
    }
  });

  it('uses subtle.digest when available and falls back to pure ES2017 on file:// or error', async () => {
    const payload = 'console.log("jellyx-shell");';
    const expected = nodeSha256(payload);

    // 1. Null subtle (simulates file:// insecure origin)
    expect(await computeSha256Hex(payload, null)).toBe(expected);

    // 2. Throwing subtle.digest
    const failingSubtle = {
      digest: vi.fn().mockRejectedValue(new Error('SecurityError')),
    } as unknown as SubtleCrypto;
    expect(await computeSha256Hex(payload, failingSubtle)).toBe(expected);
    expect(failingSubtle.digest).toHaveBeenCalledTimes(1);

    // 3. Working subtle.digest
    const workingSubtle = {
      digest: vi.fn().mockResolvedValue(createHash('sha256').update(payload).digest().buffer),
    } as unknown as SubtleCrypto;
    expect(await computeSha256Hex(payload, workingSubtle)).toBe(expected);
    expect(workingSubtle.digest).toHaveBeenCalledTimes(1);
  });
});

describe('ShellLoader 24h OTA, persistence, and automatic rollback', () => {
  it('respects 24h check TTL and validates newer versions via isUpdateNewer', async () => {
    let clockMs = 1_700_000_000_000;
    const store = new MemoryStore({ now: () => clockMs });
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        tizen: {
          versionName: '0.2.0',
          versionCode: 20,
          bundleUrl: 'https://cdn.jellyx.tv/tizen/bundle-0.2.0.js',
          sha256: nodeSha256('bundle-v0.2.0'),
          releaseNotes: 'Mejoras Tizen',
          mandatory: false,
        },
      }),
    );

    const loader = new ShellLoader({
      platformId: 'tizen',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
      nowMs: () => clockMs,
    });

    const first = await loader.checkForUpdate();
    expect(first?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Within 24h -> cached, no extra fetch
    clockMs += SHELL_CHECK_INTERVAL_MS - 1_000;
    const cached = await loader.checkForUpdate();
    expect(cached?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // After 24h -> fetches again
    clockMs += 2_000;
    const after24h = await loader.checkForUpdate();
    expect(after24h?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('persists verified bundle and rolls back automatically on SHA-256 mismatch', async () => {
    const store = new MemoryStore();
    const v1Payload = 'window.__JELLYX_SHELL__="0.1.8";';
    const v1Sha = nodeSha256(v1Payload);

    const badPayload = 'window.__JELLYX_SHELL__="tampered";';
    const expectedV2Sha = nodeSha256('window.__JELLYX_SHELL__="0.2.0";');

    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('0.1.8')) return textResponse(v1Payload);
      return textResponse(badPayload);
    });

    const loader = new ShellLoader({
      platformId: 'webos',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
      subtleCrypto: null,
    });

    const res1 = await loader.installUpdate({
      versionName: '0.1.8',
      versionCode: 18,
      bundleUrl: 'https://cdn.jellyx.tv/webos/0.1.8.js',
      downloadUrl: 'https://cdn.jellyx.tv/webos/0.1.8.js',
      sha256: v1Sha,
      releaseNotes: '',
      mandatory: false,
    });

    expect(res1.ok).toBe(true);
    expect((await loader.getActiveBundle())?.versionName).toBe('0.1.8');

    // Attempt tampered update -> fails SHA-256 and preserves 0.1.8
    const res2 = await loader.installUpdate({
      versionName: '0.2.0',
      versionCode: 20,
      bundleUrl: 'https://cdn.jellyx.tv/webos/0.2.0.js',
      downloadUrl: 'https://cdn.jellyx.tv/webos/0.2.0.js',
      sha256: expectedV2Sha,
      releaseNotes: '',
      mandatory: false,
    });

    expect(res2.ok).toBe(false);
    expect(res2.rolledBack).toBe(false);
    expect(res2.reason).toBe('sha256-mismatch');
    expect((await loader.getActiveBundle())?.versionName).toBe('0.1.8');
  });

  it('rolls back automatically if a new bundle crashes before markBootSuccess()', async () => {
    const store = new MemoryStore();
    const v1Payload = 'v1-good';
    const v2Payload = 'v2-bad-boot';

    const fetchFn = vi.fn(async (url: string) =>
      textResponse(url.includes('v1') ? v1Payload : v2Payload),
    );

    const loader = new ShellLoader({
      platformId: 'vidaa',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
      subtleCrypto: null,
    });

    await loader.installUpdate({
      versionName: '0.1.8',
      versionCode: 18,
      bundleUrl: 'https://cdn.jellyx.tv/v1.js',
      downloadUrl: 'https://cdn.jellyx.tv/v1.js',
      sha256: nodeSha256(v1Payload),
      releaseNotes: '',
      mandatory: false,
    });
    await loader.beginBootVerification();
    await loader.markBootSuccess();

    await loader.installUpdate({
      versionName: '0.1.9',
      versionCode: 19,
      bundleUrl: 'https://cdn.jellyx.tv/v2.js',
      downloadUrl: 'https://cdn.jellyx.tv/v2.js',
      sha256: nodeSha256(v2Payload),
      releaseNotes: '',
      mandatory: false,
    });

    // Boot 1 with 0.1.9 starts, never calls markBootSuccess()
    const boot1 = await loader.beginBootVerification();
    expect(boot1?.versionName).toBe('0.1.9');

    // Boot 2 detects unfinished boot for 0.1.9 and rolls back to 0.1.8
    const boot2 = await loader.beginBootVerification();
    expect(boot2).toBeNull();
    expect((await loader.getActiveBundle())?.versionName).toBe('0.1.8');
  });

  it('disables all network & bundle operations when remoteBundleEnabled is false', async () => {
    const store = new MemoryStore();
    const fetchFn = vi.fn();

    const loader = new ShellLoader({
      platformId: 'tizen',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      remoteBundleEnabled: false,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
    });

    expect(loader.isEnabled()).toBe(false);
    expect(await loader.checkForUpdate({ force: true })).toBeNull();
    expect(await loader.getActiveBundle()).toBeNull();
    const installRes = await loader.installUpdate({
      versionName: '0.2.0',
      versionCode: 20,
      bundleUrl: 'https://cdn.jellyx.tv/bundle.js',
      downloadUrl: 'https://cdn.jellyx.tv/bundle.js',
      sha256: null,
      releaseNotes: '',
      mandatory: false,
    });
    expect(installRes.ok).toBe(false);
    expect(installRes.reason).toBe('disabled');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('forwards { force: true } in toUiUpdaterService().checkForUpdate(opts) and compares cached pendingUpdate against active bundle', async () => {
    let clockMs = 1_700_000_000_000;
    const store = new MemoryStore({ now: () => clockMs });
    const bundleJs = 'window.__JELLYX_SHELL__="0.2.0";';
    const bundleSha = nodeSha256(bundleJs);

    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('manifest.json')) {
        return jsonResponse({
          tizen: {
            versionName: '0.2.0',
            versionCode: 20,
            bundleUrl: 'https://cdn.jellyx.tv/tizen/bundle-0.2.0.js',
            sha256: bundleSha,
            releaseNotes: 'JS bundle update',
            mandatory: false,
          },
        });
      }
      return textResponse(bundleJs);
    });

    const loader = new ShellLoader({
      platformId: 'tizen',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
      nowMs: () => clockMs,
      subtleCrypto: null,
    });

    const updater = loader.toUiUpdaterService();
    const initial = await updater.checkForUpdate();
    expect(initial?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Within 24h without force -> cached result
    clockMs += 1_000;
    expect((await updater.checkForUpdate())?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Passing { force: true } bypasses 24h cache
    expect((await updater.checkForUpdate({ force: true }))?.versionName).toBe('0.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Install 0.2.0 -> active bundle is now 0.2.0; cached pendingUpdate 0.2.0 must return null
    await updater.installUpdate?.(initial!);
    expect((await loader.getActiveBundle())?.versionName).toBe('0.2.0');
    clockMs += 1_000;
    expect(await updater.checkForUpdate()).toBeNull();
  });

  it('treats binary .wgt/.ipk packageUrl updates as informational manual-install notifications without UTF-8 decoding', async () => {
    const store = new MemoryStore();
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        tizen: {
          versionName: '0.2.5',
          versionCode: 25,
          packageUrl: 'https://github.com/kevinaxelerazo/jellyx.tv/releases/download/v0.2.5/jellyx-tizen.wgt',
          releaseNotes: 'Paquete Tizen .wgt',
          mandatory: false,
        },
        webos: {
          versionName: '0.2.5',
          versionCode: 25,
          packageUrl: 'https://github.com/kevinaxelerazo/jellyx.tv/releases/download/v0.2.5/jellyx-webos.ipk',
          releaseNotes: 'Paquete webOS .ipk',
          mandatory: false,
        },
      }),
    );

    const tizenLoader = new ShellLoader({
      platformId: 'tizen',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
    });

    const wgtUpdate = await tizenLoader.checkForUpdate({ force: true });
    expect(wgtUpdate?.versionName).toBe('0.2.5');
    expect(wgtUpdate?.packageUrl).toContain('.wgt');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // installUpdate must NOT fetch or decode .wgt as UTF-8 JS bundle
    const wgtResult = await tizenLoader.installUpdate(wgtUpdate!);
    expect(wgtResult).toEqual({
      ok: false,
      rolledBack: false,
      reason: 'manual-install-required',
    });
    expect(await tizenLoader.getActiveBundle()).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // toUiUpdaterService().installUpdate resolves cleanly for manual-install packages
    await expect(tizenLoader.toUiUpdaterService().installUpdate?.(wgtUpdate!)).resolves.toBeUndefined();

    // Same for webOS .ipk
    const webosLoader = new ShellLoader({
      platformId: 'webos',
      currentVersionName: '0.1.7',
      currentVersionCode: 17,
      store,
      manifestUrl: 'https://cdn.jellyx.tv/manifest.json',
      fetchFn,
    });
    const ipkUpdate = await webosLoader.checkForUpdate({ force: true });
    expect(ipkUpdate?.packageUrl).toContain('.ipk');
    const ipkResult = await webosLoader.installUpdate(ipkUpdate!);
    expect(ipkResult.reason).toBe('manual-install-required');
    expect(await webosLoader.getActiveBundle()).toBeNull();
  });
});
