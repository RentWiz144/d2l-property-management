// The form: one collapsible section per part of the pack, in the order the pack prints.
// Typing changes the pack and the preview only; a section is rebuilt when its structure
// changes (a row added, the size range edited, another pack opened).
import { h, fill } from './dom.js';
import { GARMENT_TYPES, parseSizes, packSizes, pickBaseSize, resizeRows, starterRows } from '../lib/pack.js';
import { field, selectField, button, imageSlot, slot } from './form-kit.js';
import { measurementsSection } from './form-measure.js';
import { coloursSection, artworksSection, imageTiles } from './form-lists.js';

const NOT_SET = 'not set';

function headerSection(app) {
  const { header } = app.pack;
  const text = (label, key, extra = {}) => field(label, {
    testid: `field-${key}`, value: header[key] ?? '',
    onInput: (v) => app.update((p) => { p.header[key] = v; }),
    ...extra,
  });
  return [
    imageSlot(app, {
      label: 'Logo', testid: 'field-logo', image: header.logo, maxEdge: 600, emptyText: 'No logo',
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
        // ...on leaving the field, measurements of sizes no longer in the range are dropped.
        onChange: (v) => app.update((p) => {
          const sizes = parseSizes(v);
          p.header.sizeRange = v;
          if (!sizes.length) return;
          p.rows = resizeRows(p.rows, [], sizes);
          p.baseSize = pickBaseSize(sizes, p.baseSize);
        }, { sections: ['measurements'] }),
      }),
      text('Date', 'date', { type: 'date' })),
  ];
}

const hasValues = (rows) => rows.some((r) => Object.values(r.values || {}).some((v) => String(v ?? '').trim() !== ''));

function photosSection(app) {
  const { pack } = app;
  const photo = (side, label) => imageSlot(app, {
    label, testid: `photo-${side}`, image: pack.photos[side], emptyText: 'No photo',
    onImage: (image) => app.update((p) => { p.photos[side] = image; }, { sections: ['photos'] }),
  });
  return [
    selectField('Garment type', {
      testid: 'garment-type', value: GARMENT_TYPES.includes(pack.garmentType) ? pack.garmentType : NOT_SET,
      options: [{ value: NOT_SET, label: 'Not set' }, ...GARMENT_TYPES.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) }))],
      onChange: (type) => app.update((p) => {
        p.garmentType = type;
        // A table nobody has typed into yet follows the garment type; one with numbers in it is left alone.
        if (!hasValues(p.rows)) p.rows = starterRows(type, packSizes(p));
      }, { sections: ['photos', 'measurements'] }),
    }),
    h('p', { class: 'hint' }, 'Sets the starter measurement rows. A table that already has numbers in it is not replaced.'),
    h('div', { class: 'grid-2' }, photo('front', 'Front photo'), photo('back', 'Back photo')),
  ];
}

function flatsSection(app) {
  const { pack } = app;
  const flat = (side, label) => imageSlot(app, {
    label, testid: `flat-${side}-upload`, image: pack.flats[side], emptyText: 'No flat',
    onImage: (image) => app.update((p) => { p.flats[side] = image; }, { sections: ['flats'] }),
    // Place for this side's "generate from photo" button.
    extra: slot(`flat-${side}-tools`),
  });
  return [
    h('p', { class: 'hint' }, 'Upload a black line drawing of each side. They print on the flats page.'),
    h('div', { class: 'grid-2' }, flat('front', 'Front flat'), flat('back', 'Back flat')),
    // Place for the dimension line editor (front/back tabs, hide, reset).
    slot('lines-editor'),
    // Place for the AI status line and passcode field.
    slot('ai-status'),
  ];
}

function textArea(app, key, testid, label, hint, rows = 6) {
  return field(label, {
    testid, multiline: true, rows, value: app.pack[key] ?? '', hint,
    onInput: (v) => app.update((p) => { p[key] = v; }),
  });
}

function materialsSection(app) {
  return [
    textArea(app, 'materialsText', 'materials', 'Materials', 'One line per material. Start a line with > to print it as a note.'),
    // Place for the "detect details" button.
    slot('auto-details'),
    h('h3', { class: 'sub' }, 'Detail close-ups'),
    imageTiles(app, { key: 'details', prefix: 'detail', addTestid: 'add-detail', addLabel: 'Add detail image', section: 'materials', labelText: 'Detail label' }),
  ];
}

function constructionSection(app) {
  return [
    textArea(app, 'constructionText', 'construction', 'Construction points', 'One point per line. They are numbered in print.'),
    // Place for the numbered marker editor over the garment photos.
    slot('markers-editor'),
  ];
}

function labelsSection(app) {
  return [
    textArea(app, 'labelsText', 'labels', 'Labels, tags and packaging', 'One line per label, tag or packing instruction.'),
    h('h3', { class: 'sub' }, 'Label and packaging images'),
    imageTiles(app, { key: 'labelImages', prefix: 'label-image', addTestid: 'add-label-image', addLabel: 'Add image', section: 'labels', labelText: 'Caption' }),
  ];
}

// Sections in print order. A later feature adds its own entry here (for example purchase orders after artworks).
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
      fill(bodies.get(s.id), s.build(app));
    }
    if (refocus) root.querySelector(`[data-testid="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
  };

  const all = SECTIONS.map((s) => s.id);
  render(all);
  app.subscribe((_pack, change) => {
    const ids = change?.sections === 'all' ? all : (change?.sections || []);
    if (ids.length) render(ids);
  });
}
