'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFeed } = require('../lib/feed');
const { findDuplicates, checkTitle } = require('../dedupe');
const { runSnapshot } = require('../snapshot');
const ledger = require('../lib/ledger');

const FIX = path.join(__dirname, 'fixtures', 'feed-2026-11-27.xml');
const xml = fs.readFileSync(FIX, 'utf8');
const entries = parseFeed(xml);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'yt-'));
const ROOT = path.join(__dirname, '..', '..');

test('fixture groups 6 / 5 / 3 / 1 and keeps the right videos', () => {
  const g = findDuplicates(entries);
  assert.deepStrictEqual(g.map(x => x.unlist.length), [5, 4, 2]);
  assert.deepStrictEqual(g.map(x => x.keep.videoId), ['ruHWMG4ebgA', 'womtwBjKzyk', 'wtVLkMRajSk']);
});

test('checkTitle against uploads and plan', () => {
  assert.strictEqual(checkTitle('THE PLUM FORMULA | ChoZen Tribal Sherpa #shorts', entries, []).ok, false);
  assert.strictEqual(checkTitle('Why Judah Leads', entries, []).ok, true);
  assert.strictEqual(checkTitle('Why Judah Leads', [], [{ title: 'why judah leads!' }]).ok, false);
});

test('runSnapshot refuses an empty feed and writes nothing', () => {
  const d = tmp();
  assert.throws(() => runSnapshot({ xml: '<feed></feed>', date: '2026-12-08', dir: d }), /no entries/);
  assert.deepStrictEqual(fs.readdirSync(d), []);
});

test('runSnapshot writes 15 rows from the fixture', () => {
  const d = tmp();
  assert.strictEqual(runSnapshot({ xml, date: '2026-12-08', dir: d }), 15);
  assert.strictEqual(ledger.readSnapshots(d).length, 15);
});

test('CLI --check exits 2 on a duplicate, 0 on a new title', () => {
  const d = tmp();
  runSnapshot({ xml, date: '2026-12-08', dir: d });
  const dup = spawnSync(process.execPath, ['youtube/dedupe.js', '--check', 'The Plum Formula | ChoZen Tribal Sherpa', '--dir', d], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(dup.status, 2, dup.stdout + dup.stderr);
  const ok = spawnSync(process.execPath, ['youtube/dedupe.js', '--check', 'A brand new title', '--dir', d], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0);
});

test('CLI snapshot --file works and exits 1 on an empty file', () => {
  const d = tmp();
  const r = spawnSync(process.execPath, ['youtube/snapshot.js', '--file', FIX, '--dir', d], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const empty = path.join(tmp(), 'e.xml');
  fs.writeFileSync(empty, '<feed></feed>');
  const d2 = tmp();
  const bad = spawnSync(process.execPath, ['youtube/snapshot.js', '--file', empty, '--dir', d2], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  assert.deepStrictEqual(fs.readdirSync(d2), []);
});

test('CLI snapshot --date labels a saved feed; refused without --file', () => {
  const d = tmp();
  const r = spawnSync(process.execPath, ['youtube/snapshot.js', '--file', FIX, '--date', '2026-11-27', '--dir', d], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(ledger.readSnapshots(d).every(x => x.date === '2026-11-27'));
  // Must refuse before any network call: fetch is replaced so a live request would show up in stderr.
  const code = "globalThis.fetch=()=>{throw new Error('NETWORK USED')};require('./youtube/snapshot.js').main(['--date','2026-11-27','--dir',process.argv[1]]).then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)})";
  const bad = spawnSync(process.execPath, ['-e', code, tmp()], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  assert.doesNotMatch(bad.stderr, /NETWORK USED/);
  assert.match(bad.stderr, /only allowed with --file/);
});

test('CLI --check ignores the own plan row of the title in any spelling', () => {
  const d = tmp();
  ledger.writePlan(d, [{ date: '2026-12-13', time: '10:00', pillar: 'fitness50', title: 'Knees at 55', hook: 'h', subscribe_reason: 's' }]);
  const r = spawnSync(process.execPath, ['youtube/dedupe.js', '--check', 'knees at 55!', '--dir', d], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
});

test('snapshot rows record their source', () => {
  const d = tmp();
  runSnapshot({ xml, date: '2026-11-27', dir: d, source: 'file:f.xml' });
  assert.ok(ledger.readSnapshots(d).every(r => r.source === 'file:f.xml' && !('fetchedAt' in r)));
});
