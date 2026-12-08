'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildScorecard, median, renderReport } = require('../scorecard');

const NOW = new Date('2026-12-20T12:00:00Z');
const ago = h => new Date(NOW.getTime() - h * 3.6e6).toISOString();
let n = 0;
function vid(pillar, views, ageH = 80, extra = {}) {
  const id = `v${++n}`;
  return {
    snap: { date: '2026-12-20', videoId: id, title: `T ${id}`, published: ago(ageH), views, likes: 0 },
    plan: { date: '', time: '', pillar, title: `T ${id}`, hook: 'h', subscribe_reason: 's', campaign_tag: '', video_id: id, format: extra.format || '' },
  };
}
const build = (vs, o = {}) => buildScorecard({ snapshots: vs.map(v => v.snap), plan: vs.map(v => v.plan), now: NOW, ...o });

test('median', () => {
  assert.strictEqual(median([]), null);
  assert.strictEqual(median([1, 3]), 2);
  assert.strictEqual(median([5, 1, 3]), 3);
});

test('two planned videos: not enough data everywhere', () => {
  const sc = build([vid('fitness50', 10), vid('watchman', 20)]);
  for (const p of Object.values(sc.pillars)) assert.strictEqual(p.verdict, 'not enough data');
});

test('SCALE, BELOW and KILL', () => {
  const vs = [vid('fitness50', 100), vid('fitness50', 120), vid('fitness50', 140), vid('watchman', 10), vid('watchman', 20), vid('watchman', 30)];
  const sc = build(vs);
  assert.strictEqual(sc.baseline, 65);
  assert.strictEqual(sc.pillars.fitness50.verdict, 'SCALE');
  assert.strictEqual(sc.pillars.watchman.verdict, 'BELOW');
  assert.strictEqual(build(vs, { previous: { watchman: 'BELOW' } }).pillars.watchman.verdict, 'KILL');
});

test('Shorts under 72h are left out', () => {
  const sc = build([vid('collection', 50, 48)]);
  assert.strictEqual(sc.baseline, null);
  assert.strictEqual(sc.pillars.collection.count, 0);
});

test('all counted views zero: no verdicts', () => {
  const sc = build([vid('fitness50', 0), vid('fitness50', 0), vid('fitness50', 0)]);
  assert.strictEqual(sc.baseline, 0);
  assert.strictEqual(sc.pillars.fitness50.verdict, 'not enough data');
});

test('left-feed and unlisted states, delta', () => {
  const a = { date: '2026-12-13', videoId: 'a', title: 'A', published: ago(200), views: 7, likes: 0 };
  const b1 = { date: '2026-12-13', videoId: 'b', title: 'B', published: ago(200), views: 1, likes: 0 };
  const b2 = { ...b1, date: '2026-12-20', views: 4 };
  const one = buildScorecard({ snapshots: [a, b1], now: NOW });
  assert.strictEqual(one.videos.find(v => v.videoId === 'a').delta, null);
  const sc = buildScorecard({ snapshots: [a, b1, b2], now: NOW });
  const va = sc.videos.find(v => v.videoId === 'a');
  assert.strictEqual(va.state, 'left-feed');
  assert.strictEqual(va.views, 7);
  assert.strictEqual(sc.videos.find(v => v.videoId === 'b').delta, 3);
  const st = buildScorecard({ snapshots: [a, b1, b2], status: [{ video_id: 'a', status: 'unlisted', date: '2026-12-15' }], now: NOW });
  assert.strictEqual(st.videos.find(v => v.videoId === 'a').state, 'unlisted');
});

test('format split and subscribers', () => {
  const sc = build([vid('fitness50', 10, 80, { format: 'ai' }), vid('watchman', 30, 80, { format: 'camera' })],
    { subs: [{ date: '2026-12-13', subscribers: '31' }, { date: '2026-12-20', subscribers: '40' }] });
  assert.deepStrictEqual(sc.formats, { ai: { count: 1, median: 10 }, camera: { count: 1, median: 30 } });
  assert.deepStrictEqual(sc.subscribers, { latest: 40, date: '2026-12-20', change: 9 });
  const md = renderReport(sc, '2026-12-20');
  assert.match(md, /Subscribers: 40/);
  assert.match(md, /## Gaps/);
});

test('missing subscribers prints n/a and a gap', () => {
  const sc = build([vid('fitness50', 1)]);
  assert.strictEqual(sc.subscribers.latest, null);
  assert.match(renderReport(sc, '2026-12-20'), /Subscribers: n\/a/);
});

test('stale newest snapshot is named in the gaps', () => {
  const sc = buildScorecard({ snapshots: [{ date: '2026-11-27', videoId: 'x', title: 'X', published: '2026-11-20T00:00:00Z', views: 1, likes: 0 }], now: NOW });
  assert.ok(sc.notes.some(n => /23 days old/.test(n)), sc.notes.join('\n'));
});

test('age is measured at snapshot time, not run time', () => {
  // Published 2026-12-18 00:00Z; snapshot 2026-12-19 (Detroit day starts 05:00Z) = 29h old, though run 10 days later.
  const snap = { date: '2026-12-19', videoId: 'a', title: 'A', published: '2026-12-18T00:00:00Z', views: 9, likes: 0 };
  const plan = [{ pillar: 'fitness50', title: 'A', video_id: 'a' }];
  const sc = buildScorecard({ snapshots: [snap], plan, now: new Date('2026-12-29T12:00:00Z') });
  assert.strictEqual(Math.round(sc.videos[0].ageHours), 29);
  assert.strictEqual(sc.baseline, null);
  const withFetch = buildScorecard({ snapshots: [{ ...snap, fetchedAt: '2026-12-21T06:00:00Z' }], plan, now: new Date('2026-12-29T12:00:00Z') });
  assert.strictEqual(withFetch.baseline, 9);
});

test('title fallback join, bad subs rows and file-sourced snapshot are reported', () => {
  const snap = { date: '2026-12-20', videoId: 'z', title: 'Knees at 55 #shorts', published: ago(200), views: 4, likes: 0, source: 'file:x.xml' };
  const sc = buildScorecard({ snapshots: [snap], plan: [{ pillar: 'fitness50', title: 'Knees at 55', video_id: '' }],
    subs: [{ date: '2026-12-20', subscribers: 'about 40' }], now: NOW });
  assert.strictEqual(sc.videos[0].pillar, 'fitness50');
  assert.strictEqual(sc.subscribers.latest, null);
  assert.ok(sc.notes.some(n => /subs\.csv skipped/.test(n)));
  assert.ok(sc.notes.some(n => /saved file \(x\.xml\)/.test(n)));
  assert.ok(!sc.notes.some(n => /not found in the feed/.test(n)));
});

test('CLI: same-day rerun does not turn BELOW into KILL', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { spawnSync } = require('child_process');
  const { toCsv } = require('../lib/csv');
  const { PLAN_HEADERS } = require('../lib/ledger');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));
  const now = Date.now(), snapDate = new Date(now).toISOString().slice(0, 10);
  const rows = [], plan = [];
  [['fitness50', 100], ['fitness50', 120], ['fitness50', 140], ['watchman', 10], ['watchman', 20], ['watchman', 30]].forEach(([p, v], i) => {
    rows.push({ date: snapDate, videoId: `c${i}`, title: `C ${i}`, published: new Date(now - 200 * 3.6e6).toISOString(), views: v, likes: 0, fetchedAt: new Date(now).toISOString() });
    plan.push({ pillar: p, title: `C ${i}`, video_id: `c${i}`, hook: 'h', subscribe_reason: 's' });
  });
  fs.writeFileSync(path.join(dir, 'snapshots.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'plan.csv'), toCsv(plan, PLAN_HEADERS));
  const ROOT = path.join(__dirname, '..', '..');
  const run = () => { const r = spawnSync(process.execPath, ['youtube/scorecard.js', '--dir', dir, '--out', out], { cwd: ROOT, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); return JSON.parse(fs.readFileSync(path.join(out, 'verdicts.json'), 'utf8')).verdicts; };
  assert.strictEqual(run().watchman, 'BELOW');
  assert.strictEqual(run().watchman, 'BELOW');
});
