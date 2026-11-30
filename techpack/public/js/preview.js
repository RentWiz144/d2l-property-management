// The print preview: plain white sheets, one per printed page, rebuilt from the pack on
// every change. What is on screen here is exactly what the print dialog gets.
import { h, fill, str } from './dom.js';
import { packSizes, pickBaseSize } from '../lib/pack.js';
import { parseNum } from '../lib/grading.js';
import { toInches, fmt } from '../lib/units.js';
import { imageSrc, isImage } from './images.js';
import { linesFor, renderLines, renderMarkers, constructionItems, numberBadge } from './overlay.js';

const PRODUCT = 'ChoZen Tech Pack Studio';
const MM = 96 / 25.4;
const PAPER_MM = { A4: [297, 210], Letter: [279.4, 215.9] };
// Room left free at the foot of every page when deciding what fits, so a line that wraps a
// little differently on paper than on screen never pushes a sheet onto a second page.
const SLACK_MM = 3;
const COLOURS_PER_PIECE = 8;
const SWATCH_NOTE = 'Confirm every colour against a physical swatch before production.';
const AI_FLAT_NOTE = 'AI drawing (estimate) — check against the garment.';
const AI_MEASURE_NOTE = 'Some measurements were estimated by AI from a photo. Confirm with a pattern maker.';

// Everything read from the pack goes through str(): a damaged stored pack can hold an
// object where text belongs, and that must print as nothing rather than stop the page.
export const text = (v) => str(v).trim();
const lines = (v) => str(v).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** A stored centimetre value as printed: fixed decimals in the pack's unit; text as typed. */
function len(v, unit) {
  const n = parseNum(typeof v === 'number' ? v : str(v));
  if (n === null) return text(v);
  return unit === 'in' ? fmt(toInches(n), 'in') : fmt(n, 'cm');
}

function picture(image, alt, attrs = {}) {
  return isImage(image) ? h('img', { src: imageSrc(image), alt: text(alt) || 'Image', ...attrs }) : null;
}

export const none = (message) => h('p', { class: 'doc-none' }, message);

// ---- header block ----------------------------------------------------------------------

/**
 * A header block from two rows of [label, value] cells. The last cell of the second row is
 * the title cell; `count` ("2 of 3") goes on its own small line there so the title never wraps.
 */
export function hbTable(rowOne, rowTwo, count) {
  const cell = ([label, value], cls, extra) => h('td', { class: cls }, h('span', { class: 'hb-label' }, label), h('span', { class: 'hb-value' }, text(value) || '\u00a0'), extra);
  return h('table', { class: 'hb' },
    h('tbody', null,
      h('tr', null, rowOne.map((c) => cell(c))),
      h('tr', null, rowTwo.map((c, i) => (i === rowTwo.length - 1
        ? cell(c, 'hb-title', count ? h('span', { class: 'hb-count' }, count === true ? '0 of 0' : count) : null)
        : cell(c))))));
}

/** The block printed at the top and bottom of every sheet except the cover. */
function headerBlock(pack, title, count) {
  const hd = pack.header || {};
  return hbTable(
    [['Company', hd.company], ['Designer', hd.designer], ['Date', hd.date], ['Main fabric', hd.mainFabric], ['Revision', `Rev ${text(pack.revision)} · ${text(pack.revisionDate)}`]],
    [['Style number', hd.styleNumber], ['Style name', hd.styleName], ['Size range', hd.sizeRange], ['Description', hd.description], [PRODUCT, title]],
    count);
}

/**
 * One printed page. `page` is the data-page name; `title` goes in the header block.
 * opts.count: "2 of 3" when the section runs over several sheets (true = room kept for it
 *   while measuring); opts.block(count): a different header block (the purchase order's);
 * opts.caption: the longer name shown above the sheet on screen.
 */
export function sheet(pack, page, title, body, opts = {}) {
  const block = () => (opts.block ? opts.block(opts.count) : headerBlock(pack, title, opts.count));
  const name = opts.caption || title;
  return h('section', { class: 'sheet', dataset: { page, title: typeof opts.count === 'string' ? `${name} (${opts.count})` : name } },
    h('div', { class: 'sheet-in' },
      block(),
      h('div', { class: 'sheet-body' }, body),
      block()));
}

// ---- fitting sheets to the page ----------------------------------------------------------
// A section that is too long for one page is split into continuation sheets by measuring:
// each candidate sheet is laid out, unseen, at the real page width and its height compared
// with the page. Done again on every change to the pack or the paper size.

let host = null;
let limitPx = 0;

function startMeasuring(paper) {
  if (!host) host = h('div', { class: 'measure', 'aria-hidden': 'true' });
  if (!host.isConnected) document.body.append(host);
  limitPx = (PAPER_MM[paper === 'Letter' ? 'Letter' : 'A4'][1] - SLACK_MM) * MM;
}

function fitsPage(el) {
  host.replaceChildren(el);
  return el.offsetHeight <= limitPx;
}

/**
 * Split `items` into runs that each fit one page. build(chunk, index, count) makes the sheet
 * for the index-th run; count is false for a section on one sheet, true while measuring a
 * section that needs several. At least one item goes on every sheet.
 */
export function chunkToFit(items, build, counted = false) {
  if (!items.length || fitsPage(build(items, 0, counted))) return [items];
  const chunks = [];
  let rest = items;
  while (rest.length) {
    const index = chunks.length;
    let n = rest.length;
    if (n > 1 && !fitsPage(build(rest, index, true))) {
      let lo = 1;
      let hi = n - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fitsPage(build(rest.slice(0, mid), index, true))) lo = mid; else hi = mid - 1;
      }
      n = lo;
    }
    chunks.push(rest.slice(0, n));
    rest = rest.slice(n);
  }
  return chunks;
}

const countOf = (i, n) => (n > 1 ? `${i + 1} of ${n}` : false);

/** The sheets for one list of items. */
export function flowSheets(items, build) {
  const chunks = chunkToFit(items, build);
  return chunks.map((chunk, i) => build(chunk, i, countOf(i, chunks.length)));
}

/** The sheets for two lists printed side by side, each running on at its own pace. build(a, b, index, count). */
function twoFlowSheets(a, b, build) {
  if (fitsPage(build(a, b, 0, false))) return [build(a, b, 0, false)];
  const ca = a.length ? chunkToFit(a, (c, i, count) => build(c, [], i, count), true) : [];
  const cb = b.length ? chunkToFit(b, (c, i, count) => build([], c, i, count), true) : [];
  const n = Math.max(ca.length, cb.length, 1);
  return Array.from({ length: n }, (_, i) => build(ca[i] || [], cb[i] || [], i, countOf(i, n)));
}

// ---- pages -----------------------------------------------------------------------------

function coverSheet(pack) {
  const hd = pack.header || {};
  const sub = [text(hd.styleNumber), text(hd.description)].filter(Boolean).join(' · ');
  const photo = (side, label) => h('figure', { class: 'cover-photo' },
    picture(pack.photos?.[side], `${label} photo of the garment`, { dataset: { photo: side } }) || h('div', { class: 'doc-box' }, `${label} photo`),
    h('figcaption', null, label));
  return h('section', { class: 'sheet', dataset: { page: 'cover', title: 'Cover' } },
    h('div', { class: 'sheet-in cover' },
      h('div', { class: 'cover-text' },
        picture(hd.logo, `${text(hd.company) || 'Company'} logo`, { class: 'cover-logo', dataset: { logo: 'true' } }),
        text(hd.company) && h('p', { class: 'cover-company' }, text(hd.company)),
        h('h1', { class: 'cover-name' }, text(hd.styleName) || 'Style name'),
        h('p', { class: 'cover-sub' }, sub || '\u00a0'),
        h('p', { class: 'cover-tag' }, `TECH PACK · ${text(hd.date)}`),
        h('p', { class: 'cover-rev' }, `Rev ${text(pack.revision)} · ${text(pack.revisionDate)}`),
        h('p', { class: 'cover-product' }, PRODUCT)),
      h('div', { class: 'cover-photos' }, photo('front', 'Front'), photo('back', 'Back'))));
}

// Each image sits in a "stage" that is exactly the image's size, so an overlay (dimension
// lines, numbered markers) can be laid over it: [data-stage="flat-front"] etc.
function stage(name, image, label, alt, attrs, overlay, note) {
  return h('figure', { class: 'stage-wrap' },
    isImage(image)
      ? h('div', { class: 'stage', dataset: { stage: name } }, picture(image, alt, attrs), overlay)
      : h('div', { class: 'doc-box' }, `No ${label.toLowerCase()} yet`),
    h('figcaption', null, label),
    note ? h('p', { class: 'ai-caption' }, note) : null);
}

function flatsSheet(pack) {
  // One lettered line per measurement row, unless the pack has them hidden.
  const lined = pack.lines?.hidden !== true && Array.isArray(pack.rows) && pack.rows.length > 0;
  const flat = (side, label) => {
    const image = pack.flats?.[side];
    const has = isImage(image);
    return stage(`flat-${side}`, image, label, `${label}${lined && has ? ' with lettered dimension lines' : ''}`, { dataset: { flat: side } },
      lined && has ? renderLines(image, linesFor(pack, side)) : null,
      // A drawing the AI made says so on paper too; one that was uploaded does not.
      has && image.ai === true ? AI_FLAT_NOTE : null);
  };
  return sheet(pack, 'flats', 'Technical flats', [
    h('div', { class: 'two-up' }, flat('front', 'Front flat'), flat('back', 'Back flat')),
    lined && (isImage(pack.flats?.front) || isImage(pack.flats?.back))
      ? h('p', { class: 'doc-foot' }, 'Letters on the red lines are the points of measure in the measurement table.') : null]);
}

function pomSheets(pack) {
  const sizes = packSizes(pack);
  const base = pickBaseSize(sizes, pack.baseSize);
  const unit = pack.unit === 'in' ? 'in' : 'cm';
  const own = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : '');
  // Numbers imported from the measurement finder are flagged on paper until the user confirms them.
  const estimated = pack.aiMeasurements === true && pack.measurementsConfirmed !== true;
  return flowSheets(list(pack.rows), (chunk, _index, count) => sheet(pack, 'pom', 'Measurement points', [
    h('table', { class: 'doc-table pom-table' },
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
          sizes.map((s) => h('td', { class: `col-num${s === base ? ' is-base' : ''}` }, len(own(row.values, s), unit)))))
          : h('tr', null, h('td', { colspan: 3 + sizes.length }, 'No measurement rows.')))),
    h('p', { class: 'doc-foot' }, `All measurements in ${unit === 'in' ? 'inches' : 'centimetres'}, garment laid flat.${sizes.length ? ` Base size ${base} (bold column).` : ''}`),
    estimated ? h('p', { class: 'doc-foot ai-footnote', dataset: { aiFootnote: 'true' } }, AI_MEASURE_NOTE) : null],
  { count }));
}

// A captioned image is stored as {label, image}; an older pack may hold the bare image.
const tileImage = (item) => (isImage(item) ? item : item.image);

function captionTiles(items, emptyLabel) {
  return h('div', { class: 'doc-tiles' }, items.map((item) => h('figure', { class: 'doc-tile' },
    picture(tileImage(item), text(item.label) || emptyLabel) || h('div', { class: 'doc-box' }, 'No image'),
    h('figcaption', null, text(item.label) || emptyLabel))));
}

/** A page of text lines on the left and captioned images on the right, continued for as long as either lasts. */
function listAndTiles(pack, page, title, opts) {
  const { items, tiles } = opts;
  const split = tiles.length > 0;
  return twoFlowSheets(items, tiles, (someItems, someTiles, index, count) => sheet(pack, page, title, [
    h('div', { class: split ? 'split' : 'split split-one' },
      h('div', null,
        index === 0 || someItems.length ? h('h2', { class: 'doc-h' }, index === 0 ? opts.heading : `${opts.heading} (continued)`) : null,
        someItems.length ? h('ul', { class: 'doc-list' }, someItems.map(opts.item)) : (index === 0 ? none(opts.empty) : null)),
      split ? h('div', null,
        opts.tilesHeading && someTiles.length ? h('h2', { class: 'doc-h' }, index === 0 ? opts.tilesHeading : `${opts.tilesHeading} (continued)`) : null,
        someTiles.length ? captionTiles(someTiles, opts.tileName) : null) : null)],
  { count, caption: opts.caption }));
}

function materialsSheets(pack) {
  return listAndTiles(pack, 'materials', 'Materials & details', {
    items: lines(pack.materialsText), tiles: list(pack.details), heading: 'Materials', empty: 'No materials listed.',
    tilesHeading: 'Details', tileName: 'Detail',
    item: (line) => (line.startsWith('>') ? h('li', { class: 'is-note' }, line.replace(/^>\s*/, '')) : h('li', null, line)),
  });
}

function constructionSheets(pack) {
  const items = constructionItems(str(pack.constructionText));
  const sides = ['front', 'back'].filter((side) => isImage(pack.photos?.[side]));
  const markersOn = (side) => list(pack.markers?.[side]);
  // Numbers that have a marker on a photo that is shown get a filled badge, like the marker.
  const marked = new Set(sides.flatMap((side) => markersOn(side).map((m) => Number(m.n))));
  const texted = items.reduce((max, item) => Math.max(max, item.n || 0), 0);
  const orphans = [...marked].filter((n) => n > texted).sort((a, b) => a - b).map((n) => ({ n, text: 'No text yet for this marker.', empty: true }));
  const point = (item) => (item.n
    ? h('li', { class: `doc-point${item.empty ? ' is-empty' : ''}`, dataset: { point: String(item.n) } }, numberBadge(item.n, marked.has(item.n)), ' ', h('span', { class: 'pt-text' }, item.text))
    : h('li', { class: 'doc-point-note' }, item.note));
  // The photos with their markers are on the first sheet; a long list carries on full width.
  return flowSheets([...items, ...orphans], (chunk, index, count) => {
    const photos = index === 0 && sides.length > 0;
    return sheet(pack, 'construction', 'Construction points', [
      h('div', { class: photos ? 'split' : 'split split-one' },
        photos ? h('div', { class: sides.length > 1 ? 'two-up two-up-small' : 'one-up' },
          sides.map((side) => stage(`construction-${side}`, pack.photos[side], side === 'front' ? 'Front' : 'Back',
            `${side === 'front' ? 'Front' : 'Back'} photo with numbered construction markers`, { dataset: { construction: side } },
            markersOn(side).length ? renderMarkers(pack.photos[side], markersOn(side)) : null))) : null,
        h('div', null,
          h('h2', { class: 'doc-h' }, index === 0 ? 'Construction points' : 'Construction points (continued)'),
          chunk.length ? h('ol', { class: 'doc-points' }, chunk.map(point)) : none('No construction points listed.'),
          marked.size ? h('p', { class: 'doc-foot' }, 'Numbers in black circles are marked on the photos.') : null))],
    { count });
  });
}

function coloursSheets(pack) {
  // A colourway with a long list of colours is cut into pieces, so that it can run over sheets too.
  const pieces = [];
  list(pack.colourways).forEach((cw, i) => {
    const colours = list(cw.colours);
    for (let from = 0; from === 0 || from < colours.length; from += COLOURS_PER_PIECE) {
      pieces.push({ name: `${text(cw.name) || `Colourway ${i + 1}`}${from ? ' (continued)' : ''}`, from, colours: colours.slice(from, from + COLOURS_PER_PIECE) });
    }
  });
  return flowSheets(pieces, (chunk, _index, count) => sheet(pack, 'colours', 'Colours', [
    chunk.length ? h('div', { class: 'colourways' }, chunk.map((piece) => h('div', { class: 'colourway' },
      h('h2', { class: 'doc-h' }, piece.name),
      h('table', { class: 'doc-table' },
        h('thead', null, h('tr', null, h('th', { class: 'col-letter' }, 'No.'), h('th', null, 'Category'), h('th', null, 'Code (approx.)'), h('th', { class: 'col-swatch' }, 'Swatch'))),
        h('tbody', null, piece.colours.length
          ? piece.colours.map((c, j) => h('tr', null,
            h('td', { class: 'col-letter' }, String(piece.from + j + 1)),
            h('td', null, text(c.category)),
            h('td', null, text(c.code)),
            // Drawn as a border so it prints even when the print dialog leaves background colours off.
            h('td', { class: 'col-swatch' }, /^#[0-9a-f]{6}$/i.test(text(c.hex)) ? h('span', { class: 'swatch', style: { borderTopColor: text(c.hex) } }) : null)))
          : h('tr', null, h('td', { colspan: 4 }, 'No colours listed.'))))))) : none('No colourways listed.'),
    h('p', { class: 'doc-warning' }, SWATCH_NOTE),
    h('p', { class: 'doc-foot' }, 'Colour codes are approximate. Swatches on this page are screen colours, not a colour standard.')],
  { count }));
}

function labelsSheets(pack) {
  return listAndTiles(pack, 'labels', 'Labels & packaging', {
    caption: 'Labels, tags & packaging',
    items: lines(pack.labelsText), tiles: list(pack.labelImages), heading: 'Labels, tags & packaging', empty: 'No labels, tags or packaging listed.',
    tileName: 'Image', item: (line) => h('li', null, line),
  });
}

function artworksSheets(pack) {
  const unit = pack.unit === 'in' ? 'in' : 'cm';
  const size = (a) => {
    const w = len(a.width, unit);
    const ht = len(a.height, unit);
    return w || ht ? `${w || '?'} × ${ht || '?'} ${unit}` : '';
  };
  const fact = (label, value) => (text(value) ? [h('dt', null, label), h('dd', null, text(value))] : null);
  const artworks = list(pack.artworks).map((a, i) => ({ a, i }));
  // The picture's height is fixed from its stored size, so a sheet measures the same before the picture has loaded.
  const shape = (image) => (isImage(image) && image.w > 0 && image.h > 0 ? { style: { aspectRatio: `${image.w} / ${image.h}` } } : {});
  return flowSheets(artworks, (chunk, _index, count) => sheet(pack, 'artworks', 'Artworks', [
    chunk.length ? h('div', { class: 'artworks' }, chunk.map(({ a, i }) => h('div', { class: 'artwork' },
      picture(a.image, text(a.name) || `Artwork ${i + 1}`, shape(a.image)) || h('div', { class: 'doc-box' }, 'No image'),
      h('div', null,
        h('h2', { class: 'doc-h' }, text(a.name) || `Artwork ${i + 1}`),
        h('dl', { class: 'doc-facts' },
          fact('Placement', a.placement), fact('Size (W × H)', size(a)), fact('Technique', a.technique),
          fact('Colours', a.colours), fact('Note', a.note)))))) : none('No artworks listed.')],
  { count }));
}

// Pages in print order: {page, title, build(pack) -> one sheet or a list of sheets}.
// A later feature appends its own (the purchase order adds one sheet per order).
export const SHEET_BUILDERS = [
  { page: 'cover', title: 'Cover', build: coverSheet },
  { page: 'flats', title: 'Technical flats', build: flatsSheet },
  { page: 'pom', title: 'Measurement points', build: pomSheets },
  { page: 'materials', title: 'Materials & details', build: materialsSheets },
  { page: 'construction', title: 'Construction points', build: constructionSheets },
  { page: 'colours', title: 'Colours', build: coloursSheets },
  { page: 'labels', title: 'Labels & packaging', build: labelsSheets },
  { page: 'artworks', title: 'Artworks', build: artworksSheets },
];

/** Build every print page from the pack into `root`, split so that each fits its page. */
export function renderPreview(pack, root) {
  const scroller = root.parentElement;
  const top = scroller ? scroller.scrollTop : 0;
  startMeasuring(pack.paper);
  const sheets = SHEET_BUILDERS.flatMap((b) => {
    // One part of a pack that cannot be drawn must not take the other pages with it.
    try {
      return b.build(pack) || [];
    } catch (err) {
      console.warn(`The ${b.page} page could not be drawn.`, err);
      return b.page === 'cover' ? [] : sheet(pack, b.page, b.title, [none('This page could not be drawn from the saved pack. The rest of the pack is unaffected.')]);
    }
  });
  host.replaceChildren();
  fill(root, sheets.map((el, i) => h('div', { class: 'sheet-slot', dataset: { kind: el.dataset.page === 'po' ? 'po' : 'pack' } },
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
