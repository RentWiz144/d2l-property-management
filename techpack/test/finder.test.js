// Unit tests for the parts of Task 4 that are pure logic: matching measurement-finder results
// to rows, keeping dimension lines in step with rows, and numbering construction points.
//   node --test techpack/test/*.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchMeasurements, applyImport } from '../public/js/finder.js';
import { linesFor, syncLines, constructionPoints, removeMarker, nextMarkerNumber, AI_SEPARATOR } from '../public/js/overlay.js';
import { starterRows, newRow, reletter } from '../public/lib/pack.js';

const SIZES = ['S', 'M', 'L', 'XL'];
const rows = () => starterRows('not set', SIZES); // SHOULDER, SLEEVE, BODY LENGTH, CHEST WIDTH, HEM WIDTH, SLEEVE WIDTH

test('matchMeasurements matches case-insensitively and reports unmatched', () => {
  const r = rows();
  r[3].values.M = '52';
  const found = [
    { name: 'Chest Width', cm: 54, how: 'Straight across below the armhole' },
    { name: 'shoulder', cm: 46.5, how: 'Seam to seam' },
    { name: 'Hood depth', cm: 35, how: 'Top of hood to neck seam' },
  ];
  const { matches, unmatched } = matchMeasurements(found, r, 'M');
  assert.deepEqual(matches.map((m) => [m.rowId, m.name, m.old, m.new]), [
    [r[3].id, 'Chest Width', '52', '54'],
    [r[0].id, 'shoulder', '', '46.5'],
  ]);
  assert.deepEqual(unmatched, [{ name: 'Hood depth', cm: 35, how: 'Top of hood to neck seam' }]);
});

test('matchMeasurements: "chest" finds CHEST WIDTH, an exact name wins over a partial one', () => {
  const r = rows();
  const { matches, unmatched } = matchMeasurements([{ name: 'chest', cm: 50, how: '' }, { name: 'Sleeve width', cm: 20, how: '' }, { name: 'Sleeve length', cm: 62, how: '' }], r, 'M');
  assert.deepEqual(matches.map((m) => m.rowId), [r[3].id, r[5].id, r[1].id]);
  assert.deepEqual(unmatched, []);
});

test('matchMeasurements: a row takes one measurement; a width never goes into a length row', () => {
  const r = rows().slice(0, 3); // SHOULDER, SLEEVE, BODY LENGTH
  const { matches, unmatched } = matchMeasurements([
    { name: 'Body length', cm: 70, how: '' },
    { name: 'Body  LENGTH!', cm: 71, how: '' },
    { name: 'Body width', cm: 55, how: '' },
    { name: 'Width', cm: 9, how: '' },
  ], r, 'M');
  assert.deepEqual(matches.map((m) => [m.rowId, m.new]), [[r[2].id, '70']]);
  assert.deepEqual(unmatched.map((u) => u.name), ['Body  LENGTH!', 'Body width', 'Width']);
});

test('matchMeasurements survives junk input', () => {
  assert.deepEqual(matchMeasurements(null, null), { matches: [], unmatched: [] });
  assert.deepEqual(matchMeasurements([null, { name: '', cm: 5 }, { name: 'Hem', cm: 'abc' }, { name: 'Hem width', cm: NaN }], rows(), 'M'), { matches: [], unmatched: [] });
});

test('applyImport sets the chosen size as manual and re-grades only cells not typed by hand', () => {
  const r = rows();
  const chest = r[3]; // step 2.5
  chest.values = { S: '49', M: '52', L: '99', XL: '57' };
  chest.manual = { L: true };
  const { matches } = matchMeasurements([{ name: 'Chest width', cm: 54, how: '' }], r, 'M');
  const out = applyImport(r, SIZES, 'M', matches, []);
  const got = out.rows[3];
  assert.equal(got.values.M, '54');
  assert.equal(got.manual.M, true);
  assert.equal(got.values.S, '51.5', 'graded down from the imported size');
  assert.equal(got.values.L, '99', 'hand-entered cell kept');
  assert.equal(got.values.XL, '101.5', 'the chain carries on from the hand-entered cell');
  assert.equal(r[3].values.M, '52', 'input rows are not changed');
  assert.deepEqual(out.issues, []);
});

test('applyImport reports cells grading had to leave empty, and adds chosen new rows ungraded', () => {
  const r = rows();
  delete r[3].steps.XL;
  const { matches, unmatched } = matchMeasurements([{ name: 'Chest width', cm: 54, how: '' }, { name: 'Hood depth', cm: 35, how: 'x' }], r, 'M');
  const out = applyImport(r, SIZES, 'M', matches, unmatched);
  assert.equal(out.rows[3].values.XL, undefined);
  assert.deepEqual(out.issues, [{ letter: 'D', name: 'CHEST WIDTH', size: 'XL', reason: 'no step' }]);
  assert.equal(out.rows.length, 7);
  const added = out.rows[6];
  assert.equal(added.letter, 'G');
  assert.equal(added.name, 'HOOD DEPTH');
  assert.deepEqual(added.values, { M: '35' });
  assert.deepEqual(added.manual, { M: true });
});

test('linesFor: one line per row, inside the image, no two on top of each other', () => {
  const r = starterRows('pants', SIZES); // 14 rows
  const lines = linesFor({ rows: r, lines: { front: [] } }, 'front');
  assert.deepEqual(lines.map((l) => l.letter), r.map((x) => x.letter));
  assert.deepEqual(lines.map((l) => l.rowId), r.map((x) => x.id));
  for (const l of lines) for (const k of ['x1', 'y1', 'x2', 'y2']) assert.ok(l[k] > 0.02 && l[k] < 0.98, `${k}=${l[k]}`);
  const ys = lines.map((l) => l.y1.toFixed(3));
  assert.equal(new Set(ys).size, ys.length);
});

test('lines follow their row through add, delete and re-letter; moved lines keep their place', () => {
  let pack = { rows: rows(), flats: { front: { dataUrl: 'data:image/png;base64,AA' }, back: null }, lines: { front: [], back: [] } };
  syncLines(pack);
  assert.equal(pack.lines.front.length, 6);
  assert.equal(pack.lines.back.length, 0, 'no flat, no lines');
  // the user moves line C
  pack.lines.front[2] = { ...pack.lines.front[2], x1: 0.11, y1: 0.22, x2: 0.33, y2: 0.44 };
  const cId = pack.rows[2].id;
  // delete row B: C becomes B and keeps its position
  pack.rows = reletter(pack.rows.filter((_, i) => i !== 1));
  syncLines(pack);
  assert.equal(pack.lines.front.length, 5);
  const moved = pack.lines.front.find((l) => l.rowId === cId);
  assert.deepEqual([moved.letter, moved.x1, moved.y1, moved.x2, moved.y2], ['B', 0.11, 0.22, 0.33, 0.44]);
  // add a row: it gets a line that is not on top of another
  pack.rows = reletter([...pack.rows, newRow('', 'F', SIZES)]);
  syncLines(pack);
  assert.equal(pack.lines.front.length, 6);
  const ys = pack.lines.front.map((l) => l.y1);
  const last = ys[ys.length - 1];
  assert.ok(ys.slice(0, -1).every((y) => Math.abs(y - last) > 0.02), `new line at ${last} among ${ys}`);
});

test('linesFor reads lines saved by letter only, and clamps positions', () => {
  const r = rows();
  const lines = linesFor({ rows: r, lines: { front: [{ letter: 'B', x1: -1, y1: 0.5, x2: 2, y2: 0.5 }] } }, 'front');
  assert.deepEqual([lines[1].x1, lines[1].x2, lines[1].rowId], [0, 1, r[1].id]);
});

test('constructionPoints numbers the lines in order and skips the AI separator', () => {
  const text = `Twin needle hem\n\n${AI_SEPARATOR}\n  Bartack pocket corners \n`;
  assert.deepEqual(constructionPoints(text), ['Twin needle hem', 'Bartack pocket corners']);
  assert.deepEqual(constructionPoints(null), []);
});

test('nextMarkerNumber is the lowest number not yet on either photo', () => {
  assert.equal(nextMarkerNumber({ front: [], back: [] }), 1);
  assert.equal(nextMarkerNumber({ front: [{ n: 1, x: 0, y: 0 }, { n: 3, x: 0, y: 0 }], back: [{ n: 2, x: 0, y: 0 }] }), 4);
  assert.equal(nextMarkerNumber({ front: [{ n: 2, x: 0, y: 0 }], back: [] }), 1);
});

test('removeMarker renumbers the later markers and keeps every remaining marker with its text', () => {
  const pack = {
    constructionText: 'one\ntwo\nthree\nfour',
    markers: { front: [{ n: 1, x: 0.1, y: 0.1 }, { n: 2, x: 0.2, y: 0.2 }], back: [{ n: 3, x: 0.3, y: 0.3 }] },
  };
  removeMarker(pack, 2);
  assert.deepEqual(pack.markers.front, [{ n: 1, x: 0.1, y: 0.1 }]);
  assert.deepEqual(pack.markers.back, [{ n: 2, x: 0.3, y: 0.3 }]);
  // "three" is still beside the marker that was 3 and is now 2; "two" lost its marker and goes last
  assert.deepEqual(constructionPoints(pack.constructionText), ['one', 'three', 'four', 'two']);
});
