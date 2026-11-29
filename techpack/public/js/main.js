// ChoZen Tech Pack Studio: page start-up, the shared `app` object and the top bar.
import { newPack, bumpRevision, serializePack, parsePack, uid } from '../lib/pack.js';
import { measurementsCsv } from '../lib/csv.js';
import { loadState, savePack, deletePack, setCurrent, storageMode } from './store.js';
import { initForm } from './form.js';
import { renderPreview, fitPreview } from './preview.js';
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

const dirty = new Map();
let saveTimer = null;
let saving = Promise.resolve();

function setSaveStatus(text, bad = false) {
  const el = $('save-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-bad', bad);
}

function scheduleSave(pack) {
  dirty.set(pack.id, pack);
  setSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY_MS);
}

function flush() {
  clearTimeout(saveTimer);
  const batch = [...dirty.values()];
  dirty.clear();
  if (!batch.length) return saving;
  saving = saving.then(async () => {
    try {
      for (const pack of batch) await savePack(pack);
      if (!dirty.size) {
        if (storageMode() === 'memory') setSaveStatus('Not saved: this browser is blocking storage. Use Export pack to keep your work.', true);
        else setSaveStatus('Saved');
      }
    } catch {
      setSaveStatus('Not saved: browser storage is full or unavailable. Use Export pack to keep your work.', true);
    }
  });
  return saving;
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
    deletePack(id).catch(() => {});
    if (app.packs.length) {
      app.pack = app.packs[0];
      setCurrent(app.pack.id).catch(() => {});
      emit({ sections: 'all' });
    } else {
      app.add(newPack());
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
  $('print').addEventListener('click', () => window.print());
  $('reset').addEventListener('click', () => {
    if (!window.confirm('Reset this pack? Everything in it, photos and purchase orders included, will be cleared. This cannot be undone.')) return;
    app.update(() => newPack(), { bump: false, sections: 'all' });
    app.notify('');
  });
}

// ---- start -----------------------------------------------------------------------------

async function start() {
  const state = await loadState();
  // Reading each stored pack through the file parser fills in anything an older version did not save.
  app.packs = state.packs.map((p) => { try { return parsePack(serializePack(p)); } catch { return p; } });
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
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  setSaveStatus(storageMode() === 'memory' ? 'Not saved: this browser is blocking storage. Use Export pack to keep your work.' : 'Saved', storageMode() === 'memory');
  document.body.dataset.ready = 'true';
}

start().catch((err) => {
  console.error(err);
  app.notify('ChoZen Tech Pack Studio could not start in this browser. Try reloading the page.');
});
