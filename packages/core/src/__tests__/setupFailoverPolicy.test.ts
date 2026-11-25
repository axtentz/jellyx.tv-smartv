import { describe, expect, it, vi } from 'vitest';
import {
  createDeterministicOfflineServerId,
  normalizeServerUrl,
  resolveFailoverServer,
  selectServerFailoverUrls,
} from '../index';

describe('setupFailoverPolicy', () => {
  it('normalizes server URLs and deduplicates primary -> secondary order', () => {
    expect(normalizeServerUrl('  HTTPS://demo.jellyx.tv///  ')).toBe(
      'https://demo.jellyx.tv',
    );
    expect(normalizeServerUrl('   ')).toBe('');

    expect(
      selectServerFailoverUrls(
        'https://primary.jellyx.tv/',
        'http://192.168.1.50:8096/',
        ['https://primary.jellyx.tv', '', 'http://backup.local/'],
      ),
    ).toEqual([
      'https://primary.jellyx.tv',
      'http://192.168.1.50:8096',
      'http://backup.local',
    ]);
  });

  it('generates deterministic RFC 4122 UUIDv3 placeholder IDs for offline mode', () => {
    const idA = createDeterministicOfflineServerId('https://demo.jellyx.tv/');
    const idB = createDeterministicOfflineServerId('https://demo.jellyx.tv');
    const idOther = createDeterministicOfflineServerId('http://203.0.113.10:8096');

    expect(idA).toBe(idB);
    expect(idA).not.toBe(idOther);
    expect(idA).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('falls back from primary to secondary URL and finally to deterministic offline mode', async () => {
    const probeSuccessOnSecondary = vi.fn(async (url: string) => {
      if (url.indexOf('primary') >= 0) {
        throw new Error('DNS unreachable');
      }
      return { id: 'server-real', url };
    });

    const secondaryResult = await resolveFailoverServer(
      ['https://primary.jellyx.tv/', 'http://203.0.113.10:8096/'],
      probeSuccessOnSecondary,
    );
    expect(secondaryResult.isOfflineFallback).toBe(false);
    expect(secondaryResult.activeUrl).toBe('http://203.0.113.10:8096');
    expect(secondaryResult.server).toEqual({
      id: 'server-real',
      url: 'http://203.0.113.10:8096',
    });
    expect(secondaryResult.offlineServerId).toBeNull();

    const offlineResult = await resolveFailoverServer(
      ['https://primary.jellyx.tv/', 'http://203.0.113.10:8096/'],
      async () => {
        throw new Error('Offline');
      },
    );
    expect(offlineResult.isOfflineFallback).toBe(true);
    expect(offlineResult.server).toBeNull();
    expect(offlineResult.activeUrl).toBe('https://primary.jellyx.tv');
    expect(offlineResult.offlineServerId).toBe(
      createDeterministicOfflineServerId('https://primary.jellyx.tv'),
    );
  });
});
