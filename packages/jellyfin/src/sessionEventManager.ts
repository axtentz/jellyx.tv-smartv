import constants from "../../../spec/constants.json";
import type {
  SessionAlert,
  SyncPlayEvent,
  WebSocketFactory,
  WebSocketLike,
} from "./types";

const DEFAULT_KEEP_ALIVE_INTERVAL_MS = 20_000;
const DEFAULT_REVOKED_REASON =
  "Tu sesión fue cerrada o tu acceso fue restringido por un administrador.";

export interface SessionEventManagerConfig {
  baseUrl?: string;
  accessToken?: string;
  deviceId: string;
  webSocketFactory?: WebSocketFactory;
  keepAliveIntervalMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

export interface RawSocketMessage {
  MessageType?: string;
  Data?: Record<string, unknown>;
}

function defaultWebSocketFactory(): WebSocketFactory {
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("Global WebSocket is not available; provide webSocketFactory.");
  }
  return (url: string) => new globalThis.WebSocket(url) as unknown as WebSocketLike;
}

function toWebSocketBaseUrl(httpBaseUrl: string): string {
  const trimmed = httpBaseUrl.trim().replace(/\/+$/, "");
  if (trimmed.toLowerCase().startsWith("https://")) {
    return `wss://${trimmed.slice(8)}`;
  }
  if (trimmed.toLowerCase().startsWith("http://")) {
    return `ws://${trimmed.slice(7)}`;
  }
  if (trimmed.toLowerCase().startsWith("ws://") || trimmed.toLowerCase().startsWith("wss://")) {
    return trimmed;
  }
  return `wss://${trimmed}`;
}

function containsUnauthorizedToken(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  const tokens = constants.session.unauthorizedTokens;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token && lower.includes(token.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const rec = err as { message?: unknown; reason?: unknown; status?: unknown };
    if (typeof rec.message === "string") return rec.message;
    if (typeof rec.reason === "string") return rec.reason;
    if (typeof rec.status === "number") return String(rec.status);
  }
  return "";
}

function isConcurrentBlockText(header: string, text: string): boolean {
  const haystack = `${header}\n${text}`.toLowerCase();
  const keywords = constants.session.concurrentKeywords;
  for (let i = 0; i < keywords.length; i += 1) {
    const keyword = keywords[i];
    if (keyword && haystack.includes(keyword.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function parseTimeoutMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export class SessionEventManager {
  private baseUrl: string;
  private accessToken: string | undefined;
  private readonly deviceId: string;
  private readonly webSocketFactory: WebSocketFactory;
  private readonly keepAliveIntervalMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;

  private readonly alertListeners = new Set<(event: SessionAlert) => void>();
  private readonly syncPlayListeners = new Set<(event: SyncPlayEvent) => void>();

  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private listening = false;
  private suspended = false;
  private currentBackoffMs: number;

  constructor(config: SessionEventManagerConfig) {
    this.baseUrl = config.baseUrl ?? "";
    this.accessToken = config.accessToken;
    this.deviceId = config.deviceId;
    this.webSocketFactory = config.webSocketFactory ?? defaultWebSocketFactory();
    this.keepAliveIntervalMs = config.keepAliveIntervalMs ?? DEFAULT_KEEP_ALIVE_INTERVAL_MS;
    this.initialBackoffMs = config.initialBackoffMs ?? constants.session.initialBackoffMs;
    this.maxBackoffMs = config.maxBackoffMs ?? constants.session.maxBackoffMs;
    this.currentBackoffMs = this.initialBackoffMs;
  }

  setCredentials(baseUrl: string, accessToken: string | undefined): void {
    this.baseUrl = baseUrl;
    this.accessToken = accessToken;
  }

  onAlert(listener: (event: SessionAlert) => void): () => void {
    this.alertListeners.add(listener);
    return () => {
      this.alertListeners.delete(listener);
    };
  }

  onSyncPlay(listener: (event: SyncPlayEvent) => void): () => void {
    this.syncPlayListeners.add(listener);
    return () => {
      this.syncPlayListeners.delete(listener);
    };
  }

  isListening(): boolean {
    return this.listening;
  }

  isSuspended(): boolean {
    return this.suspended;
  }

  getCurrentBackoffMs(): number {
    return this.currentBackoffMs;
  }

  buildSocketUrl(): string {
    if (!this.baseUrl.trim() || !this.accessToken) {
      throw new Error("Cannot build Jellyfin WebSocket URL without baseUrl and accessToken.");
    }
    const wsBase = toWebSocketBaseUrl(this.baseUrl);
    return `${wsBase}/socket?api_key=${encodeURIComponent(this.accessToken)}&deviceId=${encodeURIComponent(this.deviceId)}`;
  }

  start(): void {
    if (this.listening) return;
    if (!this.baseUrl.trim() || !this.accessToken) return;
    this.listening = true;
    this.suspended = false;
    this.currentBackoffMs = this.initialBackoffMs;
    this.connect();
  }

  stop(): void {
    this.listening = false;
    this.suspended = false;
    this.clearTimers();
    this.closeCurrentSocket();
  }

  /**
   * Pauses the WebSocket cleanly when the Smart TV enters Quick Start+ standby.
   */
  suspend(): void {
    if (!this.listening || this.suspended) return;
    this.suspended = true;
    this.clearTimers();
    this.closeCurrentSocket();
  }

  /**
   * Resumes the WebSocket immediately when the Smart TV wakes from standby.
   */
  resume(): void {
    if (!this.listening || !this.suspended) return;
    this.suspended = false;
    this.currentBackoffMs = this.initialBackoffMs;
    this.connect();
  }

  emitSessionRevoked(reason: string = DEFAULT_REVOKED_REASON): void {
    this.emitAlert({ kind: "SessionRevoked", reason });
  }

  handleRawMessage(rawData: string): SessionAlert | null {
    let parsed: RawSocketMessage;
    try {
      parsed = JSON.parse(rawData) as RawSocketMessage;
    } catch {
      return null;
    }
    return this.handleSocketMessage(parsed);
  }

  handleSocketMessage(message: RawSocketMessage): SessionAlert | null {
    const messageType = message.MessageType;
    const data = message.Data;

    if (messageType === "ForceKeepAlive" || messageType === "KeepAlive") {
      if (messageType === "ForceKeepAlive") {
        this.sendKeepAlive();
      }
      return null;
    }

    if (messageType === "GeneralCommand" && data) {
      const name = typeof data.Name === "string" ? data.Name : "";
      if (name !== "DisplayMessage") {
        return null;
      }
      const args = (data.Arguments && typeof data.Arguments === "object"
        ? data.Arguments
        : {}) as Record<string, unknown>;
      const rawHeader = typeof args.Header === "string" ? args.Header.trim() : "";
      const header = rawHeader.length > 0 ? rawHeader : constants.session.defaultHeader;
      const text = typeof args.Text === "string" ? args.Text : "";
      const timeoutMs = parseTimeoutMs(args.TimeoutMs);
      const isConcurrentStreamBlock = isConcurrentBlockText(header, text);

      const alert: SessionAlert = {
        kind: "DisplayMessage",
        header,
        text,
        timeoutMs,
        isConcurrentStreamBlock,
      };
      this.emitAlert(alert);
      return alert;
    }

    if (messageType === "Playstate" && data) {
      const command = typeof data.Command === "string" ? data.Command : "";
      if (command.toLowerCase() === "stop") {
        const alert: SessionAlert = { kind: "ForceStopPlayback" };
        this.emitAlert(alert);
        return alert;
      }
      return null;
    }

    if (messageType === "SyncPlayCommand" && data) {
      const command = typeof data.Command === "string" ? data.Command : "";
      if (command) {
        const positionTicks =
          typeof data.PositionTicks === "number" && Number.isFinite(data.PositionTicks)
            ? data.PositionTicks
            : null;
        const when = typeof data.When === "string" ? data.When : undefined;
        this.emitSyncPlay({
          kind: "Command",
          command,
          positionTicks,
          when,
        });
      }
      return null;
    }

    if (messageType === "SyncPlayGroupUpdate" && data) {
      const groupId = typeof data.GroupId === "string" ? data.GroupId : "";
      if (groupId) {
        const updateType = typeof data.Type === "string" ? data.Type : undefined;
        this.emitSyncPlay({
          kind: "GroupUpdated",
          groupId,
          updateType,
        });
      }
      return null;
    }

    return null;
  }

  private connect(): void {
    if (!this.listening || this.suspended) return;
    if (!this.baseUrl.trim() || !this.accessToken) {
      this.stop();
      return;
    }

    this.clearTimers();
    this.closeCurrentSocket();

    let url: string;
    try {
      url = this.buildSocketUrl();
    } catch {
      this.stop();
      return;
    }

    let ws: WebSocketLike;
    try {
      ws = this.webSocketFactory(url);
    } catch (error) {
      const msg = extractErrorMessage(error);
      if (containsUnauthorizedToken(msg)) {
        this.handleUnauthorized();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws || !this.listening || this.suspended) return;
      this.currentBackoffMs = this.initialBackoffMs;
      this.startKeepAlive();
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws || !this.listening || this.suspended) return;
      this.currentBackoffMs = this.initialBackoffMs;
      if (typeof event.data === "string") {
        this.handleRawMessage(event.data);
      }
    };

    ws.onerror = (event) => {
      if (this.socket !== ws || !this.listening || this.suspended) return;
      const msg = extractErrorMessage(event);
      if (containsUnauthorizedToken(msg)) {
        this.handleUnauthorized();
      }
    };

    ws.onclose = (event) => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.clearKeepAlive();

      if (!this.listening || this.suspended) {
        return;
      }

      const reason = event && typeof event.reason === "string" ? event.reason : "";
      const code = event && typeof event.code === "number" ? event.code : 0;
      if (code === 4001 || code === 1008 || containsUnauthorizedToken(reason)) {
        this.handleUnauthorized();
        return;
      }

      this.scheduleReconnect();
    };
  }

  private handleUnauthorized(): void {
    this.listening = false;
    this.suspended = false;
    this.clearTimers();
    this.closeCurrentSocket();
    this.emitSessionRevoked(DEFAULT_REVOKED_REASON);
  }

  private scheduleReconnect(): void {
    if (!this.listening || this.suspended) return;
    if (this.reconnectTimer !== null) return;

    const delayMs = this.currentBackoffMs;
    this.currentBackoffMs = Math.min(delayMs * 2, this.maxBackoffMs);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.listening && !this.suspended) {
        this.connect();
      }
    }, delayMs);
  }

  private startKeepAlive(): void {
    this.clearKeepAlive();
    if (this.keepAliveIntervalMs <= 0) return;
    this.keepAliveTimer = setInterval(() => {
      this.sendKeepAlive();
    }, this.keepAliveIntervalMs);
  }

  private sendKeepAlive(): void {
    if (this.socket && this.socket.readyState === 1) {
      try {
        this.socket.send(JSON.stringify({ MessageType: "KeepAlive" }));
      } catch {
        // Socket close/error handlers manage reconnection.
      }
    }
  }

  private clearKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearKeepAlive();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeCurrentSocket(): void {
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, "Client closing");
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }

  private emitAlert(event: SessionAlert): void {
    this.alertListeners.forEach((listener) => {
      listener(event);
    });
  }

  private emitSyncPlay(event: SyncPlayEvent): void {
    this.syncPlayListeners.forEach((listener) => {
      listener(event);
    });
  }
}
