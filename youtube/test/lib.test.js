'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseCsv, toCsv } = require('../lib/csv');
const { inShabbatWindow, detroitParts, detroitToDate } = require('../lib/shabbat');
const ledger = require('../lib/ledger');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));

test('csv round-trips commas, quotes and newlines', () => {
  const row = { a: 'x, "y"\nz', b: '1' };
  assert.deepStrictEqual(parseCsv(toCsv([row], ['a', 'b'])), [row]);
  assert.deepStrictEqual(parseCsv(''), []);
  assert.deepStrictEqual(parseCsv('a,b\r\n1,2\r\n'), [{ a: '1', b: '2' }]);
});

test('shabbat window, winter (EST)', () => {
  assert.strictEqual(inShabbatWindow(new Date('2026-11-27T22:00:00Z')), true); // Fri 17:00
  assert.strictEqual(inShabbatWindow(new Date('2026-11-27T21:59:00Z')), false); // Fri 16:59
  assert.strictEqual(inShabbatWindow(new Date('2026-11-29T02:59:00Z')), true); // Sat 21:59
  assert.strictEqual(inShabbatWindow(new Date('2026-11-29T03:00:00Z')), false); // Sat 22:00
});

test('shabbat window, summer (EDT)', () => {
  assert.strictEqual(inShabbatWindow(new Date('2026-07-03T21:00:00Z')), true); // Fri 17:00
  assert.strictEqual(inShabbatWindow(new Date('2026-07-03T20:59:00Z')), false);
  assert.strictEqual(inShabbatWindow(new Date('2026-07-05T01:59:00Z')), true); // Sat 21:59
  assert.strictEqual(inShabbatWindow(new Date('2026-07-05T02:00:00Z')), false);
});

test('detroit parts and wall-time conversion across DST', () => {
  assert.deepStrictEqual(detroitParts(new Date('2026-11-27T22:00:00Z')), { weekday: 5, hour: 17, minute: 0, ymd: '2026-11-27' });
  assert.strictEqual(detroitToDate('2026-12-04', '17:30').toISOString(), '2026-12-04T22:30:00.000Z');
  assert.strictEqual(detroitToDate('2026-07-03', '10:00').toISOString(), '2026-07-03T14:00:00.000Z');
  assert.strictEqual(detroitToDate('2026-11-01', '10:00').toISOString(), '2026-11-01T15:00:00.000Z'); // DST ends that morning
});

test('writeSnapshot replaces same-day rows', () => {
  const d = tmp();
  const e = [{ videoId: 'a', title: 'A', published: 'p', views: 1, likes: 0 }];
  ledger.writeSnapshot(d, '2026-12-08', e);
  ledger.writeSnapshot(d, '2026-12-08', e);
  ledger.writeSnapshot(d, '2026-12-09', e);
  const rows = ledger.readSnapshots(d);
  assert.strictEqual(rows.filter(r => r.date === '2026-12-08').length, 1);
  assert.strictEqual(rows.length, 2);
});

test('missing ledger files read as empty', () => {
  const d = tmp();
  assert.deepStrictEqual(ledger.readPlan(d), []);
  assert.deepStrictEqual(ledger.readStatus(d), []);
  assert.deepStrictEqual(ledger.readSubs(d), []);
  assert.deepStrictEqual(ledger.readSnapshots(d), []);
});
