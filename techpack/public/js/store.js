// Packs live in IndexedDB (they hold images, which do not fit in localStorage).
// Database "chozen-techpack": store "packs" keyed by pack id, store "meta" for the current id.
import { newPack } from '../lib/pack.js';

const DB_NAME = 'chozen-techpack';
const PACKS = 'packs';
const META = 'meta';

let dbPromise = null;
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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Browser storage is unavailable.'));
      req.onblocked = () => reject(new Error('Browser storage is busy in another tab.'));
    });
  }
  return dbPromise;
}

async function tx(stores, mode, work) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('Browser storage failed.'));
    t.onabort = () => reject(t.error || new Error('Browser storage is full or unavailable.'));
    result = work(t);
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

/** -> {packs, currentId}. Creates one pack if there is none. */
export async function loadState() {
  let packs = [];
  let currentId = null;
  try {
    const read = await tx([PACKS, META], 'readonly', (t) => Promise.all([
      asPromise(t.objectStore(PACKS).getAll()),
      asPromise(t.objectStore(META).get('currentId')),
    ]));
    [packs, currentId] = await read;
    packs = (packs || []).filter((p) => p && typeof p === 'object' && p.id);
  } catch {
    memory = { packs: new Map(), currentId: null };
  }
  if (!packs.length) {
    const pack = newPack();
    packs = [pack];
    currentId = pack.id;
    await savePack(pack).catch(() => {});
    await setCurrent(pack.id).catch(() => {});
  }
  if (!packs.some((p) => p.id === currentId)) currentId = packs[0].id;
  return { packs, currentId };
}

/** Store one pack (the caller debounces). */
export async function savePack(pack) {
  if (memory) { memory.packs.set(pack.id, pack); return; }
  await tx([PACKS], 'readwrite', (t) => { t.objectStore(PACKS).put(pack); });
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
