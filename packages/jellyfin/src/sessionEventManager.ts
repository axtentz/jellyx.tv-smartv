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
  messageType?: string;
  Data?: Record<string, unknown>;
  data?: Record<string, unknown>;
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
  if (lower.includes("403") || lower.includes("forbidden")) {
    return true;
  }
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
    const rec = err as {
      message?: unknown;
      reason?: unknown;
      status?: unknown;
      statusCode?: unknown;
    };
    if (typeof rec.message === "string") return rec.message;
    if (typeof rec.reason === "string") return rec.reason;
    if (typeof rec.status === "number") return String(rec.status);
    if (typeof rec.statusCode === "number") return String(rec.statusCode);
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
  private onOpenHandler?: () => void;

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

  setOnOpenHandler(handler?: () => void): void {
    this.onOpenHandler = handler;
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
    const rawType =
      typeof message.MessageType === "string"
        ? message.MessageType
        : typeof message.messageType === "string"
          ? message.messageType
          : "";
    const messageType = rawType.trim().toLowerCase();
    const rawData =
      message.Data && typeof message.Data === "object"
        ? message.Data
        : message.data && typeof message.data === "object"
          ? message.data
          : undefined;
    const data = rawData;

    if (messageType === "forcekeepalive" || messageType === "keepalive") {
      if (messageType === "forcekeepalive") {
        this.sendKeepAlive();
      }
      return null;
    }

    if (messageType === "generalcommand" && data) {
      const rawName =
        typeof data.Name === "string"
          ? data.Name
          : typeof data.name === "string"
            ? data.name
            : "";
      const nameLower = rawName.trim().toLowerCase();
      if (nameLower !== "displaymessage" && nameLower !== "display_message") {
        return null;
      }
      const rawArgs =
        data.Arguments && typeof data.Arguments === "object"
          ? data.Arguments
          : data.arguments && typeof data.arguments === "object"
            ? data.arguments
            : {};
      const args = rawArgs as Record<string, unknown>;
      const rawHeader =
        typeof args.Header === "string"
          ? args.Header.trim()
          : typeof args.header === "string"
            ? args.header.trim()
            : "";
      const header = rawHeader.length > 0 ? rawHeader : constants.session.defaultHeader;
      const text =
        typeof args.Text === "string"
          ? args.Text
          : typeof args.text === "string"
            ? args.text
            : "";
      const timeoutMs = parseTimeoutMs(args.TimeoutMs ?? args.timeoutMs);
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

    if (messageType === "playstate" && data) {
      const rawCmd =
        typeof data.Command === "string"
          ? data.Command
          : typeof data.command === "string"
            ? data.command
            : "";
      if (rawCmd.trim().toLowerCase() === "stop") {
        const alert: SessionAlert = { kind: "ForceStopPlayback" };
        this.emitAlert(alert);
        return alert;
      }
      return null;
    }

    if (messageType === "syncplaycommand" && data) {
      const command =
        typeof data.Command === "string"
          ? data.Command
          : typeof data.command === "string"
            ? data.command
            : "";
      if (command) {
        const rawTicks = data.PositionTicks ?? data.positionTicks;
        const positionTicks =
          typeof rawTicks === "number" && Number.isFinite(rawTicks) ? rawTicks : null;
        const when =
          typeof data.When === "string"
            ? data.When
            : typeof data.when === "string"
              ? data.when
              : undefined;
        this.emitSyncPlay({
          kind: "Command",
          command,
          positionTicks,
          when,
        });
      }
      return null;
    }

    if (messageType === "syncplaygroupupdate" && data) {
      const groupId =
        typeof data.GroupId === "string"
          ? data.GroupId
          : typeof data.groupId === "string"
            ? data.groupId
            : "";
      if (groupId) {
        const updateType =
          typeof data.Type === "string"
            ? data.Type
            : typeof data.type === "string"
              ? data.type
              : undefined;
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
      try {
        this.onOpenHandler?.();
      } catch {
        // Ignore handler errors so socket lifecycle stays intact.
      }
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
      if (code === 4001 || code === 4003 || code === 1008 || containsUnauthorizedToken(reason)) {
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
