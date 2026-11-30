// ChoZen Tech Pack Studio: page start-up, the shared `app` object and the top bar.
import { newPack, bumpRevision, serializePack, parsePack, uid } from '../lib/pack.js';
import { measurementsCsv } from '../lib/csv.js';
import { loadState, loadPack, savePacks, deletePack, setCurrent, setAside, writeNow, storageMode } from './store.js';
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

const dirty = new Map();   // packs changed since they were last handed to storage
let saveTimer = null;
let writing = 0;           // writes handed to storage and not yet confirmed
let saving = Promise.resolve();

const NOT_SAVED = 'Your latest changes could not be saved: this browser\'s storage is full or switched off. Use Export pack to keep your work.';
const NO_STORAGE = 'This browser is not keeping your work (its storage is blocked, as it is in some private windows). Use Export pack before you close the page.';
const CHANGED_ELSEWHERE = 'This pack was changed in another tab. Reload to see it.';
let shownNotice = '';

function setSaveStatus(text, bad = false) {
  const el = $('save-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-bad', bad);
}

// Other tabs of this page in the same browser are told about every save and delete.
const channel = (() => { try { return new BroadcastChannel('chozen-techpack'); } catch { return null; } })();
function announce(type, id) {
  try { channel?.postMessage({ type, id }); } catch { /* the other tabs find out when they reload */ }
}

function scheduleSave(pack) {
  dirty.set(pack.id, pack);
  setSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY_MS);
}

function wrote(batch, ok) {
  writing -= 1;
  if (ok) for (const pack of batch) announce('save', pack.id);
  if (!ok) {
    setSaveStatus('Not saved. Use Export pack to keep your work.', true);
    app.notify(NOT_SAVED);
  } else if (!dirty.size && !writing) {
    if (storageMode() === 'memory') setSaveStatus('Not saved: this browser is blocking storage. Use Export pack to keep your work.', true);
    else setSaveStatus('Saved');
    if (shownNotice === NOT_SAVED) app.notify('');
  }
}

/** Hand everything changed so far to storage. Resolves when storage has confirmed it (or failed). */
function flush() {
  clearTimeout(saveTimer);
  const batch = [...dirty.values()];
  dirty.clear();
  if (!batch.length) return saving;
  writing += 1;
  // The write is started here and now, not queued behind earlier ones: storage keeps writes
  // in the order they were started, so an older copy can never land on top of a newer one.
  const write = savePacks(batch).then(() => wrote(batch, true), () => wrote(batch, false));
  saving = Promise.all([saving, write]).then(() => {});
  return saving;
}

/** The page is closing or being hidden: write without waiting for anything. */
function persistNow() {
  if (!app.pack) return;
  clearTimeout(saveTimer);
  const batch = [...dirty.values()];
  writing += 1;
  if (writeNow(batch, app.pack.id, (ok) => wrote(batch, ok))) dirty.clear();
  else { writing -= 1; flush(); }
}

const hasUnsaved = (id) => dirty.has(id) || writing > 0;

// Stored records are opened one at a time through the file parser, which repairs what it can.
function openStored(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) throw new Error('not a pack');
  return parsePack(serializePack(raw));
}

/** Another tab saved or deleted a pack. */
async function onRemote(msg) {
  if (!app.pack || !msg || typeof msg.id !== 'string') return;
  const { id } = msg;
  if (msg.type === 'delete') {
    if (!app.packs.some((p) => p.id === id)) return;
    if (hasUnsaved(id)) return; // it has edits here that are about to be stored again
    app.packs = app.packs.filter((p) => p.id !== id);
    if (app.pack.id !== id) { emit({ sections: [] }); return; }
    if (!app.packs.length) { app.add(newPack()); return; }
    app.pack = app.packs[0];
    setCurrent(app.pack.id).catch(() => {});
    emit({ sections: 'all' });
    return;
  }
  if (msg.type !== 'save') return;
  const blocked = () => (id === app.pack.id ? hasUnsaved(id) : dirty.has(id));
  if (blocked()) { if (id === app.pack.id) app.notify(CHANGED_ELSEWHERE, 'info'); return; }
  let pack;
  try { pack = openStored(await loadPack(id)); } catch { return; }
  if (blocked()) { if (id === app.pack.id) app.notify(CHANGED_ELSEWHERE, 'info'); return; }
  const mine = id === app.pack.id;
  const i = app.packs.findIndex((p) => p.id === id);
  if (i >= 0) app.packs[i] = pack; else app.packs.push(pack);
  if (mine) app.pack = pack;
  emit({ sections: mine ? 'all' : [] });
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

  /** Show a message under the top bar ('' clears it). kind: "error" | "info". */
  notify(message, kind = 'error') {
    const box = $('notice');
    if (!box) return;
    shownNotice = message || '';
    if (!message) { box.hidden = true; fill(box); return; }
    box.dataset.kind = kind;
    fill(box,
      h('p', { class: 'notice-text' }, message),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => app.notify('') }, 'Dismiss'));
    box.hidden = false;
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

  /** Delete the open pack; another one (or a fresh one) is opened in its place. */
  remove() {
    const id = app.pack.id;
    dirty.delete(id);
    app.packs = app.packs.filter((p) => p.id !== id);
    const gone = () => deletePack(id).then(() => announce('delete', id), () => {});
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
  const existing = app.packs.find((p) => p.id === pack.id);
  if (existing && !window.confirm(`"${packLabel(existing)}" is already here. Replace it with the version in the file?\n\nCancel opens the file as a separate copy instead.`)) {
    pack.id = uid();
  }
  app.notify('');
  app.add(pack);
}

function wireBar() {
  $('pack-select').addEventListener('change', (e) => app.open(e.target.value));
  $('new-pack').addEventListener('click', () => app.add(newPack()));
  $('delete-pack').addEventListener('click', () => {
    if (window.confirm(`Delete "${packLabel(app.pack)}" from this browser? This cannot be undone. Export the pack first if you may need it again.`)) app.remove();
  });
  $('import-pack').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await importFile(file);
  });
  $('export-pack').addEventListener('click', () => {
    const name = fileSlug(app.pack.header?.styleNumber || app.pack.header?.styleName, 'tech-pack');
    downloadText(`${name}.techpack.json`, serializePack(app.pack), 'application/json');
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
  $('reset').addEventListener('click', () => {
    if (!window.confirm('Reset this pack? Everything in it, photos and purchase orders included, will be cleared. This cannot be undone.')) return;
    app.update(() => newPack(), { bump: false, sections: 'all' });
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
    try { app.packs.push(openStored(raw)); } catch { aside.push(raw?.id); }
  }
  for (const id of aside) {
    if (typeof id === 'string' || typeof id === 'number') await setAside(id).catch(() => {});
  }
  if (!app.packs.length) {
    const pack = newPack();
    app.packs = [pack];
    await savePacks([pack]).catch(() => {});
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
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistNow(); });
  if (channel) channel.onmessage = (e) => { onRemote(e.data).catch(() => {}); };
  setSaveStatus(storageMode() === 'memory' ? 'Not saved: this browser is blocking storage. Use Export pack to keep your work.' : 'Saved', storageMode() === 'memory');
  if (storageMode() === 'memory') app.notify(NO_STORAGE);
  else if (aside.length) app.notify(aside.length === 1 ? 'One saved pack could not be opened and was set aside.' : `${aside.length} saved packs could not be opened and were set aside.`);
  document.body.dataset.ready = 'true';
}

start().catch((err) => {
  console.error(err);
  app.notify('ChoZen Tech Pack Studio could not start in this browser. Try reloading the page.');
});
