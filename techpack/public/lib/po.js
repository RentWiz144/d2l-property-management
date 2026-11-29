// Purchase order logic. A PO is a draft that follows the pack until it is issued; an issued
// PO carries a frozen snapshot (style, sizes, colourways, quantities and prices) and no
// longer reads anything from the pack or from its own editable fields.
import { packSizes, uid, today } from './pack.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (map, key) => (isObj(map) && Object.hasOwn(map, key) ? map[key] : undefined);
const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const text = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

// Larger than any real order line; keeps every total a finite number.
const MAX_QTY = 1e9;
const MAX_PRICE = 1e12;
const THOUSANDS = /[,  ]/g;

/**
 * Read a quantity: a whole, non-negative number of units, or null.
 * Accepts 1000, "1000", "1,000", "1 000". Rejects fractions (10.9, "12,5"), negatives and text.
 */
export function parseQty(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const s = v.trim();
    if (!/^(\d+|\d{1,3}([,  ]\d{3})+)$/.test(s)) return null;
    n = Number(s.replace(THOUSANDS, ''));
  } else return null;
  return Number.isInteger(n) && n >= 0 && n <= MAX_QTY ? n + 0 : null;
}

/**
 * Read a price: a non-negative amount, or null.
 * Accepts 12.5, "12.50", "$12.50", "1,250.00", "1,250" (= 1250) and "9,99" (= 9.99: one comma
 * followed by exactly 1 or 2 digits, with no dot, is a decimal comma). Rejects negatives and text.
 */
export function parseMoney(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const s = v.trim().replace(/^[$€£¥]\s*/, '');
    if (/^(\d+\.?\d*|\.\d+)$/.test(s)) n = Number(s);
    else if (/^\d{1,3}([,  ]\d{3})+(\.\d+)?$/.test(s)) n = Number(s.replace(THOUSANDS, ''));
    else if (/^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(',', '.'));
    else return null;
  } else return null;
  return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE ? n + 0 : null;
}

/** Issued means frozen: the status alone, with no snapshot behind it, is still a draft. */
const isIssued = (po) => po?.status === 'issued' && isObj(po.snapshot);

// What the PO shows and counts. Not a copy: internal use only.
function resolve(po, pack) {
  if (isIssued(po)) {
    const s = po.snapshot;
    return {
      styleNumber: text(s.styleNumber),
      styleName: text(s.styleName),
      sizes: Array.isArray(s.sizes) ? s.sizes.filter((x) => typeof x === 'string') : [],
      colourways: Array.isArray(s.colourways) ? s.colourways.filter(isObj) : [],
      qty: isObj(s.qty) ? s.qty : {},
      price: isObj(s.price) ? s.price : {},
    };
  }
  return {
    styleNumber: text(pack?.header?.styleNumber),
    styleName: text(pack?.header?.styleName),
    sizes: packSizes(pack),
    colourways: Array.isArray(pack?.colourways) ? pack.colourways.filter(isObj) : [],
    qty: isObj(po?.qty) ? po.qty : {},
    price: isObj(po?.price) ? po.price : {},
  };
}

function totalsOf(view) {
  const byColourway = {};
  const bySize = {};
  const invalid = [];
  let units = 0;
  let amount = 0;
  for (const size of view.sizes) bySize[size] = 0;
  for (const cw of view.colourways) {
    const row = own(view.qty, cw.id);
    let cwUnits = 0;
    for (const size of view.sizes) {
      const typed = own(row, size);
      const q = parseQty(typed);
      if (q === null && !isBlank(typed)) invalid.push({ colourwayId: cw.id, size });
      bySize[size] += q ?? 0;
      cwUnits += q ?? 0;
    }
    const typedPrice = own(view.price, cw.id);
    const price = parseMoney(typedPrice);
    if (price === null && !isBlank(typedPrice)) invalid.push({ colourwayId: cw.id, field: 'price' });
    const cwAmount = cents(cwUnits * (price ?? 0));
    byColourway[cw.id] = { units: cwUnits, amount: cwAmount };
    units += cwUnits;
    amount += cwAmount;
  }
  return { byColourway, bySize, units, amount: cents(amount), invalid };
}

/** A new draft PO for this pack. */
export function newPO(pack, number) {
  return {
    id: uid(),
    number: number ?? '',
    status: 'draft',
    date: today(),
    buyer: pack?.header?.company || 'ChoZen',
    shipTo: '',
    manufacturer: '',
    currency: 'USD',
    deliveryDate: '',
    shipMethod: '',
    incoterm: '',
    paymentTerms: '',
    notes: '',
    qty: {},
    price: {},
    issuedAt: null,
    packRevision: null,
    packRevisionDate: null,
    snapshot: null,
  };
}

/**
 * What the PO prints: {styleNumber, styleName, sizes, colourways, qty, price}.
 * For an issued PO everything comes from its frozen snapshot; for a draft it is the live
 * pack plus the draft's own quantities and prices. Always a deep copy: changing the result
 * changes neither the PO nor the pack.
 */
export function poView(po, pack) {
  return clone(resolve(po, pack));
}

/**
 * Totals over the colourways and sizes the PO shows (see poView), so a quantity left behind
 * under a size or colourway that is no longer on the sheet is never counted unseen.
 * Quantities are read with parseQty and prices with parseMoney; anything they cannot read
 * counts as 0 and, unless the field is simply empty, is listed in `invalid` as
 * {colourwayId, size} or {colourwayId, field: "price"}. Each line is rounded to cents.
 * An issued PO is totalled from its snapshot only.
 */
export function poTotals(po, pack) {
  return totalsOf(resolve(po, pack));
}

/**
 * Mark a draft as issued: records when, against which pack revision, and a frozen copy of the
 * style, sizes, colourways, quantities and prices as they are now. Returns a new PO. An
 * already issued PO is returned as it is; it is never re-frozen against a later pack.
 *
 * Throws an Error with a message for the user when the order cannot be issued yet.
 */
export function issuePO(po, pack) {
  if (isIssued(po)) return clone(po);
  if (isBlank(po?.number) || String(po.number).trim() === '') throw new Error('Give the purchase order a number first.');
  const view = resolve(po, pack);
  if (!view.colourways.length) throw new Error('Add a colourway first.');
  const totals = totalsOf(view);
  if (totals.invalid.length) throw new Error('Fix the highlighted quantities or prices first.');
  if (totals.units === 0) throw new Error('Enter at least one quantity first.');

  // The frozen numbers are the ones that were read and counted, for exactly what is shown.
  const qty = {};
  const price = {};
  for (const cw of view.colourways) {
    qty[cw.id] = {};
    for (const size of view.sizes) qty[cw.id][size] = parseQty(own(own(view.qty, cw.id), size)) ?? 0;
    price[cw.id] = parseMoney(own(view.price, cw.id)) ?? 0;
  }
  return {
    ...clone(po),
    status: 'issued',
    issuedAt: new Date().toISOString(),
    packRevision: pack?.revision ?? null,
    packRevisionDate: pack?.revisionDate ?? null,
    snapshot: clone({ styleNumber: view.styleNumber, styleName: view.styleName, sizes: view.sizes, colourways: view.colourways, qty, price }),
  };
}
