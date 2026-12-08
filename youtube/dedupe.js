#!/usr/bin/env node
'use strict';
// Duplicate uploads: report them, and gate new titles before they are queued.
// Usage: node youtube/dedupe.js --report [--dir <ledger>]
//        node youtube/dedupe.js --check "<title>" [--dir <ledger>]   exit 0 unused, 2 duplicate
// Limit: only titles seen in snapshots (the 15 newest uploads at each run) and in plan.csv are checked.
const { normalizeTitle } = require('./lib/feed');
const ledger = require('./lib/ledger');

const v = x => (x === null || x === undefined ? 0 : x);
const views = x => (x === null || x === undefined ? 'n/a views' : `${x} view${x === 1 ? '' : 's'}`);

function findDuplicates(entries) {
  const groups = new Map();
  for (const e of entries) {
    const k = normalizeTitle(e.title);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const out = [];
  for (const [normTitle, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => v(b.views) - v(a.views) || String(a.published).localeCompare(String(b.published)));
    out.push({ normTitle, keep: sorted[0], unlist: sorted.slice(1) });
  }
  return out.sort((a, b) => b.unlist.length - a.unlist.length);
}

function checkTitle(title, entries, planRows) {
  const n = normalizeTitle(title);
  const hit = entries.find(e => normalizeTitle(e.title) === n);
  if (hit) return { ok: false, match: `uploaded: ${hit.title} (${hit.videoId})` };
  const p = (planRows || []).find(r => normalizeTitle(r.title) === n);
  if (p) return { ok: false, match: `planned: ${p.title}${p.date ? ` (${p.date})` : ''}` };
  return { ok: true };
}

function report(groups, date) {
  const lines = [`# Duplicate uploads${date ? ` (${date})` : ''}`, ''];
  if (!groups.length) return lines.concat('No duplicate titles in the ledger.').join('\n') + '\n';
  const total = groups.reduce((s, g) => s + g.unlist.length, 0);
  lines.push(`${groups.length} titles uploaded more than once. Unlist ${total} videos in YouTube Studio; keep one of each (most views, oldest on a tie).`, '');
  for (const g of groups) {
    lines.push(`## ${g.keep.title}`, '');
    lines.push(`- KEEP ${g.keep.videoId} (${views(g.keep.views)}) https://youtube.com/shorts/${g.keep.videoId}`);
    for (const u of g.unlist) lines.push(`- unlist ${u.videoId} (${views(u.views)}, ${u.published}) https://youtube.com/shorts/${u.videoId}`);
    lines.push('');
  }
  return lines.join('\n');
}

function main(args) {
  const dir = ledger.argValue(args, '--dir', ledger.DEFAULT_DIR);
  const snaps = ledger.readSnapshots(dir);
  const entries = ledger.latestByVideo(snaps);
  if (args.includes('--check')) {
    const title = ledger.argValue(args, '--check', null);
    if (!title) { console.error('Usage: --check "<title>"'); return 1; }
    // Checks uploads only; repeats inside plan.csv are plan-check's job, so the title's own plan row never trips it.
    const r = checkTitle(title, entries, []);
    if (r.ok) { console.log(`OK: "${title}" is unused.`); return 0; }
    console.log(`DUPLICATE: "${title}" matches ${r.match}`);
    return 2;
  }
  if (args.includes('--report')) {
    const latest = snaps.reduce((m, r) => (r.date > m ? r.date : m), '');
    process.stdout.write(report(findDuplicates(entries), latest));
    return 0;
  }
  console.error('Usage: node youtube/dedupe.js --report | --check "<title>" [--dir <ledger>]');
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { findDuplicates, checkTitle, report };
