// ChoZen Tech Pack Studio: page start-up, the shared `app` object and the top bar.
import { newPack, bumpRevision, serializePack, parsePack, uid } from '../lib/pack.js';
import { measurementsCsv } from '../lib/csv.js';
import { mergeIssued, issuedOrders, sharedIssuedNumber } from '../lib/po.js';
import { loadState, loadPack, loadAside, savePacks, deletePack, setCurrent, setAside, writeNow, storageMode, seen, addIssued, isDeleted, markDeleted } from './store.js';
import { initForm } from './form.js';
import { renderPreview, fitPreview } from './preview.js';
import './po.js'; // adds the purchase orders section, its sheet and the print selector
import { h, fill, downloadText, fileSlug } from './dom.js';

const $ = (testid) => document.querySelector(`[data-testid="${testid}"]`);
const listeners = new Set();
const SAVE_DELAY_MS = 250;

// Plain-data copy. Strings (the image data URLs) are shared, not copied, so this stays
// cheap however many photos the pack holds.
function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === 'object') {
    const out = {};
    for (const key of Object.keys(v)) out[key] = clone(v[key]);
    return out;
  }
  return v;
}

// A pack that has a purchase order issued against its current revision becomes the next
// revision the first time its content is edited, so the issued order keeps pointing at
// what was actually agreed.
function issuedAgainstCurrent(pack) {
  return Array.isArray(pack.pos) && pack.pos.some((po) => po && po.status === 'issued' && po.packRevision === pack.revision);
}

// ---- saving ----------------------------------------------------------------------------
// A pack counts as unsaved from the moment it is changed until storage has confirmed a write
// of that very version. A write that fails is tried again; a write that storage refuses
// because another tab has stored the pack since (see store.js) waits for the user to choose.

const unsaved = new Map();    // pack id -> the newest version not yet confirmed stored
const inflight = new Map();   // pack id -> the version handed to storage and not yet answered
const conflicts = new Set();  // pack ids whose write was refused: another tab's save is newer
const suspects = new Set();   // pack ids another tab saved while they had unsaved edits here
const retiring = new Map();   // pack id -> the ids of the packs it replaces (a reset): they are
                              // deleted in the write that first stores it
const forced = new Set();     // pack ids the user chose to keep over another tab's save: written
                              // past the "newer save" check until a write of them has succeeded
const deletedHere = new Set(); // pack ids deleted in another tab while they had unsaved edits here
let saveTimer = null;
let retryTimer = null;
let retryStep = 0;
let failing = false;          // the last write failed and has not been made good yet
let writing = 0;              // writes handed to storage and not yet confirmed
let saving = Promise.resolve();
const RETRY_MS = [2000, 5000, 15000, 30000]; // then every 30 s

const NOT_SAVED = 'Your latest changes could not be saved: this browser\'s storage is full or switched off. The page keeps trying. Use Export pack to keep your work.';
const NO_STORAGE = 'This browser is not keeping your work (its storage is blocked, as it is in some private windows). Use Export pack before you close the page.';
const CHANGED_ELSEWHERE = 'This pack was changed in another tab. Reload to see it.';
const DELETED_ELSEWHERE = 'This pack was deleted in another tab.';
const ALREADY_ISSUED = 'This purchase order was already issued in another tab. Showing the issued version.';
const LATE_WRITE = 'A pack that was deleted in another tab was closed. Changes made to it afterwards were not kept.';
const CHOOSE_FIRST = 'Choose a version first.';
// A pack that is waiting for the user to decide is not written in the meantime.
const held = (id) => conflicts.has(id) || deletedHere.has(id);
let shownNotice = '';

function setSaveStatus(text, bad = false) {
  const el = $('save-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-bad', bad);
}

function showStatus() {
  const waiting = [...unsaved.keys()].some((id) => !held(id));
  if (storageMode() === 'memory') setSaveStatus('Not saved: this browser is blocking storage. Use Export pack to keep your work.', true);
  else if (failing && waiting) setSaveStatus('Not saved. Trying again. Use Export pack to keep your work.', true);
  else if (waiting || writing) setSaveStatus('Saving…');
  else if (conflicts.size) setSaveStatus('Not saved: changed in another tab.', true);
  else if (deletedHere.size) setSaveStatus('Not saved: deleted in another tab.', true);
  else setSaveStatus('Saved');
  if (!(failing && waiting) && shownNotice === NOT_SAVED) app.notify('');
}

// Other tabs of this page in the same browser are told about every save and delete.
const channel = (() => { try { return new BroadcastChannel('chozen-techpack'); } catch { return null; } })();
function announce(type, id) {
  try { channel?.postMessage({ type, id }); } catch { /* the other tabs find out when they reload */ }
}

function scheduleSave(pack) {
  unsaved.set(pack.id, pack);
  showStatus();
  showStale();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY_MS);
}

/** Put the orders that are issued in storage back into the pack on this page, if it differs. */
function adoptIssued(id, issued) {
  const cur = app.packs.find((p) => p.id === id);
  if (!cur) return;
  const { pack, changed } = mergeIssued(cur, issued);
  if (!changed) return;
  app.packs[app.packs.indexOf(cur)] = pack;
  const mine = app.pack === cur;
  if (mine) app.pack = pack;
  if (unsaved.get(id) === cur) { unsaved.set(id, pack); clearTimeout(saveTimer); saveTimer = setTimeout(flush, SAVE_DELAY_MS); }
  emit({ sections: mine ? ['pos'] : [] });
}

/** Storage has answered a write (results is null when the write itself failed). */
function settled(entries, results) {
  writing -= 1;
  for (const { pack } of entries) if (inflight.get(pack.id) === pack) inflight.delete(pack.id);
  if (!results) {
    failing = true;
    showStatus();
    if ([...unsaved.keys()].some((id) => !held(id))) {
      app.notify(NOT_SAVED);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flush, RETRY_MS[Math.min(retryStep, RETRY_MS.length - 1)]);
      retryStep += 1;
    }
    return;
  }
  failing = false;
  retryStep = 0;
  clearTimeout(retryTimer);
  for (const entry of entries) {
    const { id } = entry.pack;
    const r = results.find((x) => x && x.id === id);
    if (r?.status === 'saved') {
      if (unsaved.get(id) === entry.pack) unsaved.delete(id);
      suspects.delete(id);
      forced.delete(id);
      announce('save', id);
      if (entry.retire) {
        if (retiring.get(id) === entry.retire) retiring.delete(id);
        // Other tabs hear of the new pack first, then that the old one is gone.
        for (const old of entry.retire) announce('delete', old);
      }
      if (r.merged) adoptIssued(id, r.issued);
    } else if (!app.packs.some((p) => p.id === id)) {
      // The pack was reset or deleted here while this write was on its way: nothing to ask about.
    } else if (r?.status === 'conflict') {
      conflicts.add(id);
    } else if (r?.status === 'deleted') {
      goneElsewhere(id); // storage refused: the pack was deleted, and this tab had not heard
    }
  }
  showStatus();
  showStale();
}

function write(entries) {
  for (const { pack } of entries) inflight.set(pack.id, pack);
  writing += 1;
  // The write is started here and now, not queued behind earlier ones: storage keeps writes
  // in the order they were started, so an older copy can never land on top of a newer one.
  const done = savePacks(entries).then((results) => settled(entries, results), () => settled(entries, null));
  saving = Promise.all([saving, done]).then(() => {});
  showStatus();
  return saving;
}

const entryFor = (pack) => ({ pack, force: forced.has(pack.id), ...(retiring.has(pack.id) ? { retire: retiring.get(pack.id), current: app.pack?.id === pack.id } : {}) });

/** Hand everything changed so far to storage. Resolves when storage has confirmed it (or failed). */
function flush() {
  clearTimeout(saveTimer);
  const batch = [...unsaved.values()].filter((p) => !held(p.id) && inflight.get(p.id) !== p);
  if (!batch.length) return saving;
  return write(batch.map(entryFor));
}

/** The page is closing or being hidden: write without waiting for anything. */
function persistNow() {
  if (!app.pack) return;
  clearTimeout(saveTimer);
  // Nothing can be read back while the page closes, so a pack another tab may have stored
  // since is left to the checked write below rather than written over blind. (Issued orders
  // are not at stake either way: they are in their own store, which this does not write.)
  const entries = [...unsaved.values()].filter((p) => !held(p.id) && !suspects.has(p.id)).map(entryFor);
  for (const { pack } of entries) inflight.set(pack.id, pack);
  writing += 1;
  let taken = entries;
  const ids = writeNow(entries, app.pack.id, (ok, results) => settled(taken, ok ? results : null));
  if (!ids) writing -= 1;
  // What the blind write did not take (or all of it, if it could not start) goes to the checked write.
  taken = entries.filter(({ pack }) => ids && ids.has(pack.id));
  for (const { pack } of entries) if (!taken.some((e) => e.pack === pack) && inflight.get(pack.id) === pack) inflight.delete(pack.id);
  flush();
}

const hasUnsaved = (id) => unsaved.has(id);

// Stored records are opened one at a time through the file parser, which repairs what it can.
function openStored(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) throw new Error('not a pack');
  return parsePack(serializePack(raw));
}

// ---- a pack another tab stored while it had unsaved edits here ----------------------------

function showStale() {
  const box = $('stale-notice');
  if (!box) return;
  const id = [...conflicts][0];
  const pack = id && (unsaved.get(id) || app.packs.find((p) => p.id === id));
  if (!pack) { box.hidden = true; fill(box); lockBar(); return; }
  if (box.dataset.pack === id && !box.hidden) return; // already asking about this pack: leave the focus alone
  box.dataset.pack = id;
  fill(box,
    h('p', { class: 'notice-text' }, `"${packLabel(pack)}" was saved in another tab after it was opened here, so your latest changes are not saved yet. They are still on this page. Choose which version to keep.`),
    h('button', { type: 'button', class: 'btn', testid: 'stale-load', title: 'Drop the changes made in this tab and show the pack as the other tab saved it', onClick: () => loadOther(id) }, 'Load the other tab\'s version'),
    h('button', { type: 'button', class: 'btn', testid: 'stale-keep', title: 'Save this tab\'s version over the other one. Issued purchase orders are kept either way.', onClick: () => keepMine(id) }, 'Keep mine and overwrite'));
  box.hidden = false;
  if (shownNotice === CHANGED_ELSEWHERE) app.notify('');
  lockBar();
}

/** While the page is asking which version of a pack to keep, the pack cannot be reset or deleted. */
function lockBar() {
  const asking = ['stale-notice', 'deleted-notice'].some((id) => $(id) && !$(id).hidden);
  for (const id of ['reset', 'delete-pack']) {
    const btn = $(id);
    if (!btn) continue;
    btn.disabled = asking;
    if (asking) btn.title = CHOOSE_FIRST; else btn.removeAttribute('title');
  }
}

// ---- a pack another tab deleted ------------------------------------------------------------

/** Stop showing a pack; another one (or a fresh one) is opened if it was the open one. */
function closePack(id) {
  const mine = app.pack.id === id;
  app.packs = app.packs.filter((p) => p.id !== id);
  if (!mine) { emit({ sections: [] }); return; }
  if (!app.packs.length) { app.add(newPack()); return; }
  app.pack = app.packs[0];
  setCurrent(app.pack.id).catch(() => {});
  emit({ sections: 'all' });
}

const forget = (id) => { for (const set of [conflicts, suspects, retiring, forced, deletedHere]) set.delete(id); unsaved.delete(id); };

/**
 * A pack this tab holds was deleted in another tab. With nothing unsaved it is closed here
 * too. With unsaved edits it stays on the page, is no longer saved, and the user is asked.
 */
function goneElsewhere(id) {
  markDeleted(id);
  if (!app.packs.some((p) => p.id === id)) return;
  if (!hasUnsaved(id)) {
    forget(id);
    closePack(id);
    app.notify(DELETED_ELSEWHERE, 'info');
  } else {
    for (const set of [conflicts, suspects, forced]) set.delete(id);
    deletedHere.add(id);
  }
  showStatus();
  showStale();
  showDeleted();
}

function showDeleted() {
  const box = $('deleted-notice');
  if (!box) return;
  const id = [...deletedHere][0];
  const pack = id && (unsaved.get(id) || app.packs.find((p) => p.id === id));
  if (!pack) { box.hidden = true; fill(box); lockBar(); return; }
  if (box.dataset.pack === id && !box.hidden) return;
  box.dataset.pack = id;
  fill(box,
    h('p', { class: 'notice-text' }, `"${packLabel(pack)}" was deleted in another tab. Your latest changes to it are still on this page, but they are no longer being saved.`),
    h('button', { type: 'button', class: 'btn', testid: 'deleted-copy', title: 'Store what is on this page as a new pack', onClick: () => saveCopy(id) }, 'Save it again as a copy'),
    h('button', { type: 'button', class: 'btn', testid: 'deleted-discard', title: 'Close the pack here too and drop the changes made in this tab', onClick: () => discardDeleted(id) }, 'Discard'));
  box.hidden = false;
  if (shownNotice === CHANGED_ELSEWHERE) app.notify('');
  lockBar();
}

/** Store the deleted pack as it is on this page under a new id. The deleted pack stays deleted. */
async function saveCopy(id) {
  const pack = unsaved.get(id) || app.packs.find((p) => p.id === id);
  if (!pack || !deletedHere.has(id)) return;
  const copy = { ...clone(pack), id: uid() };
  delete copy.savedSeq;
  const mine = app.pack.id === id;
  forget(id);
  app.packs = app.packs.filter((p) => p.id !== id);
  // Its issued orders went with the deleted pack; the copy's own are kept under the new id.
  try { await addIssued(copy.id, issuedOrders(copy)); } catch { /* the copy is stored below; its orders stay marked issued inside it */ }
  if (mine) app.add(copy);
  else { app.packs.push(copy); scheduleSave(copy); emit({ sections: [] }); }
  showStatus();
  showDeleted();
}

function discardDeleted(id) {
  if (!deletedHere.has(id)) return;
  forget(id);
  closePack(id);
  showStatus();
  showDeleted();
}

// ---- taking a pack from storage ------------------------------------------------------------

/** A stored record as a pack, with the issued orders storage keeps for it laid over it. */
function openWithIssued(raw, issued) {
  return mergeIssued(openStored(raw), issued).pack;
}

/** Take the pack as another tab stored it. */
function takeStored(id, raw, issued) {
  let pack;
  try { pack = openWithIssued(raw, issued); } catch { return false; }
  seen(raw);
  const mine = id === app.pack.id;
  const i = app.packs.findIndex((p) => p.id === id);
  if (i >= 0) app.packs[i] = pack; else app.packs.push(pack);
  if (mine) app.pack = pack;
  emit({ sections: mine ? 'all' : [] });
  return true;
}

async function loadOther(id) {
  let stored = null;
  try { stored = await loadPack(id); } catch { app.notify('The other tab\'s version could not be read. Your changes are still on this page.'); return; }
  if (stored.deleted) { goneElsewhere(id); return; }
  if (!stored.raw) { keepMine(id); return; } // nothing stored any more: this tab's copy is the only one
  if (!takeStored(id, stored.raw, stored.issued)) { app.notify('The other tab\'s version could not be opened. Your changes are still on this page.'); return; }
  forget(id);
  showStatus();
  showStale();
}

function keepMine(id) {
  conflicts.delete(id);
  suspects.delete(id);
  const pack = unsaved.get(id);
  // Forced past the "newer save" check, and it stays forced until a write has succeeded: a
  // failed write is tried again with the same choice. Issued orders are kept as issued either way.
  if (pack) { forced.add(id); write([entryFor(pack)]); }
  showStatus();
  showStale();
}

/** Another tab saved or deleted a pack. */
async function onRemote(msg) {
  if (!app.pack || !msg || typeof msg.id !== 'string') return;
  const { id } = msg;
  if (msg.type === 'delete') { goneElsewhere(id); return; }
  if (msg.type !== 'save' || deletedHere.has(id)) return;
  // A pack with unsaved (or failed-to-save) edits here is never replaced by another tab's.
  const blocked = () => {
    if (!hasUnsaved(id)) return false;
    suspects.add(id);
    if (id === app.pack.id && !conflicts.has(id)) app.notify(CHANGED_ELSEWHERE, 'info');
    return true;
  };
  if (blocked()) return;
  let stored;
  try { stored = await loadPack(id); } catch { return; }
  if (!stored.raw || blocked()) return;
  takeStored(id, stored.raw, stored.issued);
}

// ---- the app object --------------------------------------------------------------------

function emit(change) {
  for (const fn of [...listeners]) fn(app.pack, change);
}

function setPack(pack) {
  const i = app.packs.findIndex((p) => p.id === pack.id);
  if (i >= 0) app.packs[i] = pack; else app.packs.push(pack);
  app.pack = pack;
}

export const app = {
  /** The pack being edited. Treat it as read-only; change it through update(). */
  pack: null,
  /** Every stored pack, the current one included. */
  packs: [],

  /**
   * Change the pack. `mutator` gets a copy to edit in place (or may return a whole new pack).
   * If it throws, nothing changes. The result is saved and every subscriber is told.
   * - bump: this is an edit to the pack's content, so it starts a new revision when a
   *   purchase order has been issued against the current one. Pass false for view settings
   *   (unit, paper) and for edits to the purchase orders themselves.
   * - sections: form sections to rebuild ('all' or a list of ids); plain typing needs none.
   * No save made this way changes or drops an issued order: they are kept as stored.
   */
  update(mutator, { bump = true, sections = [] } = {}) {
    let next = clone(app.pack);
    const returned = mutator(next);
    // Only a whole pack counts as a replacement: `(p) => p.rows = [...]` returns an array by accident.
    if (returned && typeof returned === 'object' && !Array.isArray(returned) && 'header' in returned && 'rows' in returned) next = returned;
    next.id = app.pack.id;
    if (bump && issuedAgainstCurrent(next)) next = bumpRevision(next);
    setPack(next);
    scheduleSave(next);
    emit({ sections });
  },

  /** fn(pack, {sections}) runs after every change. Returns a function that stops it. */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /**
   * Show a message under the top bar ('' clears it). kind: "error" | "info".
   * actions: extra buttons before Dismiss, [{label, testid, onClick}].
   */
  notify(message, kind = 'error', actions = []) {
    const box = $('notice');
    if (!box) return;
    shownNotice = message || '';
    if (!message) { box.hidden = true; fill(box); return; }
    box.dataset.kind = kind;
    fill(box,
      h('p', { class: 'notice-text' }, message),
      actions.map((a) => h('button', { type: 'button', class: 'btn', testid: a.testid, onClick: a.onClick }, a.label)),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => app.notify('') }, 'Dismiss'));
    box.hidden = false;
  },

  /**
   * Make an order issued: `issued` is what issuePO returned for one of this pack's drafts.
   * Its record in the issued-orders store is written first, and only then does the pack show
   * it as issued. Rejects, changing nothing, if storage refuses that record.
   * - The pack was deleted in another tab: nothing is kept, the order stays a draft on this
   *   page and the page asks what to do with the pack.
   * - Another tab issued this order first: that issued order is the one shown, and the page says so.
   */
  async issue(issued) {
    const { id } = app.pack;
    const kept = await addIssued(id, [issued]);
    if (kept.deleted) {
      // The pack stays on this page, order and all, until the user has chosen.
      const pack = app.packs.find((p) => p.id === id);
      if (pack && !unsaved.has(id)) unsaved.set(id, pack);
      goneElsewhere(id);
      return;
    }
    if (kept.existing.includes(issued.id)) {
      let stored = null;
      try { stored = await loadPack(id); } catch { stored = null; }
      if (stored?.deleted) { goneElsewhere(id); return; }
      adoptIssued(id, stored ? stored.issued : []);
      app.notify(ALREADY_ISSUED, 'info');
      return;
    }
    if (app.pack.id === id) {
      app.update((p) => mergeIssued(p, [issued]).pack, { bump: false, sections: ['pos'] });
    } else {
      // Another pack was opened meanwhile: the order's own pack still gets it.
      adoptIssued(id, [issued]);
      const pack = app.packs.find((p) => p.id === id);
      if (pack) scheduleSave(pack);
    }
  },

  /** Open another stored pack. */
  open(id) {
    const pack = app.packs.find((p) => p.id === id);
    if (!pack || pack === app.pack) return;
    flush();
    app.pack = pack;
    setCurrent(id).catch(() => {});
    emit({ sections: 'all' });
  },

  /** Add a pack to the list and open it. */
  add(pack) {
    flush();
    setPack(pack);
    scheduleSave(pack);
    setCurrent(pack.id).catch(() => {});
    emit({ sections: 'all' });
  },

  /**
   * Reset the open pack: for storage this is a delete followed by a new pack. The old pack is
   * deleted for good, its issued orders with it, exactly as remove() deletes one, and a blank
   * pack with a new id takes its place, all in one write. Another tab that still holds the old
   * pack is told it was deleted.
   */
  reset() {
    const old = app.pack.id;
    const fresh = newPack();
    // A reset pack that was itself not stored yet still has its own old packs to delete.
    const before = retiring.get(old) || [];
    forget(old);
    markDeleted(old);
    const i = app.packs.findIndex((p) => p.id === old);
    if (i >= 0) app.packs[i] = fresh; else app.packs.push(fresh);
    app.pack = fresh;
    retiring.set(fresh.id, [old, ...before]);
    scheduleSave(fresh);
    emit({ sections: 'all' });
    flush();
  },

  /** Delete the open pack; another one (or a fresh one) is opened in its place. */
  remove() {
    const id = app.pack.id;
    // A pack that replaced others in a reset not stored yet: those are deleted with it.
    const ids = [id, ...(retiring.get(id) || [])];
    forget(id);
    showStale();
    app.packs = app.packs.filter((p) => p.id !== id);
    const gone = () => Promise.all(ids.map((x) => deletePack(x).then(() => announce('delete', x), () => {})));
    if (app.packs.length) {
      gone();
      app.pack = app.packs[0];
      setCurrent(app.pack.id).catch(() => {});
      emit({ sections: 'all' });
    } else {
      // The replacement is stored (and other tabs told of it) before the old pack goes,
      // so no tab is ever left with nothing to show.
      app.add(newPack());
      flush().then(gone);
    }
  },

  /** Resolves when everything changed so far has been written to storage. */
  flush,
};

// ---- top bar ---------------------------------------------------------------------------

function packLabel(pack) {
  const parts = [pack.header?.styleNumber, pack.header?.styleName].map((s) => String(s ?? '').trim()).filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Untitled pack';
}

function syncBar(pack) {
  const select = $('pack-select');
  const wanted = app.packs.map((p) => [p.id, packLabel(p)]);
  const shown = [...select.options].map((o) => [o.value, o.textContent]);
  if (JSON.stringify(wanted) !== JSON.stringify(shown)) {
    fill(select, wanted.map(([value, label]) => h('option', { value }, label)));
  }
  select.value = pack.id;

  const letter = pack.paper === 'Letter';
  document.body.dataset.paper = letter ? 'Letter' : 'A4';
  const paper = $('paper-toggle');
  paper.textContent = letter ? 'Paper: US Letter' : 'Paper: A4';
  paper.setAttribute('aria-pressed', String(letter));
  // The printed page size cannot follow a body attribute in CSS alone, so the rule is written here.
  document.getElementById('page-size').textContent = `@page { size: ${letter ? 'letter' : 'A4'} landscape; margin: 10mm; }`;
  document.title = `${packLabel(pack) === 'Untitled pack' ? '' : `${packLabel(pack)} · `}ChoZen Tech Pack Studio`;
}

async function importFile(file) {
  let pack;
  try {
    pack = parsePack(await file.text());
  } catch (err) {
    // parsePack explains itself in plain words ("Not a ChoZen tech pack file", or a file from a newer version).
    const why = err instanceof Error && err.message ? err.message.replace(/\.$/, '') : 'That file could not be read';
    app.notify(`${why}. Nothing was changed.`);
    return;
  }
  // The save counter belongs to this browser's storage, not to the file.
  delete pack.savedSeq;
  const existing = app.packs.find((p) => p.id === pack.id);
  if (existing) {
    // Orders that are issued in storage stay exactly as they are, whatever the file holds.
    const issued = await storedIssued(existing);
    const kept = issued.length ? ` Its ${orders(issued.length)} will be kept as ${issued.length === 1 ? 'it is' : 'they are'} now, whatever the file holds.` : '';
    if (window.confirm(`"${packLabel(existing)}" is already here. Replace it with the version in the file?${kept}\n\nCancel opens the file as a separate copy instead.`)) {
      pack = mergeIssued(pack, issued).pack;
    } else {
      pack.id = uid();
    }
  } else if (await isDeleted(pack.id).catch(() => false)) {
    // A pack deleted in this browser stays deleted: the file comes in as a new pack.
    pack.id = uid();
  }
  // Issued orders in the file that this browser does not have yet get their own record; one
  // it already has (same pack and order) stays exactly as it is and replaces the file's.
  try {
    await addIssued(pack.id, issuedOrders(pack));
    pack = mergeIssued(pack, (await loadPack(pack.id)).issued).pack;
  } catch { /* storage is refusing writes: the pack is still opened, and the page reports the failed save */ }
  app.notify('');
  app.add(pack);
  const shared = sharedIssuedNumber(pack);
  if (shared) app.notify(`Two issued purchase orders share the number ${shared}.`, 'info');
}

const orders = (n) => `${n} issued purchase order${n === 1 ? '' : 's'}`;

/** The issued orders of a pack: the ones in storage, and any on this page not stored yet. */
async function storedIssued(pack) {
  let stored = [];
  try { stored = (await loadPack(pack.id)).issued; } catch { stored = []; }
  const ids = new Set(stored.map((po) => po.id));
  return [...stored, ...issuedOrders(pack).filter((po) => !ids.has(po.id))];
}

/** JSON text for records that could not be opened as packs: they may hold anything at all. */
function asideText(records) {
  const inside = new WeakSet();
  const safe = (v) => {
    if (typeof v === 'bigint') return `${v}n`;
    if (typeof v === 'function' || typeof v === 'symbol') return String(v);
    if (v === null || typeof v !== 'object') return v;
    if (inside.has(v)) return '[circular]';
    inside.add(v);
    let out;
    if (Array.isArray(v)) out = v.map(safe);
    else if (v instanceof Date) out = Number.isNaN(v.getTime()) ? null : v.toISOString();
    else if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) out = `[${Object.prototype.toString.call(v).slice(8, -1)}]`;
    else { out = {}; for (const key of Object.keys(v)) out[key] = safe(v[key]); }
    inside.delete(v);
    return out;
  };
  return JSON.stringify({ format: 'chozen-techpack-set-aside', savedAt: new Date().toISOString(), records: records.map(safe) }, null, 1);
}

async function downloadAside() {
  let records = [];
  try { records = await loadAside(); } catch { records = []; }
  if (!records.length) { app.notify('There are no set-aside packs to download.', 'info'); return; }
  downloadText(`chozen-techpack-set-aside-${new Date().toISOString().slice(0, 10)}.json`, asideText(records), 'application/json');
}

function wireBar() {
  $('pack-select').addEventListener('change', (e) => app.open(e.target.value));
  $('new-pack').addEventListener('click', () => app.add(newPack()));
  $('delete-pack').addEventListener('click', async () => {
    const { id } = app.pack;
    const n = (await storedIssued(app.pack)).length;
    if (app.pack.id !== id) return;
    const also = n ? ` Its ${orders(n)} will be deleted too.` : '';
    if (window.confirm(`Delete "${packLabel(app.pack)}" from this browser?${also} This cannot be undone. Export the pack first if you may need it again.`)) app.remove();
  });
  $('import-pack').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await importFile(file);
  });
  $('export-pack').addEventListener('click', () => {
    const name = fileSlug(app.pack.header?.styleNumber || app.pack.header?.styleName, 'tech-pack');
    // The save counter is this browser's bookkeeping and stays out of the file.
    const { savedSeq: _seq, ...pack } = app.pack;
    downloadText(`${name}.techpack.json`, serializePack(pack), 'application/json');
  });
  $('export-csv').addEventListener('click', () => {
    const name = fileSlug(app.pack.header?.styleNumber || app.pack.header?.styleName, 'tech-pack');
    downloadText(`${name}-measurements.csv`, measurementsCsv(app.pack), 'text/csv');
  });
  $('paper-toggle').addEventListener('click', () => app.update((p) => { p.paper = p.paper === 'Letter' ? 'A4' : 'Letter'; }, { bump: false }));
  $('print').addEventListener('click', () => {
    if (document.body.dataset.printScope === 'po' && !document.querySelector('.sheet[data-page="po"]')) {
      app.notify('There is no purchase order to print yet. Add one in Purchase orders, or choose another option next to Print.', 'info');
      return;
    }
    window.print();
  });
  $('reset').addEventListener('click', async () => {
    const { id } = app.pack;
    const n = (await storedIssued(app.pack)).length;
    if (app.pack.id !== id) return;
    const also = n ? ` This deletes its ${orders(n)} as well.` : '';
    if (!window.confirm(`Reset this pack? Everything in it, photos and purchase orders included, will be cleared.${also} This cannot be undone.`)) return;
    app.reset();
    app.notify('');
  });
}

// ---- start -----------------------------------------------------------------------------

async function start() {
  const state = await loadState();
  // Each stored pack is opened on its own: one that cannot be read is set aside, the rest open.
  const aside = [];
  app.packs = [];
  for (const raw of state.packs) {
    // The issued orders kept in their own store are laid over each pack as it is opened.
    try { app.packs.push(openWithIssued(raw, state.issued.get(raw?.id) || [])); } catch { aside.push(raw?.id); }
  }
  for (const id of aside) {
    if (typeof id === 'string' || typeof id === 'number') await setAside(id).catch(() => {});
  }
  if (!app.packs.length) {
    const pack = newPack();
    app.packs = [pack];
    await savePacks([{ pack }]).catch(() => {});
    await setCurrent(pack.id).catch(() => {});
  }
  app.pack = app.packs.find((p) => p.id === state.currentId) || app.packs[0];

  const previewRoot = $('preview');
  let frame = 0;
  const drawPreview = () => {
    frame = 0;
    renderPreview(app.pack, previewRoot);
    fitPreview(previewRoot, app.pack.paper);
  };

  wireBar();
  initForm(document.getElementById('form'), app);
  app.subscribe((pack) => {
    syncBar(pack);
    if (!frame) frame = requestAnimationFrame(drawPreview);
  });
  syncBar(app.pack);
  drawPreview();
  new ResizeObserver(() => fitPreview(previewRoot, app.pack.paper)).observe(previewRoot.parentElement);
  // The last edit before the tab is closed, reloaded or hidden is written at once.
  window.addEventListener('pagehide', persistNow);
  // Changes waiting for the "which version" choice exist only on this page: ask before leaving it.
  window.addEventListener('beforeunload', (e) => { if (conflicts.size || deletedHere.size) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistNow(); });
  // Messages are handled one after the other, in the order they were sent: a tab that stores
  // a replacement pack and then deletes the old one is followed in that order here too.
  let remote = Promise.resolve();
  if (channel) channel.onmessage = (e) => { remote = remote.then(() => onRemote(e.data)).catch(() => {}); };
  showStatus();
  // Said once: the late write has been removed, so the next load finds nothing to report.
  const late = state.late ? LATE_WRITE : '';
  if (storageMode() === 'memory') app.notify(NO_STORAGE);
  else if (aside.length) {
    app.notify(`${aside.length === 1 ? 'One saved pack could not be opened and was set aside.' : `${aside.length} saved packs could not be opened and were set aside.`} Download keeps a copy of what was set aside as a file.${late ? ` ${late}` : ''}`,
      'error', [{ label: 'Download', testid: 'aside-download', onClick: downloadAside }]);
  } else if (late) app.notify(late, 'info');
  document.body.dataset.ready = 'true';
}

start().catch((err) => {
  console.error(err);
  app.notify('ChoZen Tech Pack Studio could not start in this browser. Try reloading the page.');
});
