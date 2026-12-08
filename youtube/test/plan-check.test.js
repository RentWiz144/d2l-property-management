'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkPlan } = require('../plan-check');

const row = (o) => ({ date: '', time: '10:00', pillar: 'fitness50', title: '', hook: 'h', subscribe_reason: 's', campaign_tag: '', video_id: '', format: '', ...o });
// Mon 2026-12-07 .. Thu 2026-12-10, Sun 2026-12-13
const clean = () => [
  row({ date: '2026-12-07', pillar: 'fitness50', title: 'Knees at 55' }),
  row({ date: '2026-12-08', pillar: 'watchman', title: 'Deuteronomy 28 in plain words' }),
  row({ date: '2026-12-09', pillar: 'collection', title: 'Why fringes on every top' }),
  row({ date: '2026-12-10', pillar: 'fitness50', title: 'Grip strength after 50' }),
  row({ date: '2026-12-13', pillar: 'product', title: 'Tribal Sherpa, made to order' }),
];
const rules = p => p.map(x => x.rule);

test('clean plan passes', () => assert.deepStrictEqual(checkPlan(clean(), []), []));

test('shabbat: Friday 17:30 flagged, 16:30 not; Saturday 21:30 flagged, 22:00 not', () => {
  const at = (date, time) => { const p = clean(); p[0] = { ...p[0], date, time }; return rules(checkPlan(p, [])); };
  assert.deepStrictEqual(at('2026-12-04', '17:30'), ['shabbat']);
  assert.deepStrictEqual(at('2026-12-04', '16:30'), []);
  assert.deepStrictEqual(at('2026-12-05', '21:30'), ['shabbat']);
  assert.deepStrictEqual(at('2026-12-05', '22:00'), []);
});

test('cadence', () => {
  const p = clean(); p[1].date = p[0].date;
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['cadence']);
});

test('mix', () => {
  const p = clean(); p[3].pillar = 'product';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['mix']);
});

test('title-length', () => {
  const p = clean(); p[0].title = 'x'.repeat(61);
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['title-length']);
  p[0].title = 'x'.repeat(60);
  assert.deepStrictEqual(rules(checkPlan(p, [])), []);
});

test('duplicate within plan and against uploads', () => {
  const p = clean(); p[1].title = 'knees at 55!';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['duplicate']);
  const q = clean();
  assert.deepStrictEqual(rules(checkPlan(q, [{ videoId: 'v', title: 'Knees at 55 #shorts' }])), ['duplicate']);
  q[0].video_id = 'v'; // already posted: its own upload is not a duplicate
  assert.deepStrictEqual(rules(checkPlan(q, [{ videoId: 'v', title: 'Knees at 55 #shorts' }])), []);
});

test('pillar', () => {
  const p = clean().concat(row({ date: '2026-12-14', pillar: 'watchman', title: 'Who are the twelve tribes' })); p[0].pillar = 'authority';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['pillar']);
});

test('missing', () => {
  const p = clean(); p[0].hook = ' ';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['missing']);
});

test('format', () => {
  const p = clean(); p[0].format = 'camera';
  assert.deepStrictEqual(rules(checkPlan(p, [])), []);
  p[0].format = 'video';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['format']);
});

test('impossible dates and times are rejected', () => {
  const p = clean(); p[0].time = '99:99';
  assert.deepStrictEqual(rules(checkPlan(p, [])), ['missing']);
  const q = clean(); q[0].date = '2026-02-30';
  assert.deepStrictEqual(rules(checkPlan(q, [])), ['missing']);
});

test('CLI exit codes', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { spawnSync } = require('child_process');
  const { writePlan } = require('../lib/ledger');
  const ROOT = path.join(__dirname, '..', '..');
  const run = d => spawnSync(process.execPath, ['youtube/plan-check.js', '--dir', d], { cwd: ROOT, encoding: 'utf8' }).status;
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));
  assert.strictEqual(run(empty), 2);
  const good = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));
  writePlan(good, clean());
  assert.strictEqual(run(good), 0);
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));
  const p = clean(); p[0].time = '17:30'; p[0].date = '2026-12-04';
  writePlan(bad, p);
  assert.strictEqual(run(bad), 2);
});
