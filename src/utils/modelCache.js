/**
 * IndexedDB Local Cache for Parsed SmartPlant .vue Models.
 *
 * Keyed by `${CACHE_SCHEMA_VERSION}::${file.name}::${file.size}::${file.lastModified}`.
 * Stores packed-batch parsed geometry so re-opening small/medium models skips binary parsing.
 * Automatically skips files > 64 MB to prevent browser structured-clone OOM spikes.
 */

const DB_NAME = 'ViewVueModelCache';
const DB_VERSION = 1;
const STORE_NAME = 'models';
const CACHE_SCHEMA_VERSION = 'v5'; // packed batches + Int8 normals
const MAX_CACHED_MODELS = 4;
export const MAX_CACHE_FILE_BYTES = 64 * 1024 * 1024; // 64 MB

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function makeCacheKey(file) {
  return `${CACHE_SCHEMA_VERSION}::${file.name}::${file.size}::${file.lastModified}`;
}

export async function getCachedModel(file) {
  if (!file || file.size > MAX_CACHE_FILE_BYTES) return null;
  try {
    const db = await openDb();
    const key = makeCacheKey(file);
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result?.data || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function setCachedModel(file, vueData) {
  if (!file || file.size > MAX_CACHE_FILE_BYTES) return;
  try {
    const db = await openDb();
    const key = makeCacheKey(file);

    // Evict oldest entries if over limit
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getAllReq = store.getAllKeys();
      getAllReq.onsuccess = () => {
        const keys = getAllReq.result || [];
        if (keys.length >= MAX_CACHED_MODELS) {
          const curReq = store.index('timestamp').openCursor();
          let toDelete = keys.length - MAX_CACHED_MODELS + 1;
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && toDelete > 0) {
              if (cursor.primaryKey !== key) {
                cursor.delete();
                toDelete--;
              }
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        key,
        name: file.name,
        size: file.size,
        timestamp: Date.now(),
        data: vueData,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore quota or private-browsing errors silently
  }
}

export async function clearModelCache() {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
