// The print preview: plain white sheets, one per printed page, rebuilt from the pack on
// every change. What is on screen here is exactly what the print dialog gets.
import { h, fill } from './dom.js';
import { packSizes, pickBaseSize } from '../lib/pack.js';
import { parseNum } from '../lib/grading.js';
import { toInches, fmt } from '../lib/units.js';
import { imageSrc, isImage } from './images.js';
import { linesFor, renderLines, renderMarkers, constructionItems, numberBadge } from './overlay.js';

const PRODUCT = 'ChoZen Tech Pack Studio';
const MM = 96 / 25.4;
const PAPER_MM = { A4: [297, 210], Letter: [279.4, 215.9] };
const POM_ROWS_PER_SHEET = 18;
const SWATCH_NOTE = 'Confirm every colour against a physical swatch before production.';

const text = (v) => String(v ?? '').trim();
const lines = (v) => String(v ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

/** A stored centimetre value as printed: fixed decimals in the pack's unit; text as typed. */
function len(v, unit) {
  const n = parseNum(typeof v === 'number' ? v : String(v ?? ''));
  if (n === null) return text(v);
  return unit === 'in' ? fmt(toInches(n), 'in') : fmt(n, 'cm');
}

function picture(image, attrs = {}) {
  return isImage(image) ? h('img', { src: imageSrc(image), alt: '', ...attrs }) : null;
}

const none = (message) => h('p', { class: 'doc-none' }, message);

// ---- header block ----------------------------------------------------------------------

/** The block printed at the top and bottom of every sheet except the cover. */
function headerBlock(pack, title) {
  const hd = pack.header || {};
  const cell = (label, value, cls) => h('td', { class: cls }, h('span', { class: 'hb-label' }, label), h('span', { class: 'hb-value' }, text(value) || ' '));
  return h('table', { class: 'hb' },
    h('tbody', null,
      h('tr', null,
        cell('Company', hd.company), cell('Designer', hd.designer), cell('Date', hd.date),
        cell('Main fabric', hd.mainFabric), cell('Revision', `Rev ${pack.revision} · ${text(pack.revisionDate)}`)),
      h('tr', null,
        cell('Style number', hd.styleNumber), cell('Style name', hd.styleName), cell('Size range', hd.sizeRange),
        cell('Description', hd.description), cell(PRODUCT, title, 'hb-title'))));
}

/**
 * One printed page. `page` is the data-page name; `title` goes in the header block.
 * A later feature builds its own sheets with this (for example the purchase order).
 */
export function sheet(pack, page, title, ...body) {
  return h('section', { class: 'sheet', dataset: { page, title } },
    h('div', { class: 'sheet-in' },
      headerBlock(pack, title),
      h('div', { class: 'sheet-body' }, body),
      headerBlock(pack, title)));
}

// ---- pages -----------------------------------------------------------------------------

function coverSheet(pack) {
  const hd = pack.header || {};
  const sub = [text(hd.styleNumber), text(hd.description)].filter(Boolean).join(' · ');
  const photo = (side, label) => h('figure', { class: 'cover-photo' },
    picture(pack.photos?.[side], { dataset: { photo: side } }) || h('div', { class: 'doc-box' }, `${label} photo`),
    h('figcaption', null, label));
  return h('section', { class: 'sheet', dataset: { page: 'cover', title: 'Cover' } },
    h('div', { class: 'sheet-in cover' },
      h('div', { class: 'cover-text' },
        picture(hd.logo, { class: 'cover-logo', dataset: { logo: 'true' } }),
        text(hd.company) && h('p', { class: 'cover-company' }, text(hd.company)),
        h('h1', { class: 'cover-name' }, text(hd.styleName) || 'Style name'),
        h('p', { class: 'cover-sub' }, sub || ' '),
        h('p', { class: 'cover-tag' }, `TECH PACK · ${text(hd.date)}`),
        h('p', { class: 'cover-rev' }, `Rev ${pack.revision} · ${text(pack.revisionDate)}`),
        h('p', { class: 'cover-product' }, PRODUCT)),
      h('div', { class: 'cover-photos' }, photo('front', 'Front'), photo('back', 'Back'))));
}

// Each image sits in a "stage" that is exactly the image's size, so a later feature can lay
// an overlay (dimension lines, numbered markers) over it: [data-stage="flat-front"] etc.
function stage(name, image, label, attrs, overlay) {
  return h('figure', { class: 'stage-wrap' },
    isImage(image)
      ? h('div', { class: 'stage', dataset: { stage: name } }, picture(image, attrs), overlay)
      : h('div', { class: 'doc-box' }, `No ${label.toLowerCase()} yet`),
    h('figcaption', null, label));
}

function flatsSheet(pack) {
  // One lettered line per measurement row, unless the pack has them hidden.
  const lined = pack.lines?.hidden !== true && Array.isArray(pack.rows) && pack.rows.length > 0;
  const flat = (side, label) => {
    const image = pack.flats?.[side];
    return stage(`flat-${side}`, image, label, { dataset: { flat: side } }, lined && isImage(image) ? renderLines(image, linesFor(pack, side)) : null);
  };
  return sheet(pack, 'flats', 'Technical flats',
    h('div', { class: 'two-up' }, flat('front', 'Front flat'), flat('back', 'Back flat')),
    lined && (isImage(pack.flats?.front) || isImage(pack.flats?.back))
      ? h('p', { class: 'doc-foot' }, 'Letters on the red lines are the points of measure in the measurement table.') : null);
}

function pomSheets(pack) {
  const sizes = packSizes(pack);
  const base = pickBaseSize(sizes, pack.baseSize);
  const unit = pack.unit === 'in' ? 'in' : 'cm';
  const rows = Array.isArray(pack.rows) ? pack.rows : [];
  const chunks = [];
  for (let i = 0; i < Math.max(rows.length, 1); i += POM_ROWS_PER_SHEET) chunks.push(rows.slice(i, i + POM_ROWS_PER_SHEET));

  return chunks.map((chunk, n) => sheet(pack, 'pom', chunks.length > 1 ? `Measurement points ${n + 1} of ${chunks.length}` : 'Measurement points',
    h('table', { class: `doc-table pom-table${chunk.length > 14 ? ' is-tight' : ''}` },
      h('thead', null, h('tr', null,
        h('th', { class: 'col-letter' }, 'POM'),
        h('th', { class: 'col-name' }, `Measurement (${unit})`),
        h('th', { class: 'col-num col-tol' }, 'Tol +/-'),
        sizes.map((s) => h('th', { class: `col-num${s === base ? ' is-base' : ''}` }, s)))),
      h('tbody', null,
        chunk.length ? chunk.map((row) => h('tr', null,
          h('td', { class: 'col-letter' }, text(row.letter)),
          h('td', { class: 'col-name' }, text(row.name)),
          h('td', { class: 'col-num' }, len(row.tol, unit)),
          sizes.map((s) => h('td', { class: `col-num${s === base ? ' is-base' : ''}` }, len(row.values?.[s], unit)))))
          : h('tr', null, h('td', { colspan: 3 + sizes.length }, 'No measurement rows.')))),
    h('p', { class: 'doc-foot' }, `All measurements in ${unit === 'in' ? 'inches' : 'centimetres'}, garment laid flat.${sizes.length ? ` Base size ${base} (bold column).` : ''}`)));
}

function captionTiles(items, emptyLabel) {
  return h('div', { class: 'doc-tiles' }, items.map((item) => h('figure', { class: 'doc-tile' },
    picture(item.image) || h('div', { class: 'doc-box' }, 'No image'),
    h('figcaption', null, text(item.label) || emptyLabel)))); 
}

function materialsSheet(pack) {
  const items = lines(pack.materialsText);
  const details = Array.isArray(pack.details) ? pack.details : [];
  return sheet(pack, 'materials', 'Materials & details',
    h('div', { class: details.length ? 'split' : 'split split-one' },
      h('div', null,
        h('h2', { class: 'doc-h' }, 'Materials'),
        items.length
          ? h('ul', { class: 'doc-list' }, items.map((line) => (line.startsWith('>')
            ? h('li', { class: 'is-note' }, line.replace(/^>\s*/, ''))
            : h('li', null, line))))
          : none('No materials listed.')),
      details.length ? h('div', null, h('h2', { class: 'doc-h' }, 'Details'), captionTiles(details, 'Detail')) : null));
}

function constructionSheet(pack) {
  const items = constructionItems(pack.constructionText);
  const sides = ['front', 'back'].filter((side) => isImage(pack.photos?.[side]));
  const markersOn = (side) => (Array.isArray(pack.markers?.[side]) ? pack.markers[side] : []);
  // Numbers that have a marker on a photo that is shown get a filled badge, like the marker.
  const marked = new Set(sides.flatMap((side) => markersOn(side).map((m) => Number(m.n))));
  const texted = items.reduce((max, item) => Math.max(max, item.n || 0), 0);
  const orphans = [...marked].filter((n) => n > texted).sort((a, b) => a - b);
  const point = (n, body, cls) => h('li', { class: `doc-point${cls ? ` ${cls}` : ''}`, dataset: { point: String(n) } },
    numberBadge(n, marked.has(n)), ' ', h('span', { class: 'pt-text' }, body));
  return sheet(pack, 'construction', 'Construction points',
    h('div', { class: sides.length ? 'split' : 'split split-one' },
      sides.length ? h('div', { class: sides.length > 1 ? 'two-up two-up-small' : 'one-up' },
        sides.map((side) => stage(`construction-${side}`, pack.photos[side], side === 'front' ? 'Front' : 'Back', { dataset: { construction: side } },
          markersOn(side).length ? renderMarkers(pack.photos[side], markersOn(side)) : null))) : null,
      h('div', null,
        h('h2', { class: 'doc-h' }, 'Construction points'),
        items.length || orphans.length ? h('ol', { class: 'doc-points' },
          items.map((item) => (item.n ? point(item.n, item.text) : h('li', { class: 'doc-point-note' }, item.note))),
          orphans.map((n) => point(n, 'No text yet for this marker.', 'is-empty'))) : none('No construction points listed.'),
        marked.size ? h('p', { class: 'doc-foot' }, 'Numbers in black circles are marked on the photos.') : null)));
}

function coloursSheet(pack) {
  const colourways = Array.isArray(pack.colourways) ? pack.colourways : [];
  return sheet(pack, 'colours', 'Colours',
    colourways.length ? h('div', { class: 'colourways' }, colourways.map((cw, i) => h('div', { class: 'colourway' },
      h('h2', { class: 'doc-h' }, text(cw.name) || `Colourway ${i + 1}`),
      h('table', { class: 'doc-table' },
        h('thead', null, h('tr', null, h('th', { class: 'col-letter' }, 'No.'), h('th', null, 'Category'), h('th', null, 'Code (approx.)'), h('th', { class: 'col-swatch' }, 'Swatch'))),
        h('tbody', null, (cw.colours || []).length
          ? cw.colours.map((c, j) => h('tr', null,
            h('td', { class: 'col-letter' }, String(j + 1)),
            h('td', null, text(c.category)),
            h('td', null, text(c.code)),
            // Drawn as a border so it prints even when the print dialog leaves background colours off.
            h('td', { class: 'col-swatch' }, /^#[0-9a-f]{6}$/i.test(text(c.hex)) ? h('span', { class: 'swatch', style: { borderTopColor: text(c.hex) } }) : null)))
          : h('tr', null, h('td', { colspan: 4 }, 'No colours listed.'))))))) : none('No colourways listed.'),
    h('p', { class: 'doc-warning' }, SWATCH_NOTE),
    h('p', { class: 'doc-foot' }, 'Colour codes are approximate. Swatches on this page are screen colours, not a colour standard.'));
}

function labelsSheet(pack) {
  const items = lines(pack.labelsText);
  const images = Array.isArray(pack.labelImages) ? pack.labelImages : [];
  return sheet(pack, 'labels', 'Labels, tags & packaging',
    h('div', { class: images.length ? 'split' : 'split split-one' },
      h('div', null,
        h('h2', { class: 'doc-h' }, 'Labels, tags & packaging'),
        items.length ? h('ul', { class: 'doc-list' }, items.map((line) => h('li', null, line))) : none('No labels, tags or packaging listed.')),
      images.length ? h('div', null, captionTiles(images, 'Image')) : null));
}

function artworksSheet(pack) {
  const unit = pack.unit === 'in' ? 'in' : 'cm';
  const artworks = Array.isArray(pack.artworks) ? pack.artworks : [];
  const size = (a) => {
    const w = len(a.width, unit);
    const ht = len(a.height, unit);
    return w || ht ? `${w || '?'} × ${ht || '?'} ${unit}` : '';
  };
  const fact = (label, value) => (text(value) ? [h('dt', null, label), h('dd', null, text(value))] : null);
  return sheet(pack, 'artworks', 'Artworks',
    artworks.length ? h('div', { class: 'artworks' }, artworks.map((a, i) => h('div', { class: 'artwork' },
      picture(a.image) || h('div', { class: 'doc-box' }, 'No image'),
      h('div', null,
        h('h2', { class: 'doc-h' }, text(a.name) || `Artwork ${i + 1}`),
        h('dl', { class: 'doc-facts' },
          fact('Placement', a.placement), fact('Size (W × H)', size(a)), fact('Technique', a.technique),
          fact('Colours', a.colours), fact('Note', a.note)))))) : none('No artworks listed.'));
}

// Pages in print order. A builder returns one sheet or a list of sheets. A later feature
// appends its own builder (for example one purchase order sheet per order).
export const SHEET_BUILDERS = [coverSheet, flatsSheet, pomSheets, materialsSheet, constructionSheet, coloursSheet, labelsSheet, artworksSheet];

/** Build every print page from the pack into `root`. */
export function renderPreview(pack, root) {
  const scroller = root.parentElement;
  const top = scroller ? scroller.scrollTop : 0;
  const sheets = SHEET_BUILDERS.flatMap((build) => build(pack));
  fill(root, sheets.map((el, i) => h('div', { class: 'sheet-slot' },
    h('p', { class: 'sheet-caption' }, h('span', { class: 'sheet-no' }, String(i + 1).padStart(2, '0')), el.dataset.title || el.dataset.page,
      h('span', { class: 'sheet-long', hidden: true }, 'Too much for one printed page: it will run onto the next.')),
    el)));
  if (scroller) scroller.scrollTop = top;
}

/** Scale the sheets to the width of the preview column and flag any that outgrow one page. */
export function fitPreview(root, paper) {
  const [wmm, hmm] = PAPER_MM[paper === 'Letter' ? 'Letter' : 'A4'];
  const room = root.clientWidth;
  if (!room) return;
  root.style.setProperty('--sheet-zoom', String(Math.min(1, Math.max(0.1, room / (wmm * MM)))));
  for (const slot of root.querySelectorAll('.sheet-slot')) {
    const el = slot.querySelector('.sheet');
    const long = el.offsetWidth > 0 && el.offsetHeight / el.offsetWidth > (hmm / wmm) * 1.01;
    slot.querySelector('.sheet-long').hidden = !long;
  }
}
