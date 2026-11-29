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
import { newPO, poTotals, issuePO, poView, parseQty, parseMoney } from '../public/lib/po.js';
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
  const d=newPO(p,'PO-001'); d.qty={c1:{M:1}};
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
  assert.deepEqual(inch.split('\r\n')[1].split(',').slice(3), ['', 'n/a', '4.92', '21.26', '', '', '']);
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
  assert.deepEqual(files.sort(), ['colour-ref.js', 'colour.js', 'csv.js', 'grading.js', 'pack.js', 'po.js', 'units.js']);
  for (const f of files) {
    const src = readFileSync(dir + f, 'utf8');
    assert.doesNotMatch(src, /node:|\brequire\(|\bprocess\.|\bBuffer\b|\b__dirname\b|from ['"](fs|path|crypto|os|util)['"]/, f);
    for (const m of src.matchAll(/from ['"]([^'"]+)['"]/g)) assert.match(m[1], /^\.\/[a-z-]+\.js$/, `${f} imports ${m[1]}`);
  }
});
