#!/usr/bin/env node
'use strict';
// Validate youtube/ledger/plan.csv before any YouTube payload is proposed.
// Usage: node youtube/plan-check.js [--dir <ledger>]   exit 0 clean, 2 problems found
const { normalizeTitle } = require('./lib/feed');
const { inShabbatWindow, detroitToDate } = require('./lib/shabbat');
const { checkTitle } = require('./dedupe');
const ledger = require('./lib/ledger');

const TITLE_MAX = 60;
const MIX = 4;
const FORMATS = ['', 'ai', 'camera'];

function checkPlan(planRows, entries) {
  const problems = [];
  const add = (row, rule, message) => problems.push({ row, rule, message });
  const byDate = new Map();
  const seen = new Map();
  let value = 0, product = 0;

  planRows.forEach((r, i) => {
    const row = i + 2; // header is line 1
    const pillar = (r.pillar || '').trim();
    if (pillar === ledger.PRODUCT) product++;
    else if (ledger.PILLARS.includes(pillar)) value++;
    else add(row, 'pillar', `pillar "${pillar}" is not one of ${ledger.PILLARS.concat(ledger.PRODUCT).join(', ')}`);

    for (const f of ['title', 'hook', 'subscribe_reason']) {
      if (!(r[f] || '').trim()) add(row, 'missing', `${f} is empty`);
    }
    if (!FORMATS.includes((r.format || '').trim())) add(row, 'format', `format "${r.format}" must be ai, camera or empty`);

    const tm = /^(\d{1,2}):(\d{2})$/.exec(r.time || '');
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date || '');
    const validDate = dm && (() => { const d = new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3])); return d.getUTCMonth() === +dm[2] - 1 && d.getUTCDate() === +dm[3]; })();
    if (!validDate || !tm || +tm[1] > 23 || +tm[2] > 59) {
      add(row, 'missing', `date/time "${r.date} ${r.time}" must be YYYY-MM-DD and HH:MM`);
    } else if (inShabbatWindow(detroitToDate(r.date, r.time))) {
      add(row, 'shabbat', `${r.date} ${r.time} Detroit is inside Friday 17:00 to Saturday 22:00`);
    }

    if (r.date) {
      if (byDate.has(r.date)) add(row, 'cadence', `second Short on ${r.date} (row ${byDate.get(r.date)} already uses it)`);
      else byDate.set(r.date, row);
    }

    const t = r.title || '';
    if ([...t].length > TITLE_MAX) add(row, 'title-length', `title is ${[...t].length} characters (max ${TITLE_MAX})`);
    if (t.trim()) {
      const n = normalizeTitle(t);
      if (seen.has(n)) add(row, 'duplicate', `same title as row ${seen.get(n)}`);
      else seen.set(n, row);
      if (!r.video_id) {
        const c = checkTitle(t, entries, []);
        if (!c.ok) add(row, 'duplicate', `matches ${c.match}`);
      }
    }
  });

  if (value < MIX * product) add(0, 'mix', `${value} value rows for ${product} product rows; need at least ${MIX}:1`);
  return problems;
}

function main(args) {
  const dir = ledger.argValue(args, '--dir', ledger.DEFAULT_DIR);
  const plan = ledger.readPlan(dir);
  if (!plan.length) { console.log(`No plan rows in ${dir}/plan.csv.`); return 2; }
  const problems = checkPlan(plan, ledger.latestByVideo(ledger.readSnapshots(dir)));
  if (!problems.length) { console.log(`plan-check: ${plan.length} rows OK.`); return 0; }
  for (const p of problems) console.log(`${p.row ? `row ${p.row}` : 'plan'} [${p.rule}] ${p.message}`);
  console.log(`plan-check: ${problems.length} problem(s).`);
  return 2;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { checkPlan, TITLE_MAX };
