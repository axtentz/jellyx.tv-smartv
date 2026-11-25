import {
  getGlobalObject,
  normalizeDeepLinkIntent,
  type DocumentLike,
  type GlobalLike,
} from './internal/utils';
import type { DeepLinkIntent, LifecycleCallbacks } from './types';

export interface LifecycleManagerOptions {
  targetWindow?: GlobalLike;
  targetDocument?: DocumentLike;
  parseDeepLink?: (input?: unknown) => DeepLinkIntent | null;
  getRelaunchDeepLink?: () => DeepLinkIntent | null;
  suspendOnBlur?: boolean;
}

/**
 * Coordinates TV/browser lifecycle events (visibilitychange, pagehide, blur, focus,
 * webOSRelaunch, Tizen appcontrol) into deduplicated onSuspend/onResume callbacks.
 */
export class LifecycleManager {
  private readonly win: GlobalLike;
  private readonly doc: DocumentLike | undefined;
  private readonly parseDeepLink: (input?: unknown) => DeepLinkIntent | null;
  private readonly getRelaunchDeepLink?: () => DeepLinkIntent | null;
  private readonly suspendOnBlur: boolean;

  private suspended = false;
  private exited = false;
  private unsubscribers: Array<() => void> = [];

  constructor(options?: LifecycleManagerOptions) {
    this.win = options && options.targetWindow ? options.targetWindow : getGlobalObject();
    this.doc =
      options && options.targetDocument
        ? options.targetDocument
        : this.win.document;
    this.parseDeepLink =
      options && options.parseDeepLink ? options.parseDeepLink : normalizeDeepLinkIntent;
    this.getRelaunchDeepLink = options ? options.getRelaunchDeepLink : undefined;
    this.suspendOnBlur =
      options && typeof options.suspendOnBlur === 'boolean'
        ? options.suspendOnBlur
        : true;
  }

  isSuspended(): boolean {
    return this.suspended;
  }

  bind(callbacks: LifecycleCallbacks): () => void {
    this.dispose();

    const triggerSuspend = (): void => {
      if (this.suspended) {
        return;
      }
      this.suspended = true;
      if (callbacks.onSuspend) {
        Promise.resolve(callbacks.onSuspend()).catch(() => undefined);
      }
    };

    const triggerResume = (intent?: DeepLinkIntent | null): void => {
      if (!this.suspended) {
        return;
      }
      this.suspended = false;
      if (callbacks.onResume) {
        Promise.resolve(callbacks.onResume(intent ?? null)).catch(() => undefined);
      }
    };

    const triggerDeepLinkAndResume = (rawPayload: unknown): void => {
      const intent =
        this.parseDeepLink(rawPayload) ||
        (this.getRelaunchDeepLink ? this.getRelaunchDeepLink() : null);

      if (intent && callbacks.onDeepLink) {
        Promise.resolve(callbacks.onDeepLink(intent)).catch(() => undefined);
      }

      if (this.suspended) {
        triggerResume(intent);
      } else if (callbacks.onResume && intent) {
        Promise.resolve(callbacks.onResume(intent)).catch(() => undefined);
      }
    };

    const triggerExit = (): void => {
      if (this.exited) {
        return;
      }
      this.exited = true;
      triggerSuspend();
      if (callbacks.onExit) {
        Promise.resolve(callbacks.onExit()).catch(() => undefined);
      }
    };

    const addDocListener = (type: string, handler: (event: unknown) => void): void => {
      if (!this.doc || typeof this.doc.addEventListener !== 'function') {
        return;
      }
      this.doc.addEventListener(type, handler);
      this.unsubscribers.push(() => {
        if (this.doc && typeof this.doc.removeEventListener === 'function') {
          this.doc.removeEventListener(type, handler);
        }
      });
    };

    const addWinListener = (type: string, handler: (event: unknown) => void): void => {
      if (!this.win || typeof this.win.addEventListener !== 'function') {
        return;
      }
      this.win.addEventListener(type, handler);
      this.unsubscribers.push(() => {
        if (this.win && typeof this.win.removeEventListener === 'function') {
          this.win.removeEventListener(type, handler);
        }
      });
    };

    addDocListener('visibilitychange', () => {
      if (!this.doc) {
        return;
      }
      const hidden =
        this.doc.hidden === true || this.doc.visibilityState === 'hidden';
      if (hidden) {
        triggerSuspend();
      } else {
        triggerResume(null);
      }
    });

    addDocListener('webOSRelaunch', (event: unknown) => {
      const detail =
        event && typeof event === 'object' && 'detail' in event
          ? (event as { detail?: unknown }).detail
          : undefined;
      triggerDeepLinkAndResume(detail);
    });

    addWinListener('pagehide', () => {
      triggerSuspend();
    });

    addWinListener('pageshow', () => {
      triggerResume(null);
    });

    if (this.suspendOnBlur) {
      addWinListener('blur', () => {
        triggerSuspend();
      });
    }

    addWinListener('focus', () => {
      triggerResume(null);
    });

    addWinListener('appcontrol', (event: unknown) => {
      const detail =
        event && typeof event === 'object' && 'detail' in event
          ? (event as { detail?: unknown }).detail
          : undefined;
      triggerDeepLinkAndResume(detail);
    });

    addWinListener('beforeunload', () => {
      triggerExit();
    });

    return () => {
      this.dispose();
    };
  }

  dispose(): void {
    for (let i = 0; i < this.unsubscribers.length; i += 1) {
      const unsub = this.unsubscribers[i];
      if (unsub) {
        unsub();
      }
    }
    this.unsubscribers = [];
  }
}
