import { getGlobalObject } from './internal/utils';
import type { KeyValueStore } from './types';

interface StoredEnvelope<T> {
  v: T;
  exp: number | null;
}

export interface StoreOptions {
  now?: () => number;
  indexedDB?: IDBFactory;
  localStorage?: Storage;
  prefix?: string;
}

function defaultNow(): number {
  return Date.now();
}

function createEnvelope<T>(value: T, ttlMs: number | undefined, now: () => number): StoredEnvelope<T> {
  const exp = typeof ttlMs === 'number' && isFinite(ttlMs) ? now() + ttlMs : null;
  return { v: value, exp };
}

function isEnvelope(raw: unknown): raw is StoredEnvelope<unknown> {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'v' in raw &&
    'exp' in raw
  );
}

function unwrapEnvelope<T>(
  raw: unknown,
  now: () => number,
): { expired: boolean; value: T | null } {
  if (raw === null || raw === undefined) {
    return { expired: false, value: null };
  }
  if (isEnvelope(raw)) {
    if (typeof raw.exp === 'number' && now() >= raw.exp) {
      return { expired: true, value: null };
    }
    return { expired: false, value: (raw.v as T) ?? null };
  }
  return { expired: false, value: raw as T };
}

/**
 * In-memory KeyValueStore with optional per-key TTL support.
 */
export class MemoryStore implements KeyValueStore {
  private readonly map = new Map<string, StoredEnvelope<unknown>>();
  private readonly now: () => number;

  constructor(options?: Pick<StoreOptions, 'now'>) {
    this.now = options && options.now ? options.now : defaultNow;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const entry = this.map.get(key);
    if (!entry) {
      return null;
    }
    const result = unwrapEnvelope<T>(entry, this.now);
    if (result.expired) {
      this.map.delete(key);
      return null;
    }
    return result.value;
  }

  async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    this.map.set(key, createEnvelope(value, ttlMs, this.now));
  }

  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }

  async clear(): Promise<void> {
    this.map.clear();
  }
}

/**
 * localStorage-backed KeyValueStore with namespaced keys and TTL support.
 */
export class LocalStorageStore implements KeyValueStore {
  private readonly storage: Storage;
  private readonly prefix: string;
  private readonly now: () => number;

  constructor(
    dbName = 'jellyx-store',
    options?: Pick<StoreOptions, 'now' | 'localStorage' | 'prefix'>,
  ) {
    const g = getGlobalObject();
    const resolvedStorage =
      options && options.localStorage ? options.localStorage : g.localStorage;
    if (!resolvedStorage) {
      throw new Error('localStorage is not available');
    }
    this.storage = resolvedStorage;
    this.prefix = options && options.prefix ? options.prefix : `${dbName}:`;
    this.now = options && options.now ? options.now : defaultNow;
  }

  private fullKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const rawStr = this.storage.getItem(this.fullKey(key));
    if (rawStr === null) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(rawStr);
      const unwrapped = unwrapEnvelope<T>(parsed, this.now);
      if (unwrapped.expired) {
        this.storage.removeItem(this.fullKey(key));
        return null;
      }
      return unwrapped.value;
    } catch {
      return null;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    const envelope = createEnvelope(value, ttlMs, this.now);
    this.storage.setItem(this.fullKey(key), JSON.stringify(envelope));
  }

  async remove(key: string): Promise<void> {
    this.storage.removeItem(this.fullKey(key));
  }

  async clear(): Promise<void> {
    const keysToRemove: string[] = [];
    for (let i = 0; i < this.storage.length; i += 1) {
      const k = this.storage.key(i);
      if (k !== null && k.indexOf(this.prefix) === 0) {
        keysToRemove.push(k);
      }
    }
    for (let i = 0; i < keysToRemove.length; i += 1) {
      const k = keysToRemove[i];
      if (k !== undefined) {
        this.storage.removeItem(k);
      }
    }
  }
}

const IDB_STORE_NAME = 'kv';

/**
 * IndexedDB-backed KeyValueStore with optional TTL support.
 */
export class IndexedDbStore implements KeyValueStore {
  private readonly dbName: string;
  private readonly idbFactory: IDBFactory;
  private readonly now: () => number;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(
    dbName = 'jellyx-store',
    options?: Pick<StoreOptions, 'now' | 'indexedDB'>,
  ) {
    const g = getGlobalObject();
    const factory = options && options.indexedDB ? options.indexedDB : g.indexedDB;
    if (!factory || typeof factory.open !== 'function') {
      throw new Error('IndexedDB is not available');
    }
    this.dbName = dbName;
    this.idbFactory = factory;
    this.now = options && options.now ? options.now : defaultNow;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = this.idbFactory.open(this.dbName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
            db.createObjectStore(IDB_STORE_NAME);
          }
        };
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          this.dbPromise = null;
          reject(request.error || new Error('Failed to open IndexedDB'));
        };
      } catch (err) {
        this.dbPromise = null;
        reject(err);
      }
    });
    return this.dbPromise;
  }

  private runTransaction<R>(
    mode: IDBTransactionMode,
    executor: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    return this.openDb().then((db) => {
      return new Promise<R>((resolve, reject) => {
        try {
          const tx = db.transaction(IDB_STORE_NAME, mode);
          const store = tx.objectStore(IDB_STORE_NAME);
          const req = executor(store);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
          tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.runTransaction<unknown>('readonly', (store) => store.get(key));
    if (raw === undefined || raw === null) {
      return null;
    }
    const unwrapped = unwrapEnvelope<T>(raw, this.now);
    if (unwrapped.expired) {
      await this.remove(key).catch(() => undefined);
      return null;
    }
    return unwrapped.value;
  }

  async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    const envelope = createEnvelope(value, ttlMs, this.now);
    await this.runTransaction<IDBValidKey>('readwrite', (store) =>
      store.put(envelope, key),
    );
  }

  async remove(key: string): Promise<void> {
    await this.runTransaction<undefined>('readwrite', (store) => store.delete(key));
  }

  async clear(): Promise<void> {
    await this.runTransaction<undefined>('readwrite', (store) => store.clear());
  }
}

function isLocalStorageUsable(storage: Storage | undefined): storage is Storage {
  if (!storage) {
    return false;
  }
  const probeKey = '__jellyx_storage_probe__';
  try {
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resilient wrapper that transparently falls back if IndexedDB fails asynchronously at runtime.
 */
class ResilientKeyValueStore implements KeyValueStore {
  private primary: KeyValueStore;
  private readonly fallback: KeyValueStore;
  private failedOver = false;

  constructor(primary: KeyValueStore, fallback: KeyValueStore) {
    this.primary = primary;
    this.fallback = fallback;
  }

  private async run<R>(fn: (store: KeyValueStore) => Promise<R>): Promise<R> {
    if (this.failedOver) {
      return fn(this.fallback);
    }
    try {
      return await fn(this.primary);
    } catch {
      this.failedOver = true;
      return fn(this.fallback);
    }
  }

  get<T = unknown>(key: string): Promise<T | null> {
    return this.run((s) => s.get<T>(key));
  }

  set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    return this.run((s) => s.set<T>(key, value, ttlMs));
  }

  remove(key: string): Promise<void> {
    return this.run((s) => s.remove(key));
  }

  clear(): Promise<void> {
    return this.run((s) => s.clear());
  }
}

/**
 * Selects the best available storage backend (IndexedDB -> localStorage -> MemoryStore)
 * without ever throwing in Node or restricted Smart TV webviews.
 */
export function createKeyValueStore(
  dbName = 'jellyx-store',
  options?: StoreOptions,
): KeyValueStore {
  const g = getGlobalObject();
  const idbFactory = options && options.indexedDB ? options.indexedDB : g.indexedDB;
  const localStore =
    options && options.localStorage ? options.localStorage : g.localStorage;
  const nowOpt = options && options.now ? { now: options.now } : undefined;

  const fallbackStore: KeyValueStore = isLocalStorageUsable(localStore)
    ? new LocalStorageStore(dbName, {
        ...nowOpt,
        localStorage: localStore,
        prefix: options && options.prefix,
      })
    : new MemoryStore(nowOpt);

  if (idbFactory && typeof idbFactory.open === 'function') {
    try {
      const idb = new IndexedDbStore(dbName, {
        ...nowOpt,
        indexedDB: idbFactory,
      });
      return new ResilientKeyValueStore(idb, fallbackStore);
    } catch {
      return fallbackStore;
    }
  }

  return fallbackStore;
}
