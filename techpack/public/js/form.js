// The form: one collapsible section per part of the pack, in the order the pack prints.
// Typing changes the pack and the preview only; a section is rebuilt when its structure
// changes (a row added, the size range edited, another pack opened).
import { h, fill, str } from './dom.js';
import { GARMENT_TYPES, parseSizes, packSizes, pickBaseSize, resizeRows, starterRows, uid } from '../lib/pack.js';
import { draftUnits } from '../lib/po.js';
import { remapMarkers } from '../lib/markers.js';
import { field, selectField, button, imageSlot, slot, aiButton } from './form-kit.js';
import { measurementsSection } from './form-measure.js';
import { coloursSection, artworksSection, imageTiles } from './form-lists.js';
import { isImage, cropImage } from './images.js';
import { lineEditor, markerEditor, linesFor, defaultLines, syncLines, nextMarkerNumber, removeMarker, addProposedPoints, appendAiLines, constructionPoints } from './overlay.js';
import { getConfig, requestFlat, analyze, autoPoints, aiHome, aiReady, confirmSend, confirmPaid, confirmFlatCost, runAi, setAiStatus } from './ai.js';

const NOT_SET = 'not set';
const SIDE_NAME = { front: 'Front', back: 'Back' };

// Which side the two picture editors are showing. Not part of the pack.
const view = { lines: 'front', markers: 'front' };
// Rebuild form sections without changing the pack (a tab was switched, the AI settings arrived).
let redraw = () => {};

function tabs(prefix, current, pick) {
  return h('div', { class: 'tabs', role: 'group', 'aria-label': 'Side' }, ['front', 'back'].map((side) => button(SIDE_NAME[side], {
    testid: `${prefix}-tab-${side}`, pressed: current === side, onClick: () => pick(side),
  })));
}

const lower = (s) => str(s).toLowerCase();

/** A {size: value} map with each key respelled the way the new size range spells it ("m" -> "M"). */
function respell(map, spelling) {
  if (!map || typeof map !== 'object') return map;
  const out = {};
  // An entry already under the new spelling wins over one that only matches when case is ignored.
  for (const [key, v] of Object.entries(map)) { const now = spelling.get(lower(key)); if (now && now !== key && !Object.hasOwn(map, now)) out[now] = v; }
  for (const [key, v] of Object.entries(map)) { const now = spelling.get(lower(key)); if (!now || now === key) out[key] = v; }
  return out;
}

/**
 * The size range field was left (or Enter pressed): make the table match it. Sizes are matched
 * without regard to case, so respelling one keeps its column. If a size that holds a
 * measurement, or a quantity in a draft purchase order, would go, the page asks first; "no"
 * puts the size range back as it was.
 * Returns the size range text now in force.
 */
function commitSizeRange(app, typed, previous) {
  const sizes = parseSizes(typed);
  if (!sizes.length) return previous;
  const spelling = new Map(sizes.map((s) => [lower(s), s]));
  const order = parseSizes(previous).map(lower);
  const going = [];
  for (const row of app.pack.rows) {
    for (const [size, v] of Object.entries(row?.values || {})) {
      if (str(v).trim() !== '' && !spelling.has(lower(size)) && !going.includes(size)) going.push(size);
    }
  }
  const measured = going.length > 0;
  // Sizes that hold quantities in a draft purchase order (as the order showed them until now).
  const before = { ...app.pack, header: { ...app.pack.header, sizeRange: previous } };
  const leaving = parseSizes(previous).filter((s) => !spelling.has(lower(s)));
  const ordered = leaving.filter((s) => draftUnits(before, { sizes: [s] }).units > 0);
  const drafts = draftUnits(before, { sizes: ordered });
  for (const s of ordered) if (!going.some((g) => lower(g) === lower(s))) going.push(s);
  const place = (s) => { const i = order.indexOf(lower(s)); return i < 0 ? order.length : i; };
  going.sort((a, b) => place(a) - place(b));
  const units = `${drafts.units} unit${drafts.units === 1 ? '' : 's'} entered in draft purchase order${drafts.orders.length === 1 ? '' : 's'} ${drafts.orders.join(', ')}`;
  const loss = [measured && 'their measurements', drafts.units > 0 && units].filter(Boolean).join(' and ');
  if (going.length && !window.confirm(`Removing sizes ${going.join(', ')} will delete ${loss}. Continue?`)) {
    app.update((p) => { p.header.sizeRange = previous; }, { sections: ['header', 'measurements'] });
    return previous;
  }
  app.update((p) => {
    p.header.sizeRange = typed;
    const rows = p.rows.map((r) => ({ ...r, values: respell(r.values, spelling), manual: respell(r.manual, spelling), steps: respell(r.steps, spelling) }));
    p.rows = resizeRows(rows, [], sizes);
    p.baseSize = pickBaseSize(sizes, spelling.get(lower(p.baseSize)) ?? p.baseSize);
    // Draft purchase orders keep their quantities under the respelled size too.
    for (const po of Array.isArray(p.pos) ? p.pos : []) {
      if (po && po.status !== 'issued' && po.qty && typeof po.qty === 'object') {
        for (const id of Object.keys(po.qty)) {
          po.qty[id] = respell(po.qty[id], spelling);
          // Quantities of the sizes that were just removed (after asking) go with them.
          if (po.qty[id] && typeof po.qty[id] === 'object') for (const s of ordered) delete po.qty[id][s];
        }
      }
    }
  }, { sections: ['measurements'] });
  return typed;
}

function headerSection(app) {
  const { header } = app.pack;
  // The size range as it was last settled (typing in the field changes the pack as you go).
  let settledRange = str(header.sizeRange);
  const text = (label, key, extra = {}) => field(label, {
    testid: `field-${key}`, value: header[key] ?? '',
    onInput: (v) => app.update((p) => { p.header[key] = v; }),
    ...extra,
  });
  return [
    imageSlot(app, {
      label: 'Logo', pickName: 'logo image', testid: 'field-logo', image: header.logo, maxEdge: 600, emptyText: 'No logo',
      onImage: (image) => app.update((p) => { p.header.logo = image; }, { sections: ['header'] }),
    }),
    h('div', { class: 'grid-2' },
      text('Company', 'company'),
      text('Designer', 'designer'),
      text('Style number', 'styleNumber'),
      text('Style name', 'styleName'),
      text('Main fabric', 'mainFabric'),
      text('Description', 'description'),
      text('Size range', 'sizeRange', {
        hint: 'Sizes separated by commas, smallest first.',
        // While typing, the table follows the list but nothing is thrown away...
        onInput: (v) => app.update((p) => { p.header.sizeRange = v; }, { sections: ['measurements'] }),
        // ...on leaving the field (or Enter), measurements of sizes no longer in the range are
        // dropped, after asking if any of them holds a number.
        onChange: (v) => { settledRange = commitSizeRange(app, v, settledRange); },
      }),
      text('Date', 'date', { type: 'date' })),
  ];
}

const hasValues = (rows) => rows.some((r) => Object.values(r.values || {}).some((v) => String(v ?? '').trim() !== ''));

function photosSection(app) {
  const { pack } = app;
  const photo = (side, label) => imageSlot(app, {
    label, testid: `photo-${side}`, image: pack.photos[side], emptyText: 'No photo',
    // The marker editor in Construction points is drawn over these photos.
    onImage: (image) => app.update((p) => { p.photos[side] = image; }, { sections: ['photos', 'construction'] }),
  });
  return [
    selectField('Garment type', {
      testid: 'garment-type', value: GARMENT_TYPES.includes(pack.garmentType) ? pack.garmentType : NOT_SET,
      options: [{ value: NOT_SET, label: 'Not set' }, ...GARMENT_TYPES.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) }))],
      onChange: (type) => app.update((p) => {
        p.garmentType = type;
        // A table nobody has typed into yet follows the garment type; one with numbers in it is left alone.
        if (!hasValues(p.rows)) p.rows = starterRows(type, packSizes(p));
        syncLines(p);
      }, { sections: ['photos', 'measurements', 'flats'] }),
    }),
    h('p', { class: 'hint' }, 'Sets the starter measurement rows. A table that already has numbers in it is not replaced.'),
    h('div', { class: 'grid-2' }, photo('front', 'Front photo'), photo('back', 'Back photo')),
  ];
}

// ---- technical flats and their dimension lines ---------------------------------------------

/** Draw a flat from the garment photo of that side. Costs AI credits, so it asks first. */
async function generateFlat(app, side) {
  const pack = app.pack;
  const photo = pack.photos?.[side];
  if (!isImage(photo)) { setAiStatus(`Add a ${side} photo in Garment photos first.`, 'error', 'flats'); return; }
  if (!aiReady('flats') || !confirmSend() || !confirmFlatCost()) return;
  // The wait is tied to this pack and this photo: open another pack, reset or change the
  // photo and the page stops asking for the drawing, so it can never land in the wrong place.
  const stop = new AbortController();
  const unsubscribe = app.subscribe((now) => {
    if (now.id !== pack.id || now.photos?.[side]?.dataUrl !== photo.dataUrl) stop.abort();
  });
  await runAi('flats', `Drawing the ${side} flat from the photo. This usually takes under a minute; keep this pack open.`, async (cancel) => {
    cancel.addEventListener('abort', () => stop.abort(), { once: true });
    const image = { ...(await requestFlat(photo, side, pack.garmentType, null, { signal: stop.signal })), ai: true };
    if (stop.signal.aborted) throw new DOMException('Stopped.', 'AbortError');
    app.update((p) => { p.flats[side] = image; syncLines(p); }, { sections: ['flats'] });
    return `${SIDE_NAME[side]} flat added. It is an AI drawing (estimate): check every seam and pocket against the garment before sending.`;
  }, `Stopped waiting for the ${side} flat: the pack or its ${side} photo changed. Credits for a drawing already started may still be used.`,
  `Cancelled: the page stopped waiting for the ${side} flat. Credits for a drawing already started may still be used.`);
  unsubscribe();
}

function linesPart(app) {
  const { pack } = app;
  const side = view.lines;
  const flat = pack.flats?.[side];
  const hidden = pack.lines?.hidden === true;
  const stage = h('div', { class: 'editor' });
  if (!isImage(flat)) {
    stage.append(h('p', { class: 'empty' }, `Add a ${side} flat above to place its dimension lines.`));
  } else if (hidden) {
    stage.append(h('p', { class: 'empty' }, 'The lines are hidden here and in print. They keep their positions.'));
  } else if (!pack.rows.length) {
    stage.append(h('p', { class: 'empty' }, 'Add measurement rows to get dimension lines.'));
  } else {
    lineEditor(stage, flat, linesFor(pack, side), (lines) => app.update((p) => { p.lines[side] = lines; }));
  }
  return [
    h('h3', { class: 'sub' }, 'Dimension lines'),
    h('div', { class: 'toolbar' },
      tabs('lines', side, (next) => { view.lines = next; redraw(['flats']); }),
      button('Hide lines', {
        testid: 'lines-hide', pressed: hidden, title: 'Hide the dimension lines here and on the printed flats page',
        onClick: () => app.update((p) => { p.lines.hidden = !hidden; }, { sections: ['flats'] }),
      }),
      button('Reset', {
        testid: 'lines-reset', kind: 'quiet', title: 'Put every line on this flat back to its starting position',
        onClick: () => {
          if (!window.confirm(`Put every line on the ${side} flat back to its starting position?`)) return;
          app.update((p) => { p.lines[side] = defaultLines(p); }, { sections: ['flats'] });
        },
      })),
    stage,
    h('p', { class: 'hint' }, 'One red line per measurement row, with the row\'s letter. Drag the round ends to the two points that row measures between (or focus an end and use the arrow keys).'),
  ];
}

function flatsSection(app) {
  const { pack } = app;
  const flat = (side, label) => imageSlot(app, {
    label, testid: `flat-${side}-upload`, image: pack.flats[side], emptyText: 'No flat',
    onImage: (image) => app.update((p) => { p.flats[side] = image; syncLines(p); }, { sections: ['flats'] }),
    extra: slot(`flat-${side}-tools`,
      aiButton('Generate from photo', { testid: `flat-${side}-generate`, onClick: () => generateFlat(app, side) }),
      pack.flats[side]?.ai === true && h('p', { class: 'hint' }, 'AI drawing (estimate). Check it against the garment.')),
  });
  return [
    h('p', { class: 'hint' }, 'Upload a black line drawing of each side, or have the AI draw one from the garment photo (uses paid credits; the result is an estimate to check). They print on the flats page.'),
    h('div', { class: 'grid-2' }, flat('front', 'Front flat'), flat('back', 'Back flat')),
    slot('ai-status', aiHome('flats')),
    slot('lines-editor', linesPart(app)),
  ];
}

function textArea(app, key, testid, label, hint, rows = 6) {
  return field(label, {
    testid, multiline: true, rows, value: app.pack[key] ?? '', hint,
    onInput: (v) => app.update((p) => { p[key] = v; }),
  });
}

// ---- materials and details ---------------------------------------------------------------

/** One AI look at the front photo: garment type, material and construction lines, detail close-ups. */
async function autoDetails(app) {
  const pack = app.pack;
  const photo = pack.photos?.front;
  if (!isImage(photo)) { setAiStatus('Add a front photo in Garment photos first.', 'error', 'materials'); return; }
  if (!aiReady('materials') || !confirmPaid()) return;
  await runAi('materials', 'Looking at the front photo…', async (signal) => {
    const found = await analyze(photo, pack.garmentType, { signal });
    // The close-ups are cut out of the real photo at the places the AI named. Nothing is drawn.
    const tiles = [];
    for (const d of found.details) {
      try { tiles.push({ id: uid(), label: `${d.label} (AI estimate)`, image: await cropImage(photo, d.box) }); } catch { /* a box that cannot be cut is left out */ }
    }
    if (app.pack.id !== pack.id || app.pack.photos?.front?.dataUrl !== photo.dataUrl) throw new DOMException('Stopped.', 'AbortError');
    const typed = GARMENT_TYPES.includes(found.garmentType) && !GARMENT_TYPES.includes(pack.garmentType);
    if (!typed && !found.materials.length && !found.construction.length && !tiles.length) {
      throw new Error('The AI found nothing it could describe in this photo. Nothing was changed.');
    }
    app.update((p) => {
      if (typed) {
        p.garmentType = found.garmentType;
        if (!hasValues(p.rows)) p.rows = starterRows(p.garmentType, packSizes(p));
        syncLines(p);
      }
      p.materialsText = appendAiLines(p.materialsText, found.materials);
      p.constructionText = appendAiLines(p.constructionText, found.construction);
      p.details.push(...tiles);
    }, { sections: ['photos', 'flats', 'measurements', 'materials', 'construction'] });
    const said = [
      typed && `garment type set to ${found.garmentType}`,
      found.materials.length && `${found.materials.length} material line${found.materials.length === 1 ? '' : 's'}`,
      found.construction.length && `${found.construction.length} construction point${found.construction.length === 1 ? '' : 's'}`,
      tiles.length && `${tiles.length} close-up${tiles.length === 1 ? '' : 's'} cut from your photo`,
    ].filter(Boolean).join(', ');
    return `Added as AI estimates: ${said}. Check each one before sending.`;
  }, 'Stopped: the pack or its front photo changed while the AI was looking. Nothing was changed.');
}

function materialsSection(app) {
  return [
    textArea(app, 'materialsText', 'materials', 'Materials', 'One line per material. Start a line with > to print it as a note.'),
    slot('auto-details',
      h('div', { class: 'toolbar' }, aiButton('Auto-detect details', { testid: 'auto-details', onClick: () => autoDetails(app) })),
      h('p', { class: 'hint' }, 'Uses a small amount of paid AI credits and asks first each time. Sends the front photo to the AI, which suggests the garment type, materials, construction points and where the details are. Everything it adds is an estimate. Close-ups are cut from your own photo, never drawn by the AI.')),
    aiHome('materials'),
    h('h3', { class: 'sub' }, 'Detail close-ups'),
    imageTiles(app, { key: 'details', prefix: 'detail', addTestid: 'add-detail', addLabel: 'Add detail image', section: 'materials', labelText: 'Detail label' }),
  ];
}

// ---- construction points and their markers -------------------------------------------------

/** Ask the AI to propose construction points on the photo being shown. They arrive as markers plus text, to review. */
async function proposePoints(app) {
  const pack = app.pack;
  const side = view.markers;
  const photo = pack.photos?.[side];
  if (!isImage(photo)) { setAiStatus(`Add a ${side} photo in Garment photos first.`, 'error', 'construction'); return; }
  if (!aiReady('construction') || !confirmPaid()) return;
  await runAi('construction', `Looking for construction points on the ${side} photo…`, async (signal) => {
    const { points } = await autoPoints(photo, side, pack.garmentType, { signal });
    if (app.pack.id !== pack.id || app.pack.photos?.[side]?.dataUrl !== photo.dataUrl) throw new DOMException('Stopped.', 'AbortError');
    if (!points.length) throw new Error('The AI could not see any construction points in this photo. Nothing was changed.');
    let added = 0;
    app.update((p) => { added = addProposedPoints(p, side, points); }, { sections: ['construction'] });
    return `Added ${added} point${added === 1 ? '' : 's'} as AI estimates, each with a marker on the ${side} photo. Move, reword or remove them as needed.`;
  }, 'Stopped: the pack or its photo changed while the AI was looking. Nothing was changed.');
}

function markersPart(app) {
  const { pack } = app;
  const side = view.markers;
  const photo = pack.photos?.[side];
  const stage = h('div', { class: 'editor' });
  if (!isImage(photo)) {
    stage.append(h('p', { class: 'empty' }, `Add a ${side} photo in Garment photos to place markers on it.`));
  } else {
    markerEditor(stage, photo, pack.markers?.[side] || [], (list, change) => {
      if (change?.removed !== undefined) app.update((p) => { removeMarker(p, change.removed); }, { sections: ['construction'] });
      else if (change?.added) app.update((p) => { p.markers[side].push({ n: nextMarkerNumber(p.markers), x: change.added.x, y: change.added.y }); }, { sections: ['construction'] });
      else app.update((p) => { p.markers[side] = list; });
    }, { side });
  }
  return [
    h('h3', { class: 'sub' }, 'Markers on the photos'),
    h('div', { class: 'toolbar' },
      tabs('markers', side, (next) => { view.markers = next; redraw(['construction']); }),
      aiButton('Auto-label points', { testid: 'auto-points', onClick: () => proposePoints(app) })),
    stage,
    h('p', { class: 'hint' }, 'Click or tap the photo to add the next number. Marker 1 goes with line 1 of the text above, marker 2 with line 2, and so on. Drag a marker to move it. Double-click it, press and hold it, or focus it and press Delete to remove it: the later markers renumber and the text line it had moves to the end.'),
  ];
}

const MARKERS_CHECK = 'The construction list changed. Check that each marker still matches its line.';

// How long after the last keystroke the markers are brought into line with the text.
const MARKERS_IDLE_MS = 1500;
// The waiting "bring the markers into line" step of the construction field, if there is one:
// it is run at once when the page is hidden or closed, before the pack is written.
let pendingMarkers = null;

/**
 * The construction text was edited from the lines `before` to what the pack holds now: bring
 * the markers into line. Markers stay with their own line: a marker whose line was deleted
 * goes with it, and the ones after an inserted or deleted line take their line's new number.
 * An edit that cannot be followed leaves the markers alone and says so.
 */
function settleMarkers(app, before) {
  const after = constructionPoints(app.pack.constructionText);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const mapped = remapMarkers(app.pack.markers, before, after);
  const placed = ['front', 'back'].some((side) => Array.isArray(app.pack.markers?.[side]) && app.pack.markers[side].length > 0);
  if (mapped.changed) {
    app.update((p) => { p.markers = mapped.markers; });
    // Only the marker editor is redrawn, and only when a marker changed: the text box keeps its cursor.
    const editor = document.querySelector('[data-slot="markers-editor"]');
    if (editor) fill(editor, markersPart(app));
  }
  if (!mapped.ok && placed) app.notify(MARKERS_CHECK, 'info');
}

function constructionSection(app) {
  // The markers follow the text when the field is left, or after a pause in typing, never
  // key by key: selecting a line's words and typing new ones is an edit to that line, not
  // a line removed and another added. `settled` is the text the markers were last matched to.
  let settled = constructionPoints(app.pack.constructionText);
  let timer = null;
  let box = null;
  const commit = () => {
    clearTimeout(timer);
    timer = null;
    if (pendingMarkers === commit) pendingMarkers = null;
    if (!box || !box.isConnected) return; // the section was rebuilt: its new field has taken over
    const before = settled;
    settled = constructionPoints(app.pack.constructionText);
    settleMarkers(app, before);
  };
  const part = field('Construction points', {
    testid: 'construction', multiline: true, rows: 6, value: app.pack.constructionText ?? '',
    hint: 'One point per line. They are numbered in print. A marker on the photo stays with its line when lines are added or deleted.',
    onInput: (v) => {
      app.update((p) => { p.constructionText = v; });
      clearTimeout(timer);
      timer = setTimeout(commit, MARKERS_IDLE_MS);
      pendingMarkers = commit;
    },
    attrs: {
      onFocus: () => { if (timer === null) settled = constructionPoints(app.pack.constructionText); },
      onBlur: commit,
    },
  });
  box = part.querySelector('textarea');
  return [
    part,
    slot('markers-editor', markersPart(app)),
    aiHome('construction'),
  ];
}

function labelsSection(app) {
  return [
    textArea(app, 'labelsText', 'labels', 'Labels, tags and packaging', 'One line per label, tag or packing instruction.'),
    h('h3', { class: 'sub' }, 'Label and packaging images'),
    imageTiles(app, { key: 'labelImages', prefix: 'label-image', addTestid: 'add-label-image', addLabel: 'Add image', addName: 'Add label or packaging image', section: 'labels', labelText: 'Caption' }),
  ];
}

// Sections in print order. po.js adds "Purchase orders" after Artworks.
export const SECTIONS = [
  { id: 'header', title: 'Header', build: headerSection },
  { id: 'photos', title: 'Garment photos', build: photosSection },
  { id: 'flats', title: 'Technical flats', build: flatsSection },
  { id: 'measurements', title: 'Measurements', build: measurementsSection },
  { id: 'materials', title: 'Materials & details', build: materialsSection },
  { id: 'construction', title: 'Construction points', build: constructionSection },
  { id: 'colours', title: 'Colours', build: coloursSection },
  { id: 'labels', title: 'Labels, tags & packaging', build: labelsSection },
  { id: 'artworks', title: 'Artworks', build: artworksSection },
];

/** Build the form inside `root` and keep it in step with the pack. */
export function initForm(root, app) {
  const bodies = new Map();
  fill(root, SECTIONS.map((s, i) => {
    const body = h('div', { class: 'sec-body' });
    bodies.set(s.id, body);
    return h('details', { class: 'sec', open: true, dataset: { section: s.id } },
      h('summary', null, h('span', { class: 'sec-no', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')), h('h2', null, s.title)),
      body);
  }));

  const render = (ids) => {
    // Rebuilding a section destroys the control that has the focus; put the focus back on its successor.
    const active = document.activeElement;
    const focusId = active?.dataset?.testid;
    const refocus = focusId && ids.some((id) => bodies.get(id)?.contains(active));
    for (const s of SECTIONS) {
      if (!ids.includes(s.id)) continue;
      // One section that cannot be drawn from a damaged pack must not take the form with it.
      try {
        fill(bodies.get(s.id), s.build(app));
      } catch (err) {
        console.warn(`The ${s.title} section could not be drawn.`, err);
        fill(bodies.get(s.id), h('p', { class: 'empty' }, 'This section could not be shown for this pack. The other sections still work.'));
      }
    }
    if (refocus) root.querySelector(`[data-testid="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
  };

  // Registered before the page's own "write now" listeners, so the markers are settled first.
  const settlePending = () => { if (pendingMarkers) pendingMarkers(); };
  window.addEventListener('pagehide', settlePending);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') settlePending(); });

  const all = SECTIONS.map((s) => s.id);
  render(all);
  redraw = render;
  // The AI buttons start disabled; once the server has said whether AI is available, draw them again.
  getConfig().then(() => render(['flats', 'measurements', 'materials', 'construction']));
  app.subscribe((_pack, change) => {
    const ids = change?.sections === 'all' ? all : [...(change?.sections || [])];
    // Sections that follow the rest of the pack are redrawn too, unless the change came from inside them.
    for (const s of SECTIONS) {
      if (s.follow && !ids.includes(s.id) && !bodies.get(s.id).contains(document.activeElement)) ids.push(s.id);
    }
    if (ids.length) render(ids);
  });
}
