// Purchase orders: the form section, the printed sheet and the "what to print" selector.
// A draft order reads its style, sizes and colourways from the pack; an issued order shows
// only what was frozen when it was issued (see ../lib/po.js).
import { h, fill, str } from './dom.js';
import { newPO, poTotals, issuePO, poView, parseQty, parseMoney, fmtUnitPrice, zeroPriced, duplicatePO, zeroNeverTyped } from '../lib/po.js';
import { field, button } from './form-kit.js';
import { SECTIONS } from './form.js';
import { SHEET_BUILDERS, sheet, hbTable, flowSheets, text } from './preview.js';

const PRODUCT = 'ChoZen Tech Pack Studio';
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CNY'];
const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CIF', 'DAP', 'DDP'];
const SCOPES = [['all', 'Tech pack + purchase order'], ['pack', 'Tech pack only'], ['po', 'Purchase order only']];
const PO = { bump: false }; // editing an order is not an edit to the pack's content
const PO_SEC = { bump: false, sections: ['pos'] };

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const own = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);
const isIssued = (po) => po?.status === 'issued' && !!po.snapshot && typeof po.snapshot === 'object';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The currency code an order's amounts are printed with ("" if none has been given). */
function currencyOf(po) {
  return text(po?.currency).toUpperCase().slice(0, 8);
}

/** 1250 -> "USD 1,250.00". The code is printed as given; no symbol is ever guessed. */
export function money(n, code) {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  const [whole, cents] = v.toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${code ? `${code} ` : ''}${grouped}.${cents}`;
}

/** An ISO time as the local date YYYY-MM-DD. */
function localDate(iso) {
  const d = new Date(str(iso));
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The order shown in the form and printed: the one last picked, else the newest. */
export function selectedPO(pack) {
  const pos = list(pack?.pos);
  return pos.find((po) => po.id === pack?.poSelected) || pos[pos.length - 1] || null;
}

/** "PO-<style number>-01", counting on from the orders the pack already has. */
function nextNumber(pack) {
  const prefix = `PO-${text(pack?.header?.styleNumber) || 'STYLE'}-`;
  const taken = new Set(list(pack?.pos).map((po) => text(po.number)));
  let n = list(pack?.pos).length + 1;
  while (taken.has(`${prefix}${String(n).padStart(2, '0')}`)) n += 1;
  return `${prefix}${String(n).padStart(2, '0')}`;
}

const statusLine = (po) => (isIssued(po) ? `Issued ${localDate(po.issuedAt)} · Rev ${text(po.packRevision)}` : 'Draft');

// ---- form section --------------------------------------------------------------------------

function posSection(app) {
  const { pack } = app;
  const pos = list(pack.pos);
  const po = selectedPO(pack);
  const hasColourways = list(pack.colourways).length > 0;

  const addNew = () => app.update((p) => {
    const fresh = newPO(p, nextNumber(p));
    (p.pos = list(p.pos)).push(fresh);
    p.poSelected = fresh.id;
  }, PO_SEC);

  const top = [
    hasColourways ? null : h('p', { class: 'empty', testid: 'po-need-colourway' }, 'Add a colourway in Colours first.'),
    h('div', { class: 'toolbar' },
      pos.length ? h('div', { class: 'field po-pick' },
        h('label', { class: 'field-label', for: 'po-select' }, 'Purchase order'),
        h('select', {
          id: 'po-select', class: 'input', testid: 'po-select', value: po.id,
          onChange: (e) => app.update((p) => { p.poSelected = e.target.value; }, PO_SEC),
        }, pos.map((x) => h('option', { value: x.id }, `${text(x.number) || 'No number'} · ${isIssued(x) ? 'Issued' : 'Draft'}`)))) : null,
      button('New purchase order', { testid: 'po-new', disabled: !hasColourways, title: hasColourways ? 'Start a new draft order for this style' : 'Add a colourway in Colours first.', onClick: addNew })),
  ];
  if (!po) return [...top, hasColourways ? h('p', { class: 'hint' }, 'No purchase orders yet. An order lists a quantity for each colourway and size, and a unit price per colourway.') : null];

  const issued = isIssued(po);
  const view = poView(po, pack);
  const code = currencyOf(po);
  const lock = issued ? { readOnly: true } : {};
  const live = () => list(app.pack.pos).find((x) => x.id === po.id) || po;
  const edit = (fn, opts = PO) => app.update((p) => {
    const mine = list(p.pos).find((x) => x.id === po.id);
    if (mine && !isIssued(mine)) fn(mine, p);
  }, opts);

  // Parts that change as you type, without the section being rebuilt under the cursor.
  const qtyInputs = [];
  const priceInputs = [];
  const unitsOf = new Map();
  const amountOf = new Map();
  const sizeTotals = new Map();
  const totalUnits = h('strong', { testid: 'po-total-units' }, '0');
  const totalAmount = h('strong', { testid: 'po-total-amount' }, money(0, code));
  const invalidLine = h('p', { class: 'hint is-error', testid: 'po-invalid', role: 'status', hidden: true });
  const statusEl = h('p', { class: `po-status${issued ? ' is-issued' : ''}`, testid: 'po-status' }, statusLine(po));

  const mark = (input, bad) => {
    input.classList.toggle('is-bad', bad);
    if (bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  };
  const refresh = () => {
    const now = live();
    const totals = poTotals(now, app.pack);
    const cur = currencyOf(now);
    const badQty = new Set(totals.invalid.filter((x) => x.size !== undefined).map((x) => `${x.colourwayId}\n${x.size}`));
    const badPrice = new Set(totals.invalid.filter((x) => x.field === 'price').map((x) => x.colourwayId));
    for (const { input, id, size } of qtyInputs) mark(input, badQty.has(`${id}\n${size}`));
    for (const { input, id } of priceInputs) mark(input, badPrice.has(id));
    for (const [id, el] of unitsOf) el.textContent = String(totals.byColourway[id]?.units ?? 0);
    for (const [id, el] of amountOf) el.textContent = money(totals.byColourway[id]?.amount ?? 0, cur);
    for (const [size, el] of sizeTotals) el.textContent = String(totals.bySize[size] ?? 0);
    totalUnits.textContent = String(totals.units);
    totalAmount.textContent = money(totals.amount, cur);
    const said = [badQty.size && plural(badQty.size, 'quantity', 'quantities'), badPrice.size && plural(badPrice.size, 'price', 'prices')].filter(Boolean);
    invalidLine.hidden = !said.length;
    invalidLine.textContent = said.length
      ? `${said.join(' and ')} ${badQty.size + badPrice.size === 1 ? 'needs' : 'need'} fixing (marked in red). A quantity is a whole number of units, such as 250 or 1,000. A price is an amount such as 12.50, with at most 4 decimals.`
      : '';
    const option = document.querySelector(`#po-select option[value="${CSS.escape(now.id)}"]`);
    if (option) option.textContent = `${text(now.number) || 'No number'} · ${isIssued(now) ? 'Issued' : 'Draft'}`;
  };

  const textField = (label, key, testid, extra = {}) => field(label, {
    testid, value: str(po[key]), ...extra, attrs: { ...lock, ...(extra.attrs || {}) },
    onInput: (v) => { edit((x) => { x[key] = v; }); refresh(); },
  });

  const picked = CURRENCIES.includes(code) ? code : 'other';
  const currency = h('div', { class: 'field' },
    h('label', { class: 'field-label', for: 'po-currency' }, 'Currency'),
    h('select', {
      id: 'po-currency', class: 'input', testid: 'po-currency', value: picked, disabled: issued,
      onChange: (e) => edit((x) => { x.currency = e.target.value === 'other' ? '' : e.target.value; }, PO_SEC),
    }, [...CURRENCIES.map((c) => h('option', { value: c }, c)), h('option', { value: 'other' }, 'Other')]));

  const cwCard = (cw, i) => {
    const units = h('strong', { testid: `po-units-${i}` }, '0');
    const amount = h('strong', { testid: `po-amount-${i}` }, money(0, code));
    unitsOf.set(cw.id, units);
    amountOf.set(cw.id, amount);
    const name = text(cw.name) || `Colourway ${i + 1}`;
    const qty = (size) => {
      const input = h('input', {
        class: 'input', type: 'text', inputmode: 'numeric', autocomplete: 'off', testid: `po-qty-${i}-${size}`, ...lock,
        value: str(own(own(view.qty, cw.id), size)), 'aria-label': `${name}, size ${size}, quantity`,
        onInput: (e) => {
          const v = e.target.value;
          edit((x) => {
            if (!x.qty || typeof x.qty !== 'object') x.qty = {};
            if (!x.qty[cw.id] || typeof x.qty[cw.id] !== 'object') x.qty[cw.id] = {};
            if (v.trim() === '') delete x.qty[cw.id][size]; else x.qty[cw.id][size] = v;
          });
          refresh();
        },
      });
      qtyInputs.push({ input, id: cw.id, size });
      return h('label', { class: 'cell' }, h('span', { class: 'cell-size' }, size), input);
    };
    const price = h('input', {
      class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', testid: `po-price-${i}`, id: `po-price-${i}`, ...lock,
      // A draft shows the price as typed; an issued order shows it as it prints (12.5 -> 12.50, 12.345 -> 12.345).
      value: issued ? (fmtUnitPrice(parseMoney(own(view.price, cw.id))) || str(own(view.price, cw.id))) : str(own(view.price, cw.id)),
      onInput: (e) => {
        const v = e.target.value;
        edit((x) => {
          if (!x.price || typeof x.price !== 'object') x.price = {};
          if (v.trim() === '') delete x.price[cw.id]; else x.price[cw.id] = v;
        });
        refresh();
      },
    });
    priceInputs.push({ input: price, id: cw.id });
    return h('div', { class: 'pom po-line', dataset: { cw: String(i) } },
      h('p', { class: 'po-cw' }, h('span', { class: 'po-cw-no', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'po-cw-name' }, name)),
      h('div', { class: 'cells' }, view.sizes.map(qty)),
      h('div', { class: 'po-line-foot' },
        h('p', { class: 'po-sum' }, h('span', { class: 'field-label' }, 'Units'), units),
        h('div', { class: 'field po-price' }, h('label', { class: 'field-label', for: `po-price-${i}` }, `Unit price${code ? ` (${code})` : ''}`), price),
        h('p', { class: 'po-sum' }, h('span', { class: 'field-label' }, 'Amount'), amount)));
  };

  const totalsCard = h('div', { class: 'pom po-totals' },
    h('p', { class: 'po-cw' }, h('span', { class: 'po-cw-name' }, 'Order total')),
    h('div', { class: 'cells' }, view.sizes.map((size) => {
      const el = h('strong', { testid: `po-size-total-${size}` }, '0');
      sizeTotals.set(size, el);
      return h('p', { class: 'cell po-size-total' }, h('span', { class: 'cell-size' }, size), el);
    })),
    h('div', { class: 'po-line-foot' },
      h('p', { class: 'po-sum' }, h('span', { class: 'field-label' }, 'Total units'), totalUnits),
      h('p', { class: 'po-sum po-sum-wide' }, h('span', { class: 'field-label' }, 'Order total'), totalAmount)));

  const issue = async () => {
    const now = live();
    // Find out first whether the order can be issued at all; the reason is the library's own sentence.
    try { issuePO(now, app.pack); } catch (err) { app.notify(err?.message || 'This purchase order cannot be issued yet.'); refresh(); return; }
    // A price of exactly 0 may be meant (samples, replacements) or a slip: ask before freezing it.
    const free = zeroPriced(now, app.pack);
    if (free.length && !window.confirm(`Unit price is 0 for ${free.join(', ')}. Issue anyway?`)) return;
    if (!window.confirm(`Issue this purchase order? It will be frozen against Rev ${text(app.pack.revision)}.`)) return;
    app.notify('');
    try {
      // Frozen from the order as it is now, kept in the issued-orders store, then shown as issued.
      await app.issue(issuePO(live(), app.pack));
    } catch (err) {
      const plain = err instanceof Error && !(err instanceof DOMException) && err.message;
      app.notify(plain || 'This purchase order could not be issued: this browser\'s storage is full or switched off. It is still a draft.');
    }
  };

  // An issued order's quantities and prices are the frozen ones. A price that was never typed is not copied.
  const duplicate = () => app.update((p) => {
    const from = list(p.pos).find((x) => x.id === po.id);
    if (!from) return;
    const copy = duplicatePO(from, p, nextNumber(p));
    p.pos.push(copy);
    p.poSelected = copy.id;
  }, PO_SEC);

  const remove = () => {
    if (!window.confirm(`Delete draft purchase order "${text(live().number) || 'no number'}"? This cannot be undone.`)) return;
    app.update((p) => {
      p.pos = list(p.pos).filter((x) => x.id !== po.id || isIssued(x));
      p.poSelected = p.pos[p.pos.length - 1]?.id ?? null;
    }, PO_SEC);
  };

  const fact = (label, value) => [h('dt', null, label), h('dd', null, value || 'Not set')];
  const out = [
    ...top,
    h('div', { class: 'card po-card' },
      statusEl,
      issued ? h('p', { class: 'hint' }, 'This order has been issued and can no longer be changed. To order again or correct it, duplicate it as a new draft.') : null,
      h('dl', { class: 'po-facts', testid: 'po-facts' },
        fact('Style number', view.styleNumber), fact('Style name', view.styleName),
        fact('Sizes', view.sizes.join(', ')), fact('Colourways', view.colourways.map((cw, i) => text(cw.name) || `Colourway ${i + 1}`).join(', '))),
      h('p', { class: 'hint' }, issued ? 'Style, sizes and colourways as they were when the order was issued.' : 'Style, sizes and colourways come from the pack. Change them in Header and Colours.'),
      h('div', { class: 'grid-2' },
        textField('PO number', 'number', 'po-number'),
        textField('PO date', 'date', 'po-date', { type: 'date' }),
        textField('Buyer', 'buyer', 'po-buyer'),
        currency,
        !issued && picked === 'other' ? textField('Currency code', 'currency', 'po-currency-code', { placeholder: 'e.g. SEK', hint: 'Printed before every amount.', attrs: { maxlength: '8' } }) : null),
      textField('Ship to', 'shipTo', 'po-shipto', { multiline: true, rows: 2 }),
      textField('Manufacturer', 'manufacturer', 'po-manufacturer', { multiline: true, rows: 2 }),
      h('div', { class: 'grid-2' },
        textField('Delivery date', 'deliveryDate', 'po-delivery', { type: 'date' }),
        textField('Ship method', 'shipMethod', 'po-shipmethod', { placeholder: 'e.g. Sea freight' }),
        textField('Incoterm', 'incoterm', 'po-incoterm', { list: 'po-incoterms', placeholder: 'e.g. FOB' }),
        textField('Payment terms', 'paymentTerms', 'po-terms', { placeholder: 'e.g. 30% deposit' })),
      h('datalist', { id: 'po-incoterms' }, INCOTERMS.map((t) => h('option', { value: t }))),
      h('h3', { class: 'sub' }, 'Quantities and prices'),
      view.colourways.length ? null : h('p', { class: 'empty' }, 'Add a colourway in Colours first.'),
      view.sizes.length ? null : h('p', { class: 'empty' }, 'Add sizes to the size range in Header first.'),
      h('div', { class: 'poms' }, view.colourways.map(cwCard), view.colourways.length ? totalsCard : null),
      invalidLine,
      textField('Notes', 'notes', 'po-notes', { multiline: true, rows: 3 }),
      h('div', { class: 'toolbar' },
        issued ? null : button('Issue purchase order', { testid: 'po-issue', kind: 'primary', title: 'Freeze this order against the current revision of the pack', onClick: issue }),
        button('Duplicate as new draft', { testid: 'po-duplicate', title: 'Copy the quantities and prices into a new draft with the next number', onClick: duplicate }),
        issued ? null : button('Delete draft', { testid: 'po-delete', kind: 'quiet', onClick: remove }))),
  ];
  refresh();
  return out;
}

// ---- printed sheet -------------------------------------------------------------------------

// A note line longer than this is cut at a space, so that one endless paragraph can still run over sheets.
const NOTE_PIECE = 600;

/** The notes as pieces that can each go on a sheet: one per line (blank lines kept), long lines cut at spaces. */
function notePieces(notes) {
  const out = [];
  for (const line of str(notes).replace(/\s+$/, '').split(/\r?\n/)) {
    let rest = line.replace(/\s+$/, '');
    while (rest.length > NOTE_PIECE) {
      const at = rest.lastIndexOf(' ', NOTE_PIECE);
      const cut = at > NOTE_PIECE / 2 ? at : NOTE_PIECE;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).replace(/^ /, '');
    }
    out.push(rest);
  }
  return out.length === 1 && out[0] === '' ? [] : out;
}

/**
 * The purchase order sheets for the selected order. A long order runs over further sheets:
 * the colourway rows first (the totals row always sits under the last of them), then the notes
 * line by line, and the signatures on the last sheet.
 */
function poSheets(pack) {
  const po = selectedPO(pack);
  if (!po) return [];
  const issued = isIssued(po);
  const view = poView(po, pack);
  const totals = poTotals(po, pack);
  const code = currencyOf(po);
  const rev = issued ? `Rev ${text(po.packRevision)} · ${text(po.packRevisionDate)}` : `Rev ${text(pack.revision)} · ${text(pack.revisionDate)}`;
  const status = issued ? `Issued ${localDate(po.issuedAt)}` : 'Draft, not issued';
  const style = [view.styleNumber, view.styleName].map(text).filter(Boolean).join(' · ');

  // The header block of an order carries the order's own facts; for an issued order they are the frozen ones.
  const block = (count) => hbTable(
    [['Buyer', po.buyer], ['PO number', po.number], ['PO date', po.date], ['Status', status], ['Tech pack revision', rev]],
    [['Style number', view.styleNumber], ['Style name', view.styleName], ['Size range', view.sizes.join(', ')], ['Currency', code || 'Not set'], [PRODUCT, 'Purchase order']],
    count);

  const qtyText = (cw, size) => {
    const typed = own(own(view.qty, cw.id), size);
    const n = parseQty(typed);
    return n === null ? text(typed) : (n === 0 ? '' : String(n));
  };
  // A colourway with no price is printed with a dash, never as 0.
  const NONE = '\u2014';
  // So is a row with no units whose frozen 0 was never typed (an order issued before a missing price was kept as missing).
  const unpriced = (cw) => text(own(view.price, cw.id)).trim() === ''
    || ((totals.byColourway[cw.id]?.units ?? 0) === 0 && zeroNeverTyped(po, cw.id));
  const priceText = (cw) => {
    if (unpriced(cw)) return NONE;
    const typed = own(view.price, cw.id);
    const n = parseMoney(typed);
    return n === null ? text(typed) : fmtUnitPrice(n);
  };
  const amountText = (cw) => (unpriced(cw) ? NONE : money(totals.byColourway[cw.id]?.amount ?? 0, code));
  const party = (label, value) => h('div', { class: 'po-party' }, h('h2', { class: 'doc-h' }, label), h('p', { class: 'po-pre' }, text(value) || ' '));
  const term = (label, value) => [h('dt', null, label), h('dd', null, text(value) || ' ')];
  const sign = (who) => h('div', { class: 'po-sign-box' },
    h('p', { class: 'po-sign-line' }, h('span', null, `${who} signature`)),
    h('p', { class: 'po-sign-line po-sign-date' }, h('span', null, 'Date')));

  // What flows over the sheets, in order. The last colourway row carries the totals with it.
  const last = view.colourways.length - 1;
  const items = [
    ...(view.colourways.length ? view.colourways.map((cw, i) => ({ cw, i, tail: i === last })) : [{ tail: true }]),
    ...notePieces(po.notes).map((note, n) => ({ note, n })),
    { sign: true },
  ];
  return flowSheets(items, (chunk, index, count) => {
    const rows = chunk.filter((x) => x.cw);
    const tail = chunk.some((x) => x.tail);
    const notes = chunk.filter((x) => x.note !== undefined);
    const signed = chunk.some((x) => x.sign);
    return sheet(pack, 'po', 'Purchase order', [
      index === 0 ? [
        h('div', { class: 'po-head' },
          h('h1', { class: 'po-title' }, 'PURCHASE ORDER'),
          h('p', { class: 'po-no' }, text(po.number) || 'No number'),
          h('p', { class: `po-flag${issued ? '' : ' is-draft'}` }, issued ? `${status} against tech pack ${rev}` : 'DRAFT, not issued')),
        h('div', { class: 'po-parties' }, party('Buyer', po.buyer), party('Ship to', po.shipTo), party('Manufacturer', po.manufacturer)),
        h('dl', { class: 'po-terms' },
          term('Style', style), term('Tech pack', rev), term('PO date', po.date), term('Delivery date', po.deliveryDate),
          term('Ship method', po.shipMethod), term('Incoterm', po.incoterm), term('Payment terms', po.paymentTerms), term('Currency', code || 'Not set')),
      ] : h('p', { class: 'po-cont' }, `Purchase order ${text(po.number)} (continued)`),
      rows.length || tail ? h('table', { class: 'doc-table po-table' },
        h('thead', null, h('tr', null,
          h('th', { class: 'col-name' }, 'Colourway'),
          view.sizes.map((s) => h('th', { class: 'col-num' }, s)),
          h('th', { class: 'col-num' }, 'Units'),
          h('th', { class: 'col-num col-money' }, `Unit price${code ? ` (${code})` : ''}`),
          h('th', { class: 'col-num col-money' }, 'Amount'))),
        h('tbody', null,
          rows.map(({ cw, i }) => h('tr', { dataset: { cw: String(i) } },
            h('td', { class: 'col-name' }, text(cw.name) || `Colourway ${i + 1}`),
            view.sizes.map((s) => h('td', { class: 'col-num' }, qtyText(cw, s))),
            h('td', { class: 'col-num is-base' }, String(totals.byColourway[cw.id]?.units ?? 0)),
            h('td', { class: 'col-num col-money' }, priceText(cw)),
            h('td', { class: 'col-num col-money' }, amountText(cw)))),
          tail && !view.colourways.length ? h('tr', null, h('td', { colspan: 4 + view.sizes.length }, 'No colourways on this order.')) : null,
          tail ? h('tr', { class: 'is-total' },
            h('td', { class: 'col-name' }, 'Total'),
            view.sizes.map((s) => h('td', { class: 'col-num' }, String(totals.bySize[s] ?? 0))),
            h('td', { class: 'col-num' }, String(totals.units)),
            h('td', { class: 'col-num col-money' }, ''),
            h('td', { class: 'col-num col-money' }, money(totals.amount, code))) : null)) : null,
      tail && totals.invalid.length ? h('p', { class: 'doc-warning' }, `${plural(totals.invalid.length, 'entry', 'entries')} on this draft could not be read as a number and ${totals.invalid.length === 1 ? 'is' : 'are'} not in the totals.`) : null,
      notes.length ? h('div', { class: 'po-notes' },
        h('h2', { class: 'doc-h' }, notes[0].n === 0 ? 'Notes' : 'Notes (continued)'),
        notes.map((x) => h('p', { class: 'po-pre po-note' }, x.note || '\u00a0'))) : null,
      signed ? h('div', { class: 'po-sign' }, sign('Buyer'), sign('Manufacturer')) : null,
    ], { count, block });
  });
}

// ---- what to print -------------------------------------------------------------------------

function initPrintScope() {
  const home = document.querySelector('[data-slot="print-scope"]');
  if (!home) return;
  document.body.dataset.printScope = 'all';
  fill(home,
    h('label', { class: 'bar-label', for: 'print-scope' }, 'Print'),
    h('select', {
      id: 'print-scope', class: 'input', testid: 'print-scope', value: 'all', title: 'Which pages go to the printer or the PDF',
      onChange: (e) => { document.body.dataset.printScope = e.target.value; },
    }, SCOPES.map(([value, label]) => h('option', { value }, label))));
}

// A section marked `follow` is rebuilt after changes made elsewhere in the form (a colourway
// renamed, the size range edited), so a draft order always shows the pack as it is now.
SECTIONS.push({ id: 'pos', title: 'Purchase orders', build: posSection, follow: true });
SHEET_BUILDERS.push({ page: 'po', title: 'Purchase order', build: poSheets });
initPrintScope();
