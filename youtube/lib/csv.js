'use strict';
// RFC 4180 CSV. First row is the header.

function parseRecords(text) {
  const rows = [];
  let row = [], field = '', i = 0, quoted = false;
  const s = String(text);
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r' && s[i + 1] === '\n') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && r[0] === ''));
}

function parseCsv(text) {
  const recs = parseRecords(text);
  if (!recs.length) return [];
  const headers = recs[0].map(h => h.trim());
  return recs.slice(1).map(r => Object.fromEntries(headers.map((h, j) => [h, r[j] === undefined ? '' : r[j]])));
}

function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows, headers) {
  return [headers.map(cell).join(','), ...rows.map(r => headers.map(h => cell(r[h])).join(','))].join('\n') + '\n';
}

module.exports = { parseCsv, toCsv };
