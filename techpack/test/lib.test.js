import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  GARMENT_TYPES, DEFAULT_SIZES, parseSizes, newPack, starterRows, resizeRows,
  bumpRevision, serializePack, parsePack, pickBaseSize, reletter, letterFor, newRow, packSizes, today,
} from '../public/lib/pack.js';
import { parseNum, gradeRow, gradeIssues } from '../public/lib/grading.js';
import { toInches, toCm, fmt } from '../public/lib/units.js';
import { measurementsCsv } from '../public/lib/csv.js';
import { newPO, poTotals, issuePO, poView, parseQty, parseMoney, fmtUnitPrice, mergeIssued, issuedOrders, draftUnits, zeroPriced, duplicatePO, sharedIssuedNumber, draftPrices, zeroNeverTyped } from '../public/lib/po.js';
import { mapLines, remapMarkers } from '../public/lib/markers.js';
import { hexToLab, deltaE, dominantColours, nearestRef } from '../public/lib/colour.js';
import { COLOUR_REF } from '../public/lib/colour-ref.js';

// ---------------------------------------------------------------- plan tests (verbatim)

test('parseSizes trims, drops blanks and duplicates', () => assert.deepEqual(parseSizes(' XS, S,,M ,S'), ['XS','S','M']));
test('newPack defaults', () => { const p = newPack(); assert.equal(p.baseSize,'M'); assert.equal(p.header.description,'1st Sample');
  assert.deepEqual(p.rows.slice(0,5).map(r=>r.name), ['SHOULDER','SLEEVE','BODY LENGTH','CHEST WIDTH','HEM WIDTH']); assert.deepEqual(p.rows.map(r=>r.letter).slice(0,3), ['A','B','C']); });
test('resizeRows keeps values by size name', () => { const r=[{values:{S:'50',M:'52',L:'54'},manual:{M:true},steps:{}}];
  const out=resizeRows(r,['S','M','L'],['M','L','XL']); assert.deepEqual(out[0].values,{M:'52',L:'54'}); assert.equal(out[0].manual.M,true); });
test('parseNum handles comma, blank and text', () => { assert.equal(parseNum('12,5'),12.5); assert.equal(parseNum(''),null); assert.equal(parseNum('n/a'),null); assert.equal(parseNum(7),7); });
test('gradeRow steps per interval, keeps manual', () => { const sizes=['S','M','L','XL','2XL'];
  const row={values:{M:'54',XL:'61'},manual:{M:true,XL:true},steps:{M:2,L:2,XL:3,'2XL':3}};
  const g=gradeRow(row,sizes,'M'); assert.deepEqual(g.values,{S:'52',M:'54',L:'56',XL:'61','2XL':'64'}); });
test('gradeRow noGrade copies base', () => { const g=gradeRow({values:{M:'15'},manual:{M:true},steps:{},noGrade:true},['S','M','L'],'M'); assert.deepEqual(g.values,{S:'15',M:'15',L:'15'}); });
test('gradeRow with empty base leaves cells empty, never NaN', () => { const g=gradeRow({values:{},manual:{},steps:{L:2}},['M','L'],'M'); assert.ok(!JSON.stringify(g).includes('NaN')); });
test('units round trip', () => { assert.equal(fmt(toInches(2.54),'in'),'1.00'); assert.equal(fmt(null,'cm'),''); });
test('csv quotes and has one column per size', () => { const p=newPack(); p.rows[0].name='CHEST, WIDTH'; p.rows[0].values.M='54';
  const lines=measurementsCsv(p).split('\r\n'); assert.equal(lines[0],'\uFEFFPOM,Measurement (cm),Tol +/-,XS,S,M,L,XL,2XL,3XL'); assert.ok(lines[1].startsWith('A,"CHEST, WIDTH",')); });
test('pack round trip and rejection', () => { const p=newPack(); assert.deepEqual(parsePack(serializePack(p)),p); assert.throws(()=>parsePack('{"a":1}'),/Not a ChoZen tech pack file/); assert.throws(()=>parsePack('nope'),/Not a ChoZen tech pack file/); });
test('poTotals', () => { const p=newPack(); p.colourways=[{id:'c1',name:'Black',colours:[]},{id:'c2',name:'Silver',colours:[]}];
  const po=newPO(p,'PO-001'); po.qty={c1:{S:10,M:20},c2:{M:5}}; po.price={c1:12.5,c2:14};
  const t=poTotals(po,p); assert.equal(t.units,35); assert.equal(t.amount,445); assert.equal(t.bySize.M,25); assert.equal(t.byColourway.c1.amount,375); });
test('issuePO freezes a snapshot', () => { const p=newPack(); p.header.styleNumber='CZ-1'; p.colourways=[{id:'c1',name:'Black',colours:[]}];
  const d=newPO(p,'PO-001'); d.qty={c1:{M:1}}; d.price={c1:1}; // F3: a colourway with quantities needs a unit price
  const po=issuePO(d,p); p.colourways[0].name='Renamed'; p.header.sizeRange='S, M';
  const v=poView(po,p); assert.equal(v.colourways[0].name,'Black'); assert.equal(v.sizes.length,7); assert.equal(po.packRevision,1); assert.equal(po.status,'issued'); });
test('nearestRef picks the closest', () => { const ref=[{code:'A',name:'black',hex:'#000000'},{code:'B',name:'white',hex:'#ffffff'}]; assert.equal(nearestRef('#111111',ref).code,'A'); });
test('dominantColours ignores white background', () => { const px=new Uint8ClampedArray(4*100); for(let i=0;i<100;i++){const c=i<70?[255,255,255]:[200,0,0]; px.set([...c,255],i*4);} const d=dominantColours(px,10,10,2); assert.equal(d[0].hex.toLowerCase(),'#c80000'); });
test('COLOUR_REF is well formed', () => { assert.ok(COLOUR_REF.length>=50); for(const c of COLOUR_REF) assert.match(c.hex,/^#[0-9a-f]{6}$/i); });

// ---------------------------------------------------------------- additional tests

const noNaN = (x) => assert.ok(!/NaN|undefined|Infinity/.test(typeof x === 'string' ? x : JSON.stringify(x)), `unexpected NaN/undefined in ${typeof x === 'string' ? x : JSON.stringify(x)}`);

// Review Focus 1: size range edited after measurements exist
test('resizeRows: reorder, add and remove keep each value under its own size name', () => {
  const rows = [{ id: 'r1', letter: 'A', name: 'CHEST WIDTH', tol: '1', noGrade: false,
    values: { S: '50', M: '52', L: '54' }, manual: { S: true, M: true }, steps: { S: 2, L: 2.5 } }];
  const frozen = JSON.stringify(rows);
  const out = resizeRows(rows, ['S', 'M', 'L'], ['XL', 'L', 'XS', 'S']); // reordered, M removed, XS/XL added
  assert.deepEqual(out[0].values, { L: '54', S: '50' });
  assert.deepEqual(out[0].manual, { S: true });
  assert.equal(out[0].steps.S, 2);
  assert.equal(out[0].steps.L, 2.5);
  assert.equal(out[0].steps.M, undefined);
  assert.equal(out[0].name, 'CHEST WIDTH');
  assert.equal(out[0].id, 'r1');
  assert.equal(JSON.stringify(rows), frozen, 'input rows must not be mutated');
});
test('resizeRows tolerates rows with missing maps', () => {
  const out = resizeRows([{ name: 'X' }], ['S'], ['S', 'M']);
  assert.deepEqual(out[0].values, {}); assert.deepEqual(out[0].manual, {}); assert.deepEqual(out[0].steps, {});
});
test('resize then grade: surviving manual cells stay put, new sizes are filled', () => {
  const sizes = ['S', 'M', 'L'];
  let row = gradeRow({ values: { M: '52', L: '57' }, manual: { M: true, L: true }, steps: { M: 2, L: 2 } }, sizes, 'M');
  const next = ['S', 'M', 'L', 'XL'];
  [row] = resizeRows([row], sizes, next);
  row = gradeRow(row, next, 'M');
  assert.equal(row.values.S, '50'); assert.equal(row.values.M, '52'); assert.equal(row.values.L, '57');
  // the added size has no step yet: its cell stays empty and is reported, nothing is guessed
  assert.equal('XL' in row.values, false);
  assert.deepEqual(gradeIssues(row, next, 'M'), [{ size: 'XL', reason: 'no step' }]);
  row = gradeRow({ ...row, steps: { ...row.steps, XL: 3 } }, next, 'M');
  assert.equal(row.values.XL, '60');
  noNaN(row);
});

// Review Focus 5: non-numeric or empty cells
test('parseNum edge cases', () => {
  for (const v of [null, undefined, '', '   ', 'n/a', '-', '.', '1,2,3', '12cm', NaN, Infinity, {}, [], true]) assert.equal(parseNum(v), null, `parseNum(${String(v)})`);
  assert.equal(parseNum(' 12.50 '), 12.5); assert.equal(parseNum('-1,5'), -1.5); assert.equal(parseNum('.5'), 0.5); assert.equal(parseNum(0), 0); assert.equal(parseNum('0'), 0);
});
test('gradeRow never yields NaN for text, comma or blank cells', () => {
  const sizes = ['XS', 'S', 'M', 'L', 'XL'];
  // comma base grades correctly
  const a = gradeRow({ values: { M: '12,5' }, manual: { M: true }, steps: { M: '0,5', L: 0.5 } }, sizes, 'M');
  assert.equal(a.values.S, '12'); assert.equal(a.values.L, '13'); assert.equal(a.values.M, '12,5'); noNaN(a);
  // text base: nothing computed
  const b = gradeRow({ values: { M: 'n/a', L: '9' }, manual: { M: true }, steps: {} }, sizes, 'M');
  assert.equal(b.values.M, 'n/a'); noNaN(b);
  // a hand-typed text cell in the chain is kept and does not poison its neighbours
  const c = gradeRow({ values: { M: '50', L: 'n/a' }, manual: { M: true, L: true }, steps: { L: 2, XL: 2 } }, sizes, 'M');
  assert.equal(c.values.L, 'n/a'); assert.equal(c.values.XL, '54'); noNaN(c);
  // bad step values leave the cell empty instead of producing NaN or a guessed number
  const d = gradeRow({ values: { M: '50' }, manual: {}, steps: { L: 'abc', M: '' } }, sizes, 'M');
  assert.equal('L' in d.values, false); assert.equal('S' in d.values, false); noNaN(d);
  // base size not in the size list: unchanged, no throw
  const e = gradeRow({ values: { M: '50' }, manual: {}, steps: {} }, ['S', 'L'], 'M');
  assert.deepEqual(e.values, { M: '50' });
  // missing maps
  noNaN(gradeRow({}, sizes, 'M'));
});
test('gradeRow does not mutate its input and avoids float noise', () => {
  const row = { values: { M: '50.1' }, manual: { M: true }, steps: { L: 0.2, XL: 0.1 } };
  const frozen = JSON.stringify(row);
  const g = gradeRow(row, ['M', 'L', 'XL'], 'M');
  assert.equal(JSON.stringify(row), frozen);
  assert.equal(g.values.L, '50.3'); assert.equal(g.values.XL, '50.4');
});
test('gradeRow noGrade keeps hand-entered cells', () => {
  const g = gradeRow({ values: { M: '15', L: '16' }, manual: { M: true, L: true }, steps: {}, noGrade: true }, ['S', 'M', 'L'], 'M');
  assert.deepEqual(g.values, { S: '15', M: '15', L: '16' });
});
test('units never produce NaN', () => {
  for (const v of [null, undefined, '', 'n/a', NaN]) { assert.equal(toInches(v), null); assert.equal(toCm(v), null); assert.equal(fmt(v, 'cm'), ''); assert.equal(fmt(v, 'in'), ''); }
  assert.equal(fmt(54, 'cm'), '54.0'); assert.equal(fmt('12,5', 'cm'), '12.5');
  assert.equal(fmt(toCm(toInches(54)), 'cm'), '54.0'); assert.equal(fmt(toInches('12,7'), 'in'), '5.00');
});
test('csv: text, comma-decimal and blank cells, in cm and inches', () => {
  const p = newPack();
  Object.assign(p.rows[0].values, { XS: '', S: 'n/a', M: '12,5', L: '54' });
  p.rows[1].name = 'SLEEVE "RAGLAN"\nfrom neck'; p.rows[1].tol = '0,5';
  const cm = measurementsCsv(p); noNaN(cm);
  const l1 = cm.split('\r\n')[1].split(',');
  assert.deepEqual(l1.slice(3), ['', 'n/a', '12.5', '54.0', '', '', '']);
  assert.ok(cm.includes('"SLEEVE ""RAGLAN""\nfrom neck"'));
  for (const line of [cm.split('\r\n')[0], cm.split('\r\n')[1]]) assert.equal(line.split(',').length, 10);
  p.unit = 'in';
  const inch = measurementsCsv(p); noNaN(inch);
  assert.equal(inch.split('\r\n')[0], '\uFEFFPOM,Measurement (in),Tol +/-,XS,S,M,L,XL,2XL,3XL');
  assert.deepEqual(inch.split('\r\n')[1].split(',').slice(3), ['', 'n/a', '4.921', '21.26', '', '', '']);
});
test('csv follows an edited size range and survives an empty pack', () => {
  const p = newPack(); p.header.sizeRange = 'L, S'; p.rows[0].values = { S: '50', M: '52', L: '54' };
  const lines = measurementsCsv(p).split('\r\n');
  assert.equal(lines[0], '\uFEFFPOM,Measurement (cm),Tol +/-,L,S'); assert.ok(lines[1].endsWith(',54.0,50.0'));
  p.rows = []; assert.equal(measurementsCsv(p), '\uFEFFPOM,Measurement (cm),Tol +/-,L,S');
});

// Review Focus 4: issued PO after the pack changes
test('issued PO: totals and view ignore later pack changes; drafts follow the pack', () => {
  const p = newPack(); p.header.styleNumber = 'CZ-1'; p.header.styleName = 'Orbit Jacket';
  p.colourways = [{ id: 'c1', name: 'Black', colours: [{ category: 'main body', code: 'CZ-BLACK-01', hex: '#000000' }] }, { id: 'c2', name: 'Silver', colours: [] }];
  const draft = newPO(p, 'PO-001'); draft.qty = { c1: { S: 10, '3XL': 4 }, c2: { M: 5 } }; draft.price = { c1: 10, c2: 20 };
  const draftFrozen = JSON.stringify(draft);
  const issued = issuePO(draft, p);
  assert.equal(JSON.stringify(draft), draftFrozen, 'issuePO must not mutate the draft');
  assert.equal(draft.status, 'draft');
  assert.ok(issued.issuedAt); assert.equal(issued.packRevision, 1);
  const before = JSON.stringify([poView(issued, p), poTotals(issued, p)]);

  // the pack moves on
  const p2 = bumpRevision(p);
  p2.header.styleNumber = 'CZ-2'; p2.header.styleName = 'Changed'; p2.header.sizeRange = 'S, M';
  p2.colourways[0].name = 'Renamed'; p2.colourways[0].colours[0].code = 'X'; p2.colourways.pop();
  assert.equal(JSON.stringify([poView(issued, p2), poTotals(issued, p2)]), before);
  assert.equal(poTotals(issued, p2).units, 19); assert.equal(poTotals(issued, p2).amount, 240);
  assert.equal(poView(issued, p2).styleNumber, 'CZ-1');
  assert.equal(issued.packRevision, 1); assert.equal(p2.revision, 2);

  // the same quantities on a draft follow the live pack: removed size and colourway are not counted
  const live = poTotals(draft, p2);
  assert.equal(live.units, 10); assert.equal(live.amount, 100);
  assert.deepEqual(Object.keys(live.bySize), ['S', 'M']); assert.deepEqual(Object.keys(live.byColourway), ['c1']);
  assert.equal(poView(draft, p2).colourways[0].name, 'Renamed');

  // issuing twice does not re-freeze against the changed pack
  const again = issuePO(issued, p2);
  assert.equal(again.packRevision, 1); assert.equal(again.issuedAt, issued.issuedAt); assert.equal(poView(again, p2).styleNumber, 'CZ-1');
});
test('poTotals tolerates blank, text and negative entries', () => {
  const p = newPack(); p.colourways = [{ id: 'c1', name: 'Black', colours: [] }, { id: 'c2', name: 'Silver', colours: [] }];
  const po = newPO(p, 'PO-9'); po.qty = { c1: { S: '', M: 'ten', L: '12', XL: -3 } }; po.price = { c1: '9,99' };
  const t = poTotals(po, p); noNaN(t);
  assert.equal(t.units, 12); assert.equal(t.amount, 119.88); assert.equal(t.byColourway.c2.units, 0); assert.equal(t.byColourway.c2.amount, 0); assert.equal(t.bySize.XS, 0);
  const empty = poTotals(newPO(newPack(), 'PO-0'), newPack()); assert.equal(empty.units, 0); assert.equal(empty.amount, 0);
});
test('poTotals rounds money to cents', () => {
  const p = newPack(); p.colourways = [{ id: 'c1', name: 'A', colours: [] }];
  const po = newPO(p, 'PO-1'); po.qty = { c1: { M: 3 } }; po.price = { c1: 0.1 };
  assert.equal(poTotals(po, p).amount, 0.3);
});
test('newPO draft shape', () => {
  const po = newPO(newPack(), 'PO-001');
  assert.equal(po.number, 'PO-001'); assert.equal(po.status, 'draft'); assert.match(po.date, /^\d{4}-\d{2}-\d{2}$/);
  for (const k of ['id', 'buyer', 'shipTo', 'manufacturer', 'currency', 'deliveryDate', 'shipMethod', 'incoterm', 'paymentTerms', 'notes', 'qty', 'price', 'issuedAt', 'packRevision', 'snapshot']) assert.ok(k in po, k);
  assert.deepEqual(JSON.parse(JSON.stringify(po)), po);
});

// pack
test('constants match the plan', () => {
  assert.deepEqual(GARMENT_TYPES, ['jacket', 'hoodie', 't-shirt', 'shirt', 'sweater', 'dress', 'skirt', 'pants', 'shorts']);
  assert.deepEqual(DEFAULT_SIZES, ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']);
});
test('newPack shape', () => {
  const p = newPack();
  assert.equal(p.revision, 1); assert.equal(p.unit, 'cm'); assert.equal(p.paper, 'A4'); assert.equal(p.garmentType, 'not set');
  assert.match(p.revisionDate, /^\d{4}-\d{2}-\d{2}$/); assert.equal(p.header.sizeRange, 'XS, S, M, L, XL, 2XL, 3XL');
  assert.deepEqual(p.photos, { front: null, back: null }); assert.deepEqual(p.flats, { front: null, back: null });
  assert.deepEqual(p.lines, { front: [], back: [] }); assert.deepEqual(p.markers, { front: [], back: [] });
  for (const k of ['details', 'colourways', 'labelImages', 'artworks', 'pos']) assert.deepEqual(p[k], []);
  for (const k of ['materialsText', 'constructionText', 'labelsText']) assert.equal(p[k], '');
  for (const k of ['logo', 'company', 'designer', 'styleNumber', 'styleName', 'mainFabric', 'description', 'sizeRange', 'date']) assert.ok(k in p.header, k);
  assert.notEqual(newPack().id, p.id);
});
test('starterRows: every garment type starts with the same five, lettered in order', () => {
  for (const type of [...GARMENT_TYPES, 'not set', 'something else', undefined]) {
    const rows = starterRows(type, DEFAULT_SIZES);
    assert.deepEqual(rows.slice(0, 5).map((r) => r.name), ['SHOULDER', 'SLEEVE', 'BODY LENGTH', 'CHEST WIDTH', 'HEM WIDTH'], String(type));
    assert.deepEqual(rows.map((r) => r.letter), rows.map((_, i) => String.fromCharCode(65 + i)));
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
    for (const r of rows) { assert.deepEqual(r.values, {}); assert.deepEqual(r.manual, {}); assert.equal(typeof r.noGrade, 'boolean'); assert.equal(typeof r.steps, 'object'); }
  }
  assert.ok(starterRows('hoodie', DEFAULT_SIZES).some((r) => r.name === 'HOOD LENGTH'));
});
test('starter rows grade out of the box once a base value is typed', () => {
  const p = newPack(); const sizes = parseSizes(p.header.sizeRange);
  const row = { ...p.rows[3], values: { M: '54' }, manual: { M: true } };
  const g = gradeRow(row, sizes, p.baseSize);
  const nums = sizes.map((s) => parseNum(g.values[s]));
  assert.ok(nums.every((n) => n !== null)); for (let i = 1; i < nums.length; i++) assert.ok(nums[i] > nums[i - 1]);
});
test('bumpRevision', () => {
  const p = newPack(); const b = bumpRevision(p);
  assert.equal(b.revision, 2); assert.equal(p.revision, 1); assert.match(b.revisionDate, /^\d{4}-\d{2}-\d{2}$/); assert.equal(b.id, p.id);
});
test('serializePack envelope; parsePack rejects wrong shapes and fills gaps', () => {
  const p = newPack(); const env = JSON.parse(serializePack(p));
  assert.equal(env.format, 'chozen-techpack'); assert.equal(env.version, 1);
  for (const bad of ['', 'null', '[]', '42', '"x"', '{"format":"chozen-techpack","version":1}', '{"format":"chozen-techpack","version":1,"pack":[]}',
    '{"format":"other","version":1,"pack":{}}', '{"format":"chozen-techpack","version":0,"pack":{}}', '{"format":"chozen-techpack","version":"1","pack":{}}', undefined, null, {}]) {
    assert.throws(() => parsePack(bad), /Not a ChoZen tech pack file/, String(bad));
  }
  // a hand-trimmed file still opens with safe defaults
  const partial = parsePack(JSON.stringify({ format: 'chozen-techpack', version: 1, pack: { id: 'x', header: { styleNumber: 'CZ-9' } } }));
  assert.equal(partial.id, 'x'); assert.equal(partial.header.styleNumber, 'CZ-9'); assert.equal(partial.header.description, '');
  assert.deepEqual(partial.rows, []); assert.deepEqual(partial.pos, []); assert.deepEqual(partial.lines, { front: [], back: [] }); assert.equal(partial.unit, 'cm');
  // a full pack with content round-trips exactly
  const full = newPack(); full.colourways = [{ id: 'c1', name: 'Black / Chrome', colours: [{ category: 'zip', code: 'CZ-SILVER-01', hex: '#c3cad4' }] }];
  full.rows[0].values = { M: '12,5', L: 'n/a' }; const fd = newPO(full, 'PO-1'); fd.qty = { c1: { M: '1,000' } }; fd.price = { c1: '9,99' }; full.pos = [issuePO(fd, full), newPO(full, 'PO-2')];
  assert.deepEqual(parsePack(serializePack(full)), full);
});

// colour
test('hexToLab and deltaE', () => {
  const w = hexToLab('#ffffff'); assert.ok(Math.abs(w[0] - 100) < 0.01 && Math.abs(w[1]) < 0.01 && Math.abs(w[2]) < 0.01);
  const k = hexToLab('#000'); assert.deepEqual(k.map((n) => Math.round(n)), [0, 0, 0]);
  const r = hexToLab('FF0000'); assert.deepEqual(r.map((n) => Math.round(n)), [53, 80, 67]);
  assert.equal(deltaE(w, w), 0); assert.ok(Math.abs(deltaE(w, k) - 100) < 0.01);
  assert.equal(hexToLab('nope'), null); assert.equal(hexToLab(null), null);
});
test('nearestRef result shape and bad input', () => {
  const n = nearestRef('#0a1f44', COLOUR_REF);
  assert.deepEqual(Object.keys(n).sort(), ['code', 'distance', 'hex', 'name']); assert.ok(n.distance >= 0); assert.match(n.name, /navy/i);
  assert.equal(nearestRef('#000000', COLOUR_REF).distance < 5, true);
  assert.equal(nearestRef('zzz', COLOUR_REF), null); assert.equal(nearestRef('#000000', []), null);
});
test('dominantColours: order, shares, alpha and degenerate input', () => {
  const px = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) {
    if (i < 50) px.set([10, 20, 200, 255], i * 4);        // blue 50
    else if (i < 70) px.set([0, 160, 0, 255], i * 4);     // green 20
    else if (i < 90) px.set([200, 0, 0, 10], i * 4);      // transparent red, ignored
    else px.set([250, 250, 250, 255], i * 4);             // near-white, ignored
  }
  const d = dominantColours(px, 10, 10);
  assert.deepEqual(d.map((c) => c.hex.toLowerCase()), ['#0a14c8', '#00a000']);
  assert.ok(Math.abs(d[0].share - 50 / 70) < 1e-9); assert.ok(Math.abs(d[1].share - 20 / 70) < 1e-9);
  assert.equal(dominantColours(px, 10, 10, 1).length, 1);
  assert.deepEqual(dominantColours(new Uint8ClampedArray(0), 0, 0), []);
  assert.deepEqual(dominantColours(new Uint8ClampedArray(400).fill(255), 10, 10), [{ hex: '#ffffff', share: 1 }]);
  assert.deepEqual(dominantColours(new Uint8ClampedArray(400), 10, 10), []); // fully transparent
  // shaded versions of one colour collapse into one result rather than filling every slot
  const sh = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) sh.set(i < 40 ? [20, 20, 20, 255] : i < 80 ? [12, 12, 12, 255] : [200, 0, 0, 255], i * 4);
  const s = dominantColours(sh, 10, 10, 2);
  assert.equal(s.length, 2); assert.ok(Math.abs(s[0].share - 0.8) < 1e-9); assert.equal(s[1].hex.toLowerCase(), '#c80000');
});
test('COLOUR_REF: unique plain codes with names, no licensed colour codes', () => {
  assert.ok(COLOUR_REF.length <= 80);
  assert.equal(new Set(COLOUR_REF.map((c) => c.code)).size, COLOUR_REF.length);
  for (const c of COLOUR_REF) {
    assert.match(c.code, /^CZ-[A-Z]+-\d{2}$/, c.code); assert.ok(c.name && typeof c.name === 'string');
    assert.doesNotMatch(`${c.code} ${c.name}`, /pantone|\d{2}-\d{4}|approx|\b(TCX|TPX|TPG)\b/i);
  }
  // spread: light, mid and dark all present
  const L = COLOUR_REF.map((c) => hexToLab(c.hex)[0]);
  assert.ok(L.some((l) => l < 20) && L.some((l) => l > 85) && L.some((l) => l > 40 && l < 60));
});

// The library is shared with the browser: no Node-only APIs
test('public/lib uses no Node-only APIs', () => {
  const dir = fileURLToPath(new URL('../public/lib/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  assert.deepEqual(files.sort(), ['colour-ref.js', 'colour.js', 'csv.js', 'grading.js', 'markers.js', 'pack.js', 'po.js', 'units.js']);
  for (const f of files) {
    const src = readFileSync(dir + f, 'utf8');
    assert.doesNotMatch(src, /node:|\brequire\(|\bprocess\.|\bBuffer\b|\b__dirname\b|from ['"](fs|path|crypto|os|util)['"]/, f);
    for (const m of src.matchAll(/from ['"]([^'"]+)['"]/g)) assert.match(m[1], /^\.\/[a-z-]+\.js$/, `${f} imports ${m[1]}`);
  }
});

// ================================================================ review rulings

const cw = (...names) => names.map((name, i) => ({ id: `c${i + 1}`, name, colours: [] }));
const packWith = (...names) => { const p = newPack(); p.colourways = cw(...names); return p; };
const envelope = (pack, version = 1) => JSON.stringify({ format: 'chozen-techpack', version, pack });

// ---------------------------------------------------------------- 1. steps do not depend on the base size
test('grade steps: steps[size] is the difference from the size before it, whatever the base', () => {
  const sizes = ['S', 'M', 'L', 'XL', '2XL'];
  const steps = { M: 2, L: 2.5, XL: 3, '2XL': 3.5 };
  const atM = gradeRow({ values: { M: '54' }, manual: { M: true }, steps }, sizes, 'M');
  assert.deepEqual(atM.values, { S: '52', M: '54', L: '56.5', XL: '59.5', '2XL': '63' });
  // same row, same steps, base moved to XL (XL is now the hand-entered cell)
  const atXL = gradeRow({ ...atM, manual: { XL: true } }, sizes, 'XL');
  assert.deepEqual(atXL.values, atM.values);
  // and from every other base as well
  for (const base of sizes) assert.deepEqual(gradeRow({ ...atM, manual: { [base]: true } }, sizes, base).values, atM.values, base);
  // the first size never needs a step; a step stored for it is not used
  assert.deepEqual(gradeIssues({ values: { M: '54' }, manual: { M: true }, steps }, sizes, 'M'), []);
  assert.deepEqual(gradeRow({ values: { M: '54' }, manual: { M: true }, steps: { ...steps, S: 99 } }, sizes, 'M').values, atM.values);
});
test('grade steps: grading down subtracts the step of the size being left', () => {
  const g = gradeRow({ values: { L: '60' }, manual: { L: true }, steps: { S: 1, M: 2, L: 4 } }, ['XS', 'S', 'M', 'L'], 'L');
  assert.deepEqual(g.values, { XS: '53', S: '54', M: '56', L: '60' });
});

// ---------------------------------------------------------------- 2. no silent fallbacks
test('gradeRow: a missing, blank or unparseable step leaves the cell empty and stops the chain', () => {
  const sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL'];
  for (const bad of [undefined, null, '', '  ', '1/2', '2cm', 'abc', NaN, {}, []]) {
    // above the base: L has no usable step, so L and everything after it stay empty
    const up = gradeRow({ values: { M: '50', L: '99', XL: '99', '2XL': '99' }, manual: { M: true }, steps: { S: 1, M: 1, L: bad, XL: 2, '2XL': 2 } }, sizes, 'M');
    assert.deepEqual(up.values, { XS: '48', S: '49', M: '50' }, `up ${String(bad)}`);
    // below the base: the M step is the one used to reach S
    const down = gradeRow({ values: { M: '50', S: '99', XS: '99' }, manual: { M: true }, steps: { S: 1, M: bad, L: 2, XL: 2, '2XL': 2 } }, sizes, 'M');
    assert.deepEqual(down.values, { M: '50', L: '52', XL: '54', '2XL': '56' }, `down ${String(bad)}`);
  }
  // a step is never inherited from the neighbouring interval, and there is no default step
  const g = gradeRow({ values: { M: '50' }, manual: { M: true }, steps: { L: 2 } }, ['M', 'L', 'XL'], 'M');
  assert.deepEqual(g.values, { M: '50', L: '52' });
  assert.deepEqual(gradeRow({ values: { M: '50' }, manual: { M: true }, steps: {} }, ['S', 'M', 'L'], 'M').values, { M: '50' });
  assert.deepEqual(gradeRow({ values: { M: '50' }, manual: { M: true } }, ['S', 'M', 'L'], 'M').values, { M: '50' });
});
test('gradeRow: hand-entered cells survive a broken chain and a hand-entered number restarts it', () => {
  const sizes = ['M', 'L', 'XL', '2XL', '3XL'];
  const g = gradeRow({ values: { M: '50', XL: '61', L: '7', '3XL': 'x' }, manual: { M: true, XL: true }, steps: { '2XL': 3 } }, sizes, 'M');
  assert.deepEqual(g.values, { M: '50', XL: '61', '2XL': '64' });
  assert.deepEqual(gradeIssues({ values: { M: '50', XL: '61' }, manual: { M: true, XL: true }, steps: { '2XL': 3 } }, sizes, 'M'),
    [{ size: 'L', reason: 'no step' }, { size: '3XL', reason: 'no step' }]);
});
test('gradeIssues lists what stops a row from grading', () => {
  const sizes = ['XS', 'S', 'M', 'L', 'XL'];
  const full = { S: 1, M: 1, L: 1, XL: 1 };
  assert.deepEqual(gradeIssues({ values: { M: '50' }, manual: { M: true }, steps: full }, sizes, 'M'), []);
  // no base value: blank, text, missing
  for (const v of [undefined, '', '  ', 'n/a']) {
    assert.deepEqual(gradeIssues({ values: { M: v }, manual: {}, steps: full }, sizes, 'M'), [{ size: 'M', reason: 'no base value' }], String(v));
  }
  assert.deepEqual(gradeIssues({}, sizes, 'M'), [{ size: 'M', reason: 'no base value' }]);
  assert.deepEqual(gradeIssues(null, sizes, 'M'), [{ size: 'M', reason: 'no base value' }]);
  // base size not in the size list
  assert.deepEqual(gradeIssues({ values: { M: '50' }, steps: full }, ['S', 'L'], 'M'), [{ size: 'M', reason: 'no base value' }]);
  // missing steps are reported under the size whose step is missing, in size order
  assert.deepEqual(gradeIssues({ values: { M: '50' }, manual: { M: true }, steps: { S: '', M: '1/2', L: '2cm', XL: 1 } }, sizes, 'M'),
    [{ size: 'S', reason: 'no step' }, { size: 'M', reason: 'no step' }, { size: 'L', reason: 'no step' }]);
  // a step is not needed to reach a cell that was typed in by hand
  assert.deepEqual(gradeIssues({ values: { M: '50', L: '53', S: '48' }, manual: { M: true, L: true, S: true }, steps: { S: 1, XL: 1 } }, sizes, 'M'), []);
  // a no-grade row needs no steps, only a base value
  assert.deepEqual(gradeIssues({ values: { M: '15' }, manual: { M: true }, steps: {}, noGrade: true }, sizes, 'M'), []);
  assert.deepEqual(gradeIssues({ values: {}, manual: {}, steps: {}, noGrade: true }, sizes, 'M'), [{ size: 'M', reason: 'no base value' }]);
  // does not change the row
  const row = { values: { M: '50' }, manual: { M: true }, steps: {} }; const frozen = JSON.stringify(row);
  gradeIssues(row, sizes, 'M'); assert.equal(JSON.stringify(row), frozen);
});
test('gradeRow: a graded result below 0 leaves the cell empty', () => {
  const sizes = ['XS', 'S', 'M', 'L'];
  const row = { values: { M: '1', XS: '9', S: '9' }, manual: { M: true }, steps: { S: 0.5, M: 1.5, L: 1 } };
  const g = gradeRow(row, sizes, 'M');
  assert.deepEqual(g.values, { M: '1', L: '2' }); noNaN(g);
  assert.deepEqual(gradeIssues(row, sizes, 'M'), [{ size: 'XS', reason: 'below zero' }, { size: 'S', reason: 'below zero' }]);
  // exactly 0 is a measurement
  assert.equal(gradeRow({ values: { M: '1' }, manual: { M: true }, steps: { M: 1 } }, ['S', 'M'], 'M').values.S, '0');
});
test('gradeRow: emptying the base clears every non-manual cell', () => {
  const sizes = ['S', 'M', 'L', 'XL'];
  for (const base of ['', '   ', 'n/a', undefined]) {
    const g = gradeRow({ values: { S: '48', M: base, L: '52', XL: '55' }, manual: { M: true, XL: true }, steps: { M: 2, L: 2, XL: 2 } }, sizes, 'M');
    assert.equal('S' in g.values, false, String(base)); assert.equal('L' in g.values, false, String(base));
    assert.equal(g.values.XL, '55'); assert.equal(g.values.M, base);
  }
  // also for a no-grade row
  const n = gradeRow({ values: { S: '15', M: '', L: '15' }, manual: {}, steps: {}, noGrade: true }, ['S', 'M', 'L'], 'M');
  assert.deepEqual(n.values, { M: '' });
});
test('gradeRow noGrade copies the base value, never a neighbouring hand-entered cell', () => {
  const g = gradeRow({ values: { M: '15', L: '16', S: '3' }, manual: { M: true, L: true }, steps: { S: 5, M: 5, L: 5, XL: 5, '2XL': 5 }, noGrade: true }, ['XS', 'S', 'M', 'L', 'XL', '2XL'], 'M');
  assert.deepEqual(g.values, { XS: '15', S: '15', M: '15', L: '16', XL: '15', '2XL': '15' });
  const h = gradeRow({ values: { M: '15', S: '14' }, manual: { M: true, S: true }, steps: {}, noGrade: true }, ['XS', 'S', 'M'], 'M');
  assert.equal(h.values.XS, '15');
});
test('starter rows carry an explicit numeric step for every size after the first', () => {
  for (const type of [...GARMENT_TYPES, 'not set']) {
    const rows = starterRows(type, DEFAULT_SIZES);
    for (const r of rows) {
      assert.deepEqual(Object.keys(r.steps), DEFAULT_SIZES.slice(1), `${type} ${r.name}`);
      for (const s of DEFAULT_SIZES.slice(1)) assert.ok(typeof r.steps[s] === 'number' && Number.isFinite(r.steps[s]), `${type} ${r.name} ${s}`);
      assert.deepEqual(gradeIssues({ ...r, values: { M: '20' }, manual: { M: true } }, DEFAULT_SIZES, 'M'), []);
    }
    assert.ok(rows.some((r) => r.noGrade) || !['jacket', 'hoodie', 'sweater'].includes(type));
  }
  const rib = starterRows('hoodie', DEFAULT_SIZES).find((r) => r.name === 'RIB HEIGHT');
  assert.equal(rib.noGrade, true); assert.equal(Object.keys(rib.steps).length, 6);
  assert.deepEqual(newRow('X', 'A', ['S', 'M', 'L'], 2).steps, { M: 2, L: 2 });
  assert.deepEqual(newRow('X', 'A', ['S', 'M', 'L']).steps, { M: 1, L: 1 });
});

// ---------------------------------------------------------------- 3. purchase order numbers
test('parseQty: whole non-negative units or null', () => {
  for (const [v, n] of [['1,000', 1000], ['1 000', 1000], [1000, 1000], ['1000', 1000], [' 12 ', 12], ['0', 0], [0, 0], ['12,345,678', 12345678], ['007', 7]]) assert.equal(parseQty(v), n, JSON.stringify(v));
  for (const v of [10.9, '10.9', '10.0', '12,5', '1,00', '1,0000', ',000', '1,,000', -3, '-3', 'ten', '', '  ', null, undefined, NaN, Infinity, {}, [], true, '12 units', '1e3', '0x10', '+5']) assert.equal(parseQty(v), null, JSON.stringify(v));
});
test('parseMoney: a non-negative amount or null', () => {
  for (const [v, n] of [[12.5, 12.5], ['12.50', 12.5], ['$12.50', 12.5], ['1,250.00', 1250], ['1,250', 1250], ['9,99', 9.99], ['9,5', 9.5], ['0', 0], [0, 0], [' 14 ', 14], ['$ 1,250', 1250], ['1,234,567.89', 1234567.89], ['.5', 0.5], ['12.', 12]]) assert.equal(parseMoney(v), n, JSON.stringify(v));
  for (const v of [-1, '-1', '-9,99', '$-5', 'abc', '', '  ', null, undefined, NaN, Infinity, {}, [], true, '12.50 each', '1,2500', '1,25,000', '1.250,00', '9,999.5.1', '$', '1e3', '12,5,0']) assert.equal(parseMoney(v), null, JSON.stringify(v));
});
test('poTotals lists every non-empty input it could not read and counts it as 0', () => {
  const p = packWith('Black', 'Silver', 'Red');
  const po = newPO(p, 'PO-1');
  po.qty = { c1: { XS: '', S: 'ten', M: '1,000', L: 10.9, XL: -3, '2XL': '12,5', '3XL': null }, c2: { M: '1 000', L: '  ' }, c3: { S: 2 } };
  po.price = { c1: '$1,250.00', c2: 'cheap', c3: -4 };
  const t = poTotals(po, p); noNaN(t);
  assert.deepEqual(t.invalid, [
    { colourwayId: 'c1', size: 'S' }, { colourwayId: 'c1', size: 'L' }, { colourwayId: 'c1', size: 'XL' }, { colourwayId: 'c1', size: '2XL' },
    { colourwayId: 'c2', field: 'price' }, { colourwayId: 'c3', field: 'price' },
  ]);
  assert.equal(t.units, 2002); assert.equal(t.bySize.M, 2000); assert.equal(t.bySize.L, 0); assert.equal(t.bySize.XL, 0);
  assert.deepEqual(t.byColourway, { c1: { units: 1000, amount: 1250000 }, c2: { units: 1000, amount: 0 }, c3: { units: 2, amount: 0 } });
  assert.equal(t.amount, 1250000);
  // nothing wrong: an empty list, and blank prices are not reported
  const ok = newPO(p, 'PO-2'); ok.qty = { c1: { M: 1 } }; ok.price = { c1: '', c2: null };
  assert.deepEqual(poTotals(ok, p).invalid, []);
  assert.deepEqual(poTotals(null, null).invalid, []);
});
test('poTotals never truncates a fractional quantity into units', () => {
  const p = packWith('Black');
  const po = newPO(p, 'PO-1'); po.qty = { c1: { S: 10.9, M: '10.9', L: 5 } }; po.price = { c1: 1 };
  const t = poTotals(po, p);
  assert.equal(t.units, 5); assert.equal(t.bySize.S, 0); assert.equal(t.bySize.M, 0); assert.equal(t.amount, 5);
  assert.deepEqual(t.invalid, [{ colourwayId: 'c1', size: 'S' }, { colourwayId: 'c1', size: 'M' }]);
});
test('poTotals never lets a negative price reduce the amount', () => {
  const p = packWith('Black', 'Silver');
  const po = newPO(p, 'PO-1'); po.qty = { c1: { M: 10 }, c2: { M: 10 } }; po.price = { c1: -5, c2: 2 };
  const t = poTotals(po, p);
  assert.equal(t.byColourway.c1.amount, 0); assert.equal(t.amount, 20);
  assert.deepEqual(t.invalid, [{ colourwayId: 'c1', field: 'price' }]);
  po.price.c1 = '-5'; assert.equal(poTotals(po, p).amount, 20);
});
test('poTotals rounds each line to cents before adding the lines up', () => {
  const p = packWith('A', 'B', 'C');
  const po = newPO(p, 'PO-1'); po.qty = { c1: { M: 1 }, c2: { M: 1 }, c3: { M: 3 } }; po.price = { c1: 0.005, c2: 0.005, c3: 0.1 };
  const t = poTotals(po, p);
  assert.equal(t.byColourway.c1.amount, 0.01); assert.equal(t.byColourway.c2.amount, 0.01);
  assert.equal(t.byColourway.c3.amount, 0.3); // not 0.30000000000000004
  assert.equal(t.amount, 0.32); // the printed lines add up to the printed total
});

// ---------------------------------------------------------------- 4. issued purchase orders are frozen
test('issuePO records the pack revision and its date', () => {
  const p = packWith('Black'); p.revision = 4; p.revisionDate = '2026-03-09';
  const d = newPO(p, 'PO-1'); d.qty = { c1: { M: 1 } }; d.price = { c1: 1 }; // F3: quantities need a unit price
  const po = issuePO(d, p);
  assert.equal(po.packRevision, 4); assert.equal(po.packRevisionDate, '2026-03-09');
  assert.match(po.issuedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(newPO(p, 'x').packRevisionDate, null);
});
test('issuePO freezes quantities and prices; an issued PO reads only its snapshot', () => {
  const p = packWith('Black', 'Silver'); p.header.styleNumber = 'CZ-1';
  const d = newPO(p, 'PO-1'); d.qty = { c1: { S: '1,000', M: 20 }, c2: { M: '5' }, gone: { M: 99 } }; d.price = { c1: '9,99', c2: '$14' };
  const po = issuePO(d, p);
  const before = JSON.stringify([poView(po, p), poTotals(po, p)]);
  assert.equal(poTotals(po, p).units, 1025); assert.equal(poTotals(po, p).amount, 10259.8);
  assert.deepEqual(poTotals(po, p).invalid, []);
  assert.equal(po.snapshot.qty.c1.S, 1000); assert.equal(po.snapshot.price.c1, 9.99); assert.equal(po.snapshot.price.c2, 14);
  assert.equal('gone' in po.snapshot.qty, false);
  // editing the live quantity and price fields of an issued PO changes nothing
  po.qty = { c1: { S: 1 } }; po.price = { c1: 1000, c2: 'x' }; po.number = 'changed';
  assert.equal(JSON.stringify([poView(po, p), poTotals(po, p)]), before);
  delete po.qty; delete po.price;
  assert.equal(JSON.stringify([poView(po, p), poTotals(po, p)]), before);
  assert.equal(JSON.stringify([poView(po, null), poTotals(po, undefined)]), before);
  // the view carries the frozen numbers for printing
  assert.equal(poView(po, p).qty.c1.M, 20); assert.equal(poView(po, p).price.c2, 14);
  // a draft's view carries the live ones
  assert.deepEqual(poView(d, p).qty, d.qty); assert.deepEqual(poView(d, p).price, d.price);
});
test('poView returns a deep copy', () => {
  const p = packWith('Black'); p.colourways[0].colours = [{ category: 'main body', code: 'X', hex: '#000000' }];
  const d = newPO(p, 'PO-1'); d.qty = { c1: { M: 1 } }; d.price = { c1: 2 };
  const po = issuePO(d, p);
  const frozen = JSON.stringify(po);
  const v = poView(po, p);
  v.styleNumber = 'hacked'; v.sizes.push('99'); v.colourways[0].name = 'hacked'; v.colourways[0].colours[0].code = 'hacked'; v.colourways.push({ id: 'z' }); v.qty.c1.M = 500; v.price.c1 = 0;
  assert.equal(JSON.stringify(po), frozen);
  assert.notEqual(poView(po, p), po.snapshot); assert.notEqual(poView(po, p), poView(po, p));
  // the same for a draft: the view is not the live pack
  const packFrozen = JSON.stringify(p); const draftFrozen = JSON.stringify(d);
  const dv = poView(d, p);
  dv.colourways[0].name = 'hacked'; dv.colourways[0].colours.push({}); dv.sizes.length = 0; dv.qty.c1.M = 7;
  assert.equal(JSON.stringify(p), packFrozen); assert.equal(JSON.stringify(d), draftFrozen);
});
test('issuePO refuses with a plain message until the order can be issued', () => {
  const p = packWith('Black');
  const good = () => { const d = newPO(p, 'PO-1'); d.qty = { c1: { M: 10 } }; d.price = { c1: 5 }; return d; };
  const plain = (fn, message) => assert.throws(fn, (e) => e instanceof Error && e.constructor === Error && e.message === message);
  for (const number of ['', '   ', null, undefined]) plain(() => issuePO({ ...good(), number }, p), 'Give the purchase order a number first.');
  plain(() => issuePO(null, p), 'Give the purchase order a number first.');
  plain(() => issuePO(good(), newPack()), 'Add a colourway first.');
  plain(() => issuePO(good(), null), 'Add a colourway first.');
  plain(() => issuePO({ ...good(), qty: {} }, p), 'Enter at least one quantity first.');
  plain(() => issuePO({ ...good(), qty: { c1: { M: 0, L: '' } } }, p), 'Enter at least one quantity first.');
  plain(() => issuePO({ ...good(), qty: { other: { M: 10 } } }, p), 'Enter at least one quantity first.');
  plain(() => issuePO({ ...good(), qty: { c1: { M: 10, L: 'ten' } } }, p), 'Fix the highlighted quantities or prices first.');
  plain(() => issuePO({ ...good(), qty: { c1: { M: 10.5 } } }, p), 'Fix the highlighted quantities or prices first.');
  plain(() => issuePO({ ...good(), qty: { c1: { M: 'ten' } } }, p), 'Fix the highlighted quantities or prices first.'); // something was typed: say fix it, not "enter one"
  plain(() => issuePO({ ...good(), price: { c1: 'abc' } }, p), 'Fix the highlighted quantities or prices first.');
  plain(() => issuePO({ ...good(), price: { c1: -1 } }, p), 'Fix the highlighted quantities or prices first.');
  // F3: a colourway that has quantities must have a unit price that can be read (a typed 0 counts)
  const NO_PRICE = 'Enter a unit price for every colourway that has quantities first.';
  plain(() => issuePO({ ...good(), price: {} }, p), NO_PRICE);
  plain(() => issuePO({ ...good(), price: { c1: '  ' } }, p), NO_PRICE);
  plain(() => issuePO({ ...good(), price: { c1: null } }, p), NO_PRICE);
  const two = packWith('Black', 'Silver');
  plain(() => issuePO({ ...good(), qty: { c1: { M: 10 }, c2: { L: 1 } }, price: { c1: 5 } }, two), NO_PRICE);
  assert.equal(issuePO({ ...good(), price: { c1: 5 } }, two).status, 'issued'); // Silver has no quantities, so it needs no price
  const free = issuePO({ ...good(), price: { c1: '0' } }, p);
  assert.equal(free.status, 'issued'); assert.equal(poTotals(free, p).amount, 0); assert.equal(poTotals(free, p).units, 10);
  assert.equal(issuePO(good(), p).status, 'issued');
  assert.equal(issuePO({ ...good(), number: 7 }, p).status, 'issued');
});
test('a PO marked issued without a snapshot is treated as a draft', () => {
  const p = packWith('Black'); p.header.styleNumber = 'CZ-1';
  for (const snapshot of [null, undefined, 'x', 5, []]) {
    const po = { ...newPO(p, 'PO-1'), status: 'issued', snapshot, qty: { c1: { M: 4 } }, price: { c1: 2 } };
    assert.equal(poView(po, p).styleNumber, 'CZ-1'); assert.equal(poView(po, p).colourways[0].name, 'Black');
    assert.equal(poTotals(po, p).units, 4); assert.equal(poTotals(po, p).amount, 8);
    p.colourways[0].name = 'Renamed'; assert.equal(poView(po, p).colourways[0].name, 'Renamed'); p.colourways[0].name = 'Black';
    // and it can still be issued properly, with the same checks as a draft
    const issued = issuePO(po, p);
    assert.equal(issued.status, 'issued'); assert.equal(issued.snapshot.qty.c1.M, 4); assert.equal(issued.packRevision, 1);
    assert.throws(() => issuePO({ ...po, qty: {} }, p), /Enter at least one quantity first\./);
  }
});

// ---------------------------------------------------------------- 5. parseSizes
test('parseSizes splits on commas, semicolons and newlines; duplicates are case-insensitive', () => {
  assert.deepEqual(parseSizes('XS; S\nM\r\nL,XL ;; \n 2XL'), ['XS', 'S', 'M', 'L', 'XL', '2XL']);
  assert.deepEqual(parseSizes('S, s, M, m , S,Xl,XL'), ['S', 'M', 'Xl']);
  assert.deepEqual(parseSizes('one size'), ['one size']);
  for (const v of [null, undefined, '', ' , ;\n', {}, [], true, NaN]) assert.deepEqual(parseSizes(v), [], String(v));
  assert.deepEqual(parseSizes(38), ['38']);
  assert.deepEqual(packSizes({ header: { sizeRange: 'S;M' } }), ['S', 'M']); assert.deepEqual(packSizes(null), []);
});

// ---------------------------------------------------------------- 6. parsePack hardening
const PNG = { dataUrl: 'data:image/png;base64,AAAA', w: 10, h: 20 };
const JPG = { dataUrl: 'data:image/jpeg;base64,AAAA', w: 10, h: 20 };
const WEBP = { dataUrl: 'data:image/webp;base64,AAAA', w: 10, h: 20 };
function richPack() {
  const p = packWith('Black', 'Silver');
  p.header.logo = { ...PNG }; p.header.styleNumber = 'CZ-1'; p.header.styleName = 'Orbit';
  p.photos = { front: { ...JPG }, back: null }; p.flats = { front: { ...WEBP }, back: { ...PNG } };
  p.lines = { front: [{ letter: 'A', x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.2 }], back: [] };
  p.markers = { front: [{ n: 1, x: 0.5, y: 0.5 }], back: [{ n: 1, x: 0, y: 1 }] };
  p.colourways[0].colours = [{ category: 'main body', code: 'CZ-BLACK-01', hex: '#050505' }, { category: 'zip', code: '', hex: '' }];
  p.details = [{ id: 'd1', label: 'Cuff', image: { ...PNG } }, { id: 'd2', label: 'No picture yet', image: null }];
  p.labelImages = [{ ...PNG }, { ...JPG }];
  p.artworks = [{ id: 'a1', image: { ...WEBP }, name: 'Chest logo', placement: 'left chest', width: '8', height: '3', technique: 'embroidery', colours: 'silver', note: '' }];
  p.materialsText = 'Shell: nylon'; p.constructionText = '1. Twin needle'; p.labelsText = 'Neck label';
  p.rows[0].values = { M: '44', L: '45.5' }; p.rows[0].manual = { M: true }; p.rows[1].tol = '0,5';
  const d = newPO(p, 'PO-1'); d.qty = { c1: { M: 10, L: '1,000' }, c2: { S: 5 } }; d.price = { c1: '9,99', c2: 14 };
  p.pos = [issuePO(d, p), newPO(p, 'PO-2')];
  return p;
}
test('parsePack: a full pack round-trips exactly and parsing is repeatable', () => {
  const p = richPack();
  const once = parsePack(serializePack(p));
  assert.deepEqual(once, p);
  assert.deepEqual(parsePack(serializePack(once)), once);
});
test('parsePack strips a leading BOM', () => {
  const p = newPack();
  assert.deepEqual(parsePack('﻿' + serializePack(p)), p);
  assert.throws(() => parsePack('﻿nope'), /Not a ChoZen tech pack file/);
});
test('parsePack refuses a file from a newer version with its own message', () => {
  const newer = 'This pack file was made by a newer version of ChoZen Tech Pack Studio.';
  for (const v of [2, 3, 99, 1.5]) assert.throws(() => parsePack(envelope({}, v)), (e) => e instanceof Error && e.message === newer, String(v));
  assert.throws(() => parsePack('﻿' + envelope(newPack(), 2)), (e) => e.message === newer);
  // a wrong format is still "not a pack", whatever the version says
  assert.throws(() => parsePack(JSON.stringify({ format: 'other', version: 2, pack: {} })), /Not a ChoZen tech pack file/);
  for (const v of [0, -1, '2', null, true]) assert.throws(() => parsePack(JSON.stringify({ format: 'chozen-techpack', version: v, pack: {} })), /Not a ChoZen tech pack file/, String(v));
});
test('parsePack repairs the scalar fields instead of trusting them', () => {
  const open = (pack) => parsePack(envelope(pack));
  for (const id of ['', '  ', 5, null, {}, [], true]) { const a = open({ id }); assert.equal(typeof a.id, 'string'); assert.ok(a.id.trim().length > 5, String(id)); }
  assert.equal(open({ id: 'keep-me' }).id, 'keep-me');
  for (const revision of [0, -2, 1.5, '3', 'x', null, {}, [], true]) assert.equal(open({ revision }).revision, 1, JSON.stringify(revision));
  assert.equal(open({ revision: 7 }).revision, 7);
  for (const v of ['mm', 'CM', '', 5, null, {}, []]) { assert.equal(open({ unit: v }).unit, 'cm'); assert.equal(open({ paper: v }).paper, 'A4'); assert.equal(open({ garmentType: v }).garmentType, 'not set'); }
  assert.equal(open({ unit: 'in' }).unit, 'in'); assert.equal(open({ paper: 'Letter' }).paper, 'Letter'); assert.equal(open({ paper: 'letter' }).paper, 'A4');
  for (const g of GARMENT_TYPES) assert.equal(open({ garmentType: g }).garmentType, g);
  assert.equal(open({ garmentType: 'cape' }).garmentType, 'not set');
  for (const v of ['', 5, null, {}, []]) assert.match(open({ revisionDate: v }).revisionDate, /^\d{4}-\d{2}-\d{2}$/);
  // base size is picked from the size range
  assert.equal(open({ baseSize: 'L', header: { sizeRange: 'S, M, L' } }).baseSize, 'L');
  assert.equal(open({ baseSize: 'XXL', header: { sizeRange: 'S, M, L' } }).baseSize, 'M');
  assert.equal(open({ baseSize: { a: 1 }, header: { sizeRange: '36; 38; 40' } }).baseSize, '38');
  assert.equal(open({ baseSize: ['M'], header: {} }).baseSize, 'M');
  assert.equal(open({ baseSize: 7 }).baseSize, 'M');
  // text fields
  const t = open({ materialsText: { a: 1 }, constructionText: ['x'], labelsText: null, header: { company: {}, designer: 12, styleNumber: ['x'], styleName: null, mainFabric: true, description: 'ok', sizeRange: { x: 1 }, date: [] } });
  assert.deepEqual([t.materialsText, t.constructionText, t.labelsText], ['', '', '']);
  assert.deepEqual(t.header, { logo: null, company: '', designer: '12', styleNumber: '', styleName: '', mainFabric: '', description: 'ok', sizeRange: '', date: '' });
});
test('parsePack array guards: a non-array where a list belongs becomes an empty list', () => {
  for (const junk of ['text', 5, null, true, { length: 2, 0: {}, 1: {} }]) {
    const p = parsePack(envelope({ rows: junk, details: junk, colourways: junk, labelImages: junk, artworks: junk, pos: junk, lines: { front: junk, back: junk }, markers: { front: junk, back: junk } }));
    for (const k of ['rows', 'details', 'colourways', 'labelImages', 'artworks', 'pos']) assert.deepEqual(p[k], [], `${k} ${JSON.stringify(junk)}`);
    assert.deepEqual(p.lines, { front: [], back: [] }); assert.deepEqual(p.markers, { front: [], back: [] });
    assert.equal(measurementsCsv(p).length > 0, true);
  }
  for (const junk of ['text', 5, null, true, []]) {
    const p = parsePack(envelope({ header: junk, photos: junk, flats: junk, lines: junk, markers: junk }));
    assert.equal(p.header.sizeRange, ''); assert.deepEqual(p.photos, { front: null, back: null }); assert.deepEqual(p.flats, { front: null, back: null });
    assert.deepEqual(p.lines, { front: [], back: [] }); assert.deepEqual(p.markers, { front: [], back: [] });
  }
});
test('parsePack keeps only png, jpeg and webp images', () => {
  const bad = [{ dataUrl: 'data:image/svg+xml;base64,AAAA', w: 1, h: 1 }, { dataUrl: 'javascript:alert(1)', w: 1, h: 1 }, { dataUrl: 'https://example.com/a.png', w: 1, h: 1 },
    { dataUrl: 'data:text/html;base64,AAAA', w: 1, h: 1 }, { dataUrl: ' data:image/png;base64,AAAA', w: 1, h: 1 }, { dataUrl: 5 }, { w: 1, h: 1 }, 'data:image/png;base64,AAAA', 7, null, [], {}];
  for (const b of bad) {
    const p = parsePack(envelope({ header: { logo: b }, photos: { front: b, back: PNG }, flats: { front: JPG, back: b },
      details: [{ id: 'd1', label: 'Cuff', image: b }, { id: 'd2', label: 'ok', image: WEBP }], labelImages: [b, PNG, b], artworks: [{ id: 'a1', name: 'Logo', image: b }] }));
    const tag = JSON.stringify(b);
    assert.equal(p.header.logo, null, tag); assert.equal(p.photos.front, null, tag); assert.deepEqual(p.photos.back, PNG); assert.deepEqual(p.flats.front, JPG); assert.equal(p.flats.back, null, tag);
    assert.equal(p.details.length, 2); assert.equal(p.details[0].image, null, tag); assert.equal(p.details[0].label, 'Cuff'); assert.deepEqual(p.details[1].image, WEBP);
    assert.deepEqual(p.labelImages, [PNG], tag);
    assert.equal(p.artworks.length, 1); assert.equal(p.artworks[0].image, null, tag); assert.equal(p.artworks[0].name, 'Logo');
  }
  // sizes that are not numbers are reset, the picture is kept
  assert.deepEqual(parsePack(envelope({ header: { logo: { dataUrl: PNG.dataUrl, w: 'wide', h: -4 } } })).header.logo, { dataUrl: PNG.dataUrl, w: 0, h: 0 });
});
test('parsePack drops null and non-object entries from every list', () => {
  const junk = [null, 5, 'x', true, [], undefined];
  const p = parsePack(envelope({
    header: { sizeRange: 'S, M, L' },
    rows: [...junk, { id: 'r1', name: 'CHEST', values: { M: '50' }, manual: { M: true }, steps: { M: 2, L: 2 } }],
    colourways: [...junk, { id: 'c1', name: 'Black', colours: [...junk, { category: 'body', code: 'X', hex: '#000000' }] }],
    details: [...junk, { id: 'd1', label: 'Cuff', image: null }],
    artworks: [...junk, { id: 'a1', name: 'Logo' }],
    labelImages: [...junk, PNG],
    lines: { front: [...junk, { letter: 'A', x1: 0, y1: 0, x2: 1, y2: 1 }], back: junk },
    markers: { front: junk, back: [...junk, { n: 1, x: 0.5, y: 0.5 }] },
    pos: [...junk, { id: 'po1', number: 'PO-1', qty: { c1: { M: 3 } }, price: { c1: 2 } }],
  }));
  assert.equal(p.rows.length, 1); assert.equal(p.colourways.length, 1); assert.equal(p.colourways[0].colours.length, 1); assert.equal(p.details.length, 1);
  assert.equal(p.artworks.length, 1); assert.equal(p.labelImages.length, 1); assert.equal(p.lines.front.length, 1); assert.equal(p.lines.back.length, 0);
  assert.equal(p.markers.front.length, 0); assert.equal(p.markers.back.length, 1); assert.equal(p.pos.length, 1);
  assert.equal(poTotals(p.pos[0], p).amount, 6);
});
test('parsePack clamps line and marker coordinates and drops the ones that are not numbers', () => {
  const p = parsePack(envelope({
    lines: { front: [{ letter: 'A', x1: -0.5, y1: 1.7, x2: 0.25, y2: 99 }, { letter: 'B', x1: '0.1', y1: 0, x2: 1, y2: 1 }, { letter: 'C', x1: 0, y1: 0, x2: 1 }, { letter: 'D', x1: null, y1: 0, x2: 1, y2: 1 }, { letter: { x: 1 }, x1: 0, y1: 0, x2: 1, y2: 1 }], back: [] },
    markers: { front: [{ n: 1, x: -3, y: 4 }, { n: 2, x: '0.5', y: 0.5 }, { n: 3, x: 0.5 }, { n: 4, x: 0.25, y: 0.75 }, { n: 5, x: {}, y: [] }], back: [] },
  }));
  assert.deepEqual(p.lines.front, [{ letter: 'A', x1: 0, y1: 1, x2: 0.25, y2: 1 }, { letter: '', x1: 0, y1: 0, x2: 1, y2: 1 }]);
  assert.deepEqual(p.markers.front, [{ n: 1, x: 0, y: 1 }, { n: 4, x: 0.25, y: 0.75 }]);
});
test('parsePack re-issues missing and duplicate ids in rows, colourways and purchase orders', () => {
  const p = parsePack(envelope({
    rows: [{ id: 'r', name: 'A' }, { id: 'r', name: 'B' }, { name: 'C' }, { id: 5, name: 'D' }, { id: '', name: 'E' }],
    colourways: [{ id: 'c', name: 'A' }, { id: 'c', name: 'B' }, { id: null, name: 'C' }],
    pos: [{ id: 'p', number: '1' }, { id: 'p', number: '2' }, { number: '3' }],
  }));
  for (const list of [p.rows, p.colourways, p.pos]) {
    const ids = list.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length); for (const id of ids) assert.ok(typeof id === 'string' && id.length > 0);
  }
  assert.equal(p.rows[0].id, 'r'); assert.equal(p.colourways[0].id, 'c'); assert.equal(p.pos[0].id, 'p');
  assert.deepEqual(p.rows.map((r) => r.name), ['A', 'B', 'C', 'D', 'E']);
});
test('parsePack: colours must be #rrggbb, rows and purchase orders are put into shape', () => {
  const p = parsePack(envelope({
    header: { sizeRange: 'S, M, L' },
    colourways: [{ id: 'c1', name: { x: 1 }, colours: [{ category: 5, code: ['x'], hex: '#ABCDEF' }, { hex: 'red' }, { hex: '#fff' }, { hex: 'url(javascript:1)' }, { hex: '#12345g' }, { hex: 123456 }, { hex: '#1234567' }] }, { id: 'c2', name: 'Silver', colours: 'none' }],
    rows: [{ id: 'r1', letter: 5, name: { a: 1 }, tol: 0.5, noGrade: 'yes', values: { S: 48, M: '50', L: { x: 1 }, XL: null }, manual: { M: true, S: 'yes', L: 1 }, steps: { M: 2, L: '2,5', XL: {}, S: null } },
      { id: 'r2', values: 'x', manual: [], steps: 7 }],
    pos: [{ id: 'p1', number: 12, status: 'issued', buyer: {}, notes: ['x'], currency: null, qty: { c1: { M: 5, L: {}, S: '3' }, c2: 'lots', c3: null }, price: { c1: '9,99', c2: {} }, issuedAt: 5, packRevision: 'two', packRevisionDate: {}, snapshot: 'gone' },
      { id: 'p2', number: 'PO-2', status: 'issued', snapshot: { styleNumber: 5, styleName: {}, sizes: ['S', 7, null, 'M'], colourways: [null, { id: 'c1', name: 'Black', colours: [{ hex: 'nope' }] }], qty: { c1: { M: 2, S: [] } }, price: { c1: 3, zz: {} } } },
      { id: 'p3', status: 'cancelled', qty: [], price: 'x' }],
  }));
  assert.deepEqual(p.colourways[0].colours.map((c) => c.hex), ['#ABCDEF', '', '', '', '', '', '']);
  assert.equal(p.colourways[0].name, ''); assert.equal(p.colourways[0].colours[0].category, '5'); assert.equal(p.colourways[0].colours[0].code, ''); assert.deepEqual(p.colourways[1].colours, []);
  assert.deepEqual(p.rows[0], { id: 'r1', letter: '5', name: '', tol: '0.5', noGrade: false, values: { S: '48', M: '50' }, manual: { M: true }, steps: { M: 2, L: '2,5' } });
  assert.deepEqual(p.rows[1], { id: 'r2', letter: '', name: '', tol: '', noGrade: false, values: {}, manual: {}, steps: {} });
  const [a, b, c] = p.pos;
  assert.equal(a.status, 'draft'); assert.equal(a.snapshot, null); assert.equal(a.number, '12'); assert.equal(a.buyer, ''); assert.equal(a.notes, ''); assert.equal(a.currency, '');
  assert.deepEqual(a.qty, { c1: { M: 5, S: '3' } }); assert.deepEqual(a.price, { c1: '9,99' });
  assert.equal(a.issuedAt, null); assert.equal(a.packRevision, null); assert.equal(a.packRevisionDate, null);
  assert.equal(b.status, 'issued');
  assert.deepEqual(b.snapshot, { styleNumber: '5', styleName: '', sizes: ['S', 'M'], colourways: [{ id: 'c1', name: 'Black', colours: [{ category: '', code: '', hex: '' }] }], qty: { c1: { M: 2 } }, price: { c1: 3 } });
  assert.equal(poTotals(b, p).units, 2); assert.equal(poTotals(b, p).amount, 6);
  assert.equal(c.status, 'draft'); assert.deepEqual(c.qty, {}); assert.deepEqual(c.price, {});
});

// A deliberately mangled pack: whatever the file holds, once parsePack has accepted it nothing downstream may throw.
function exercise(p, tag) {
  const sizes = packSizes(p);
  assert.ok(Array.isArray(sizes), tag);
  const csv = measurementsCsv(p); assert.equal(typeof csv, 'string', tag); assert.doesNotMatch(csv, /NaN|undefined|\[object/, tag);
  for (const row of p.rows) {
    const g = gradeRow(row, sizes, p.baseSize); noNaN(g);
    assert.ok(Array.isArray(gradeIssues(row, sizes, p.baseSize)), tag);
    for (const base of sizes) noNaN(gradeRow(row, sizes, base));
  }
  for (const po of p.pos) {
    const t = poTotals(po, p); noNaN(t);
    assert.ok(Number.isFinite(t.units) && Number.isFinite(t.amount) && t.units >= 0 && t.amount >= 0 && Array.isArray(t.invalid), tag);
    const v = poView(po, p);
    assert.ok(Array.isArray(v.sizes) && Array.isArray(v.colourways) && typeof v.styleNumber === 'string' && typeof v.styleName === 'string', tag);
    try { const issued = issuePO(po, p); noNaN(poTotals(issued, p)); poView(issued, p); }
    catch (e) { assert.match(e.message, / first\.$/, tag); }
  }
  assert.ok(reletter(p.rows).length === p.rows.length && resizeRows(p.rows, sizes, ['S', 'M']).length === p.rows.length, tag);
  assert.equal(bumpRevision(p).revision, p.revision + 1, tag);
  assert.deepEqual(parsePack(serializePack(p)), p, `${tag}: parsing its own output changes nothing`);
}
test('parsePack: a deliberately mangled pack never makes the rest of the library throw', () => {
  const mangled = {
    id: { $oid: 1 }, revision: 'latest', revisionDate: 20261129, unit: ['cm'], paper: { size: 'A4' }, baseSize: { toString: 'x' }, garmentType: 42,
    header: { logo: 'logo.png', company: { name: 'ChoZen' }, sizeRange: ' S;;s\nM,,=L, __proto__, constructor, toString ', date: null, styleNumber: ['CZ'], styleName: 9 },
    photos: { front: [], back: { dataUrl: 'data:image/gif;base64,AAAA' } }, flats: 'none',
    lines: { front: [null, { x1: 'a' }, { letter: null, x1: 5, y1: -5, x2: 0.5, y2: 0.5 }], back: 'x' },
    markers: [1, 2, 3],
    rows: [null, 7, 'row', [], {}, { id: 'r', values: null, manual: null, steps: null }, { id: 'r', letter: '=A', name: '=HYPERLINK("http://x")', tol: {}, noGrade: 1,
      values: { S: { v: 1 }, M: '=1+1', L: -5, constructor: 'x', toString: '4' }, manual: { S: true, M: true, L: 'true', constructor: true }, steps: { S: 'abc', M: Infinity, L: '1e9', toString: 2 } },
      { values: { M: '50', S: 'n/a' }, manual: { M: true, S: true }, steps: { M: -80, L: 1e308, toString: '0,5', constructor: 1 }, noGrade: null }],
    materialsText: {}, constructionText: [], labelsText: 0,
    details: [{ image: 'x' }, { id: {}, label: [], image: { dataUrl: 'data:image/png;base64,AA', w: {}, h: [] } }],
    colourways: [null, { id: 'c', name: null, colours: {} }, { id: 'c', colours: [null, { hex: {} }] }, { id: 'constructor', name: 'Odd' }, { id: 'toString' }, { id: {} }],
    labelImages: { 0: 'x' }, artworks: [[], { image: [], width: {}, colours: ['a'] }],
    pos: [null, 'po', { id: 'p', status: 'issued' }, { id: 'p', status: 'issued', snapshot: {} },
      { status: 'issued', number: 'PO-3', snapshot: { sizes: 'S,M', colourways: { 0: {} }, qty: 'x', price: null } },
      { status: 'issued', number: 'PO-4', snapshot: { sizes: [null, 'M', 'toString'], colourways: [null, { id: 'c' }, { id: null }, { id: 'constructor' }], qty: { c: { M: '1e5', toString: -1 }, constructor: { M: 4 } }, price: { c: 'free', constructor: '1,250' } } },
      { number: 'PO-5', qty: { c: { M: '10', S: 'ten', constructor: 2 }, constructor: { M: 3, toString: 1 }, toString: { M: 1 } }, price: { c: '-1', constructor: '9,99', toString: {} } },
      { number: {}, qty: null, price: [] }, { number: 'PO-7', qty: { c: null, constructor: 5 }, price: 7 }],
    extra: { anything: [1, 2, 3] },
  };
  const p = parsePack('﻿' + envelope(mangled));
  exercise(p, 'mangled');
  assert.equal(p.unit, 'cm'); assert.equal(p.paper, 'A4'); assert.equal(p.garmentType, 'not set'); assert.equal(p.revision, 1);
  assert.equal(p.rows.length, 4); assert.equal(p.colourways.length, 5); assert.equal(p.pos.length, 7);
  assert.equal(new Set(p.colourways.map((c) => c.id)).size, 5);
  assert.ok(packSizes(p).includes(p.baseSize));
});
test('parsePack fuzz: random damage to a real pack is always repaired or refused', () => {
  let seed = 20261129;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pickOf = (a) => a[Math.floor(rnd() * a.length)];
  const garbage = () => pickOf([null, 0, -1, 1.5, 1e308, '', ' ', 'x', '=1+1', '12,5', '1,000', '-3', '2cm', 'issued', 'constructor', '__proto__', true, false, [], {}, [null], [[]], { a: 1 }, ['S', 'M'], { dataUrl: 'x' }, { length: 3 }, 'data:image/png;base64,AA', '#12', 'S;M\nL']);
  const damage = (node, depth) => {
    if (node === null || typeof node !== 'object') return;
    const keys = Object.keys(node); if (!keys.length) return;
    const k = pickOf(keys);
    if (depth > 0 && rnd() < 0.7 && node[k] !== null && typeof node[k] === 'object') return damage(node[k], depth - 1);
    const r = rnd();
    if (r < 0.15) { if (Array.isArray(node)) node.splice(Number(k), 1); else delete node[k]; }
    else if (r < 0.3 && Array.isArray(node)) node.push(garbage(), node[k]);
    else node[k] = garbage();
  };
  const base = JSON.stringify(richPack());
  let opened = 0;
  for (let i = 0; i < 600; i++) {
    const pack = JSON.parse(base);
    const hits = 1 + Math.floor(rnd() * 8);
    for (let h = 0; h < hits; h++) damage(pack, 5);
    let p;
    try { p = parsePack(envelope(pack)); } catch (e) { assert.match(e.message, /Not a ChoZen tech pack file/); continue; }
    opened++;
    exercise(p, `fuzz ${i}: ${JSON.stringify(pack).slice(0, 300)}`);
  }
  assert.ok(opened > 500);
});

// ---------------------------------------------------------------- 7. CSV
test('csv starts with a UTF-8 BOM, once', () => {
  const csv = measurementsCsv(newPack());
  assert.equal(csv.charCodeAt(0), 0xFEFF); assert.equal(csv.indexOf('﻿', 1), -1); assert.ok(csv.startsWith('﻿POM,'));
  assert.equal(measurementsCsv(null), '﻿POM,Measurement (cm),Tol +/-'); assert.equal(measurementsCsv({ unit: 'in' }), '﻿POM,Measurement (in),Tol +/-');
});
test('csv neutralises cells a spreadsheet would run as a formula', () => {
  const p = newPack(); p.header.sizeRange = 'S, =M, -1, +L, @XL, 38';
  p.rows = [
    { letter: '=A', name: '=HYPERLINK("http://evil","x")', tol: '+/- 1', values: { S: '=1+1', '=M': '@SUM(A1)', '-1': '-5', '+L': '+5', '@XL': '-x', 38: '\tcmd' } },
    { letter: 'B', name: '-CUFF', tol: '-0,5', values: { S: "'quoted", '=M': '1=1', '-1': '', '+L': ' =1', '@XL': '- 5', 38: '\r=1' } },
    { letter: '@C', name: '\t=1+1', tol: '=1', values: {} },
    { letter: '+D', name: '\r=1+1', tol: '@x', values: {} },
  ];
  const [head, a, b, c, d] = measurementsCsv(p).slice(1).split('\r\n');
  assert.equal(head, "POM,Measurement (cm),Tol +/-,S,'=M,-1,'+L,'@XL,38");
  assert.equal(a, `'=A,"'=HYPERLINK(""http://evil"",""x"")",'+/- 1,'=1+1,'@SUM(A1),-5.0,5.0,'-x,cmd`);
  assert.equal(b, `B,'-CUFF,-0.5,'quoted,1=1,,'=1,'- 5,'=1`);
  assert.equal(c, "'@C,'\t=1+1,'=1,,,,,,");
  assert.equal(d, `'+D,"'\r=1+1",'@x,,,,,,`);
  // no cell of any line starts with a formula character unless it is a plain number
  for (const line of [head, a, b, c, d]) for (const cell of line.split(',')) assert.ok(!/^"?[=+@\t\r]/.test(cell) && (!/^"?-/.test(cell) || /^-\d+(\.\d+)?$/.test(cell)), cell);
});
test('csv numeric cells use the same decimals as fmt() for the unit; a non-numeric tolerance is exported as typed', () => {
  const p = newPack(); p.header.sizeRange = 'S, M, L';
  p.rows = [{ letter: 'A', name: 'CHEST', tol: '1', values: { S: '54', M: '54.25', L: '12,5' } }, { letter: 'B', name: 'CUFF', tol: '1/2', values: { S: 0, M: '0', L: 7 } },
    { letter: 'C', name: 'HEM', tol: 'see note', values: {} }, { letter: 'D', name: 'RIB', tol: '', values: {} }, { letter: 'E', name: 'X', tol: 0.5, values: {} }];
  const cm = measurementsCsv(p).slice(1).split('\r\n');
  assert.equal(cm[1], `A,CHEST,${fmt('1', 'cm')},${fmt('54', 'cm')},${fmt('54.25', 'cm')},${fmt('12,5', 'cm')}`);
  assert.equal(cm[1], 'A,CHEST,1.0,54.0,54.25,12.5'); assert.equal(cm[2], 'B,CUFF,1/2,0.0,0.0,7.0'); assert.equal(cm[3], 'C,HEM,see note,,,'); assert.equal(cm[4], 'D,RIB,,,,'); assert.equal(cm[5], 'E,X,0.5,,,');
  p.unit = 'in';
  const inch = measurementsCsv(p).slice(1).split('\r\n');
  assert.equal(inch[1], `A,CHEST,${fmt(toInches('1'), 'in')},${fmt(toInches('54'), 'in')},${fmt(toInches('54.25'), 'in')},${fmt(toInches('12,5'), 'in')}`);
  assert.equal(inch[1], 'A,CHEST,0.394,21.26,21.358,4.921'); assert.equal(inch[2], 'B,CUFF,1/2,0.00,0.00,2.756'); assert.equal(inch[3], 'C,HEM,see note,,,');
});
test('csv quotes commas, quotes, line feeds and bare carriage returns', () => {
  const p = newPack(); p.header.sizeRange = 'S';
  p.rows = [{ letter: 'A', name: 'A\rB', tol: '1', values: { S: 'x\ry' } }, { letter: 'B', name: 'A\nB', tol: 'a,b', values: { S: 'say "hi"' } }, { letter: 'C', name: 'plain', tol: '', values: { S: 'ok' } }];
  const csv = measurementsCsv(p);
  assert.ok(csv.includes('A,"A\rB",1.0,"x\ry"\r\n')); assert.ok(csv.includes('B,"A\nB","a,b","say ""hi"""\r\n')); assert.ok(csv.endsWith('\r\nC,plain,,ok'));
});

// ---------------------------------------------------------------- 8. colour
test('dominantColours: a white garment on a white background reports white', () => {
  const px = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) px.set(i < 60 ? [255, 255, 255, 255] : i < 90 ? [244, 244, 244, 255] : [0, 0, 0, 0], i * 4);
  assert.deepEqual(dominantColours(px, 10, 10), [{ hex: '#ffffff', share: 1 }]);
  assert.deepEqual(dominantColours(px, 10, 10, 1), [{ hex: '#ffffff', share: 1 }]);
  assert.deepEqual(dominantColours(px, 10, 10, 0), []);
  // the most common opaque colour wins, not the first one seen
  const cream = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) cream.set(i < 30 ? [255, 255, 255, 255] : [250, 245, 241, 255], i * 4);
  assert.deepEqual(dominantColours(cream, 10, 10), [{ hex: '#faf5f1', share: 1 }]);
  // as soon as there is any real colour the background is ignored again
  cream.set([200, 0, 0, 255], 0);
  assert.deepEqual(dominantColours(cream, 10, 10), [{ hex: '#c80000', share: 1 }]);
});
test('dominantColours: only pixels with every channel above 240 count as background', () => {
  const px = new Uint8ClampedArray(4 * 100);
  for (let i = 0; i < 100; i++) px.set(i < 50 ? [220, 220, 220, 255] : i < 80 ? [200, 0, 0, 255] : [255, 255, 255, 255], i * 4);
  const d = dominantColours(px, 10, 10);
  assert.deepEqual(d.map((c) => c.hex), ['#dcdcdc', '#c80000']); assert.ok(Math.abs(d[0].share - 50 / 80) < 1e-9);
  // 240 is still a colour, 241 is background; one dark channel makes it a colour
  const edge = new Uint8ClampedArray(4 * 4); edge.set([240, 240, 240, 255, 241, 241, 241, 255, 241, 241, 241, 255, 241, 241, 241, 255]);
  assert.deepEqual(dominantColours(edge, 2, 2), [{ hex: '#f0f0f0', share: 1 }]);
  const pastel = new Uint8ClampedArray(4 * 4); pastel.set([255, 255, 200, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  assert.deepEqual(dominantColours(pastel, 2, 2), [{ hex: '#ffffc8', share: 1 }]);
  // alpha: 128 is opaque, 127 is not
  const alpha = new Uint8ClampedArray(4 * 2); alpha.set([10, 20, 30, 127, 40, 50, 60, 128]);
  assert.deepEqual(dominantColours(alpha, 2, 1), [{ hex: '#28323c', share: 1 }]);
});
test('deltaE returns Infinity instead of throwing when a colour is missing', () => {
  const lab = hexToLab('#336699');
  for (const bad of [null, undefined, 'x', 5, {}, [], [1, 2], [1, 'a', 3], [1, 2, NaN]]) { assert.equal(deltaE(bad, lab), Infinity, JSON.stringify(bad)); assert.equal(deltaE(lab, bad), Infinity); }
  assert.equal(deltaE(null, null), Infinity); assert.equal(deltaE(hexToLab('nope'), lab), Infinity);
  assert.equal(deltaE(lab, lab), 0);
  assert.equal(nearestRef('#000000', [{ code: 'bad', name: 'bad', hex: 'zzz' }, null, { code: 'W', name: 'white', hex: '#ffffff' }]).code, 'W');
});

// ---------------------------------------------------------------- 9. gaps the review found
test('bumpRevision sets the revision date to today, whatever it was', () => {
  const p = newPack(); p.revision = 3; p.revisionDate = '2001-02-03';
  const b = bumpRevision(p);
  assert.equal(b.revision, 4); assert.equal(b.revisionDate, today()); assert.notEqual(b.revisionDate, '2001-02-03');
  assert.equal(p.revisionDate, '2001-02-03'); assert.equal(p.revision, 3);
  const d = new Date(); assert.equal(today(), `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  assert.equal(bumpRevision({ revision: 'x' }).revision, 1);
});
test('pickBaseSize keeps the current size only while it is in the list', () => {
  assert.equal(pickBaseSize(['S', 'M', 'L'], 'L'), 'L');
  assert.equal(pickBaseSize(['S', 'M', 'L'], 'XL'), 'M');           // gone: back to M
  assert.equal(pickBaseSize(['S', 'M', 'L'], undefined), 'M');
  assert.equal(pickBaseSize(['36', '38', '40'], 'M'), '38');         // no M: the middle size
  assert.equal(pickBaseSize(['36', '38', '40', '42'], 'M'), '38');
  assert.equal(pickBaseSize(['one size'], 'M'), 'one size');
  assert.equal(pickBaseSize([], 'L'), 'L'); assert.equal(pickBaseSize([], undefined), 'M'); assert.equal(pickBaseSize(null, null), 'M');
});
test('reletter and letterFor letter rows A, B, C... in their current order', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(letterFor), ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  const rows = [{ id: 1, letter: 'C', name: 'x' }, { id: 2, letter: 'A', name: 'y' }, { id: 3, name: 'z' }, { id: 4, letter: 'A', name: 'w' }];
  const frozen = JSON.stringify(rows);
  const out = reletter(rows);
  assert.deepEqual(out.map((r) => r.letter), ['A', 'B', 'C', 'D']); assert.deepEqual(out.map((r) => r.id), [1, 2, 3, 4]); assert.deepEqual(out.map((r) => r.name), ['x', 'y', 'z', 'w']);
  assert.equal(JSON.stringify(rows), frozen); assert.deepEqual(reletter(null), []); assert.deepEqual(reletter([]), []);
  assert.deepEqual(reletter(Array.from({ length: 28 }, () => ({}))).slice(-3).map((r) => r.letter), ['Z', 'AA', 'AB']);
});
test('parsePack turns a label image caption that is not text into ""', () => {
  const image = { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
  const text = JSON.stringify({ format: 'chozen-techpack', version: 1, pack: { labelImages: [
    { label: { toString: 1 }, image },
    { id: 'l2', label: 'Hang tag', image },
    { label: ['x'], ...image },
  ] } });
  const p = parsePack(text);
  assert.equal(p.labelImages.length, 3);
  assert.equal(p.labelImages[0].label, '');
  assert.equal(p.labelImages[1].label, 'Hang tag');
  assert.equal(p.labelImages[2].label, '');
  assert.doesNotThrow(() => p.labelImages.map((l) => String(l.label)));
});

// ================================================================ final review fixes (F1 to F15)

test('F12 fmt: cm shows up to 2 decimals and at least 1; inches up to 3 and at least 2', () => {
  for (const [v, want] of [[54, '54.0'], [54.3, '54.3'], [54.25, '54.25'], [54.256, '54.26'], ['54,25', '54.25'], [0, '0.0'], [-0.001, '0.0'], [100, '100.0'], [0.05, '0.05']]) assert.equal(fmt(v, 'cm'), want, `cm ${v}`);
  for (const [v, want] of [[21.375, '21.375'], [18.11, '18.11'], [18.1, '18.10'], [5, '5.00'], [21.3754, '21.375'], [21.3756, '21.376'], [0, '0.00'], [-0.0001, '0.00']]) assert.equal(fmt(v, 'in'), want, `in ${v}`);
  assert.equal(fmt(toInches(46), 'in'), '18.11');
  // a tolerance follows the same rule, in the table and in the CSV
  const p = newPack(); p.header.sizeRange = 'M'; p.rows = [{ letter: 'A', name: 'CHEST', tol: '0.75', values: { M: '54.25' } }];
  assert.equal(measurementsCsv(p).slice(1).split('\r\n')[1], 'A,CHEST,0.75,54.25');
  p.unit = 'in';
  assert.equal(measurementsCsv(p).slice(1).split('\r\n')[1], `A,CHEST,${fmt(toInches(0.75), 'in')},${fmt(toInches(54.25), 'in')}`);
  assert.equal(fmt(toInches(54.25), 'in'), '21.358');
});

test('F2 unit price: up to 4 decimals are read, more is invalid; printed with 2 to 4 decimals', () => {
  for (const [v, n] of [['12.345', 12.345], ['12.3456', 12.3456], [12.345, 12.345], ['.1234', 0.1234], ['1,250.1234', 1250.1234], [0.1 + 0.2, 0.3]]) assert.equal(parseMoney(v), n, JSON.stringify(v));
  for (const v of ['12.34567', '0.00001', 12.34567, '1,250.12345', '.12345']) assert.equal(parseMoney(v), null, JSON.stringify(v));
  for (const [n, want] of [[12.345, '12.345'], [12.5, '12.50'], [12, '12.00'], [12.3456, '12.3456'], [1250, '1,250.00'], [1234567.891, '1,234,567.891'], [0, '0.00']]) assert.equal(fmtUnitPrice(n), want);
  for (const v of [null, undefined, 'x', NaN, Infinity]) assert.equal(fmtUnitPrice(v), '');
  const p = packWith('Black', 'Silver');
  const po = newPO(p, 'PO-1'); po.qty = { c1: { M: 100 }, c2: { M: 1 } }; po.price = { c1: '12.345', c2: '1.23456' };
  const t = poTotals(po, p);
  assert.equal(t.byColourway.c1.amount, 1234.5); // 100 x 12.345, rounded to cents
  assert.deepEqual(t.invalid, [{ colourwayId: 'c2', field: 'price' }]);
  assert.equal(t.byColourway.c2.amount, 0);
  assert.throws(() => issuePO(po, p), /Fix the highlighted quantities or prices first\./);
  po.price.c2 = '1.2345';
  const issued = issuePO(po, p);
  assert.equal(issued.snapshot.price.c1, 12.345); assert.equal(poTotals(issued, p).amount, 1235.73);
});

test('F4 issuePO refuses a number another issued order already uses, ignoring case and spaces', () => {
  const p = packWith('Black');
  const draft = (number) => { const d = newPO(p, number); d.qty = { c1: { M: 10 } }; d.price = { c1: 5 }; return d; };
  const first = issuePO(draft('PO-7'), p);
  p.pos = [first, draft('PO-7')];
  const TAKEN = 'Another issued purchase order already uses this number.';
  for (const number of ['PO-7', ' po-7 ', 'Po-7']) assert.throws(() => issuePO({ ...p.pos[1], number }, p), (e) => e.message === TAKEN, number);
  assert.equal(issuePO({ ...p.pos[1], number: 'PO-8' }, p).status, 'issued');
  // a draft with the same number does not block; nor does the order itself
  p.pos = [draft('PO-9'), draft('PO-9')];
  assert.equal(issuePO(p.pos[1], p).status, 'issued');
  assert.equal(issuePO(first, { ...p, pos: [first] }).status, 'issued');
  // the list to check against can be given
  assert.throws(() => issuePO(draft('po-7'), p, [first]), (e) => e.message === TAKEN);
  assert.equal(issuePO(draft('po-7'), { ...p, pos: [first] }, []).status, 'issued');
});

test('F1 mergeIssued: issued orders in storage are put back exactly as stored, by id', () => {
  const p = packWith('Black');
  const draft = (number, qty) => { const d = newPO(p, number); d.qty = { c1: { M: qty } }; d.price = { c1: 5 }; return d; };
  const d1 = draft('PO-1', 20);
  const stored = issuePO(d1, p);
  // this tab still has it as a draft, with other quantities, and a draft of its own
  const mine = { ...p, pos: [{ ...d1, qty: { c1: { M: 99 } } }, draft('PO-2', 3)] };
  const { pack, changed } = mergeIssued(mine, [stored]);
  assert.equal(changed, true);
  assert.deepEqual(pack.pos[0], stored); assert.notEqual(pack.pos[0], stored);
  assert.equal(pack.pos[1], mine.pos[1]);
  assert.equal(mine.pos[0].status, 'draft', 'the input is not changed');
  // dropped here: it comes back
  const dropped = mergeIssued({ ...p, pos: [mine.pos[1]] }, [stored]);
  assert.deepEqual(dropped.pack.pos.map((x) => x.number), ['PO-1', 'PO-2']);
  assert.deepEqual(dropped.pack.pos[0], stored);
  // changed here after issuing (should never happen): the stored one wins
  const tampered = JSON.parse(JSON.stringify(stored)); tampered.snapshot.qty.c1.M = 1; tampered.notes = 'edited';
  assert.deepEqual(mergeIssued({ ...p, pos: [tampered] }, [stored]).pack.pos, [stored]);
  // nothing to do: the very same pack object comes back
  const same = { ...p, pos: [JSON.parse(JSON.stringify(stored)), mine.pos[1]] };
  assert.equal(mergeIssued(same, [stored]).pack, same); assert.equal(mergeIssued(same, [stored]).changed, false);
  assert.equal(mergeIssued(mine, []).pack, mine); assert.equal(mergeIssued(mine, null).pack, mine);
  // only issued orders are forced: a stored draft never overrides this tab
  assert.equal(mergeIssued(mine, [d1]).pack, mine);
  // an order issued here while storage has none of that id is left alone
  const here = { ...p, pos: [issuePO(draft('PO-3', 4), p)] };
  assert.equal(mergeIssued(here, [stored]).pack.pos.length, 2); assert.equal(mergeIssued(here, [stored]).pack.pos[1], here.pos[0]);
  assert.deepEqual(issuedOrders({ pos: [d1, stored, null, 'x'] }), [stored]);
  assert.deepEqual(issuedOrders(null), []); assert.deepEqual(issuedOrders({ pos: 'x' }), []);
  for (const bad of [null, undefined, 7, 'x']) assert.equal(mergeIssued(bad, [stored]).pack, bad);
});

test('F11 draftUnits counts what removing a colourway or sizes would take out of draft orders', () => {
  const p = packWith('Black', 'Silver');
  const d1 = newPO(p, 'PO-1'); d1.qty = { c1: { M: '20', L: 10, XL: 'ten' }, c2: { M: 5 }, gone: { M: 400 } };
  const d2 = newPO(p, ''); d2.qty = { c1: { l: 3, GONE: 9 } };
  const issued = issuePO({ ...newPO(p, 'PO-3'), qty: { c1: { M: 1000 } }, price: { c1: 1 } }, p);
  p.pos = [d1, d2, issued];
  assert.deepEqual(draftUnits(p, { colourwayId: 'c1' }), { units: 30, orders: ['PO-1'] });
  assert.deepEqual(draftUnits(p, { colourwayId: 'c2' }), { units: 5, orders: ['PO-1'] });
  assert.deepEqual(draftUnits(p, { colourwayId: 'nobody' }), { units: 0, orders: [] });
  assert.deepEqual(draftUnits(p, { sizes: ['m'] }), { units: 25, orders: ['PO-1'] });
  assert.deepEqual(draftUnits(p, { sizes: ['L', 'M', '3XL'] }), { units: 35, orders: ['PO-1'] });
  assert.deepEqual(draftUnits(p, { sizes: [] }), { units: 0, orders: [] });
  d2.qty = { c2: { S: 2 } };
  assert.deepEqual(draftUnits(p, { sizes: ['S'] }), { units: 2, orders: ['no number'] });
  assert.deepEqual(draftUnits(null, { sizes: ['S'] }), { units: 0, orders: [] });
});

test('F9 mapLines follows removed, inserted, edited, split and joined lines', () => {
  const four = ['one', 'two', 'three', 'four'];
  assert.deepEqual(mapLines(four, four), { ok: true, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines(four, ['one', 'three', 'four']), { ok: true, map: [1, 0, 2, 3], shift: -1 });
  assert.deepEqual(mapLines(four, ['three', 'four']), { ok: true, map: [0, 0, 1, 2], shift: -2 });
  assert.deepEqual(mapLines(four, ['one', 'two', 'three']), { ok: true, map: [1, 2, 3, 0], shift: -1 });
  assert.deepEqual(mapLines(four, []), { ok: true, map: [0, 0, 0, 0], shift: -4 });
  assert.deepEqual(mapLines(four, ['one', 'new', 'two', 'three', 'four']), { ok: true, map: [1, 3, 4, 5], shift: 1 });
  assert.deepEqual(mapLines(four, ['zero', 'and', ...four]), { ok: true, map: [3, 4, 5, 6], shift: 2 });
  // lines added at the end are text catching up with markers already placed: nothing moves
  assert.deepEqual(mapLines(four, [...four, 'five']), { ok: true, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines([], ['one']), { ok: true, map: [], shift: 0 });
  // one line edited where it stands (every keystroke is one of these)
  assert.deepEqual(mapLines(four, ['one', 'twoo', 'three', 'four']), { ok: true, map: [1, 2, 3, 4], shift: 0 });
  // Enter in the middle of a line; Backspace at the start of one
  assert.deepEqual(mapLines(four, ['one', 'tw', 'o', 'three', 'four']), { ok: true, map: [1, 2, 4, 5], shift: 1 });
  assert.deepEqual(mapLines(four, ['one', 'twothree', 'four']), { ok: true, map: [1, 2, 0, 3], shift: -1 });
  assert.deepEqual(mapLines(four, ['one', 'x three', 'four']), { ok: true, map: [1, 0, 2, 3], shift: -1 });
  // several lines rewritten at once: cannot be followed, everything stays
  assert.deepEqual(mapLines(four, ['one', 'TWO', 'THREE', 'four']), { ok: false, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines(four, ['one', 'three', 'two', 'four']), { ok: false, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines(four, ['a', 'b', 'c']), { ok: false, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines(four, ['one', 'something else', 'four']), { ok: false, map: [1, 2, 3, 4], shift: 0 });
  assert.deepEqual(mapLines(null, undefined), { ok: true, map: [], shift: 0 });
  // identical lines: the count still comes out right
  assert.deepEqual(mapLines(['a', 'a', 'a'], ['a', 'a']).map.filter(Boolean).length, 2);
});

test('F9 remapMarkers keeps each marker with its own line', () => {
  const four = ['one', 'two', 'three', 'four'];
  const at = (n, x) => ({ n, x, y: 0.5 });
  const markers = { front: [at(1, 0.1), at(3, 0.3)], back: [at(2, 0.2), at(4, 0.4)], note: 'kept' };
  // line two removed: its marker goes, three and four move up and stay where they were placed
  const cut = remapMarkers(markers, four, ['one', 'three', 'four']);
  assert.deepEqual(cut, { markers: { front: [at(1, 0.1), at(2, 0.3)], back: [at(3, 0.4)], note: 'kept' }, changed: true, ok: true });
  assert.deepEqual(markers.front, [at(1, 0.1), at(3, 0.3)], 'the input is not changed');
  // a line inserted after one: later markers move down
  const added = remapMarkers(markers, four, ['one', 'new', 'two', 'three', 'four']);
  assert.deepEqual([added.markers.front.map((m) => m.n), added.markers.back.map((m) => m.n)], [[1, 4], [3, 5]]);
  // typing in a line, or adding one at the end, moves nothing and returns the same object
  for (const now of [['one', 'two!', 'three', 'four'], [...four, 'five'], four]) {
    const r = remapMarkers(markers, four, now);
    assert.equal(r.markers, markers); assert.equal(r.changed, false); assert.equal(r.ok, true);
  }
  // cannot be followed: markers kept, and the caller is told
  const lost = remapMarkers(markers, four, ['one', 'THREE', 'TWO', 'four']);
  assert.equal(lost.markers, markers); assert.equal(lost.ok, false); assert.equal(lost.changed, false);
  // a marker with no text yet: it stays when its line is typed, and moves with the text otherwise
  const ahead = { front: [at(1, 0.1), at(2, 0.2), at(3, 0.3)], back: [] };
  assert.equal(remapMarkers(ahead, [], ['one']).markers, ahead);
  assert.equal(remapMarkers(ahead, ['one'], ['one', 'two']).markers, ahead);
  assert.deepEqual(remapMarkers(ahead, ['one', 'two'], ['two']).markers.front.map((m) => m.n), [1, 2]);
  assert.deepEqual(remapMarkers(ahead, ['one', 'two'], ['zero', 'one', 'two']).markers.front.map((m) => m.n), [2, 3, 4]);
  // no two markers ever share a number, and odd input is survived
  const all = remapMarkers({ front: [at(1, 0), at(2, 0), at(5, 0)], back: [at(3, 0)] }, four, ['one']);
  const ns = [...all.markers.front, ...all.markers.back].map((m) => m.n);
  assert.equal(new Set(ns).size, ns.length);
  assert.equal(remapMarkers(null, four, ['one']).changed, false);
  assert.deepEqual(remapMarkers({ front: [{ n: 'x', x: 0, y: 0 }, null], back: 7 }, four, ['one']).markers.front, [{ n: 'x', x: 0, y: 0 }, null]);
});

test('F15 parsePack keeps the "estimated by AI" flags as true or false, and adds none to a pack that has none', () => {
  const p = newPack();
  assert.ok(!('aiMeasurements' in parsePack(serializePack(p))) && !('measurementsConfirmed' in parsePack(serializePack(p))));
  const flagged = parsePack(serializePack({ ...p, aiMeasurements: true, measurementsConfirmed: false }));
  assert.equal(flagged.aiMeasurements, true); assert.equal(flagged.measurementsConfirmed, false);
  const odd = parsePack(serializePack({ ...p, aiMeasurements: 'yes', measurementsConfirmed: { toString: 1 } }));
  assert.equal(odd.aiMeasurements, false); assert.equal(odd.measurementsConfirmed, false);
});

// ---------------------------------------------------------------- review fixes G1 to G7

// What the form stores for a length typed in inches: centimetres to 4 decimals.
const inToStored = (inches) => Math.round(toCm(inches) * 1e4) / 1e4;
const asInches = (row, sizes) => sizes.map((s) => fmt(toInches(row.values[s]), 'in'));

test('G1 grading in inches is exact: 20 in with steps 0.125 / 0.125 / 0.25 in gives 20.125, 20.25, 20.50', () => {
  const sizes = ['M', 'L', 'XL', '2XL'];
  const row = { values: { M: String(inToStored(20)) }, manual: { M: true }, steps: { L: inToStored(0.125), XL: inToStored(0.125), '2XL': inToStored(0.25) } };
  const g = gradeRow(row, sizes, 'M');
  assert.deepEqual(asInches(g, sizes), ['20.00', '20.125', '20.25', '20.50']);
  assert.deepEqual(g.values, { M: '50.8', L: '51.1175', XL: '51.435', '2XL': '52.07' });
  assert.deepEqual(gradeIssues(row, sizes, 'M'), []);
});
test('G1 grading in inches: 21.375 in with a 1 in step gives 22.375 and 23.375; a 0.375 in step is exact up and down', () => {
  const sizes = ['S', 'M', 'L', 'XL'];
  const one = gradeRow({ values: { M: String(inToStored(21.375)) }, manual: { M: true }, steps: { M: inToStored(1), L: inToStored(1), XL: inToStored(1) } }, sizes, 'M');
  assert.deepEqual(asInches(one, sizes), ['20.375', '21.375', '22.375', '23.375']);
  const eighths = gradeRow({ values: { M: String(inToStored(20)) }, manual: { M: true }, steps: { M: inToStored(0.375), L: inToStored(0.375), XL: inToStored(0.375) } }, sizes, 'M');
  assert.deepEqual(asInches(eighths, sizes), ['19.625', '20.00', '20.375', '20.75']);
  // the CSV prints the same numbers
  const p = newPack(); p.unit = 'in'; p.header.sizeRange = sizes.join(', '); p.rows = [{ letter: 'A', name: 'CHEST', tol: String(inToStored(0.25)), ...eighths }];
  assert.equal(measurementsCsv(p).split('\r\n')[1], 'A,CHEST,0.25,19.625,20.00,20.375,20.75');
});
test('G1 grading in centimetres is unchanged, and a graded value is stored to at most 4 decimals', () => {
  const a = gradeRow({ values: { M: '54' }, manual: { M: true }, steps: { L: 2 } }, ['M', 'L'], 'M');
  assert.equal(a.values.L, '56'); assert.equal(fmt(a.values.L, 'cm'), '56.0');
  const b = gradeRow({ values: { M: '54.25' }, manual: { M: true }, steps: { L: 1.5 } }, ['M', 'L'], 'M');
  assert.equal(b.values.L, '55.75'); assert.equal(fmt(b.values.L, 'cm'), '55.75');
  const c = gradeRow({ values: { M: '0.1' }, manual: { M: true }, steps: { L: 0.2, XL: 1 / 3 } }, ['M', 'L', 'XL'], 'M');
  assert.deepEqual(c.values, { M: '0.1', L: '0.3', XL: '0.6333' });
  assert.equal(fmt(c.values.XL, 'cm'), '0.63');
});

const twoColourways = () => { const p = newPack(); p.header.styleNumber = 'CZ-2';
  p.colourways = [{ id: 'blk', name: 'Black', colours: [] }, { id: 'red', name: 'Red', colours: [] }]; return p; };

test('G2 a colourway issued with no quantities and no price is frozen with the price null, never 0', () => {
  const p = twoColourways();
  const d = newPO(p, 'PO-1'); d.qty = { blk: { M: '100' } }; d.price = { blk: '12.5' };
  const po = issuePO(d, p);
  assert.equal(po.snapshot.price.blk, 12.5);
  assert.equal(po.snapshot.price.red, null);
  assert.ok(Object.hasOwn(po.snapshot.price, 'red'));
  assert.equal(poView(po, p).price.red, null);
  const t = poTotals(po, p);
  assert.deepEqual([t.units, t.amount, t.byColourway.red.units, t.byColourway.red.amount, t.invalid.length], [100, 1250, 0, 0, 0]);
  // the null survives being stored in a pack file and read back
  p.pos = [po];
  const back = parsePack(serializePack(p));
  assert.equal(back.pos[0].snapshot.price.red, null);
  assert.deepEqual(back.pos[0], po);
  assert.equal(mergeIssued(back, [po]).changed, false);
});
test('G2 "Duplicate as new draft" copies only prices that were typed; the copy cannot be issued with quantities and no price', () => {
  const p = twoColourways();
  const d = newPO(p, 'PO-1'); d.qty = { blk: { M: '100' } }; d.price = { blk: '12.5' }; d.manufacturer = 'Northside';
  const issued = issuePO(d, p); p.pos = [issued];
  const copy = duplicatePO(issued, p, 'PO-2');
  assert.equal(copy.status, 'draft'); assert.equal(copy.number, 'PO-2'); assert.equal(copy.manufacturer, 'Northside'); assert.notEqual(copy.id, issued.id);
  assert.deepEqual(copy.price, { blk: 12.5 });
  assert.ok(!Object.hasOwn(copy.price, 'red'));
  assert.deepEqual(copy.qty.blk, issued.snapshot.qty.blk);
  copy.qty.red = { M: '500' };
  assert.throws(() => issuePO(copy, p), { message: 'Enter a unit price for every colourway that has quantities first.' });
  copy.price.red = '9';
  assert.equal(issuePO(copy, p).snapshot.price.red, 9);
  // a draft is copied the same way: a blank price stays blank, the copy shares nothing with the original
  const draft = newPO(p, 'PO-3'); draft.qty = { red: { L: '5' } }; draft.price = { blk: ' ', red: '7' };
  const again = duplicatePO(draft, p, 'PO-4');
  assert.deepEqual(again.price, { red: '7' });
  again.qty.red.L = '6'; assert.equal(draft.qty.red.L, '5');
  // an order frozen by the earlier version holds 0 where nothing was typed: that 0 is not copied
  const old = JSON.parse(JSON.stringify(issued)); old.snapshot.price.red = 0;
  assert.deepEqual(duplicatePO(old, p, 'PO-5').price, { blk: 12.5 });
});
test('H6 zeroNeverTyped: only an issued order\'s frozen 0 whose own price field is empty; a typed 0, a null, a real price and a draft are not', () => {
  const p = twoColourways();
  const d = newPO(p, 'PO-1'); d.qty = { blk: { M: '100' } }; d.price = { blk: '12.5' };
  const issued = issuePO(d, p);
  assert.equal(zeroNeverTyped(issued, 'red'), false, 'a missing price frozen as null');
  assert.equal(zeroNeverTyped(issued, 'blk'), false, 'a real price');
  const old = JSON.parse(JSON.stringify(issued)); old.snapshot.price.red = 0;
  assert.equal(zeroNeverTyped(old, 'red'), true, 'frozen as 0 by the earlier version, never typed');
  assert.equal(zeroNeverTyped(old, 'blk'), false);
  assert.equal(zeroNeverTyped(old, 'nobody'), false);
  const typed = JSON.parse(JSON.stringify(old)); typed.price.red = '0';
  assert.equal(zeroNeverTyped(typed, 'red'), false, 'a 0 that was typed');
  const draft = newPO(p, 'PO-2'); draft.price = { red: 0 };
  assert.equal(zeroNeverTyped(draft, 'red'), false, 'a draft');
  assert.equal(zeroNeverTyped(null, 'red'), false);
  // it is the test duplicatePO uses
  assert.ok(!Object.hasOwn(duplicatePO(old, p, 'PO-3').price, 'red'));
  assert.equal(duplicatePO(typed, p, 'PO-4').price.red, 0);
});
test('G2 a typed price of exactly 0 with quantities is reported by zeroPriced, frozen as 0 and copied as typed', () => {
  const p = twoColourways(); p.colourways.push({ id: 'x', name: ' ', colours: [] });
  const d = newPO(p, 'PO-1'); d.qty = { blk: { M: '10' }, red: { M: '5' }, x: { L: '1' } }; d.price = { blk: '12.5', red: '0', x: 0 };
  assert.deepEqual(zeroPriced(d, p), ['Red', 'Colourway 3']);
  const po = issuePO(d, p);
  assert.equal(po.snapshot.price.red, 0);
  assert.equal(fmtUnitPrice(po.snapshot.price.red), '0.00');
  assert.deepEqual(zeroPriced(po, p), [], 'an issued order is not asked about again');
  assert.equal(duplicatePO(po, p, 'PO-2').price.red, 0);
  // 0 with no quantities, a missing price and an unreadable one are not "a price of 0"
  const e = newPO(p, 'PO-3'); e.qty = { blk: { M: '10' }, x: { M: 'abc' } }; e.price = { red: '0', x: '0' };
  assert.deepEqual(zeroPriced(e, p), []);
  assert.deepEqual(zeroPriced(null, null), []);
});

test('G6 the duplicate-number check ignores all white space and case; sharedIssuedNumber names a number two issued orders share', () => {
  const p = twoColourways();
  const mk = (number) => { const d = newPO(p, number); d.qty = { blk: { M: '1' } }; d.price = { blk: '1' }; return d; };
  const first = issuePO(mk('PO-1 -01'), p); p.pos = [first];
  for (const n of ['po-1-01', ' P O - 1 - 0 1 ', 'PO-1\t-01', 'Po-1 -01']) assert.throws(() => issuePO(mk(n), p), { message: 'Another issued purchase order already uses this number.' }, n);
  const other = issuePO(mk('PO-1-02'), p);
  assert.equal(sharedIssuedNumber({ ...p, pos: [first, other] }), '');
  const twin = { ...other, number: 'po-1-01' };
  assert.equal(sharedIssuedNumber({ ...p, pos: [first, other, twin] }), 'PO-1 -01');
  assert.equal(sharedIssuedNumber({ ...p, pos: [first, mk('po-1-01')] }), '', 'a draft with the same number is not an issued order');
  assert.equal(sharedIssuedNumber({ ...p, pos: [{ ...first, number: '' }, { ...other, number: ' ' }] }), '');
  assert.equal(sharedIssuedNumber(null), '');
});

test('G7 draftPrices lists the drafts that hold a typed price for a colourway, with or without quantities', () => {
  const p = twoColourways();
  const a = newPO(p, 'PO-A'); a.price = { blk: '12.5' };
  const b = newPO(p, ''); b.price = { blk: 0, red: '  ' }; b.qty = { red: { M: '3' } };
  const c = newPO(p, 'PO-C'); c.qty = { blk: { M: '1' } }; c.price = { blk: '4' };
  p.pos = [a, b, issuePO(c, p)];
  assert.deepEqual(draftPrices(p, 'blk'), { orders: ['PO-A', 'no number'] });
  assert.deepEqual(draftPrices(p, 'red'), { orders: [] });
  assert.deepEqual(draftPrices(p, 'nope'), { orders: [] });
  assert.deepEqual(draftPrices(null, 'blk'), { orders: [] });
  assert.equal(draftUnits(p, { colourwayId: 'blk' }).units, 0, 'no quantities in a draft, yet a price is there to lose');
});

// R4: a thin band of a strong colour on a dark garment is too small to be a dominant colour.
function garmentPixels(parts, size = 200) {
  // parts: [[share of the garment, [r, g, b]], ...]; the garment is the middle half of a white picture.
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  const from = Math.floor(size * size / 4);
  const garment = Math.floor(size * size / 2);
  let at = from;
  for (const [share, rgb] of parts) {
    const n = Math.round(garment * share);
    for (let i = 0; i < n; i++, at++) px.set([...rgb, 255], at * 4);
  }
  assert.equal(at, from + garment, 'the parts fill the garment');
  return px;
}
test('dominantColours: a small strongly saturated patch is reported as the accent', () => {
  const px = garmentPixels([[0.97, [12, 12, 14]], [0.02, [58, 60, 64]], [0.01, [0x10, 0x30, 0xe0]]]);
  const found = dominantColours(px, 200, 200, 4, { minShare: 0.02, accent: true });
  assert.deepEqual(found.map((c) => c.hex), ['#0c0c0e', '#3a3c40', '#1030e0']);
  assert.deepEqual(found.map((c) => !!c.accent), [false, false, true]);
  assert.ok(Math.abs(found[2].share - 0.01) < 1e-9);
  assert.ok(!('accent' in found[0]), 'dominant colours carry no accent key');
  const [l, a, b] = hexToLab(found[2].hex);
  assert.ok(b < -60 && Math.hypot(a, b) > 50 && l > 20, 'the accent is the blue');
  // callers that do not ask get what they always got
  assert.ok(dominantColours(px, 200, 200, 4, { minShare: 0.02 }).every((c) => !c.accent));
  assert.deepEqual(dominantColours(px, 200, 200).map((c) => Object.keys(c)), [['hex', 'share'], ['hex', 'share'], ['hex', 'share']]);
  // 0.3% of the garment is enough; less is noise
  const thin = garmentPixels([[0.997, [12, 12, 14]], [0.003, [0x10, 0x30, 0xe0]]]);
  assert.deepEqual(dominantColours(thin, 200, 200, 4, { minShare: 0.02, accent: true }).map((c) => [c.hex, !!c.accent]), [['#0c0c0e', false], ['#1030e0', true]]);
  const speck = garmentPixels([[0.998, [12, 12, 14]], [0.002, [0x10, 0x30, 0xe0]]]);
  assert.deepEqual(dominantColours(speck, 200, 200, 4, { minShare: 0.02, accent: true }), [{ hex: '#0c0c0e', share: 0.998 }]);
});
test('dominantColours: no accent without a saturated region, at most one, and never a shade of a dominant colour', () => {
  const grey = garmentPixels([[0.97, [12, 12, 14]], [0.02, [58, 60, 64]], [0.01, [150, 150, 152]]]);
  const g = dominantColours(grey, 200, 200, 4, { minShare: 0.02, accent: true });
  assert.deepEqual(g.map((c) => c.hex), ['#0c0c0e', '#3a3c40']);
  assert.ok(g.every((c) => !c.accent));
  // two saturated patches: only the more common one
  const two = garmentPixels([[0.97, [12, 12, 14]], [0.02, [0x10, 0x30, 0xe0]], [0.01, [220, 20, 30]]]);
  const t = dominantColours(two, 200, 200, 4, { minShare: 0.05, accent: true });
  assert.deepEqual(t.map((c) => [c.hex, !!c.accent]), [['#0c0c0e', false], ['#1030e0', true]]);
  // a saturated garment: a slightly different shade of its main colour is not an accent
  const red = garmentPixels([[0.99, [200, 0, 0]], [0.01, [214, 18, 12]]]);
  assert.ok(dominantColours(red, 200, 200, 4, { minShare: 0.02, accent: true }).every((c) => !c.accent));
  // a saturated colour that is already one of the dominant colours is not repeated
  const big = garmentPixels([[0.7, [12, 12, 14]], [0.3, [0x10, 0x30, 0xe0]]]);
  assert.deepEqual(dominantColours(big, 200, 200, 4, { minShare: 0.02, accent: true }).map((c) => [c.hex, !!c.accent]), [['#0c0c0e', false], ['#1030e0', false]]);
  // the accent's shades are counted together
  const shaded = garmentPixels([[0.99, [12, 12, 14]], [0.002, [0x10, 0x30, 0xe0]], [0.002, [0x18, 0x38, 0xd0]], [0.006, [10, 10, 12]]]);
  const sh = dominantColours(shaded, 200, 200, 4, { minShare: 0.02, accent: true });
  assert.equal(sh.length, 2); assert.equal(sh[1].accent, true); assert.ok(Math.abs(sh[1].share - 0.004) < 1e-9);
  assert.deepEqual(dominantColours(new Uint8ClampedArray(400).fill(255), 10, 10, 4, { accent: true }), [{ hex: '#ffffff', share: 1 }]);
  assert.deepEqual(dominantColours(new Uint8ClampedArray(0), 0, 0, 4, { accent: true }), []);
});
