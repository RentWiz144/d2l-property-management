// The pack: the one object the form edits, the preview renders and the file export saves.
// Pure functions only; works unchanged in the browser and under the test runner.
import { parseNum } from './grading.js';

export const GARMENT_TYPES = ['jacket', 'hoodie', 't-shirt', 'shirt', 'sweater', 'dress', 'skirt', 'pants', 'shorts'];
export const DEFAULT_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
export const DEFAULT_BASE_SIZE = 'M';
export const PACK_FORMAT = 'chozen-techpack';
export const PACK_VERSION = 1;

const NOT_A_PACK = 'Not a ChoZen tech pack file';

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

/** "XS, S,M" -> ["XS","S","M"]; trims, drops blanks and duplicates (first occurrence wins). */
export function parseSizes(text) {
  const out = [];
  for (const part of String(text ?? '').split(',')) {
    const s = part.trim();
    if (s && !out.includes(s)) out.push(s);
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
// grade rule replaces them. Anything not listed starts at 1.
const STARTER_STEP = {
  SHOULDER: 1.5, SLEEVE: 1, 'BODY LENGTH': 2, 'CHEST WIDTH': 2.5, 'HEM WIDTH': 2.5,
  'SLEEVE WIDTH': 1, 'CUFF WIDTH': 0.5, 'FRONT ZIP LENGTH': 2, 'HOOD LENGTH': 0.5, 'HOOD WIDTH': 0.5,
  'NECK WIDTH': 0.5, 'FRONT NECK DROP': 0.5, 'COLLAR LENGTH': 1, 'PLACKET LENGTH': 1,
  'WAIST WIDTH': 2.5, 'HIP WIDTH': 2.5, 'SKIRT LENGTH': 1, 'THIGH WIDTH': 1.5, 'KNEE WIDTH': 1,
  'LEG OPENING': 0.5, INSEAM: 1, OUTSEAM: 1.5, 'FRONT RISE': 1, 'BACK RISE': 1,
};
// Usually the same on every size.
const STARTER_NO_GRADE = ['COLLAR HEIGHT', 'RIB HEIGHT', 'POCKET WIDTH'];

/** A blank measurement row. */
export function newRow(name = '', letter = '', sizes = [], step = 1) {
  const steps = {};
  for (const size of sizes || []) steps[size] = step;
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
    const row = newRow(name, letterFor(i), noGrade ? [] : sizes, STARTER_STEP[name] ?? 1);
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

/**
 * JSON text -> Pack. Throws Error("Not a ChoZen tech pack file") for anything that is not
 * one of our exports. Keys missing from the file are filled with blank defaults so a
 * trimmed or older file still opens; keys that are present are left exactly as saved.
 */
export function parsePack(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(NOT_A_PACK); }
  if (!isObj(data) || data.format !== PACK_FORMAT || data.version !== PACK_VERSION || !isObj(data.pack)) throw new Error(NOT_A_PACK);

  const blank = blankPack();
  const pack = { ...blank, ...data.pack };
  for (const key of ['header', 'photos', 'flats', 'lines', 'markers']) {
    pack[key] = isObj(pack[key]) ? { ...blank[key], ...pack[key] } : blank[key];
  }
  for (const key of ['rows', 'details', 'colourways', 'labelImages', 'artworks', 'pos']) {
    if (!Array.isArray(pack[key])) pack[key] = [];
  }
  for (const side of ['front', 'back']) {
    if (!Array.isArray(pack.lines[side])) pack.lines[side] = [];
    if (!Array.isArray(pack.markers[side])) pack.markers[side] = [];
  }
  if (!pack.id) pack.id = uid();
  if (parseNum(pack.revision) === null) pack.revision = 1;
  if (!pack.revisionDate) pack.revisionDate = today();
  return pack;
}
