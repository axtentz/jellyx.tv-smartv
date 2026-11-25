import { SESSION_CONSTANTS } from './constants';
import type { SessionAlertEvent, SyncPlayEvent } from './types';

export interface DisplayMessageArgs {
  header?: string | null;
  text?: string | null;
  timeoutMs?: string | number | null;
}

export interface ParsedInboundSocketMessage {
  alertEvent: SessionAlertEvent | null;
  syncPlayEvent: SyncPlayEvent | null;
}

export const CONCURRENT_KEYWORDS: readonly string[] =
  SESSION_CONSTANTS.concurrentKeywords;

/**
 * Checks whether a DisplayMessage header or body indicates a concurrent-stream
 * warning or block using the 15 canonical Jellyx keywords.
 */
export function isConcurrentStreamMessage(header: string, text: string): boolean {
  const lowerHeader = header.toLowerCase();
  const lowerText = text.toLowerCase();
  return CONCURRENT_KEYWORDS.some((keyword) => {
    const lowerKw = keyword.toLowerCase();
    return lowerHeader.indexOf(lowerKw) >= 0 || lowerText.indexOf(lowerKw) >= 0;
  });
}

function parseOptionalInt(value: string | number | null | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) ? parsed : null;
    }
  }
  return null;
}

/**
 * Builds a `DisplayMessage` alert event with default header and concurrent-stream detection.
 */
export function classifyDisplayMessage(
  args: DisplayMessageArgs,
): Extract<SessionAlertEvent, { kind: 'DisplayMessage' }> {
  const rawHeader = args.header ?? '';
  const header =
    rawHeader.trim().length > 0 ? rawHeader : SESSION_CONSTANTS.defaultHeader;
  const text = args.text ?? '';
  const timeoutMs = parseOptionalInt(args.timeoutMs);

  return {
    kind: 'DisplayMessage',
    header,
    text,
    timeoutMs,
    isConcurrentStreamBlock: isConcurrentStreamMessage(header, text),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function containsUnauthorizedToken(message: string): boolean {
  const lower = message.toLowerCase();
  return SESSION_CONSTANTS.unauthorizedTokens.some(
    (token) => lower.indexOf(token.toLowerCase()) >= 0,
  );
}

/**
 * Inspects an error and its `.cause` chain for 401 / Unauthorized / Invalid token markers.
 */
export function isUnauthorizedError(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;

  while (current !== null && current !== undefined && !visited.has(current)) {
    visited.add(current);

    if (typeof current === 'string') {
      if (containsUnauthorizedToken(current)) return true;
      break;
    }

    if (typeof current === 'number') {
      if (current === 401) return true;
      break;
    }

    if (isRecord(current)) {
      if (current.status === 401 || current.statusCode === 401) {
        return true;
      }
      const msg = typeof current.message === 'string' ? current.message : '';
      if (msg && containsUnauthorizedToken(msg)) {
        return true;
      }
      current = current.cause;
      continue;
    }

    break;
  }

  return false;
}

function getStringProp(
  obj: Record<string, unknown>,
  primaryKey: string,
  secondaryKey?: string,
): string | null {
  const val = obj[primaryKey] ?? (secondaryKey ? obj[secondaryKey] : undefined);
  return typeof val === 'string' ? val : null;
}

function getRecordProp(
  obj: Record<string, unknown>,
  primaryKey: string,
  secondaryKey?: string,
): Record<string, unknown> | null {
  const val = obj[primaryKey] ?? (secondaryKey ? obj[secondaryKey] : undefined);
  return isRecord(val) ? val : null;
}

/**
 * Parses an inbound Jellyfin WebSocket JSON payload/object into session alert and SyncPlay events.
 */
export function parseInboundSocketMessage(
  rawMessage: unknown,
): ParsedInboundSocketMessage {
  let msg: unknown = rawMessage;
  if (typeof msg === 'string') {
    if (msg.trim().length === 0) {
      return { alertEvent: null, syncPlayEvent: null };
    }
    try {
      msg = JSON.parse(msg);
    } catch {
      return { alertEvent: null, syncPlayEvent: null };
    }
  }

  if (!isRecord(msg)) {
    return { alertEvent: null, syncPlayEvent: null };
  }

  const messageType = (getStringProp(msg, 'MessageType', 'messageType') ?? '')
    .trim()
    .toLowerCase();
  const data = getRecordProp(msg, 'Data', 'data');
  if (!data) {
    return { alertEvent: null, syncPlayEvent: null };
  }

  if (messageType === 'generalcommand') {
    const commandName = (getStringProp(data, 'Name', 'name') ?? '')
      .trim()
      .toLowerCase();
    if (commandName !== 'displaymessage' && commandName !== 'display_message') {
      return { alertEvent: null, syncPlayEvent: null };
    }
    const args = getRecordProp(data, 'Arguments', 'arguments') ?? {};
    const header = getStringProp(args, 'Header', 'header');
    const text = getStringProp(args, 'Text', 'text');
    const rawTimeout = args.TimeoutMs ?? args.timeoutMs;
    const timeoutMs =
      typeof rawTimeout === 'string' || typeof rawTimeout === 'number'
        ? rawTimeout
        : null;

    return {
      alertEvent: classifyDisplayMessage({ header, text, timeoutMs }),
      syncPlayEvent: null,
    };
  }

  if (messageType === 'playstate') {
    const command = (getStringProp(data, 'Command', 'command') ?? '')
      .trim()
      .toLowerCase();
    if (command === 'stop') {
      return {
        alertEvent: { kind: 'ForceStopPlayback' },
        syncPlayEvent: null,
      };
    }
    return { alertEvent: null, syncPlayEvent: null };
  }

  if (messageType === 'syncplaycommand') {
    const command = getStringProp(data, 'Command', 'command');
    if (!command) {
      return { alertEvent: null, syncPlayEvent: null };
    }
    const rawPos = data.PositionTicks ?? data.positionTicks;
    const positionTicks = parseOptionalInt(
      typeof rawPos === 'string' || typeof rawPos === 'number' ? rawPos : null,
    );
    return {
      alertEvent: null,
      syncPlayEvent: {
        kind: 'Command',
        command,
        positionTicks,
      },
    };
  }

  if (messageType === 'syncplaygroupupdate') {
    const groupId = getStringProp(data, 'GroupId', 'groupId');
    if (!groupId) {
      return { alertEvent: null, syncPlayEvent: null };
    }
    return {
      alertEvent: null,
      syncPlayEvent: {
        kind: 'GroupUpdated',
        groupId,
      },
    };
  }

  return { alertEvent: null, syncPlayEvent: null };
}

/**
 * Exponential WebSocket reconnect backoff (`1_000 ms` -> `30_000 ms` max).
 */
export function computeNextBackoffMs(currentBackoffMs?: number): number {
  if (
    currentBackoffMs === undefined ||
    !Number.isFinite(currentBackoffMs) ||
    currentBackoffMs <= 0
  ) {
    return SESSION_CONSTANTS.initialBackoffMs;
  }
  return Math.min(currentBackoffMs * 2, SESSION_CONSTANTS.maxBackoffMs);
}
