// =============================================================================
// LeadTrack IndexedDB Offline Store
// Stores:
//   - offline_leads: Unsynced / conflicted leads created offline (preserved across SW updates!)
//   - cache_store:   Read-only snapshots (stages, products, sources, leads cache)
// Security rules:
//   - On logout, cache_store is WIPED completely so no customer data lingers!
//   - Logout warns users before proceeding if unsynced offline_leads exist.
// =============================================================================

const DB_NAME = 'leadtrack_offline_db';
const DB_VERSION = 1;

const STORE_QUEUE = 'offline_leads';
const STORE_CACHE = 'cache_store';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'client_uuid' });
        store.createIndex('sync_status', 'sync_status', { unique: false });
        store.createIndex('owner_id', 'owner_id', { unique: false });
        store.createIndex('mobile', 'mobile', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB.'));
    };
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// -----------------------------------------------------------------------------
// Offline Lead Queue Operations
// -----------------------------------------------------------------------------

export async function enqueueOfflineLead(record) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  const store = tx.objectStore(STORE_QUEUE);
  await reqPromise(store.put({
    ...record,
    sync_status: record.sync_status || 'pending',
    attempts: record.attempts || 0,
    queued_at: record.queued_at || new Date().toISOString()
  }));
  await txDone(tx);
  return record;
}

export async function getOfflineLeads(ownerId = null) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readonly');
  const store = tx.objectStore(STORE_QUEUE);
  const all = await reqPromise(store.getAll());
  const filtered = ownerId ? all.filter((item) => item.owner_id === ownerId) : all;
  return filtered.sort((a, b) => String(b.queued_at).localeCompare(String(a.queued_at)));
}

export async function getPendingOfflineCount(ownerId = null) {
  const items = await getOfflineLeads(ownerId);
  return items.filter((item) => item.sync_status !== 'synced').length;
}

export async function updateOfflineLeadStatus(clientUuid, patch) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  const store = tx.objectStore(STORE_QUEUE);
  const current = await reqPromise(store.get(clientUuid));
  if (!current) {
    await txDone(tx);
    return null;
  }
  const updated = { ...current, ...patch, updated_at: new Date().toISOString() };
  await reqPromise(store.put(updated));
  await txDone(tx);
  return updated;
}

export async function removeOfflineLead(clientUuid) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  await reqPromise(tx.objectStore(STORE_QUEUE).delete(clientUuid));
  await txDone(tx);
}

export async function clearOfflineLeads(ownerId = null) {
  if (!ownerId) {
    const db = await openDb();
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    await reqPromise(tx.objectStore(STORE_QUEUE).clear());
    await txDone(tx);
    return;
  }
  const items = await getOfflineLeads(ownerId);
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  const store = tx.objectStore(STORE_QUEUE);
  for (const item of items) {
    store.delete(item.client_uuid);
  }
  await txDone(tx);
}

// -----------------------------------------------------------------------------
// Read Cache Snapshots (Always cleared on logout!)
// -----------------------------------------------------------------------------

export async function setCachedData(key, value) {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, 'readwrite');
    await reqPromise(tx.objectStore(STORE_CACHE).put({
      key,
      value,
      cached_at: new Date().toISOString()
    }));
    await txDone(tx);
  } catch {
    // Cache is best-effort
  }
}

export async function getCachedData(key) {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, 'readonly');
    const row = await reqPromise(tx.objectStore(STORE_CACHE).get(key));
    return row ? row.value : null;
  } catch {
    return null;
  }
}

export async function clearCustomerCache() {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, 'readwrite');
    await reqPromise(tx.objectStore(STORE_CACHE).clear());
    await txDone(tx);
  } catch {
    // Ignore
  }
}
