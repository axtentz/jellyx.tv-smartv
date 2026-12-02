import { afterEach, describe, expect, it, vi } from "vitest";
import constants from "../../../../spec/constants.json";
import sessionFixture from "../../../../spec/fixtures/session-events.json";
import { SessionEventManager } from "../sessionEventManager";
import type { SessionAlert, SyncPlayEvent, WebSocketLike } from "../types";

class MockWebSocket implements WebSocketLike {
  readonly url: string;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: true });
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  triggerClose(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: false });
  }

  triggerError(err: unknown): void {
    this.onerror?.(err);
  }
}

describe("SessionEventManager", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("builds socket URL with wss/ws and api_key + deviceId and sends KeepAlive", () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const manager = new SessionEventManager({
      baseUrl: "https://tv.jellyx.test/",
      accessToken: "tok-123",
      deviceId: "dev-abc",
      keepAliveIntervalMs: 5000,
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    expect(manager.buildSocketUrl()).toBe(
      "wss://tv.jellyx.test/socket?api_key=tok-123&deviceId=dev-abc"
    );

    manager.start();
    expect(sockets.length).toBe(1);
    sockets[0]!.triggerOpen();

    vi.advanceTimersByTime(5000);
    expect(sockets[0]!.sent).toContain(JSON.stringify({ MessageType: "KeepAlive" }));

    manager.stop();
  });

  it("applies exponential backoff 1000 ms -> 30000 ms and resets on open", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const manager = new SessionEventManager({
      baseUrl: "http://192.168.1.10:8096",
      accessToken: "tok",
      deviceId: "d1",
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    manager.start();
    expect(sockets.length).toBe(1);

    const expectedDelays = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (let i = 0; i < expectedDelays.length; i += 1) {
      const delay = expectedDelays[i]!;
      expect(manager.getCurrentBackoffMs()).toBe(delay);
      sockets[sockets.length - 1]!.triggerClose(1006, "Network dropped");
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(sockets.length).toBe(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets.length).toBe(i + 2);
    }

    // Opening resets backoff to 1000 ms
    sockets[sockets.length - 1]!.triggerOpen();
    expect(manager.getCurrentBackoffMs()).toBe(1000);

    manager.stop();
  });

  it("detects all 15 concurrent keywords, ForceStopPlayback, and SyncPlay events", () => {
    const alerts: SessionAlert[] = [];
    const syncEvents: SyncPlayEvent[] = [];
    const manager = new SessionEventManager({
      baseUrl: "https://tv.jellyx.test",
      accessToken: "tok",
      deviceId: "d1",
      webSocketFactory: (url) => new MockWebSocket(url),
    });

    manager.onAlert((a) => alerts.push(a));
    manager.onSyncPlay((e) => syncEvents.push(e));

    // Verify fixture cases
    for (const testCase of sessionFixture.socketMessageCases) {
      const res = manager.handleSocketMessage(testCase.message);
      expect(res).toEqual(testCase.expectedEvent);
    }

    // Verify all 15 keywords from constants.json
    expect(constants.session.concurrentKeywords).toHaveLength(15);
    for (const kw of constants.session.concurrentKeywords) {
      const evt = manager.handleSocketMessage({
        MessageType: "GeneralCommand",
        Data: {
          Name: "DisplayMessage",
          Arguments: {
            Header: "",
            Text: `Mensaje con ${kw.toUpperCase()} detectado`,
          },
        },
      });
      expect(evt).toEqual({
        kind: "DisplayMessage",
        header: "Jellyx.tv",
        text: `Mensaje con ${kw.toUpperCase()} detectado`,
        timeoutMs: null,
        isConcurrentStreamBlock: true,
      });
    }

    // Non-concurrent DisplayMessage
    const normalEvt = manager.handleSocketMessage({
      MessageType: "GeneralCommand",
      Data: {
        Name: "DisplayMessage",
        Arguments: {
          Header: "Info",
          Text: "El servidor se reiniciará pronto",
        },
      },
    });
    expect(normalEvt).toEqual({
      kind: "DisplayMessage",
      header: "Info",
      text: "El servidor se reiniciará pronto",
      timeoutMs: null,
      isConcurrentStreamBlock: false,
    });

    // SyncPlay command & group update
    manager.handleSocketMessage({
      MessageType: "SyncPlayCommand",
      Data: { Command: "Pause", PositionTicks: 12000000 },
    });
    manager.handleSocketMessage({
      MessageType: "SyncPlayGroupUpdate",
      Data: { GroupId: "grp-1", Type: "UserJoined" },
    });
    expect(syncEvents).toEqual([
      { kind: "Command", command: "Pause", positionTicks: 12000000, when: undefined },
      { kind: "GroupUpdated", groupId: "grp-1", updateType: "UserJoined" },
    ]);
    expect(alerts.length).toBeGreaterThan(0);
  });

  it("emits SessionRevoked and stops reconnecting on 401 / Unauthorized / Invalid token", () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const alerts: SessionAlert[] = [];
    const manager = new SessionEventManager({
      baseUrl: "https://tv.jellyx.test",
      accessToken: "tok",
      deviceId: "d1",
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });
    manager.onAlert((a) => alerts.push(a));

    manager.start();
    sockets[0]!.triggerError({ message: "HTTP 401 Unauthorized" });
    expect(alerts[0]).toMatchObject({ kind: "SessionRevoked" });
    expect(manager.isListening()).toBe(false);

    vi.advanceTimersByTime(60_000);
    expect(sockets.length).toBe(1);

    // Also test Invalid token on close reason
    manager.start();
    expect(sockets.length).toBe(2);
    sockets[1]!.triggerClose(1008, "Invalid token");
    expect(alerts[1]).toMatchObject({ kind: "SessionRevoked" });
    expect(manager.isListening()).toBe(false);
  });

  it("handles Quick Start+ suspend() and resume() cleanly", () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const manager = new SessionEventManager({
      baseUrl: "https://tv.jellyx.test",
      accessToken: "tok",
      deviceId: "d1",
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    manager.start();
    sockets[0]!.triggerOpen();
    expect(sockets.length).toBe(1);

    manager.suspend();
    expect(manager.isSuspended()).toBe(true);
    expect(sockets[0]!.closed).toBe(true);

    // No reconnect scheduled while suspended
    vi.advanceTimersByTime(30_000);
    expect(sockets.length).toBe(1);

    manager.resume();
    expect(manager.isSuspended()).toBe(false);
    expect(sockets.length).toBe(2);

    manager.stop();
  });

  it("invokes setOnOpenHandler on initial connect and reconnect, parses case-insensitive payloads, and handles 403/Forbidden", async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const onOpen = vi.fn();
    const alerts: SessionAlert[] = [];

    const manager = new SessionEventManager({
      baseUrl: "https://tv.jellyx.test",
      accessToken: "tok",
      deviceId: "d1",
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });
    manager.setOnOpenHandler(onOpen);
    manager.onAlert((a) => alerts.push(a));

    manager.start();
    sockets[0]!.triggerOpen();
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Reconnect re-invokes onOpen
    sockets[0]!.triggerClose(1006, "Dropped");
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets.length).toBe(2);
    sockets[1]!.triggerOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);

    // Case-insensitive DisplayMessage & Playstate Stop
    const dm = manager.handleSocketMessage({
      messageType: "generalcommand",
      data: {
        name: "display_message",
        arguments: { header: "Aviso", text: "Exceso de pantallas", timeoutMs: "5000" },
      },
    });
    expect(dm).toEqual({
      kind: "DisplayMessage",
      header: "Aviso",
      text: "Exceso de pantallas",
      timeoutMs: 5000,
      isConcurrentStreamBlock: true,
    });

    const stopEvt = manager.handleSocketMessage({
      messageType: "playstate",
      data: { command: "STOP" },
    });
    expect(stopEvt).toEqual({ kind: "ForceStopPlayback" });

    // 403 / Forbidden triggers SessionRevoked and stops reconnecting
    sockets[1]!.triggerClose(4003, "403 Forbidden");
    expect(alerts[alerts.length - 1]).toMatchObject({ kind: "SessionRevoked" });
    expect(manager.isListening()).toBe(false);
  });
});
