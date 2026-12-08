#!/usr/bin/env node
'use strict';
// Weekly scorecard from the ledger. Writes youtube/reports/<today>.md and verdicts.json.
// Usage: node youtube/scorecard.js [--dir <ledger>] [--out <reports dir>]
// Every number printed is read from a ledger file. Missing data prints as n/a.
const fs = require('fs');
const path = require('path');
const { normalizeTitle } = require('./lib/feed');
const { detroitParts, detroitToDate } = require('./lib/shabbat');
const ledger = require('./lib/ledger');

const MIN_AGE_HOURS = 72;
const MIN_COUNT = 3;
const SCALE_AT = 1.25;

function median(nums) {
  const a = nums.filter(n => typeof n === 'number' && Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function buildScorecard({ snapshots, plan = [], status = [], subs = [], now = new Date(), previous = {} }) {
  const dates = [...new Set(snapshots.map(r => r.date))].sort();
  const newest = dates[dates.length - 1] || null;
  const inNewest = new Set(snapshots.filter(r => r.date === newest).map(r => r.videoId));
  const statusBy = new Map(status.map(s => [s.video_id, s.status]));
  const planById = new Map(plan.filter(p => p.video_id).map(p => [p.video_id, p]));
  const planByTitle = new Map(plan.map(p => [normalizeTitle(p.title || ''), p]));

  const videos = ledger.latestByVideo(snapshots).map(r => {
    const p = planById.get(r.videoId) || planByTitle.get(normalizeTitle(r.title));
    const prior = snapshots.filter(s => s.videoId === r.videoId && s.date < r.date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const st = statusBy.get(r.videoId);
    const pub = Date.parse(r.published);
    // Age at snapshot time: fetch time when recorded, else the start of the snapshot's Detroit day (never overstates age).
    const snapAt = r.fetchedAt ? Date.parse(r.fetchedAt) : detroitToDate(r.date, '00:00').getTime();
    return {
      videoId: r.videoId, title: r.title, published: r.published,
      pillar: p ? p.pillar : 'unplanned',
      format: p && p.format ? p.format : null,
      views: r.views,
      ageHours: Number.isFinite(pub) ? (snapAt - pub) / 3.6e6 : null,
      delta: prior && r.views !== null && prior.views !== null ? r.views - prior.views : null,
      state: st || (inNewest.has(r.videoId) ? 'live' : 'left-feed'),
    };
  });

  const counted = videos.filter(v => v.pillar !== 'unplanned' && v.ageHours !== null && v.ageHours >= MIN_AGE_HOURS
    && v.views !== null && (v.state === 'live' || v.state === 'left-feed'));
  const baseline = median(counted.map(v => v.views));

  const pillars = {};
  for (const name of ledger.PILLARS.concat(ledger.PRODUCT)) {
    const vs = counted.filter(v => v.pillar === name);
    const med = median(vs.map(v => v.views));
    let verdict;
    if (vs.length < MIN_COUNT || baseline === null || baseline === 0) verdict = 'not enough data';
    else if (med >= SCALE_AT * baseline) verdict = 'SCALE';
    else if (med < baseline) verdict = previous[name] === 'KILL' || previous[name] === 'BELOW' ? 'KILL' : 'BELOW';
    else verdict = 'ITERATE';
    pillars[name] = { count: vs.length, median: med, verdict };
  }

  const formats = {};
  for (const f of ['ai', 'camera']) {
    const vs = counted.filter(v => v.format === f);
    formats[f] = { count: vs.length, median: median(vs.map(v => v.views)) };
  }

  const badSubs = subs.filter(x => !x.date || !/^\d+$/.test(String(x.subscribers || '').trim()));
  const s = subs.filter(x => !badSubs.includes(x)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = s[s.length - 1], prev = s[s.length - 2];
  const subscribers = {
    latest: last ? Number(last.subscribers) : null,
    date: last ? last.date : null,
    change: last && prev ? Number(last.subscribers) - Number(prev.subscribers) : null,
  };

  const notes = [];
  if (!snapshots.length) notes.push('No snapshots in the ledger.');
  if (newest) {
    const age = Math.floor((Date.parse(`${detroitParts(now).ymd}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / 864e5);
    if (age > 7) notes.push(`Newest snapshot is ${age} days old (${newest}). Run node youtube/snapshot.js from a machine that can reach youtube.com.`);
  }
  if (dates.length < 2) notes.push('Only one snapshot date, so no view changes yet.');
  if (!plan.length) notes.push('No plan.csv rows, so no baseline.');
  else if (baseline === null) notes.push(`No planned Short is ${MIN_AGE_HOURS}h old yet, so no baseline.`);
  if (baseline === 0) notes.push('Baseline is 0 views, so no verdicts.');
  if (badSubs.length) notes.push(`${badSubs.length} row(s) in subs.csv skipped: need a date and a whole number.`);
  if (newest) {
    const src = [...new Set(snapshots.filter(r => r.date === newest).map(r => r.source).filter(Boolean))];
    for (const x of src) if (x.startsWith('file:')) notes.push(`Newest snapshot was loaded from a saved file (${x.slice(5)}), not fetched live.`);
  }
  if (!last) notes.push('Subscriber count not recorded (add a row to ledger/subs.csv from YouTube Studio).');
  notes.push('Public feed only: no impressions, retention, traffic sources or subscribers per video.');
  const ids = new Set(videos.map(v => v.videoId));
  const unposted = plan.filter(p => (p.video_id ? !ids.has(p.video_id) : !videos.some(v => normalizeTitle(v.title) === normalizeTitle(p.title))));
  if (unposted.length) notes.push(`${unposted.length} planned Shorts not found in the feed yet.`);
  for (const v of videos.filter(x => x.state === 'left-feed')) notes.push(`${v.videoId} left the feed (aged out or unknown); last known views kept.`);

  return { newest, videos, pillars, formats, baseline, subscribers, notes };
}

const na = x => (x === null || x === undefined ? 'n/a' : (typeof x === 'number' ? String(Math.round(x * 10) / 10) : String(x)));

function renderReport(sc, today) {
  const L = [`# YouTube scorecard ${today}`, ''];
  const live = sc.videos.filter(v => v.state === 'live');
  L.push(`Newest snapshot: ${na(sc.newest)} · Videos in ledger: ${sc.videos.length} (${live.length} in the feed) · Baseline (median views, planned Shorts ${MIN_AGE_HOURS}h+): ${na(sc.baseline)} · Subscribers: ${na(sc.subscribers.latest)}${sc.subscribers.date ? ` on ${sc.subscribers.date}` : ''} (change ${na(sc.subscribers.change)})`, '');
  L.push('## Videos', '', '| Views | Change | Age (h) | Pillar | Format | State | Title |', '|---:|---:|---:|---|---|---|---|');
  for (const v of [...sc.videos].sort((a, b) => (b.views ?? -1) - (a.views ?? -1))) {
    L.push(`| ${na(v.views)} | ${na(v.delta)} | ${v.ageHours === null ? 'n/a' : Math.floor(v.ageHours)} | ${v.pillar} | ${v.format || '-'} | ${v.state} | ${v.title.replace(/\|/g, '/')} |`);
  }
  L.push('', '## Pillars', '', '| Pillar | Counted | Median | Verdict |', '|---|---:|---:|---|');
  for (const [k, p] of Object.entries(sc.pillars)) L.push(`| ${k} | ${p.count} | ${na(p.median)} | ${p.verdict} |`);
  L.push('', '## Format (AI clip vs on camera)', '', '| Format | Counted | Median |', '|---|---:|---:|');
  for (const [k, f] of Object.entries(sc.formats)) L.push(`| ${k} | ${f.count} | ${na(f.median)} |`);
  L.push('', `Rules: a Short counts once it is ${MIN_AGE_HOURS}h old. A pillar needs ${MIN_COUNT}+ counted Shorts and a baseline above 0. SCALE at ${SCALE_AT * 100 - 100}%+ above baseline; KILL when below baseline two scorecards running.`);
  L.push('', '## Gaps', '', ...sc.notes.map(n => `- ${n}`), '');
  return L.join('\n');
}

function main(args) {
  const dir = ledger.argValue(args, '--dir', ledger.DEFAULT_DIR);
  const out = ledger.argValue(args, '--out', path.join(__dirname, 'reports'));
  const vfile = path.join(out, 'verdicts.json');
  const now = new Date();
  const today = detroitParts(now).ymd;
  const saved = fs.existsSync(vfile) ? JSON.parse(fs.readFileSync(vfile, 'utf8')) : null;
  // A rerun on the same day compares against the scorecard before today's, so it cannot turn BELOW into KILL.
  const previous = !saved ? {} : saved.date === today ? saved.previous || {} : saved.verdicts || {};
  const sc = buildScorecard({
    snapshots: ledger.readSnapshots(dir), plan: ledger.readPlan(dir), status: ledger.readStatus(dir),
    subs: ledger.readSubs(dir), now, previous,
  });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${today}.md`), renderReport(sc, today));
  const verdicts = Object.fromEntries(Object.entries(sc.pillars).map(([k, p]) => [k, p.verdict]));
  fs.writeFileSync(vfile, JSON.stringify({ date: today, verdicts, previous }, null, 2) + '\n');
  console.log(`Wrote ${path.join(out, `${today}.md`)}`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { buildScorecard, median, renderReport };
