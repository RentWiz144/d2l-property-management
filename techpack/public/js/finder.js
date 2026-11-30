// Measurement finder: a photo of the garment being worn plus the model's height gives
// estimated flat measurements. They are shown for review (old -> new per cell), and only
// what the user leaves ticked is imported into the chosen size. Nothing is replaced silently.
//
// The first half is plain logic (also run by the unit tests); the dialog is below it.
import { h, fill } from './dom.js';
import { fileToImage } from './images.js';
import { packSizes, pickBaseSize, newRow, reletter } from '../lib/pack.js';
import { gradeRow, gradeIssues, parseNum, numToCell } from '../lib/grading.js';
import { field, selectField, button, fileButton, thumb, check } from './form-kit.js';
import { syncLines } from './overlay.js';
import { measure, aiHome, aiReady, confirmPaid, runAi, setAiStatus } from './ai.js';

// ---- matching ----------------------------------------------------------------------------

const FILLER = new Set(['the', 'of', 'a', 'an', 'at', 'across', 'total', 'full', 'flat', 'garment']);
// "Chest" and "CHEST WIDTH" are the same point of measure; "sleeve opening" and "SLEEVE" are not.
const DIMENSION = new Set(['width', 'length', 'height']);

function words(name) {
  return new Set(String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !FILLER.has(w)));
}
const sameSet = (a, b) => a.size === b.size && [...a].every((w) => b.has(w));
/** One name is the other with only "width" / "length" / "height" added. */
function looseMatch(a, b) {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size === big.size || ![...small].some((w) => !DIMENSION.has(w))) return false;
  return [...small].every((w) => big.has(w)) && [...big].every((w) => small.has(w) || DIMENSION.has(w));
}

/**
 * Match found measurements [{name, cm, how}] to measurement rows by name.
 * Names are compared without regard to case, punctuation or word order ("Chest Width" =
 * "CHEST WIDTH"); failing that, a name matches a row that only adds or drops width / length /
 * height ("chest" = "CHEST WIDTH"), provided exactly one free row fits. A row takes one
 * measurement. `size` (optional) is the size whose current cell is reported as `old`.
 * -> {matches: [{rowId, name, old, new, letter, rowName, cm, how}], unmatched: [{name, cm, how}]}
 *    `new` is the cell text for the measurement; both lists are in the order found.
 */
export function matchMeasurements(found, rows, size) {
  const list = (Array.isArray(found) ? found : [])
    .map((m) => ({ name: typeof m?.name === 'string' ? m.name.trim() : '', cm: parseNum(typeof m?.cm === 'number' ? m.cm : String(m?.cm ?? '')), how: typeof m?.how === 'string' ? m.how : '' }))
    .filter((m) => m.name && m.cm !== null && m.cm > 0)
    .map((m) => ({ ...m, words: words(m.name) }));
  const free = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object').map((row) => ({ row, words: words(row.name) }));
  const taken = new Map(); // found entry -> row

  const claim = (entry, pick) => {
    const at = pick();
    if (at < 0) return;
    taken.set(entry, free[at].row);
    free.splice(at, 1);
  };
  for (const entry of list) claim(entry, () => (entry.words.size ? free.findIndex((f) => sameSet(f.words, entry.words)) : -1));
  for (const entry of list) {
    if (taken.has(entry)) continue;
    claim(entry, () => {
      const fits = free.map((f, i) => (looseMatch(entry.words, f.words) ? i : -1)).filter((i) => i >= 0);
      return fits.length === 1 ? fits[0] : -1;
    });
  }

  const matches = [];
  const unmatched = [];
  for (const entry of list) {
    const row = taken.get(entry);
    if (!row) { unmatched.push({ name: entry.name, cm: entry.cm, how: entry.how }); continue; }
    const old = size !== undefined && row.values && Object.hasOwn(row.values, size) ? String(row.values[size] ?? '') : '';
    matches.push({ rowId: row.id, name: entry.name, old, new: numToCell(entry.cm), letter: String(row.letter ?? ''), rowName: String(row.name ?? ''), cm: entry.cm, how: entry.how });
  }
  return { matches, unmatched };
}

/**
 * Apply an import to the rows (returns new rows; the input is not changed).
 * - each match sets the row's `size` cell and marks it hand-entered, then the row is re-graded
 *   from that size: cells typed by hand are kept, the others are recomputed;
 * - each entry of `additions` ([{name, cm}]) becomes a new row holding only that cell. Its
 *   steps are the usual new-row guesses, so it is left ungraded for the user to check.
 * -> {rows, issues: [{letter, name, size, reason}]}: cells grading had to leave empty, and why.
 */
export function applyImport(rows, sizes, size, matches, additions) {
  const wanted = new Map((matches || []).map((m) => [m.rowId, m]));
  const issues = [];
  const out = (rows || []).map((row) => {
    const m = wanted.get(row.id);
    if (!m) return row;
    const set = { ...row, values: { ...row.values, [size]: m.new }, manual: { ...row.manual, [size]: true } };
    for (const issue of gradeIssues(set, sizes, size)) issues.push({ letter: row.letter, name: row.name, size: issue.size, reason: issue.reason });
    return gradeRow(set, sizes, size);
  });
  for (const extra of additions || []) {
    const cm = parseNum(typeof extra?.cm === 'number' ? extra.cm : String(extra?.cm ?? ''));
    const name = String(extra?.name ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!name || cm === null) continue;
    const row = newRow(name, '', sizes);
    row.values[size] = numToCell(cm);
    row.manual[size] = true;
    out.push(row);
  }
  return { rows: reletter(out), issues };
}

// ---- the dialog --------------------------------------------------------------------------

const REASON = { 'no step': (s) => `no step for ${s}`, 'below zero': (s) => `${s} would be below zero`, 'out of range': (s) => `${s} is out of range` };

let dialog = null;
let parts = null;
// What the dialog is working on. The model photo stays here; it is never stored in the pack.
const st = { app: null, image: null, name: '', height: '', size: '', result: null, skip: new Set(), add: new Set() };

function close() {
  if (dialog?.open) dialog.close();
}

function drawPhoto() {
  fill(parts.photo,
    thumb(st.image, 'No photo', 'Photo of the garment being worn'),
    fileButton(st.image ? 'Replace photo' : 'Choose photo', {
      name: st.image ? 'Replace photo of the garment being worn' : 'Choose photo of the garment being worn',
      testid: 'finder-photo',
      onFiles: async ([file]) => {
        try {
          st.image = await fileToImage(file, 1600);
          setAiStatus('', 'idle', 'finder');
        } catch (err) {
          setAiStatus(err?.message || 'That file is not an image.', 'error', 'finder');
        }
        drawPhoto();
      },
    }));
}

function drawResults() {
  const { app, result, size } = st;
  if (!result) { fill(parts.results); return; }
  const { matches, unmatched } = matchMeasurements(result.measurements, app.pack.rows, size);
  const cm = (v) => `${numToCell(v)} cm approx.`;
  const entry = (title, value, how, where, tick) => h('li', { class: 'find' },
    tick,
    h('div', { class: 'find-main' },
      h('p', { class: 'find-name' }, h('span', null, title), h('span', { class: 'find-cm' }, value)),
      how && h('p', { class: 'find-how' }, h('span', { class: 'find-key' }, 'How it is measured: '), how),
      h('p', { class: 'find-to' }, where)));

  fill(parts.results,
    h('h3', { class: 'sub' }, `Estimates for review · size ${size}`),
    h('p', { class: 'ai-warning' }, 'These are AI estimates from one photo, not measurements. Confirm every number with a pattern maker before production.'),
    result.notes && h('p', { class: 'hint' }, `AI note (estimate): ${result.notes}`),
    h('ul', { class: 'finds' },
      matches.map((m, i) => entry(m.name, cm(m.cm), m.how,
        [h('span', { class: 'find-row' }, `${m.letter} ${m.rowName}`.trim()), ` · size ${size}: `, h('strong', null, `${m.old.trim() || 'empty'} → ${m.new}`)],
        check('Import', { testid: `finder-use-${i}`, checked: !st.skip.has(m.rowId), onChange: (on) => { if (on) st.skip.delete(m.rowId); else st.skip.add(m.rowId); } }))),
      unmatched.map((u, i) => entry(u.name, cm(u.cm), u.how,
        'No row with this name. Tick to add it as a new row.',
        check('Add row', { testid: `finder-add-${i}`, checked: st.add.has(u.name), onChange: (on) => { if (on) st.add.add(u.name); else st.add.delete(u.name); } })))),
    h('p', { class: 'hint' }, `Importing sets size ${size} and marks those cells as typed by hand. The other sizes are then graded from size ${size}; cells you typed yourself are kept. All values are centimetres.`),
    h('div', { class: 'toolbar' },
      button(`Import into size ${size}`, { testid: 'finder-import', kind: 'primary', onClick: importNow })));
}

function importNow() {
  const { app, result, size } = st;
  const sizes = packSizes(app.pack);
  if (!result || !sizes.includes(size)) return;
  const { matches, unmatched } = matchMeasurements(result.measurements, app.pack.rows, size);
  const chosen = matches.filter((m) => !st.skip.has(m.rowId));
  const extra = unmatched.filter((u) => st.add.has(u.name));
  if (!chosen.length && !extra.length) { setAiStatus('Tick at least one measurement to import.', 'error', 'finder'); return; }
  let issues = [];
  app.update((p) => {
    const done = applyImport(p.rows, sizes, size, chosen, extra);
    p.rows = done.rows;
    issues = done.issues;
    // The printed sheet says so until "Measurements confirmed" is ticked (again, after a new import).
    p.aiMeasurements = true;
    p.measurementsConfirmed = false;
    syncLines(p);
  }, { sections: ['measurements', 'flats'] });
  close();
  const n = chosen.length + extra.length;
  const empty = issues.filter((i) => REASON[i.reason]).map((i) => `row ${i.letter}${i.name ? ` (${i.name})` : ''}: ${REASON[i.reason](i.size)}`);
  app.notify(`Imported ${n} estimated measurement${n === 1 ? '' : 's'} into size ${size}. They are estimates: confirm them with a pattern maker.${
    empty.length ? ` Grading left some cells empty: ${[...new Set(empty)].join('; ')}.` : ''}`, 'info');
}

async function run() {
  const { app } = st;
  if (!st.image) { setAiStatus('Choose a photo of the garment being worn first.', 'error', 'finder'); return; }
  if (!st.name.trim()) { setAiStatus('Enter the name of the item.', 'error', 'finder'); return; }
  if (!st.height.trim()) { setAiStatus('Enter the height of the model.', 'error', 'finder'); return; }
  if (!aiReady('finder') || !confirmPaid()) return;
  const height = parseNum(st.height);
  await runAi('finder', 'Estimating measurements from the photo…', async (signal) => {
    const result = await measure({ image: st.image, itemName: st.name.trim(), modelHeight: height === null ? st.height.trim() : height, garmentType: app.pack.garmentType }, { signal });
    if (!result.measurements.length) throw new Error('The AI could not estimate any measurement from this photo. Try a clearer, front-on photo.');
    st.result = result;
    st.skip = new Set();
    st.add = new Set();
    drawResults();
    return `${result.measurements.length} estimate${result.measurements.length === 1 ? '' : 's'} ready. Review them below, then import.`;
  });
}

function build() {
  parts = {
    photo: h('div', { class: 'slot' }),
    size: h('div', null),
    results: h('div', { class: 'finder-results', testid: 'finder-results' }),
  };
  dialog = h('dialog', { class: 'dialog', testid: 'finder-dialog', 'aria-labelledby': 'finder-title', onClose: () => setAiStatus('', 'idle', 'measurements') },
    h('div', { class: 'dialog-in' },
      h('div', { class: 'dialog-head' },
        h('h2', { id: 'finder-title' }, 'Measurement finder'),
        button('Close', { testid: 'finder-close', kind: 'quiet', onClick: close })),
      h('p', { class: 'hint' }, 'Upload a photo of the garment being worn and give the height of the person wearing it. The AI estimates the flat garment measurements for you to review. Each estimate uses a small amount of paid AI credits and asks first. The photo is sent to the AI service and is not saved in the pack.'),
      parts.photo,
      h('div', { class: 'grid-2' },
        field('Item name', { testid: 'finder-name', value: st.name, placeholder: 'e.g. zip hoodie', onInput: (v) => { st.name = v; } }),
        field('Model height (cm)', { testid: 'finder-height', value: st.height, inputmode: 'decimal', placeholder: 'e.g. 178', onInput: (v) => { st.height = v; } })),
      parts.size,
      h('div', { class: 'toolbar' }, button('Estimate measurements', { testid: 'finder-run', kind: 'primary', onClick: run })),
      aiHome('finder'),
      parts.results));
  document.body.append(dialog);
}

/** Open the measurement finder for the pack `app` is editing. */
export function openFinder(app) {
  const sizes = packSizes(app.pack);
  if (!sizes.length) { app.notify('Add sizes to the size range in Header before using the measurement finder.', 'info'); return; }
  if (!dialog) build();
  // A different pack: start clean, so one garment's estimates are never imported into another.
  if (st.app !== app || st.packId !== app.pack.id) { st.image = null; st.result = null; }
  st.app = app;
  st.packId = app.pack.id;
  st.result = null;
  st.size = sizes.includes(st.size) ? st.size : pickBaseSize(sizes, app.pack.baseSize);
  fill(parts.size, selectField('Import into size', {
    testid: 'finder-size', value: st.size, class: 'field-narrow',
    options: sizes.map((s) => ({ value: s, label: s })),
    onChange: (v) => { st.size = v; drawResults(); },
  }));
  drawPhoto();
  drawResults();
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  setAiStatus('', 'idle', 'finder');
}
