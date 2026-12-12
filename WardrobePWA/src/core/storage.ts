/**
 * 本地存储：IndexedDB。
 *
 * 全部数据留在设备上，不上传任何服务器。
 * 照片以 data URL 形式存 IndexedDB，避免撑爆 localStorage 的 5MB 限制。
 */

import type { ClothingItem, Outfit, WearLog } from './types.js';

const DB_NAME = 'wardrobe';
const DB_VERSION = 1;

const STORE_ITEMS = 'items';
const STORE_OUTFITS = 'outfits';
const STORE_LOGS = 'logs';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ITEMS)) {
        db.createObjectStore(STORE_ITEMS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OUTFITS)) {
        db.createObjectStore(STORE_OUTFITS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_LOGS)) {
        db.createObjectStore(STORE_LOGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function tx<T>(
  store: string, mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = fn(transaction.objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// ---------------------------------------------------------------------------
// 单品
// ---------------------------------------------------------------------------

export async function getAllItems(): Promise<ClothingItem[]> {
  return await tx<ClothingItem[]>(STORE_ITEMS, 'readonly', (s) => s.getAll());
}

export async function putItem(item: ClothingItem): Promise<void> {
  await tx(STORE_ITEMS, 'readwrite', (s) => s.put(item));
}

export async function putItems(items: ClothingItem[]): Promise<void> {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_ITEMS, 'readwrite');
    const store = transaction.objectStore(STORE_ITEMS);
    for (const item of items) store.put(item);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function deleteItem(id: string): Promise<void> {
  await tx(STORE_ITEMS, 'readwrite', (s) => s.delete(id));
}

export async function clearItems(): Promise<void> {
  await tx(STORE_ITEMS, 'readwrite', (s) => s.clear());
}

// ---------------------------------------------------------------------------
// 搭配
// ---------------------------------------------------------------------------

export async function getAllOutfits(): Promise<Outfit[]> {
  const raw = await tx<unknown[]>(STORE_OUTFITS, 'readonly', (s) => s.getAll());
  // 过滤掉格式不正确的记录。
  // 存储层可能因为版本升级、导入旧备份等原因混入脏数据，
  // 直接让它们进入渲染层会导致整页白屏。
  return raw.filter((o): o is Outfit => {
    if (!o || typeof o !== 'object') return false;
    const record = o as Partial<Outfit>;
    return typeof record.id === 'string'
      && typeof record.name === 'string'
      && Array.isArray(record.itemIDs);
  });
}

export async function putOutfit(outfit: Outfit): Promise<void> {
  await tx(STORE_OUTFITS, 'readwrite', (s) => s.put(outfit));
}

export async function deleteOutfit(id: string): Promise<void> {
  await tx(STORE_OUTFITS, 'readwrite', (s) => s.delete(id));
}

// ---------------------------------------------------------------------------
// 穿搭记录
// ---------------------------------------------------------------------------

export async function getAllLogs(): Promise<WearLog[]> {
  return await tx<WearLog[]>(STORE_LOGS, 'readonly', (s) => s.getAll());
}

export async function putLog(log: WearLog): Promise<void> {
  await tx(STORE_LOGS, 'readwrite', (s) => s.put(log));
}

// ---------------------------------------------------------------------------
// 元信息
// ---------------------------------------------------------------------------

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const record = await tx<{ key: string; value: T } | undefined>(
    STORE_META, 'readonly', (s) => s.get(key),
  );
  return record?.value;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  await tx(STORE_META, 'readwrite', (s) => s.put({ key, value }));
}

/** 估算存储占用（字节）。 */
export async function estimateStorage(): Promise<number> {
  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    return estimate.usage ?? 0;
  }
  return 0;
}

/** 导出全部数据为 JSON（用于备份）。 */
export async function exportAll(): Promise<string> {
  const [items, outfits, logs] = await Promise.all([
    getAllItems(), getAllOutfits(), getAllLogs(),
  ]);
  return JSON.stringify(
    { version: 1, exportedAt: new Date().toISOString(), items, outfits, logs },
    null, 2,
  );
}

/** 从 JSON 导入数据。 */
export async function importAll(json: string): Promise<{
  items: number; outfits: number; logs: number;
}> {
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.items)) {
    throw new Error('文件格式不正确');
  }
  await putItems(data.items);
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([STORE_OUTFITS, STORE_LOGS], 'readwrite');
    if (Array.isArray(data.outfits)) {
      const store = transaction.objectStore(STORE_OUTFITS);
      for (const o of data.outfits) store.put(o);
    }
    if (Array.isArray(data.logs)) {
      const store = transaction.objectStore(STORE_LOGS);
      for (const l of data.logs) store.put(l);
    }
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  return {
    items: data.items.length,
    outfits: (data.outfits ?? []).length,
    logs: (data.logs ?? []).length,
  };
}
