// Packs live in IndexedDB (they hold images, which do not fit in localStorage).
// Database "chozen-techpack": store "packs" keyed by pack id, store "meta" for the current id.

import { mergeIssued, issuedOrders } from '../lib/po.js';

const DB_NAME = 'chozen-techpack';
const PACKS = 'packs';
const META = 'meta';

let dbPromise = null;
// The open database, once there is one: writing while the page closes cannot wait for a promise.
let liveDb = null;
// Every stored pack carries a save counter, `savedSeq`, one higher with each write. It is how a
// tab finds out that another tab has stored the pack since this tab last read or wrote it.
const known = new Map();       // pack id -> the savedSeq this tab last loaded or wrote
const handedOut = new Map();   // pack id -> the highest savedSeq this tab has given to a write
const issuedCache = new Map(); // pack id -> the issued purchase orders as last seen in storage

const seqOf = (raw) => (raw && Number.isSafeInteger(raw.savedSeq) && raw.savedSeq > 0 ? raw.savedSeq : 0);
const issuedIn = (raw) => { try { return issuedOrders(raw); } catch { return []; } };

/** This tab now shows this stored record: later writes are checked against its save counter. */
export function seen(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return;
  known.set(raw.id, seqOf(raw));
  issuedCache.set(raw.id, issuedIn(raw));
}

function nextSeq(id, stored = 0) {
  const seq = Math.max(stored, known.get(id) ?? 0, handedOut.get(id) ?? 0) + 1;
  handedOut.set(id, seq);
  return seq;
}

// What is written for one entry {pack, replace}: the pack with the issued orders storage has
// put back exactly as stored (unless the pack is being replaced outright) and its counter.
function record(entry, storedIssued, seq) {
  const merged = entry.replace ? { pack: entry.pack, changed: false } : mergeIssued(entry.pack, storedIssued);
  return { value: { ...merged.pack, savedSeq: seq }, result: { id: entry.pack.id, status: 'saved', seq, merged: merged.changed, issued: issuedIn(merged.pack) } };
}

function settle(results) {
  for (const r of results) {
    if (r.status !== 'saved') continue;
    known.set(r.id, r.seq);
    issuedCache.set(r.id, r.issued);
  }
}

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
    for (const raw of packs) seen(raw);
  } catch {
    memory = { packs: new Map(), currentId: null };
  }
  return { packs, currentId };
}

/** One stored pack as it is in storage now, or null. Call seen() with it if the tab takes it over. */
export async function loadPack(id) {
  if (memory) return memory.packs.get(id) ?? null;
  const read = await tx([PACKS], 'readonly', (t) => asPromise(t.objectStore(PACKS).get(id)));
  return (await read) ?? null;
}

/**
 * Take a stored pack that cannot be opened out of the pack list. It is not thrown away:
 * it is kept under "aside:<id>" in the meta store, and loadAside() gives it back for download.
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

/** Every record that was set aside, exactly as it was stored. */
export async function loadAside() {
  if (memory) return [];
  const read = await tx([META], 'readonly', (t) => asPromise(t.objectStore(META).getAll(IDBKeyRange.bound('aside:', 'aside:\uffff'))));
  return (await read) || [];
}

/**
 * Write packs and the current pack id in one go, without waiting for anything: for the moment
 * the page is being closed or hidden. Nothing can be read back at that moment, so the issued
 * orders put back are the ones this tab last saw in storage. `entries` as for savePacks.
 * onDone(ok, results) follows; returns false if the write could not even be started.
 */
export function writeNow(entries, currentId, onDone = () => {}) {
  if (memory) {
    for (const { pack } of entries) memory.packs.set(pack.id, pack);
    if (currentId) memory.currentId = currentId;
    onDone(true, entries.map(({ pack }) => ({ id: pack.id, status: 'saved', merged: false })));
    return true;
  }
  if (!liveDb) return false;
  let t = null;
  let gaveUp = false;
  try {
    t = liveDb.transaction([PACKS, META], 'readwrite');
    const results = [];
    t.oncomplete = () => { settle(results); onDone(true, results); };
    t.onabort = () => { if (!gaveUp) onDone(false, []); };
    for (const entry of entries) {
      const { id } = entry.pack;
      const { value, result } = record(entry, issuedCache.get(id) ?? [], nextSeq(id));
      t.objectStore(PACKS).put(value);
      results.push(result);
    }
    if (currentId) t.objectStore(META).put(currentId, 'currentId');
    t.commit?.();
    return true;
  } catch {
    gaveUp = true;
    try { t?.abort(); } catch { /* already over */ }
    return false;
  }
}

/**
 * Store packs in one write. entries: [{pack, force, replace}].
 *
 * Each pack is checked against what is in storage, inside the same transaction as the write:
 * - if storage holds a newer save than the one this tab last loaded or wrote (another tab
 *   stored the pack since), the pack is NOT written and its result is {id, status: "conflict"},
 *   unless `force` is set;
 * - purchase orders that are issued in storage are put back exactly as stored, so no save
 *   changes or drops one. Only `replace` (the pack is being reset) writes without them.
 * -> [{id, status: "saved" | "conflict", seq, merged, issued}] in the order given. `merged` says
 *    the stored record differs from the pack handed in; `issued` are its issued orders.
 * Rejects when the write itself fails (storage full or switched off); nothing is written then.
 */
export async function savePacks(entries) {
  if (memory) {
    for (const { pack } of entries) memory.packs.set(pack.id, pack);
    return entries.map(({ pack }) => ({ id: pack.id, status: 'saved', merged: false }));
  }
  const results = [];
  // The counter is reserved now, so that a write started after this one gets a higher one.
  const reserved = entries.map(({ pack }) => nextSeq(pack.id));
  if (!entries.length) return results;
  await tx([PACKS], 'readwrite', (t) => {
    const store = t.objectStore(PACKS);
    let left = entries.length;
    entries.forEach((entry, i) => {
      const { id } = entry.pack;
      const get = store.get(id);
      get.onsuccess = () => {
        try {
          const stored = get.result;
          if (!entry.force && seqOf(stored) > (known.get(id) ?? 0)) {
            results[i] = { id, status: 'conflict' };
          } else {
            const { value, result } = record(entry, issuedIn(stored), Math.max(reserved[i], seqOf(stored) + 1));
            handedOut.set(id, Math.max(handedOut.get(id) ?? 0, result.seq));
            store.put(value);
            results[i] = result;
          }
        } catch {
          // Nothing half-written: the whole write is given up and reported as failed.
          try { t.abort(); } catch { /* already over */ }
          return;
        }
        left -= 1;
        if (left === 0) { try { t.commit?.(); } catch { /* already finishing */ } }
      };
    });
  }, { commit: false });
  settle(results);
  return results;
}

export async function deletePack(id) {
  known.delete(id);
  issuedCache.delete(id);
  if (memory) { memory.packs.delete(id); return; }
  await tx([PACKS], 'readwrite', (t) => { t.objectStore(PACKS).delete(id); });
}

/** Remember which pack is open. */
export async function setCurrent(id) {
  if (memory) { memory.currentId = id; return; }
  await tx([META], 'readwrite', (t) => { t.objectStore(META).put(id, 'currentId'); });
}
