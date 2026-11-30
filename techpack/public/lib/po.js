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
 * Read a price: a non-negative amount with at most 4 decimals, or null.
 * Accepts 12.5, "12.50", "12.345", "$12.50", "1,250.00", "1,250" (= 1250) and "9,99" (= 9.99:
 * one comma followed by exactly 1 or 2 digits, with no dot, is a decimal comma). Rejects
 * negatives, text and anything finer than 4 decimals ("12.34567").
 */
export function parseMoney(v) {
  let n;
  if (typeof v === 'number') {
    n = v;
    // A number that is not a whole count of ten-thousandths has more than 4 decimals.
    if (Number.isFinite(n) && Math.abs(n * 1e4 - Math.round(n * 1e4)) > 1e-6 * Math.max(1, Math.abs(n))) return null;
    n = Math.round(n * 1e4) / 1e4;
  } else if (typeof v === 'string') {
    const s = v.trim().replace(/^[$€£¥]\s*/, '');
    if (/^(\d+\.?\d{0,4}|\.\d{1,4})$/.test(s)) n = Number(s);
    else if (/^\d{1,3}([,  ]\d{3})+(\.\d{1,4})?$/.test(s)) n = Number(s.replace(THOUSANDS, ''));
    else if (/^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(',', '.'));
    else return null;
  } else return null;
  return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE ? n + 0 : null;
}

/**
 * A unit price as printed: thousands grouped, as many decimals as it needs, at least 2 and
 * at most 4 (12.5 -> "12.50", 12.345 -> "12.345", 1250 -> "1,250.00"). "" for a non-number.
 */
export function fmtUnitPrice(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  let s = Math.abs(n).toFixed(4);
  for (let cut = 4; cut > 2 && s.endsWith('0'); cut--) s = s.slice(0, -1);
  const [whole, rest] = s.split('.');
  return `${n < 0 && Number(s) !== 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${rest}`;
}

/** Issued means frozen: the status alone, with no snapshot behind it, is still a draft. */
const isIssued = (po) => po?.status === 'issued' && isObj(po.snapshot);

/** A PO number as it is compared: without any white space, in lower case ("PO-1 -01" = "po-1-01"). */
const numberKey = (v) => text(v).replace(/\s+/g, '').toLowerCase();

// What the PO shows and counts. Not a copy: internal use only.
// A snapshot price of null means no price was typed for that colourway.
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
 * Throws an Error with a message for the user when the order cannot be issued yet: no number,
 * no colourway, an entry that cannot be read, no quantity, a colourway with quantities and no
 * unit price, or a number another issued order already has. `others` is the list of orders
 * to check the number against (the pack's own orders unless given); the comparison ignores
 * case and all white space.
 *
 * A price is frozen as the number that was read, and a colourway with no quantities and no
 * price typed is frozen with the price null: a missing price is never turned into 0.
 */
export function issuePO(po, pack, others = pack?.pos) {
  if (isIssued(po)) return clone(po);
  if (isBlank(po?.number) || String(po.number).trim() === '') throw new Error('Give the purchase order a number first.');
  const view = resolve(po, pack);
  if (!view.colourways.length) throw new Error('Add a colourway first.');
  const totals = totalsOf(view);
  if (totals.invalid.length) throw new Error('Fix the highlighted quantities or prices first.');
  if (totals.units === 0) throw new Error('Enter at least one quantity first.');
  for (const cw of view.colourways) {
    if (totals.byColourway[cw.id].units > 0 && parseMoney(own(view.price, cw.id)) === null) {
      throw new Error('Enter a unit price for every colourway that has quantities first.');
    }
  }
  const number = numberKey(po.number);
  const taken = (Array.isArray(others) ? others : []).some((x) => isIssued(x) && x !== po && x.id !== po.id && numberKey(x.number) === number);
  if (taken) throw new Error('Another issued purchase order already uses this number.');

  // The frozen numbers are the ones that were read and counted, for exactly what is shown.
  const qty = {};
  const price = {};
  for (const cw of view.colourways) {
    qty[cw.id] = {};
    for (const size of view.sizes) qty[cw.id][size] = parseQty(own(own(view.qty, cw.id), size)) ?? 0;
    price[cw.id] = parseMoney(own(view.price, cw.id)); // null: no price was typed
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

/**
 * The colourways an order would be issued with at a unit price of exactly 0 while they have
 * quantities: their names as the order shows them ("Colourway 2" for one with no name).
 * [] for an issued order. The page asks before issuing such an order.
 */
export function zeroPriced(po, pack) {
  if (isIssued(po)) return [];
  const view = resolve(po, pack);
  const totals = totalsOf(view);
  const out = [];
  view.colourways.forEach((cw, i) => {
    if (totals.byColourway[cw.id].units > 0 && parseMoney(own(view.price, cw.id)) === 0) out.push(text(cw.name).trim() || `Colourway ${i + 1}`);
  });
  return out;
}

/**
 * Whether an issued order's frozen price of 0 for a colourway was never typed. Orders issued
 * before missing prices were kept as missing froze them as 0: such a 0 was never typed if the
 * order's own price field for that colourway is empty. False for a draft and for any other price.
 */
export function zeroNeverTyped(po, colourwayId) {
  return isIssued(po) && own(po.snapshot.price, colourwayId) === 0 && isObj(po.price) && isBlank(own(po.price, colourwayId));
}

/**
 * A new draft with the quantities, prices and terms of an existing order (for an issued order:
 * the frozen ones). Only prices that were really typed are copied: a colourway that had no
 * price stays without one, it never becomes 0.
 */
export function duplicatePO(from, pack, number) {
  const copy = newPO(pack, number);
  for (const key of ['buyer', 'shipTo', 'manufacturer', 'currency', 'deliveryDate', 'shipMethod', 'incoterm', 'paymentTerms', 'notes']) copy[key] = text(from?.[key]);
  const shown = clone(resolve(from, pack));
  copy.qty = shown.qty;
  copy.price = {};
  for (const id of Object.keys(shown.price)) {
    const p = shown.price[id];
    if (isBlank(p)) continue;
    if (zeroNeverTyped(from, id)) continue;
    copy.price[id] = p;
  }
  return copy;
}

/**
 * The number two issued orders of a pack share (compared as issuePO compares them), as the
 * first of them writes it; "" when every issued order has its own number.
 */
export function sharedIssuedNumber(pack) {
  const seenAt = new Map();
  for (const po of Array.isArray(pack?.pos) ? pack.pos : []) {
    if (!isIssued(po)) continue;
    const key = numberKey(po.number);
    if (!key) continue;
    if (seenAt.has(key)) return seenAt.get(key);
    seenAt.set(key, text(po.number).trim());
  }
  return '';
}

/** Deep copies of the issued orders of a pack (or of a stored record), in their order. */
export function issuedOrders(pack) {
  return (Array.isArray(pack?.pos) ? pack.pos : []).filter(isIssued).map(clone);
}

/**
 * Quantities typed into draft orders that removing something would take away.
 * what: {colourwayId} for one colourway, or {sizes: [...]} for sizes (matched without regard
 * to case). Only what a draft shows now is counted: colourways the pack has, sizes in its
 * size range. -> {units, orders: [the numbers of the drafts affected]}
 */
export function draftUnits(pack, what = {}) {
  const sizes = packSizes(pack);
  const going = Array.isArray(what.sizes) ? new Set(what.sizes.map((s) => String(s).toLowerCase())) : null;
  const colourways = (Array.isArray(pack?.colourways) ? pack.colourways : []).filter(isObj)
    .filter((cw) => what.colourwayId === undefined || cw.id === what.colourwayId);
  let units = 0;
  const orders = [];
  for (const po of Array.isArray(pack?.pos) ? pack.pos : []) {
    if (!isObj(po) || isIssued(po)) continue;
    let mine = 0;
    for (const cw of colourways) {
      for (const size of sizes) {
        if (going && !going.has(size.toLowerCase())) continue;
        mine += parseQty(own(own(po.qty, cw.id), size)) ?? 0;
      }
    }
    if (mine > 0) { units += mine; orders.push(text(po.number).trim() || 'no number'); }
  }
  return { units, orders };
}

/**
 * The draft orders that hold a typed unit price for a colourway the pack has (whether or not
 * they hold quantities for it). -> {orders: [the numbers of those drafts]}
 */
export function draftPrices(pack, colourwayId) {
  const orders = [];
  const has = (Array.isArray(pack?.colourways) ? pack.colourways : []).some((cw) => isObj(cw) && cw.id === colourwayId);
  if (!has) return { orders };
  for (const po of Array.isArray(pack?.pos) ? pack.pos : []) {
    if (!isObj(po) || isIssued(po)) continue;
    if (!isBlank(own(po.price, colourwayId))) orders.push(text(po.number).trim() || 'no number');
  }
  return { orders };
}

/**
 * Lay the issued orders that storage keeps (in their own store) over a pack.
 * `stored` is the list of issued orders as storage has them. Each one replaces the order with
 * the same id in the pack, exactly as stored, or is put back if the pack no longer has it; so
 * a save can never change or drop an order that has been issued. Everything else in the pack
 * is left alone. -> {pack, changed}: the same pack object when nothing had to change.
 */
export function mergeIssued(pack, stored) {
  const keep = (Array.isArray(stored) ? stored : []).filter((po) => isIssued(po) && typeof po.id === 'string');
  if (!keep.length || !isObj(pack)) return { pack, changed: false };
  const pos = Array.isArray(pack.pos) ? pack.pos : [];
  const byId = new Map(keep.map((po) => [po.id, po]));
  const found = new Set();
  const out = pos.map((po) => {
    const kept = isObj(po) ? byId.get(po.id) : undefined;
    if (!kept) return po;
    found.add(po.id);
    return JSON.stringify(po) === JSON.stringify(kept) ? po : clone(kept);
  });
  const missing = keep.filter((po) => !found.has(po.id)).map(clone);
  const changed = missing.length > 0 || out.some((po, i) => po !== pos[i]);
  return changed ? { pack: { ...pack, pos: [...missing, ...out] }, changed: true } : { pack, changed: false };
}
