// Packs live in IndexedDB (they hold images, which do not fit in localStorage).
// Database "chozen-techpack": store "packs" keyed by pack id, store "meta" for the current id.

const DB_NAME = 'chozen-techpack';
const PACKS = 'packs';
const META = 'meta';

let dbPromise = null;
// The open database, once there is one: writing while the page closes cannot wait for a promise.
let liveDb = null;
// Used when the browser refuses IndexedDB (some private windows): the page still works,
// but nothing survives a reload. `storageMode()` tells the page which one is in use.
let memory = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (err) { reject(err); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PACKS)) db.createObjectStore(PACKS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      };
      req.onsuccess = () => {
        liveDb = req.result;
        // Another tab deleting or upgrading the database must not be blocked by this one.
        liveDb.onversionchange = () => { liveDb?.close(); liveDb = null; dbPromise = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error || new Error('Browser storage is unavailable.'));
      req.onblocked = () => reject(new Error('Browser storage is busy in another tab.'));
    });
  }
  return dbPromise;
}

// Starts the transaction at once when the database is already open (no waiting, so writes are
// queued in the order they were asked for), otherwise as soon as it has opened.
// `commit: false` is for work that queues more requests from inside a request's callback.
async function tx(stores, mode, work, { commit = mode === 'readwrite' } = {}) {
  const db = liveDb || await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('Browser storage failed.'));
    t.onabort = () => reject(t.error || new Error('Browser storage is full or unavailable.'));
    result = work(t);
    // Ask for the write to be finished now rather than when the browser gets round to it:
    // without this, a write queued while the page is closing is thrown away.
    if (commit) { try { t.commit?.(); } catch { /* already finishing */ } }
  });
}



const asPromise = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** "indexeddb" or "memory" (nothing is kept after a reload). */
export function storageMode() {
  return memory ? 'memory' : 'indexeddb';
}

/**
 * -> {packs, currentId}: every stored record exactly as stored, unchecked (the caller opens
 * each one on its own, so one damaged record cannot take the others with it).
 */
export async function loadState() {
  let packs = [];
  let currentId = null;
  try {
    const read = await tx([PACKS, META], 'readonly', (t) => Promise.all([
      asPromise(t.objectStore(PACKS).getAll()),
      asPromise(t.objectStore(META).get('currentId')),
    ]));
    [packs, currentId] = await read;
    packs = packs || [];
  } catch {
    memory = { packs: new Map(), currentId: null };
  }
  return { packs, currentId };
}

/** One stored pack as it is in storage now, or null. */
export async function loadPack(id) {
  if (memory) return memory.packs.get(id) ?? null;
  const read = await tx([PACKS], 'readonly', (t) => asPromise(t.objectStore(PACKS).get(id)));
  return (await read) ?? null;
}

/**
 * Take a stored pack that cannot be opened out of the pack list. It is not thrown away:
 * it is kept under "aside:<id>" in the meta store, where a later version could recover it.
 */
export async function setAside(id) {
  if (memory) { memory.packs.delete(id); return; }
  await tx([PACKS, META], 'readwrite', (t) => {
    const packs = t.objectStore(PACKS);
    const get = packs.get(id);
    get.onsuccess = () => {
      if (get.result === undefined) return;
      t.objectStore(META).put(get.result, `aside:${id}`);
      packs.delete(id);
    };
  }, { commit: false });
}

/**
 * Write packs and the current pack id in one go, without waiting for anything: for the moment
 * the page is being closed or hidden. Returns false if it could not even be started.
 */
export function writeNow(packs, currentId, onDone = () => {}) {
  if (memory) { for (const pack of packs) memory.packs.set(pack.id, pack); if (currentId) memory.currentId = currentId; onDone(true); return true; }
  if (!liveDb) return false;
  try {
    const t = liveDb.transaction([PACKS, META], 'readwrite');
    t.oncomplete = () => onDone(true);
    t.onabort = () => onDone(false);
    for (const pack of packs) t.objectStore(PACKS).put(pack);
    if (currentId) t.objectStore(META).put(currentId, 'currentId');
    t.commit?.();
    return true;
  } catch {
    return false;
  }
}

/** Store one pack (the caller debounces). */
export async function savePack(pack) {
  return savePacks([pack]);
}

/** Store several packs in one write. */
export async function savePacks(packs) {
  if (memory) { for (const pack of packs) memory.packs.set(pack.id, pack); return; }
  await tx([PACKS], 'readwrite', (t) => { for (const pack of packs) t.objectStore(PACKS).put(pack); });
}

export async function deletePack(id) {
  if (memory) { memory.packs.delete(id); return; }
  await tx([PACKS], 'readwrite', (t) => { t.objectStore(PACKS).delete(id); });
}

/** Remember which pack is open. */
export async function setCurrent(id) {
  if (memory) { memory.currentId = id; return; }
  await tx([META], 'readwrite', (t) => { t.objectStore(META).put(id, 'currentId'); });
}
