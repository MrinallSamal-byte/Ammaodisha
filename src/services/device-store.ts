/**
 * Tiny IndexedDB key-value store for data too large (or too binary) for
 * localStorage: the last public data snapshot and an unsent report's photo.
 * Everything is best-effort: when storage is unavailable, reads return null and
 * writes are ignored, so callers never need their own error handling.
 */
const DB_NAME = "ao-device-store";
const STORE = "kv";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      transaction.onabort = transaction.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deviceGet<T>(key: string): Promise<T | null> {
  return ((await run("readonly", (store) => store.get(key))) as T | undefined) ?? null;
}

export async function deviceSet(key: string, value: unknown): Promise<void> {
  await run("readwrite", (store) => store.put(value, key));
}

export async function deviceDelete(key: string): Promise<void> {
  await run("readwrite", (store) => store.delete(key));
}
