#!/usr/bin/env node
'use strict';
// Fetch the public upload feed and append one row per video to youtube/ledger/snapshots.jsonl.
// Usage: node youtube/snapshot.js [--file <xml> [--date YYYY-MM-DD]] [--dir <ledger>]
// --date labels a saved feed with the day it was fetched; only allowed with --file.
// The only network call in youtube/ is a GET on FEED_URL.
const fs = require('fs');
const { parseFeed } = require('./lib/feed');
const { detroitParts } = require('./lib/shabbat');
const ledger = require('./lib/ledger');

const CHANNEL_ID = 'UCaeeKNjKXVfHay29EJasrNw';
const FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

function runSnapshot({ xml, date, dir, source = null, fetchedAt = null }) {
  const entries = parseFeed(xml);
  if (!entries.length) throw new Error('feed returned no entries');
  return ledger.writeSnapshot(dir, date, entries, { source, fetchedAt });
}

async function main(args) {
  const dir = ledger.argValue(args, '--dir', ledger.DEFAULT_DIR);
  const file = ledger.argValue(args, '--file', null);
  const given = ledger.argValue(args, '--date', null);
  if (given && !file) throw new Error('--date is only allowed with --file');
  if (given && !/^\d{4}-\d{2}-\d{2}$/.test(given)) throw new Error('--date must be YYYY-MM-DD');
  let xml;
  if (file) {
    xml = fs.readFileSync(file, 'utf8');
  } else {
    const res = await fetch(FEED_URL);
    if (res.status !== 200) throw new Error(`feed fetch failed: HTTP ${res.status}`);
    xml = await res.text();
  }
  const now = new Date();
  const date = given || detroitParts(now).ymd;
  const n = runSnapshot({ xml, date, dir, source: file ? `file:${file}` : 'feed', fetchedAt: file ? null : now.toISOString() });
  console.log(`Snapshot ${date}: ${n} videos written to ${dir}/snapshots.jsonl${file ? ` (from file ${file})` : ''}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(e => { console.error(`snapshot: ${e.message}. Nothing written.`); process.exit(1); });
}

module.exports = { runSnapshot, main, FEED_URL, CHANNEL_ID };
