// Purchase order logic. A PO is a draft that follows the pack until it is issued;
// an issued PO carries a frozen snapshot and no longer reads style, sizes or colourways from the pack.
import { packSizes, uid, today } from './pack.js';
import { parseNum } from './grading.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function liveView(pack) {
  return {
    styleNumber: pack?.header?.styleNumber ?? '',
    styleName: pack?.header?.styleName ?? '',
    sizes: packSizes(pack),
    colourways: Array.isArray(pack?.colourways) ? pack.colourways : [],
  };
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

/** What the PO prints: the frozen snapshot if issued, otherwise the live pack. */
export function poView(po, pack) {
  if (po?.status === 'issued' && po.snapshot) return po.snapshot;
  return liveView(pack);
}

/**
 * Totals over the colourways and sizes the PO shows (see poView), so a quantity left behind
 * under a size or colourway that is no longer on the sheet is never counted unseen.
 * Quantities are whole units, blank / text / negative count as 0. Money is rounded to cents.
 */
export function poTotals(po, pack) {
  const view = poView(po, pack);
  const byColourway = {};
  const bySize = {};
  let units = 0;
  let amount = 0;
  for (const size of view.sizes || []) bySize[size] = 0;
  for (const cw of view.colourways || []) {
    const row = po?.qty?.[cw.id] || {};
    const price = Math.max(0, parseNum(po?.price?.[cw.id]) ?? 0);
    let cwUnits = 0;
    for (const size of view.sizes || []) {
      const q = Math.max(0, Math.trunc(parseNum(row[size]) ?? 0));
      bySize[size] += q;
      cwUnits += q;
    }
    const cwAmount = cents(cwUnits * price);
    byColourway[cw.id] = { units: cwUnits, amount: cwAmount };
    units += cwUnits;
    amount += cwAmount;
  }
  return { byColourway, bySize, units, amount: cents(amount) };
}

/**
 * Mark a draft as issued: records when, against which pack revision, and a deep copy of the
 * style, sizes and colourways as they are now. Returns a new PO. An already issued PO is
 * returned as it is; it is never re-frozen against a later pack.
 */
export function issuePO(po, pack) {
  if (po?.status === 'issued' && po.snapshot) return clone(po);
  return {
    ...clone(po),
    status: 'issued',
    issuedAt: new Date().toISOString(),
    packRevision: pack?.revision ?? null,
    packRevisionDate: pack?.revisionDate ?? null,
    snapshot: clone(liveView(pack)),
  };
}
