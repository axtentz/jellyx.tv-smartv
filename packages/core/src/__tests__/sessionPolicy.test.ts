import { describe, expect, it } from 'vitest';
import sessionFixture from '../../../../spec/fixtures/session-events.json';
import {
  CONCURRENT_KEYWORDS,
  classifyDisplayMessage,
  computeNextBackoffMs,
  isConcurrentStreamMessage,
  isUnauthorizedError,
  parseInboundSocketMessage,
} from '../index';

describe('SessionPolicy (golden fixture + backoff + 401 detection)', () => {
  for (const testCase of sessionFixture.socketMessageCases) {
    it(testCase.name, () => {
      const parsed = parseInboundSocketMessage(testCase.message);
      expect(parsed.alertEvent).toEqual(testCase.expectedEvent);
      expect(parsed.syncPlayEvent).toBeNull();
    });
  }

  it('matches all 15 canonical concurrent keywords case-insensitively', () => {
    expect(CONCURRENT_KEYWORDS).toHaveLength(15);
    for (const kw of CONCURRENT_KEYWORDS) {
      expect(isConcurrentStreamMessage('Alerta', `Motivo: ${kw.toUpperCase()}`)).toBe(
        true,
      );
    }
    expect(
      isConcurrentStreamMessage('Bienvenida', 'Nuevo episodio disponible'),
    ).toBe(false);
  });

  it('falls back to default header Jellyx.tv when header is blank', () => {
    const msg = classifyDisplayMessage({ header: '   ', text: 'Hola', timeoutMs: null });
    expect(msg.header).toBe('Jellyx.tv');
    expect(msg.timeoutMs).toBeNull();
  });

  it('detects 401/Unauthorized/Invalid token across nested error causes', () => {
    const rootCause = new Error('HTTP 401 Unauthorized');
    const wrapper = { message: 'WebSocket failed', cause: rootCause };
    expect(isUnauthorizedError(wrapper)).toBe(true);
    expect(isUnauthorizedError(new Error('Invalid token provided'))).toBe(true);
    expect(isUnauthorizedError({ status: 401 })).toBe(true);
    expect(isUnauthorizedError(new Error('Network timeout'))).toBe(false);

    // Guards against circular cause chains
    const circular: { message: string; cause?: unknown } = { message: 'loop' };
    circular.cause = circular;
    expect(isUnauthorizedError(circular)).toBe(false);
  });

  it('parses SyncPlay commands and group updates', () => {
    const cmd = parseInboundSocketMessage({
      MessageType: 'SyncPlayCommand',
      Data: { Command: 'Seek', PositionTicks: 120000000 },
    });
    expect(cmd.alertEvent).toBeNull();
    expect(cmd.syncPlayEvent).toEqual({
      kind: 'Command',
      command: 'Seek',
      positionTicks: 120000000,
    });

    const group = parseInboundSocketMessage({
      MessageType: 'SyncPlayGroupUpdate',
      Data: { GroupId: 'group-uuid-1' },
    });
    expect(group.syncPlayEvent).toEqual({
      kind: 'GroupUpdated',
      groupId: 'group-uuid-1',
    });
  });

  it('computes exponential backoff capped at 30_000 ms', () => {
    expect(computeNextBackoffMs()).toBe(1000);
    expect(computeNextBackoffMs(1000)).toBe(2000);
    expect(computeNextBackoffMs(2000)).toBe(4000);
    expect(computeNextBackoffMs(16000)).toBe(30000);
    expect(computeNextBackoffMs(30000)).toBe(30000);
  });
});
