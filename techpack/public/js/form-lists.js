// Form parts that edit lists: colourways, image tiles (details, label images) and artworks.
import { h, str } from './dom.js';
import { uid } from '../lib/pack.js';
import { draftUnits, draftPrices } from '../lib/po.js';
import { hexToRgb, rgbToHex } from '../lib/colour.js';
import { field, button, fileButton, imageSlot, readImages, thumb, slot, showLen, readLen } from './form-kit.js';
import { autoColoursPart } from './colours.js';
import { isImage } from './images.js';

export const COLOUR_CATEGORIES = ['Main body', 'Secondary', 'Lining', 'Zip', 'Trim', 'Accent'];
export const ARTWORK_TECHNIQUES = ['Screen print', 'Embroidery', 'DTG', 'Heat transfer', 'Woven patch'];

/** Any stored colour as the #rrggbb a colour picker accepts. */
function pickerHex(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToHex(...rgb) : '#000000';
}

// Lists as stored may hold anything; only objects are shown (the index still matches the stored list).
const rows = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x : {})) : []);

export function coloursSection(app) {
  const SEC = { sections: ['colours'] };
  const colourways = rows(app.pack.colourways);

  const colourRow = (cw, i, c, j) => {
    const edit = (fn, opts) => app.update((p) => { const row = p.colourways[i]?.colours?.[j]; if (row) fn(row); }, opts);
    return h('div', { class: 'colour-row' },
      field('Category', { testid: `colour-${i}-${j}-category`, value: str(c.category), list: 'colour-categories', onInput: (v) => edit((r) => { r.category = v; }) }),
      field('Code (approx.)', { testid: `colour-${i}-${j}-code`, value: str(c.code), onInput: (v) => edit((r) => { r.code = v; }) }),
      field('Swatch', { testid: `colour-${i}-${j}-hex`, type: 'color', value: pickerHex(c.hex), class: 'field-swatch', onInput: (v) => edit((r) => { r.hex = v; }) }),
      button('Remove', { testid: `colour-${i}-${j}-remove`, kind: 'quiet', title: 'Remove this colour', onClick: () => app.update((p) => { p.colourways[i].colours.splice(j, 1); }, SEC) }));
  };

  const card = (cw, i) => h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      field(`Colourway ${i + 1} name`, { testid: `colourway-${i}-name`, value: str(cw.name), placeholder: 'e.g. Black / Chrome', onInput: (v) => app.update((p) => { p.colourways[i].name = v; }) }),
      button('Remove colourway', {
        testid: `colourway-${i}-remove`, kind: 'quiet',
        onClick: () => {
          // The card was drawn before the name was last typed into: ask about the colourway as it is now.
          const now = rows(app.pack.colourways)[i] || cw;
          const drafts = draftUnits(app.pack, { colourwayId: now.id });
          const ordered = drafts.units > 0
            ? ` It has ${drafts.units} unit${drafts.units === 1 ? '' : 's'} in draft purchase order${drafts.orders.length === 1 ? '' : 's'} ${drafts.orders.join(', ')}; those quantities will be removed too.`
            : '';
          // A unit price typed for it in a draft order goes too, even where no quantity was entered.
          const prices = draftPrices(app.pack, now.id);
          const priced = prices.orders.length
            ? ` Its unit price in draft purchase order${prices.orders.length === 1 ? '' : 's'} ${prices.orders.join(', ')} will be removed too.`
            : '';
          if (!window.confirm(`Remove colourway "${str(now.name) || `Colourway ${i + 1}`}" and its colours?${ordered}${priced}`)) return;
          app.update((p) => {
            const [gone] = p.colourways.splice(i, 1);
            // Draft orders drop its quantities and price; issued orders are frozen and keep theirs.
            for (const po of Array.isArray(p.pos) ? p.pos : []) {
              if (!po || typeof po !== 'object' || (po.status === 'issued' && po.snapshot) || !gone?.id) continue;
              if (po.qty && typeof po.qty === 'object') delete po.qty[gone.id];
              if (po.price && typeof po.price === 'object') delete po.price[gone.id];
            }
          }, SEC);
        },
      })),
    rows(cw.colours).map((c, j) => colourRow(cw, i, c, j)),
    button('Add colour', {
      testid: `colourway-${i}-add-colour`,
      onClick: () => app.update((p) => { (p.colourways[i].colours ||= []).push({ category: '', code: '', hex: '#000000' }); }, SEC),
    }));

  return [
    h('datalist', { id: 'colour-categories' }, COLOUR_CATEGORIES.map((c) => h('option', { value: c }))),
    h('p', { class: 'hint' }, 'Codes are approximate until checked. Confirm every colour against a physical swatch before production.'),
    // Detect colours from the front photo (in the browser; nothing is sent anywhere).
    slot('auto-colours', autoColoursPart(app)),
    colourways.length ? null : h('p', { class: 'empty' }, 'No colourways yet.'),
    colourways.map(card),
    button('Add colourway', {
      testid: 'add-colourway',
      onClick: () => app.update((p) => { p.colourways.push({ id: uid(), name: '', colours: [] }); }, SEC),
    }),
  ];
}

/**
 * A list of captioned images stored at pack[key] as [{id, label, image}].
 * opts: key, prefix (testid prefix), addTestid, addLabel, section, labelText
 */
export function imageTiles(app, opts) {
  const SEC = { sections: [opts.section] };
  const items = rows(app.pack[opts.key]);
  return h('div', { class: 'tiles-edit' },
    items.map((item, i) => h('div', { class: 'tile-edit' },
      thumb(isImage(item) ? item : item.image, 'No image', str(item.label) || `${opts.labelText} ${i + 1}`),
      field(opts.labelText, { testid: `${opts.prefix}-${i}-label`, value: str(item.label), onInput: (v) => app.update((p) => { p[opts.key][i].label = v; }) }),
      button('Remove', { testid: `${opts.prefix}-${i}-remove`, kind: 'quiet', onClick: () => app.update((p) => { p[opts.key].splice(i, 1); }, SEC) }))),
    fileButton(opts.addLabel, {
      testid: opts.addTestid, name: opts.addName, multiple: true,
      onFiles: async (files) => {
        const images = await readImages(app, files, 1200);
        if (images.length) app.update((p) => { for (const image of images) p[opts.key].push({ id: uid(), label: '', image }); }, SEC);
      },
    }));
}

export function artworksSection(app) {
  const SEC = { sections: ['artworks'] };
  const { unit } = app.pack;
  const card = (a, i) => {
    const text = (label, key, extra = {}) => field(label, {
      testid: `artwork-${i}-${key}`, value: str(a[key]),
      onInput: (v) => app.update((p) => { p.artworks[i][key] = v; }), ...extra,
    });
    const len = (label, key) => field(`${label} (${unit})`, {
      testid: `artwork-${i}-${key}`, value: showLen(a[key], unit), inputmode: 'decimal',
      onInput: (v) => app.update((p) => { p.artworks[i][key] = readLen(v, unit); }),
    });
    return h('div', { class: 'card' },
      imageSlot(app, {
        label: `Artwork ${i + 1} image`, testid: `artwork-${i}-image`, image: a.image, maxEdge: 1200, emptyText: 'No image',
        onImage: (image) => app.update((p) => { p.artworks[i].image = image; }, SEC),
      }),
      h('div', { class: 'grid-2' },
        text('Name', 'name'),
        text('Placement', 'placement', { placeholder: 'e.g. left chest' }),
        len('Width', 'width'),
        len('Height', 'height'),
        text('Technique', 'technique', { list: 'artwork-techniques' }),
        text('Colours', 'colours')),
      text('Note', 'note', { multiline: true, rows: 2 }),
      button('Remove artwork', {
        testid: `artwork-${i}-remove`, kind: 'quiet',
        onClick: () => {
          if (!window.confirm(`Remove artwork "${str(a.name) || i + 1}"?`)) return;
          app.update((p) => { p.artworks.splice(i, 1); }, SEC);
        },
      }));
  };
  return [
    h('datalist', { id: 'artwork-techniques' }, ARTWORK_TECHNIQUES.map((t) => h('option', { value: t }))),
    rows(app.pack.artworks).length ? null : h('p', { class: 'empty' }, 'No artworks yet.'),
    rows(app.pack.artworks).map(card),
    button('Add artwork', {
      testid: 'add-artwork',
      onClick: () => app.update((p) => {
        p.artworks.push({ id: uid(), image: null, name: '', placement: '', width: '', height: '', technique: '', colours: '', note: '' });
      }, SEC),
    }),
  ];
}
