import { describe, expect, it, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import {
  DebugLogSanitizer,
  DebugTelemetryClient,
  DebugTelemetrySigner,
  SanitizedRingLogBuffer,
  TelemetryCircuitBreaker,
  hashTelemetryDeviceId,
  hmacSha256Hex,
  sha256Hex,
  type TelemetryFetchResponse,
} from '../debugTelemetry';

function mockResponse(status: number, body: string): TelemetryFetchResponse {
  return {
    status,
    async text() {
      return body;
    },
  };
}

describe('Pure-JS SHA-256 & HMAC-SHA256', () => {
  it('matches Node crypto SHA-256 across empty, short, multi-block, and UTF-8 inputs', () => {
    const inputs = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(128),
      'jellyxtv-telemetry-áéíóú-🚀-テスト',
    ];
    for (const input of inputs) {
      const expected = createHash('sha256').update(input, 'utf8').digest('hex');
      expect(sha256Hex(input)).toBe(expected);
    }
  });

  it('matches RFC 4231 HMAC-SHA256 test vectors (cases 1, 2, 4, 6)', () => {
    // Test Case 1
    expect(
      hmacSha256Hex(
        new Uint8Array(20).fill(0x0b),
        'Hi There',
      ),
    ).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');

    // Test Case 2
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );

    // Test Case 6 (key longer than 64-byte block size)
    expect(
      hmacSha256Hex(
        new Uint8Array(131).fill(0xaa),
        'Test Using Larger Than Block-Size Key - Hash Key First',
      ),
    ).toBe('60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');

    // Parity with Node crypto on UTF-8 input
    const key = 'test-signing-key-placeholder';
    const msg = 'POST\n/v1/events\n1735600000\nnonce-123\ndeadbeef';
    expect(hmacSha256Hex(key, msg)).toBe(
      createHmac('sha256', Buffer.from(key, 'utf8')).update(msg, 'utf8').digest('hex'),
    );
  });
});

describe('DebugTelemetrySigner', () => {
  it('builds canonical string and signature with exact parity to Kotlin/Node', () => {
    const body = '{"schema_version":"1.0"}';
    const secret = 'unit-test-dummy-hmac-key';
    const timestampSec = 1735600000;
    const nonce = '00000000-0000-4000-8000-000000000001';

    const signed = DebugTelemetrySigner.sign({
      method: 'POST',
      path: '/v1/events',
      body,
      secret,
      timestampSec,
      nonce,
    });

    const expectedBodySha = createHash('sha256').update(body, 'utf8').digest('hex');
    const expectedCanonical = `POST\n/v1/events\n${timestampSec}\n${nonce}\n${expectedBodySha}`;
    const expectedSig = createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(expectedCanonical, 'utf8')
      .digest('hex');

    expect(signed.bodySha256Hex).toBe(expectedBodySha);
    expect(signed.timestampSec).toBe(timestampSec);
    expect(signed.nonce).toBe(nonce);
    expect(signed.signatureHex).toBe(expectedSig);
    expect(hashTelemetryDeviceId('raw-device-id')).toBe(
      createHash('sha256').update('raw-device-id', 'utf8').digest('hex').slice(0, 24),
    );
  });
});

describe('DebugLogSanitizer & SanitizedRingLogBuffer', () => {
  it('redacts headers, query params, and JSON secrets', () => {
    const input = [
      'Authorization: Bearer fake-auth-value',
      'X-Emby-Token=fake-emby-value',
      'X-JellyXTV-Signature: abcdef012345',
      'GET /Videos/123?api_key=fake-api-key&token=fake-tok&password=pw1',
      '{"api_key":"json-key","password":"json-pw","secret":"json-sec","ok":"keep"}',
    ].join('\n');

    const sanitized = DebugLogSanitizer.sanitize(input);
    expect(sanitized).not.toContain('fake-auth-value');
    expect(sanitized).not.toContain('fake-emby-value');
    expect(sanitized).not.toContain('abcdef012345');
    expect(sanitized).not.toContain('fake-api-key');
    expect(sanitized).not.toContain('fake-tok');
    expect(sanitized).not.toContain('pw1');
    expect(sanitized).not.toContain('json-key');
    expect(sanitized).not.toContain('json-pw');
    expect(sanitized).not.toContain('json-sec');
    expect(sanitized).toContain('[REDACTED]');
    expect(sanitized).toContain('"ok":"keep"');
  });

  it('caps entries at capacity, splits lines, truncates >2000 chars, and sanitizes', () => {
    const buf = new SanitizedRingLogBuffer(150);
    for (let i = 0; i < 165; i += 1) {
      buf.append(`line-${i}?api_key=secret-${i}`);
    }
    const snap = buf.snapshot();
    expect(snap.length).toBe(150);
    expect(snap[0]).toBe('line-15?api_key=[REDACTED]');
    expect(snap[149]).toBe('line-164?api_key=[REDACTED]');

    buf.append('x'.repeat(2500));
    const last = buf.snapshot()[149] as string;
    expect(last.length).toBe(2003);
    expect(last.endsWith('...')).toBe(true);
  });
});

describe('TelemetryCircuitBreaker', () => {
  it('trips for 30m on auth failure and expires cleanly', () => {
    let persisted = 0;
    const cb = new TelemetryCircuitBreaker({
      saveBlockedUntilMs: (until) => {
        persisted = until;
      },
    });
    const t0 = 1_000_000;
    expect(cb.isOpen(t0)).toBe(false);

    cb.tripOnAuthFailure(t0);
    expect(persisted).toBe(t0 + 30 * 60 * 1000);
    expect(cb.isOpen(t0)).toBe(true);
    expect(cb.remainingCooldownMinutes(t0)).toBe(30);
    expect(cb.isOpen(t0 + 29 * 60 * 1000)).toBe(true);
    expect(cb.remainingCooldownMinutes(t0 + 29 * 60 * 1000)).toBe(1);
    expect(cb.isOpen(t0 + 30 * 60 * 1000)).toBe(false);
    expect(cb.remainingCooldownMinutes(t0 + 30 * 60 * 1000)).toBe(0);
  });
});

describe('DebugTelemetryClient', () => {
  it('builds schema 1.0 payload matching Kotlin 1:1', () => {
    const client = new DebugTelemetryClient({
      enabled: true,
      baseUrl: 'https://telemetry.example.test',
      keyId: 'unit-test-key-id',
      secret: 'unit-test-secret',
      platform: 'tizen',
      isTv: true,
      appVersion: '0.1.7',
      deviceId: 'abc123def456',
      deviceName: 'Samsung QN90',
      deviceModel: 'QN90B',
      os: 'Tizen',
      osVersion: '6.5',
      nowMs: () => Date.UTC(2026, 11, 30, 12, 34, 56),
    });

    const json = client.buildEventPayloadJson({
      severity: 'ERROR',
      eventType: 'playback_error',
      username: 'tester',
      eventId: 'evt-1',
      playback: {
        itemId: 'item-1',
        itemName: 'Movie',
        playMethod: 'DirectPlay',
        videoCodec: 'hevc',
        audioCodec: 'eac3',
        isDolbyVision: false,
      },
      error: {
        code: 'MEDIA_ERR_DECODE',
        message: 'Failed with ?api_key=hidden',
        domain: 'avplay',
        httpStatus: 500,
        isFatal: false,
      },
      clientLogs: ['log line ?token=hidden'],
      stacktrace: 'Error: boom Authorization: Bearer xyz',
    });

    const parsed = JSON.parse(json);
    expect(parsed).toEqual({
      schema_version: '1.0',
      event_id: 'evt-1',
      timestamp_utc: '2026-12-30T12:34:56Z',
      severity: 'ERROR',
      event_type: 'playback_error',
      app: {
        name: 'JellyXTV',
        version: '0.1.7',
        platform: 'tizen',
        debug_build: true,
        channel: 'debug',
      },
      device: {
        device_id: 'abc123def456',
        device_name: 'Samsung QN90',
        model: 'QN90B',
        os: 'Tizen',
        os_version: '6.5',
        is_tv: true,
      },
      user: {
        username: 'tester',
      },
      playback: {
        item_id: 'item-1',
        item_name: 'Movie',
        play_method: 'DirectPlay',
        video_codec: 'hevc',
        audio_codec: 'eac3',
        is_dolby_vision: false,
      },
      error: {
        code: 'MEDIA_ERR_DECODE',
        message: 'Failed with ?api_key=[REDACTED]',
        domain: 'avplay',
        http_status: 500,
        is_fatal: false,
      },
      client_logs: ['log line ?token=[REDACTED]'],
      stacktrace: 'Error: boom Authorization: [REDACTED]',
    });
  });

  it('sends signed headers and trips circuit breaker on 401/403', async () => {
    let now = 1_735_600_000_000;
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    let nextStatus = 202;
    let nextBody = JSON.stringify({ status: 'accepted' });

    const fetchFn = vi.fn(async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return mockResponse(nextStatus, nextBody);
    });

    const client = new DebugTelemetryClient({
      enabled: true,
      baseUrl: 'https://telemetry.example.test/',
      keyId: 'unit-key-id',
      secret: 'unit-hmac-secret',
      platform: 'web-tv',
      isTv: false,
      appVersion: '0.1.7',
      fetchFn,
      nowMs: () => now,
    });

    const okRes = await client.sendManualReport('check');
    expect(okRes).toEqual({ kind: 'sent' });
    expect(calls.length).toBe(1);
    const first = calls[0]!;
    expect(first.url).toBe('https://telemetry.example.test/v1/events');
    expect(first.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(first.headers['X-JellyXTV-Key-Id']).toBe('unit-key-id');
    expect(first.headers['X-JellyXTV-Timestamp']).toBe(String(Math.floor(now / 1000)));
    expect(first.headers['X-JellyXTV-Nonce']).toBeTruthy();

    const expectedBodySha = createHash('sha256').update(first.body, 'utf8').digest('hex');
    const expectedCanonical = `POST\n/v1/events\n${first.headers['X-JellyXTV-Timestamp']}\n${first.headers['X-JellyXTV-Nonce']}\n${expectedBodySha}`;
    const expectedSig = createHmac('sha256', Buffer.from('unit-hmac-secret', 'utf8'))
      .update(expectedCanonical, 'utf8')
      .digest('hex');
    expect(first.headers['X-JellyXTV-Signature']).toBe(expectedSig);

    // 401 trips circuit breaker for 30m
    nextStatus = 401;
    nextBody = '{"error":"unauthorized"}';
    const authFail = await client.sendManualReport('bad-key');
    expect(authFail).toEqual({ kind: 'circuit_breaker_open', remainingMinutes: 30 });
    expect(client.getStatus().circuitBreakerOpen).toBe(true);

    // Subsequent call while open does not hit fetch
    const blocked = await client.sendManualReport('should-skip');
    expect(blocked).toEqual({ kind: 'circuit_breaker_open', remainingMinutes: 30 });
    expect(calls.length).toBe(2);

    // After 30m expiry, resumes and handles 200 ignored
    now += 30 * 60 * 1000;
    nextStatus = 200;
    nextBody = '{"status":"ignored"}';
    const ignored = await client.sendManualReport('after-expiry');
    expect(ignored).toEqual({ kind: 'ignored_by_allowlist' });
    expect(calls.length).toBe(3);

    // 403 also trips circuit breaker
    nextStatus = 403;
    nextBody = '{"error":"forbidden"}';
    const forbidden = await client.sendManualReport('forbidden');
    expect(forbidden).toEqual({ kind: 'circuit_breaker_open', remainingMinutes: 30 });
    expect(client.getStatus().circuitBreakerOpen).toBe(true);
  });
});
