'use strict';
// Flat-file ledger under youtube/ledger. Missing files read as empty.
const fs = require('fs');
const path = require('path');
const { parseCsv, toCsv } = require('./csv');

const DEFAULT_DIR = path.join(__dirname, '..', 'ledger');
const PLAN_HEADERS = ['date', 'time', 'pillar', 'title', 'hook', 'subscribe_reason', 'campaign_tag', 'video_id', 'format'];
const STATUS_HEADERS = ['video_id', 'status', 'date'];
const PILLARS = ['fitness50', 'watchman', 'collection'];
const PRODUCT = 'product';

function readText(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function readSnapshots(dir = DEFAULT_DIR) {
  return readText(path.join(dir, 'snapshots.jsonl'))
    .split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
}

function writeSnapshot(dir = DEFAULT_DIR, date, entries, meta = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const kept = readSnapshots(dir).filter(r => r.date !== date);
  const rows = kept.concat(entries.map(e => ({
    date, videoId: e.videoId, title: e.title, published: e.published, views: e.views, likes: e.likes,
    ...(meta.source ? { source: meta.source } : {}), ...(meta.fetchedAt ? { fetchedAt: meta.fetchedAt } : {}),
  })));
  fs.writeFileSync(path.join(dir, 'snapshots.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  return entries.length;
}

const readCsvFile = (dir, name) => parseCsv(readText(path.join(dir, name)));
const readPlan = (dir = DEFAULT_DIR) => readCsvFile(dir, 'plan.csv');
const readStatus = (dir = DEFAULT_DIR) => readCsvFile(dir, 'status.csv');
const readSubs = (dir = DEFAULT_DIR) => readCsvFile(dir, 'subs.csv');

function writePlan(dir = DEFAULT_DIR, rows) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.csv'), toCsv(rows, PLAN_HEADERS));
}

// Latest snapshot row per video id.
function latestByVideo(snapshots) {
  const m = new Map();
  for (const r of snapshots) {
    const cur = m.get(r.videoId);
    if (!cur || r.date >= cur.date) m.set(r.videoId, r);
  }
  return [...m.values()];
}

function argValue(args, flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}

module.exports = {
  DEFAULT_DIR, PLAN_HEADERS, STATUS_HEADERS, PILLARS, PRODUCT,
  readSnapshots, writeSnapshot, readPlan, readStatus, readSubs, writePlan, latestByVideo, argValue,
};
