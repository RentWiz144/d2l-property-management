// Packs live in IndexedDB (they hold images, which do not fit in localStorage).
// Database "chozen-techpack":
//   "packs"   one record per pack, keyed by pack id;
//   "issued"  one record per issued purchase order, keyed `${packId}:${poId}`. A record is
//             written once, when the order is issued (or first arrives in an imported file),
//             and never again: no pack save, page-close write or import changes one. Only
//             deleting its pack removes it (resetting a pack deletes it and starts a new one
//             under a new id). Whatever a pack record says, these are the issued orders: they
//             are laid over the pack when it is read or written. An order a pack record marks
//             as issued that has no record here (the record was lost) is given one again from
//             the pack's own copy when the pack is read or saved, unless the pack is deleted;
//   "meta"    the current pack id, packs set aside ("aside:<id>") and the mark a deleted
//             pack leaves behind ("deleted:<id>"), so that no tab stores it again.

import { mergeIssued, issuedOrders } from '../lib/po.js';

const DB_NAME = 'chozen-techpack';
const DB_VERSION = 2; // 2 added the "issued" store
const PACKS = 'packs';
const META = 'meta';
const ISSUED = 'issued';
const BY_PACK = 'packId';

let dbPromise = null;
// The open database, once there is one: writing while the page closes cannot wait for a promise.
let liveDb = null;
// Every stored pack carries a save counter, `savedSeq`, one higher with each write. It is how a
// tab finds out that another tab has stored the pack since this tab last read or wrote it.
const known = new Map();       // pack id -> the savedSeq this tab last loaded or wrote
const handedOut = new Map();   // pack id -> the highest savedSeq this tab has given to a write
const tombstoned = new Set();  // pack ids this tab knows to be deleted: never written again

const seqOf = (raw) => (raw && Number.isSafeInteger(raw.savedSeq) && raw.savedSeq > 0 ? raw.savedSeq : 0);
const issuedIn = (raw) => { try { return issuedOrders(raw); } catch { return []; } };
const issuedKey = (packId, poId) => `${packId}:${poId}`;
const tombKey = (id) => `deleted:${id}`;
const issuedRecord = (packId, po) => ({ packId, poId: po.id, po });
const posOf = (records, packId) => (records || []).filter((r) => r && r.packId === packId && r.po && typeof r.po === 'object').map((r) => r.po);
/** The orders a pack (or stored record) marks as issued that are not among `have`: they have lost their record. */
const lostIn = (raw, have) => {
  const ids = new Set((have || []).map((po) => po?.id));
  return issuedIn(raw).filter((po) => typeof po.id === 'string' && !ids.has(po.id));
};
const tombValue = (id) => ({ id, at: new Date().toISOString() });
const rangeOf = (id) => IDBKeyRange.bound(`${id}:`, `${id}:\uffff`);

/** This tab now shows this stored record: later writes are checked against its save counter. */
export function seen(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return;
  known.set(raw.id, seqOf(raw));
}

/** This tab has learnt that the pack was deleted (in this tab or another): it is not written again. */
export function markDeleted(id) {
  tombstoned.add(id);
  known.delete(id);
  handedOut.delete(id);
}

function nextSeq(id, stored = 0) {
  const seq = Math.max(stored, known.get(id) ?? 0, handedOut.get(id) ?? 0) + 1;
  handedOut.set(id, seq);
  return seq;
}

function settle(results) {
  for (const r of results) {
    if (r?.status === 'saved') known.set(r.id, r.seq);
    else if (r?.status === 'deleted') markDeleted(r.id);
  }
}

// Used when the browser refuses IndexedDB (some private windows): the page still works,
// but nothing survives a reload. `storageMode()` tells the page which one is in use.
let memory = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (err) { reject(err); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        const hadPacks = db.objectStoreNames.contains(PACKS);
        if (!hadPacks) db.createObjectStore(PACKS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
        if (!db.objectStoreNames.contains(ISSUED)) {
          const issued = db.createObjectStore(ISSUED);
          issued.createIndex(BY_PACK, BY_PACK);
          // Orders issued before this store existed live only inside their packs: give each its record.
          if (hadPacks) {
            const walk = req.transaction.objectStore(PACKS).openCursor();
            walk.onsuccess = () => {
              const cursor = walk.result;
              if (!cursor) return;
              const raw = cursor.value;
              if (raw && typeof raw.id === 'string') {
                for (const po of issuedIn(raw)) if (typeof po.id === 'string') issued.put(issuedRecord(raw.id, po), issuedKey(raw.id, po.id));
              }
              cursor.continue();
            };
          }
        }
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

const DELETED_KEYS = () => IDBKeyRange.bound('deleted:', 'deleted:\uffff');

/** "indexeddb" or "memory" (nothing is kept after a reload). */
export function storageMode() {
  return memory ? 'memory' : 'indexeddb';
}

function useMemory() {
  memory = { packs: new Map(), currentId: null, issued: new Map(), deleted: new Set() };
}
const memoryIssued = (packId) => posOf([...memory.issued.values()], packId);
function memoryDelete(id) {
  memory.packs.delete(id);
  memory.deleted.add(id);
  for (const [key, r] of [...memory.issued]) if (r.packId === id) memory.issued.delete(key);
}

/**
 * Inside a write: give each of these issued orders its record, unless it has one (that one
 * stays exactly as it is). out.added / out.existing collect the order ids either way.
 */
function addRecords(store, packId, list, out = { added: [], existing: [] }) {
  for (const po of list) {
    const add = store.add(issuedRecord(packId, po), issuedKey(packId, po.id));
    add.onsuccess = () => out.added.push(po.id);
    // Already there: that record stays, and the rest of the write goes on.
    add.onerror = (e) => { if (add.error?.name === 'ConstraintError') { e.preventDefault(); e.stopPropagation(); out.existing.push(po.id); } };
  }
  return out;
}

/**
 * -> {packs, currentId, issued, late}: every stored record exactly as stored, unchecked (the
 * caller opens each one on its own, so one damaged record cannot take the others with it), and
 * the issued purchase orders by pack id (a Map: pack id -> [order]) to lay over them.
 * What a deleted pack left behind is not given out; it is removed: a record written under its
 * id afterwards (by a tab that was closing and had not heard; `late` counts those) and issued
 * orders still kept for it. An order a pack marks as issued that has lost its record in the
 * issued store gets one again, from the pack's own copy; never for a deleted pack.
 */
export async function loadState() {
  let packs = [];
  let currentId = null;
  let late = 0;
  const issued = new Map();
  try {
    const read = await tx([PACKS, META, ISSUED], 'readonly', (t) => Promise.all([
      asPromise(t.objectStore(PACKS).getAll()),
      asPromise(t.objectStore(META).get('currentId')),
      asPromise(t.objectStore(ISSUED).getAll()),
      asPromise(t.objectStore(ISSUED).getAllKeys()),
      asPromise(t.objectStore(META).getAllKeys(DELETED_KEYS())),
    ]));
    const [all, current, records, keys, gone] = await read;
    currentId = current;
    for (const key of gone || []) tombstoned.add(String(key).slice('deleted:'.length));
    const stale = (all || []).filter((raw) => raw && tombstoned.has(raw.id));
    packs = (all || []).filter((raw) => !stale.includes(raw));
    late = stale.length;
    const orphans = [];
    (records || []).forEach((r, i) => {
      if (!r || typeof r.packId !== 'string' || !r.po || typeof r.po !== 'object') return;
      if (tombstoned.has(r.packId)) { orphans.push(keys[i]); return; }
      if (!issued.has(r.packId)) issued.set(r.packId, []);
      issued.get(r.packId).push(r.po);
    });
    const lost = packs.filter((raw) => raw && typeof raw.id === 'string').map((raw) => [raw.id, lostIn(raw, issued.get(raw.id))]).filter(([, list]) => list.length);
    if (stale.length || orphans.length || lost.length) {
      const healed = [];
      await tx([PACKS, META, ISSUED], 'readwrite', (t) => {
        const store = t.objectStore(ISSUED);
        for (const raw of stale) t.objectStore(PACKS).delete(raw.id);
        for (const key of orphans) store.delete(key);
        for (const [id, list] of lost) {
          // Checked again inside the write: a pack deleted since the read gets nothing.
          const tomb = t.objectStore(META).get(tombKey(id));
          tomb.onsuccess = () => {
            if (tomb.result !== undefined) return;
            for (const po of list) {
              const add = store.add(issuedRecord(id, po), issuedKey(id, po.id));
              add.onsuccess = () => healed.push([id, po]);
              add.onerror = (e) => {
                if (add.error?.name !== 'ConstraintError') return;
                e.preventDefault(); e.stopPropagation();
                // Another tab gave it its record in the meantime: that one counts.
                const get = store.get(issuedKey(id, po.id));
                get.onsuccess = () => { if (get.result?.po && typeof get.result.po === 'object') healed.push([id, get.result.po]); };
              };
            }
          };
        }
      }, { commit: false }).then(() => {
        for (const [id, po] of healed) {
          if (!issued.has(id)) issued.set(id, []);
          issued.get(id).push(po);
        }
      }, () => { /* storage refuses writes: the packs still open, and the next load tries again */ });
    }
    for (const raw of packs) seen(raw);
  } catch {
    useMemory();
  }
  return { packs, currentId, issued, late };
}

/**
 * One pack as storage has it now -> {raw, issued, deleted}: the stored record (or null), its
 * issued orders from their own store, and whether the pack has been deleted. An order the
 * record marks as issued that has lost its record there is given one again first.
 * Call seen() with the record if the tab takes it over.
 */
export async function loadPack(id, { heal = true } = {}) {
  if (memory) return { raw: memory.packs.get(id) ?? null, issued: memoryIssued(id), deleted: memory.deleted.has(id) };
  const read = await tx([PACKS, ISSUED, META], 'readonly', (t) => Promise.all([
    asPromise(t.objectStore(PACKS).get(id)),
    asPromise(t.objectStore(ISSUED).index(BY_PACK).getAll(id)),
    asPromise(t.objectStore(META).get(tombKey(id))),
  ]));
  const [raw, records, tomb] = await read;
  if (tomb !== undefined) markDeleted(id);
  else if (heal && raw) {
    const lost = lostIn(raw, posOf(records, id));
    if (lost.length) {
      await addIssued(id, lost).catch(() => {});
      return loadPack(id, { heal: false });
    }
  }
  return { raw: tomb !== undefined ? null : raw ?? null, issued: posOf(records, id), deleted: tomb !== undefined };
}

/**
 * Keep issued purchase orders: one record each in the "issued" store. An order that already
 * has a record there (same pack id and order id) is left exactly as it is; nothing is ever
 * overwritten. Called at the moment an order is issued, and for the issued orders of an
 * imported file. Nothing is kept for a pack that has been deleted.
 * -> {deleted, added, existing}: whether the pack is deleted (then nothing was written), the
 *    ids of the orders that got their record now, and of those that already had one.
 * Rejects when storage refuses the write.
 */
export async function addIssued(packId, orders) {
  const list = (Array.isArray(orders) ? orders : []).filter((po) => po && typeof po === 'object' && typeof po.id === 'string');
  const out = { deleted: false, added: [], existing: [] };
  if (!list.length) return out;
  if (memory) {
    if (memory.deleted.has(packId)) { out.deleted = true; return out; }
    for (const po of list) {
      if (memory.issued.has(issuedKey(packId, po.id))) { out.existing.push(po.id); continue; }
      memory.issued.set(issuedKey(packId, po.id), issuedRecord(packId, JSON.parse(JSON.stringify(po))));
      out.added.push(po.id);
    }
    return out;
  }
  await tx([ISSUED, META], 'readwrite', (t) => {
    const tomb = t.objectStore(META).get(tombKey(packId));
    tomb.onsuccess = () => {
      if (tomb.result !== undefined) { out.deleted = true; return; }
      addRecords(t.objectStore(ISSUED), packId, list, out);
    };
  }, { commit: false });
  if (out.deleted) markDeleted(packId);
  return out;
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
 * the page is being closed or hidden. Nothing can be read at that moment, so the pack is
 * written as the page has it; the issued orders are safe in their own store, which this
 * never adds to, and are laid over the pack again when it is next read. A pack this tab knows
 * to be deleted is not written. `entries` as for savePacks.
 * -> the ids being written (a Set), or false if the write could not even be started;
 *    onDone(ok, results) follows.
 */
export function writeNow(entries, currentId, onDone = () => {}) {
  if (memory) {
    const ids = new Set();
    for (const { pack, retire } of entries) {
      if (memory.deleted.has(pack.id)) continue;
      for (const old of retire || []) memoryDelete(old);
      memory.packs.set(pack.id, pack);
      ids.add(pack.id);
    }
    if (currentId) memory.currentId = currentId;
    onDone(true, entries.filter(({ pack }) => ids.has(pack.id)).map(({ pack }) => ({ id: pack.id, status: 'saved', merged: false })));
    return ids;
  }
  if (!liveDb) return false;
  // A pack that is retired (see savePacks) loses its issued orders. Without reading, that can
  // only be done by key range, which is exact as long as no other pack's id starts with
  // "<its id>:"; if one does, the entry is left to the checked write.
  const ranged = (id) => ![...known.keys()].some((other) => other !== id && String(other).startsWith(`${id}:`));
  const take = entries.filter((e) => !tombstoned.has(e.pack.id) && (e.retire || []).every(ranged));
  let t = null;
  let gaveUp = false;
  try {
    t = liveDb.transaction([PACKS, META, ISSUED], 'readwrite');
    const results = [];
    t.oncomplete = () => { settle(results); onDone(true, results); };
    t.onabort = () => { if (!gaveUp) onDone(false, []); };
    for (const entry of take) {
      const { id } = entry.pack;
      const seq = nextSeq(id);
      for (const old of entry.retire || []) {
        t.objectStore(ISSUED).delete(rangeOf(old));
        t.objectStore(PACKS).delete(old);
        t.objectStore(META).put(tombValue(old), tombKey(old));
      }
      t.objectStore(PACKS).put({ ...entry.pack, savedSeq: seq });
      results.push({ id, status: 'saved', seq, merged: false });
    }
    if (currentId) t.objectStore(META).put(currentId, 'currentId');
    t.commit?.();
    return new Set(take.map((e) => e.pack.id));
  } catch {
    gaveUp = true;
    try { t?.abort(); } catch { /* already over */ }
    return false;
  }
}

/**
 * Store packs in one write. entries: [{pack, force, retire, current}].
 *
 * Each pack is checked against what is in storage, inside the same transaction as the write:
 * - a pack that has been deleted (it left its mark in storage) is NOT written: {id, status: "deleted"};
 * - if storage holds a newer save than the one this tab last loaded or wrote (another tab
 *   stored the pack since), the pack is NOT written and its result is {id, status: "conflict"},
 *   unless `force` is set;
 * - the pack's issued purchase orders, which live in their own store, are laid over it: an
 *   issued order is written into the pack exactly as it was issued, and put back if the pack
 *   lacks it. An order the pack marks as issued that has no record in that store (it was
 *   lost) gets one from the pack's own copy; nothing else is ever written there.
 * - `retire` (pack ids): the pack takes the place of these, which are deleted in the same
 *   write exactly as deletePack deletes them (record, issued orders, and the mark that keeps
 *   any tab from storing them again). This is how a pack is reset. `current` then also
 *   records the new pack as the open one.
 * -> [{id, status: "saved" | "conflict" | "deleted", seq, merged, issued}] in the order given.
 *    `merged` says the stored record differs from the pack handed in; `issued` are the
 *    issued orders storage holds for it.
 * Rejects when the write itself fails (storage full or switched off); nothing is written then.
 */
export async function savePacks(entries) {
  for (const entry of entries) for (const old of entry.retire || []) markDeleted(old);
  if (memory) {
    return entries.map((entry) => {
      const { id } = entry.pack;
      if (memory.deleted.has(id)) return { id, status: 'deleted' };
      for (const old of entry.retire || []) memoryDelete(old);
      if (entry.retire?.length && entry.current) memory.currentId = id;
      for (const po of lostIn(entry.pack, memoryIssued(id))) memory.issued.set(issuedKey(id, po.id), issuedRecord(id, po));
      const issued = memoryIssued(id);
      const merged = mergeIssued(entry.pack, issued);
      memory.packs.set(id, merged.pack);
      return { id, status: 'saved', merged: merged.changed, issued };
    });
  }
  const results = [];
  // The counter is reserved now, so that a write started after this one gets a higher one.
  const reserved = entries.map(({ pack }) => nextSeq(pack.id));
  if (!entries.length) return results;
  await tx([PACKS, ISSUED, META], 'readwrite', (t) => {
    const store = t.objectStore(PACKS);
    const issuedStore = t.objectStore(ISSUED);
    const meta = t.objectStore(META);
    const mine = issuedStore.index(BY_PACK);
    let left = entries.length;
    const done = () => {
      left -= 1;
      if (left === 0) { try { t.commit?.(); } catch { /* already finishing */ } }
    };
    // Nothing half-written: if a step throws, the whole write is given up and reported as failed.
    const step = (fn) => () => { try { fn(); } catch { try { t.abort(); } catch { /* already over */ } } };
    entries.forEach((entry, i) => {
      const { id } = entry.pack;
      const put = () => {
        const tomb = meta.get(tombKey(id));
        tomb.onsuccess = step(() => {
          if (tomb.result !== undefined) { results[i] = { id, status: 'deleted' }; done(); return; }
          const get = store.get(id);
          get.onsuccess = step(() => {
            const stored = get.result;
            if (!entry.force && seqOf(stored) > (known.get(id) ?? 0)) { results[i] = { id, status: 'conflict' }; done(); return; }
            const seq = Math.max(reserved[i], seqOf(stored) + 1);
            const all = mine.getAll(id);
            all.onsuccess = step(() => {
              const kept = posOf(all.result, id);
              const lost = lostIn(entry.pack, kept);
              if (lost.length) addRecords(issuedStore, id, lost);
              const issued = lost.length ? [...kept, ...lost] : kept;
              const merged = mergeIssued(entry.pack, issued);
              handedOut.set(id, Math.max(handedOut.get(id) ?? 0, seq));
              store.put({ ...merged.pack, savedSeq: seq });
              if (entry.retire?.length && entry.current) meta.put(id, 'currentId');
              results[i] = { id, status: 'saved', seq, merged: merged.changed, issued };
              done();
            });
          });
        });
      };
      // The packs this one replaces go first, one after the other, then the pack is written.
      const olds = [...(entry.retire || [])];
      const retire = () => {
        const old = olds.shift();
        if (old === undefined) { put(); return; }
        const keys = mine.getAllKeys(old);
        keys.onsuccess = step(() => {
          for (const key of keys.result || []) issuedStore.delete(key);
          store.delete(old);
          meta.put(tombValue(old), tombKey(old));
          retire();
        });
      };
      retire();
    });
  }, { commit: false });
  settle(results);
  return results;
}

/**
 * Delete a pack: its record, its issued purchase orders, and in their place a mark
 * ("deleted:<id>" in the meta store, with the time) that keeps every tab from storing the
 * pack again.
 */
export async function deletePack(id) {
  markDeleted(id);
  if (memory) { memoryDelete(id); return; }
  await tx([PACKS, ISSUED, META], 'readwrite', (t) => {
    t.objectStore(PACKS).delete(id);
    t.objectStore(META).put(tombValue(id), tombKey(id));
    const issuedStore = t.objectStore(ISSUED);
    const keys = issuedStore.index(BY_PACK).getAllKeys(id);
    keys.onsuccess = () => { for (const key of keys.result || []) issuedStore.delete(key); };
  }, { commit: false });
}

/** Whether a pack with this id was deleted in this browser. */
export async function isDeleted(id) {
  if (memory) return memory.deleted.has(id);
  if (tombstoned.has(id)) return true;
  const read = await tx([META], 'readonly', (t) => asPromise(t.objectStore(META).get(tombKey(id))));
  return (await read) !== undefined;
}

/** Remember which pack is open. */
export async function setCurrent(id) {
  if (memory) { memory.currentId = id; return; }
  await tx([META], 'readwrite', (t) => { t.objectStore(META).put(id, 'currentId'); });
}
