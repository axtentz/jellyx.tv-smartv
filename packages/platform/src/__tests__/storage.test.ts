import { describe, expect, it } from 'vitest';
import {
  createKeyValueStore,
  IndexedDbStore,
  LocalStorageStore,
  MemoryStore,
} from '../storage';

function createMockStorage(throwOnWrite = false): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      if (throwOnWrite) {
        throw new Error('QuotaExceededError');
      }
      data.set(key, value);
    },
  };
}

function createMockIndexedDb(failOpen = false): IDBFactory {
  const stores = new Map<string, Map<IDBValidKey, unknown>>();

  return {
    open(name: string) {
      const request: Record<string, unknown> = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };

      setTimeout(() => {
        if (failOpen) {
          request['error'] = new Error('IDB blocked');
          if (typeof request['onerror'] === 'function') {
            (request['onerror'] as () => void)();
          }
          return;
        }

        if (!stores.has(name)) {
          stores.set(name, new Map());
        }
        const kvMap = stores.get(name)!;

        const db = {
          objectStoreNames: {
            contains: () => true,
          },
          createObjectStore: () => ({}),
          transaction: () => {
            const tx: Record<string, unknown> = {
              onerror: null,
              objectStore: () => ({
                get(key: IDBValidKey) {
                  const req: Record<string, unknown> = {
                    result: kvMap.get(key),
                    onsuccess: null,
                    onerror: null,
                  };
                  setTimeout(() => {
                    if (typeof req['onsuccess'] === 'function') {
                      (req['onsuccess'] as () => void)();
                    }
                  }, 0);
                  return req;
                },
                put(value: unknown, key: IDBValidKey) {
                  kvMap.set(key, value);
                  const req: Record<string, unknown> = {
                    result: key,
                    onsuccess: null,
                    onerror: null,
                  };
                  setTimeout(() => {
                    if (typeof req['onsuccess'] === 'function') {
                      (req['onsuccess'] as () => void)();
                    }
                  }, 0);
                  return req;
                },
                delete(key: IDBValidKey) {
                  kvMap.delete(key);
                  const req: Record<string, unknown> = {
                    result: undefined,
                    onsuccess: null,
                    onerror: null,
                  };
                  setTimeout(() => {
                    if (typeof req['onsuccess'] === 'function') {
                      (req['onsuccess'] as () => void)();
                    }
                  }, 0);
                  return req;
                },
                clear() {
                  kvMap.clear();
                  const req: Record<string, unknown> = {
                    result: undefined,
                    onsuccess: null,
                    onerror: null,
                  };
                  setTimeout(() => {
                    if (typeof req['onsuccess'] === 'function') {
                      (req['onsuccess'] as () => void)();
                    }
                  }, 0);
                  return req;
                },
              }),
            };
            return tx;
          },
        };

        request['result'] = db;
        if (typeof request['onupgradeneeded'] === 'function') {
          (request['onupgradeneeded'] as () => void)();
        }
        if (typeof request['onsuccess'] === 'function') {
          (request['onsuccess'] as () => void)();
        }
      }, 0);

      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe('storage', () => {
  it('MemoryStore supports get/set/remove/clear and TTL expiration', async () => {
    let clock = 1000;
    const store = new MemoryStore({ now: () => clock });

    await store.set('rating:123', { imdb: 8.5 }, 5000);
    expect(await store.get<{ imdb: number }>('rating:123')).toEqual({ imdb: 8.5 });

    clock = 5999;
    expect(await store.get('rating:123')).toEqual({ imdb: 8.5 });

    clock = 6000;
    expect(await store.get('rating:123')).toBeNull();

    await store.set('k1', 'v1');
    await store.set('k2', 'v2');
    await store.remove('k1');
    expect(await store.get('k1')).toBeNull();
    expect(await store.get('k2')).toBe('v2');
    await store.clear();
    expect(await store.get('k2')).toBeNull();
  });

  it('LocalStorageStore scopes keys by dbName prefix and enforces TTL', async () => {
    let clock = 1000;
    const rawStorage = createMockStorage();
    rawStorage.setItem('other:keep', 'yes');

    const store = new LocalStorageStore('jellyx-test', {
      localStorage: rawStorage,
      now: () => clock,
    });

    await store.set('token', 'abc', 1000);
    expect(await store.get('token')).toBe('abc');

    clock = 2500;
    expect(await store.get('token')).toBeNull();

    await store.set('item', 42);
    await store.clear();
    expect(await store.get('item')).toBeNull();
    expect(rawStorage.getItem('other:keep')).toBe('yes');
  });

  it('IndexedDbStore stores, retrieves, expires TTL, and deletes entries', async () => {
    let clock = 1000;
    const mockIdb = createMockIndexedDb();
    const store = new IndexedDbStore('jellyx-idb', {
      indexedDB: mockIdb,
      now: () => clock,
    });

    await store.set('segments:1', { introEndMs: 45000 }, 2000);
    expect(await store.get('segments:1')).toEqual({ introEndMs: 45000 });

    clock = 3500;
    expect(await store.get('segments:1')).toBeNull();

    await store.set('persist', 'ok');
    await store.remove('persist');
    expect(await store.get('persist')).toBeNull();
  });

  it('createKeyValueStore falls back cleanly in Node and when IndexedDB/localStorage fail', async () => {
    // Default Node environment (no IDB, no localStorage) -> MemoryStore
    const nodeStore = createKeyValueStore('node-db');
    await nodeStore.set('hello', 'world');
    expect(await nodeStore.get('hello')).toBe('world');

    // Restricted localStorage + failing IndexedDB -> falls back to MemoryStore without throwing
    const restrictedStore = createKeyValueStore('restricted-db', {
      indexedDB: createMockIndexedDb(true),
      localStorage: createMockStorage(true),
    });
    await restrictedStore.set('safe', 123);
    expect(await restrictedStore.get('safe')).toBe(123);
  });
});
