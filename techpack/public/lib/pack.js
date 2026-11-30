// The pack: the one object the form edits, the preview renders and the file export saves.
// Pure functions only; works unchanged in the browser and under the test runner.
import { parseNum, DEFAULT_STEP } from './grading.js';

export const GARMENT_TYPES = ['jacket', 'hoodie', 't-shirt', 'shirt', 'sweater', 'dress', 'skirt', 'pants', 'shorts'];
export const DEFAULT_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
export const DEFAULT_BASE_SIZE = 'M';
export const PACK_FORMAT = 'chozen-techpack';
export const PACK_VERSION = 1;

const NOT_A_PACK = 'Not a ChoZen tech pack file';
const NEWER_PACK = 'This pack file was made by a newer version of ChoZen Tech Pack Studio.';

/** Random id. Uses the platform's UUID source where there is one. */
export function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Today's local date as YYYY-MM-DD. */
export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * "XS, S; M\nL" -> ["XS","S","M","L"]. Splits on commas, semicolons and line breaks, trims,
 * drops blanks and duplicates. Duplicates are matched without regard to case ("s" after "S"
 * is dropped); the first spelling is kept. Anything that is not text gives [].
 */
export function parseSizes(text) {
  const src = typeof text === 'string' ? text : typeof text === 'number' && Number.isFinite(text) ? String(text) : '';
  const out = [];
  const seen = new Set();
  for (const part of src.split(/[,;\r\n]+/)) {
    const s = part.trim();
    const key = s.toLowerCase();
    // "__proto__" cannot be used as a plain object key, and every size is one
    if (!s || s === '__proto__' || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/** The pack's size list, read from the header's size range. */
export function packSizes(pack) {
  return parseSizes(pack?.header?.sizeRange);
}

/** The base size to use for a size list: the current one if it is still there, else M, else the middle size. */
export function pickBaseSize(sizes, current) {
  if (!Array.isArray(sizes) || !sizes.length) return current ?? DEFAULT_BASE_SIZE;
  if (sizes.includes(current)) return current;
  if (sizes.includes(DEFAULT_BASE_SIZE)) return DEFAULT_BASE_SIZE;
  return sizes[Math.floor((sizes.length - 1) / 2)];
}

/** 0 -> "A", 25 -> "Z", 26 -> "AA". */
export function letterFor(index) {
  let n = Math.max(0, Math.floor(index));
  let s = '';
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
}

/** Re-letter rows A, B, C... in their current order (after adding, deleting or moving a row). */
export function reletter(rows) {
  return (rows || []).map((row, i) => ({ ...row, letter: letterFor(i) }));
}

// Every garment type starts from these five, in this order.
const COMMON_ROWS = ['SHOULDER', 'SLEEVE', 'BODY LENGTH', 'CHEST WIDTH', 'HEM WIDTH'];

const EXTRA_ROWS = {
  jacket: ['SLEEVE WIDTH', 'CUFF WIDTH', 'COLLAR HEIGHT', 'FRONT ZIP LENGTH', 'POCKET WIDTH'],
  hoodie: ['SLEEVE WIDTH', 'CUFF WIDTH', 'HOOD LENGTH', 'HOOD WIDTH', 'RIB HEIGHT', 'POCKET WIDTH'],
  't-shirt': ['SLEEVE WIDTH', 'NECK WIDTH', 'FRONT NECK DROP'],
  shirt: ['SLEEVE WIDTH', 'CUFF WIDTH', 'COLLAR LENGTH', 'PLACKET LENGTH'],
  sweater: ['SLEEVE WIDTH', 'CUFF WIDTH', 'NECK WIDTH', 'RIB HEIGHT'],
  dress: ['WAIST WIDTH', 'HIP WIDTH', 'NECK WIDTH'],
  skirt: ['WAIST WIDTH', 'HIP WIDTH', 'SKIRT LENGTH'],
  pants: ['WAIST WIDTH', 'HIP WIDTH', 'THIGH WIDTH', 'KNEE WIDTH', 'LEG OPENING', 'INSEAM', 'OUTSEAM', 'FRONT RISE', 'BACK RISE'],
  shorts: ['WAIST WIDTH', 'HIP WIDTH', 'THIGH WIDTH', 'LEG OPENING', 'INSEAM', 'FRONT RISE', 'BACK RISE'],
};
const FALLBACK_EXTRA_ROWS = ['SLEEVE WIDTH'];

// Starting grade step per size interval, in cm. Starting points only: the pattern maker's
// grade rule replaces them. Anything not listed starts at DEFAULT_STEP.
const STARTER_STEP = {
  SHOULDER: 1.5, SLEEVE: 1, 'BODY LENGTH': 2, 'CHEST WIDTH': 2.5, 'HEM WIDTH': 2.5,
  'SLEEVE WIDTH': 1, 'CUFF WIDTH': 0.5, 'FRONT ZIP LENGTH': 2, 'HOOD LENGTH': 0.5, 'HOOD WIDTH': 0.5,
  'NECK WIDTH': 0.5, 'FRONT NECK DROP': 0.5, 'COLLAR LENGTH': 1, 'PLACKET LENGTH': 1,
  'WAIST WIDTH': 2.5, 'HIP WIDTH': 2.5, 'SKIRT LENGTH': 1, 'THIGH WIDTH': 1.5, 'KNEE WIDTH': 1,
  'LEG OPENING': 0.5, INSEAM: 1, OUTSEAM: 1.5, 'FRONT RISE': 1, 'BACK RISE': 1,
};
// Usually the same on every size.
const STARTER_NO_GRADE = ['COLLAR HEIGHT', 'RIB HEIGHT', 'POCKET WIDTH'];

/**
 * A blank measurement row. Every size after the first gets the explicit step `step`
 * (steps[size] is the difference from the size before it, so the first size has none).
 */
export function newRow(name = '', letter = '', sizes = [], step = DEFAULT_STEP) {
  const steps = {};
  for (const size of (Array.isArray(sizes) ? sizes : []).slice(1)) steps[size] = step;
  return { id: uid(), letter, name, tol: '1', noGrade: false, steps, values: {}, manual: {} };
}

/**
 * Starter measurement rows for a garment type (any unknown type, including "not set", gets
 * the common five plus sleeve width). The first five are always SHOULDER, SLEEVE,
 * BODY LENGTH, CHEST WIDTH, HEM WIDTH.
 */
export function starterRows(garmentType, sizes) {
  const extra = Object.hasOwn(EXTRA_ROWS, garmentType) ? EXTRA_ROWS[garmentType] : FALLBACK_EXTRA_ROWS;
  return [...COMMON_ROWS, ...extra].map((name, i) => {
    const noGrade = STARTER_NO_GRADE.includes(name);
    // a no-grade row is the same on every size: its explicit step is 0
    const row = newRow(name, letterFor(i), sizes, noGrade ? 0 : STARTER_STEP[name] ?? DEFAULT_STEP);
    row.noGrade = noGrade;
    return row;
  });
}

/**
 * Re-key rows after the size range was edited. values / manual / steps are kept by size
 * NAME: sizes still in the range keep exactly their own entries wherever they now sit,
 * removed sizes are dropped, added sizes start empty. `oldSizes` is accepted for the call
 * signature; nothing is ever matched by position. Returns new rows.
 */
export function resizeRows(rows, oldSizes, newSizes) {
  const keep = Array.isArray(newSizes) ? newSizes : [];
  const pick = (map) => {
    const out = {};
    if (map && typeof map === 'object') for (const size of keep) if (Object.hasOwn(map, size)) out[size] = map[size];
    return out;
  };
  return (rows || []).map((row) => ({ ...row, values: pick(row?.values), manual: pick(row?.manual), steps: pick(row?.steps) }));
}

function blankPack() {
  return {
    id: '',
    revision: 1,
    revisionDate: '',
    unit: 'cm',
    paper: 'A4',
    baseSize: DEFAULT_BASE_SIZE,
    header: { logo: null, company: '', designer: '', styleNumber: '', styleName: '', mainFabric: '', description: '', sizeRange: '', date: '' },
    garmentType: 'not set',
    photos: { front: null, back: null },
    flats: { front: null, back: null },
    lines: { front: [], back: [] },
    rows: [],
    materialsText: '',
    details: [],
    constructionText: '',
    markers: { front: [], back: [] },
    colourways: [],
    labelsText: '',
    labelImages: [],
    artworks: [],
    pos: [],
  };
}

/** A new pack with the defaults and the starter rows for "not set". */
export function newPack() {
  const pack = blankPack();
  const date = today();
  pack.id = uid();
  pack.revisionDate = date;
  pack.header.description = '1st Sample';
  pack.header.sizeRange = DEFAULT_SIZES.join(', ');
  pack.header.date = date;
  pack.rows = starterRows(pack.garmentType, DEFAULT_SIZES);
  return pack;
}

/** A copy of the pack with revision + 1 and today's revision date. */
export function bumpRevision(pack) {
  return { ...pack, revision: (parseNum(pack?.revision) ?? 0) + 1, revisionDate: today() };
}

/** Pack -> JSON text for the .json export. */
export function serializePack(pack) {
  return JSON.stringify({ format: PACK_FORMAT, version: PACK_VERSION, pack });
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---- repair helpers for parsePack: a pack file is outside input and nothing in it is trusted.

/** Text field: text is kept, a number becomes text, anything else (objects, lists, null) is "". */
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const strOrNull = (v) => (typeof v === 'string' ? v : null);
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A cell the user typed: text or a number, as it is. Everything else is dropped. */
const isScalar = (v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
const objects = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const oneOf = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A plain {key: value} map with only the entries `keep` returns something for. */
function mapOf(v, keep) {
  const out = {};
  if (!isObj(v)) return out;
  for (const key of Object.keys(v)) {
    if (key === '__proto__') continue;
    const kept = keep(v[key]);
    if (kept !== undefined) out[key] = kept;
  }
  return out;
}

const IMAGE_URL = /^data:image\/(png|jpeg|webp)[;,]/;
/** An image slot {dataUrl, w, h}: kept only for an embedded png, jpeg or webp, otherwise null. */
function imageSlot(v) {
  if (!isObj(v) || typeof v.dataUrl !== 'string' || !IMAGE_URL.test(v.dataUrl)) return null;
  const dim = (n) => (isNum(n) && n >= 0 ? n : 0);
  return { ...v, w: dim(v.w), h: dim(v.h) };
}

const HEX = /^#[0-9a-f]{6}$/i;

/** An id that is a non-empty string and not used earlier in the same list; otherwise a new one. */
function freshId(v, seen) {
  let id = typeof v === 'string' && v.trim() && v !== '__proto__' ? v : uid();
  while (seen.has(id)) id = uid();
  seen.add(id);
  return id;
}

function cleanColourways(list) {
  const seen = new Set();
  return objects(list).map((c) => ({
    ...c,
    id: freshId(c.id, seen),
    name: str(c.name),
    colours: objects(c.colours).map((x) => ({ ...x, category: str(x.category), code: str(x.code), hex: typeof x.hex === 'string' && HEX.test(x.hex) ? x.hex : '' })),
  }));
}

function cleanRows(list) {
  const seen = new Set();
  return objects(list).map((r) => ({
    ...r,
    id: freshId(r.id, seen),
    letter: str(r.letter),
    name: str(r.name),
    tol: str(r.tol),
    noGrade: r.noGrade === true,
    steps: mapOf(r.steps, (v) => (isScalar(v) ? v : undefined)),
    values: mapOf(r.values, (v) => (isScalar(v) ? String(v) : undefined)),
    manual: mapOf(r.manual, (v) => (v === true ? true : undefined)),
  }));
}

const qtyMap = (v) => mapOf(v, (row) => (isObj(row) ? mapOf(row, (q) => (isScalar(q) ? q : undefined)) : undefined));
const priceMap = (v) => mapOf(v, (p) => (isScalar(p) ? p : undefined));

function cleanSnapshot(v) {
  if (!isObj(v)) return null;
  return {
    ...v,
    styleNumber: str(v.styleNumber),
    styleName: str(v.styleName),
    sizes: Array.isArray(v.sizes) ? v.sizes.filter((s) => typeof s === 'string' && s !== '__proto__') : [],
    colourways: cleanColourways(v.colourways),
    qty: qtyMap(v.qty),
    // null is a colourway that was issued without a price (it had no quantities): kept as null
    price: mapOf(v.price, (p) => (p === null ? null : isScalar(p) ? p : undefined)),
  };
}

const PO_TEXT = ['number', 'date', 'buyer', 'shipTo', 'manufacturer', 'currency', 'deliveryDate', 'shipMethod', 'incoterm', 'paymentTerms', 'notes'];

function cleanPOs(list) {
  const seen = new Set();
  return objects(list).map((po) => {
    const snapshot = cleanSnapshot(po.snapshot);
    const out = { ...po, id: freshId(po.id, seen) };
    for (const key of PO_TEXT) out[key] = str(po[key]);
    // "issued" with nothing frozen behind it is not an issued order
    out.status = po.status === 'issued' && snapshot ? 'issued' : 'draft';
    out.qty = qtyMap(po.qty);
    out.price = priceMap(po.price);
    out.issuedAt = strOrNull(po.issuedAt);
    out.packRevision = numOrNull(po.packRevision);
    out.packRevisionDate = strOrNull(po.packRevisionDate);
    out.snapshot = snapshot;
    return out;
  });
}

function cleanDetails(list) {
  const seen = new Set();
  return objects(list).map((d) => ({ ...d, id: freshId(d.id, seen), label: str(d.label), image: imageSlot(d.image) }));
}

const ARTWORK_TEXT = ['name', 'placement', 'width', 'height', 'technique', 'colours', 'note'];
function cleanArtworks(list) {
  const seen = new Set();
  return objects(list).map((a) => {
    const out = { ...a, id: freshId(a.id, seen), image: imageSlot(a.image) };
    for (const key of ARTWORK_TEXT) out[key] = str(a[key]);
    return out;
  });
}

/** Label images are image slots; an entry that wraps its slot as {image: slot} is kept that way. */
function cleanLabelImages(list) {
  const out = [];
  for (const entry of objects(list)) {
    // A caption that is not text (an object, a list) becomes "": it is printed, so it must be text.
    if ('dataUrl' in entry) { const slot = imageSlot(entry); if (slot) out.push('label' in slot ? { ...slot, label: str(slot.label) } : slot); }
    else { const slot = imageSlot(entry.image); if (slot) out.push({ ...entry, label: str(entry.label), image: slot }); }
  }
  return out;
}

const cleanLines = (list) => objects(list)
  .filter((l) => isNum(l.x1) && isNum(l.y1) && isNum(l.x2) && isNum(l.y2))
  .map((l) => ({ ...l, letter: str(l.letter), x1: clamp01(l.x1), y1: clamp01(l.y1), x2: clamp01(l.x2), y2: clamp01(l.y2) }));

const cleanMarkers = (list) => objects(list)
  .filter((m) => isNum(m.x) && isNum(m.y))
  .map((m) => ({ ...m, n: isScalar(m.n) ? m.n : '', x: clamp01(m.x), y: clamp01(m.y) }));

const HEADER_TEXT = ['company', 'designer', 'styleNumber', 'styleName', 'mainFabric', 'description', 'sizeRange', 'date'];
const PACK_TEXT = ['materialsText', 'constructionText', 'labelsText'];

/**
 * JSON text -> Pack.
 *
 * Throws Error("Not a ChoZen tech pack file") for anything that is not one of our exports,
 * and Error("This pack file was made by a newer version of ChoZen Tech Pack Studio.") for
 * one saved by a later version. A leading byte-order mark is ignored.
 *
 * The file is repaired rather than trusted, so that nothing in it can break the rest of the
 * app: missing keys get blank defaults; ids, revision, unit, paper, garment type and base
 * size are put right; text fields become text; pictures are kept only if they are embedded
 * png / jpeg / webp; list entries that are not objects are dropped; line and marker
 * positions are clamped to 0..1; duplicate ids are re-issued; colours must be #rrggbb.
 * A well-formed pack comes back exactly as it was saved.
 */
export function parsePack(text) {
  let data;
  try { data = JSON.parse(typeof text === 'string' ? text.replace(/^﻿/, '') : text); } catch { throw new Error(NOT_A_PACK); }
  if (!isObj(data) || data.format !== PACK_FORMAT || typeof data.version !== 'number' || !(data.version >= 1)) throw new Error(NOT_A_PACK);
  if (data.version > PACK_VERSION) throw new Error(NEWER_PACK);
  if (!isObj(data.pack)) throw new Error(NOT_A_PACK);

  const blank = blankPack();
  const src = data.pack;
  const pack = { ...blank, ...src };
  const part = (key) => (isObj(src[key]) ? src[key] : {});

  pack.id = typeof src.id === 'string' && src.id.trim() ? src.id : uid();
  pack.revision = Number.isSafeInteger(src.revision) && src.revision >= 1 ? src.revision : 1;
  pack.revisionDate = typeof src.revisionDate === 'string' && src.revisionDate.trim() ? src.revisionDate : today();
  pack.unit = oneOf(src.unit, ['cm', 'in'], 'cm');
  pack.paper = oneOf(src.paper, ['A4', 'Letter'], 'A4');
  pack.garmentType = oneOf(src.garmentType, GARMENT_TYPES, 'not set');

  pack.header = { ...blank.header, ...part('header'), logo: imageSlot(part('header').logo) };
  for (const key of HEADER_TEXT) pack.header[key] = str(pack.header[key]);
  for (const key of PACK_TEXT) pack[key] = str(src[key]);
  pack.baseSize = pickBaseSize(packSizes(pack), typeof src.baseSize === 'string' && src.baseSize ? src.baseSize : undefined);

  for (const key of ['photos', 'flats']) pack[key] = { ...part(key), front: imageSlot(part(key).front), back: imageSlot(part(key).back) };
  pack.lines = { ...part('lines'), front: cleanLines(part('lines').front), back: cleanLines(part('lines').back) };
  pack.markers = { ...part('markers'), front: cleanMarkers(part('markers').front), back: cleanMarkers(part('markers').back) };

  pack.rows = cleanRows(src.rows);
  pack.details = cleanDetails(src.details);
  pack.colourways = cleanColourways(src.colourways);
  pack.labelImages = cleanLabelImages(src.labelImages);
  pack.artworks = cleanArtworks(src.artworks);
  pack.pos = cleanPOs(src.pos);
  // Set by the measurement finder and its "Measurements confirmed" tick; absent in most packs.
  for (const key of ['aiMeasurements', 'measurementsConfirmed']) if (key in src) pack[key] = src[key] === true;
  return pack;
}
