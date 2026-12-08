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
