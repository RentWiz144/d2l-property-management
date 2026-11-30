// Measurement table -> CSV text (RFC 4180: CRLF line ends, quotes doubled), for spreadsheets.
import { packSizes } from './pack.js';
import { parseNum } from './grading.js';
import { toInches, fmt } from './units.js';

// Tells a spreadsheet the file is UTF-8, so accented names open correctly.
const BOM = '﻿';

function field(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // A spreadsheet runs a cell that starts with one of these as a formula. Anything that is
  // not a plain number gets a leading apostrophe so it is shown as text instead.
  if (/^[=+\-@\t\r]/.test(s) && parseNum(s) === null) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Starts with a UTF-8 byte-order mark, then the header: POM,Measurement (cm),Tol +/-,<sizes...>
 * Numeric cells (measurements and tolerances) are written with the same decimals the sheet
 * shows (see fmt): 1 or 2 decimals in cm, 2 or 3 decimals in inches. Text such as "n/a" or a tolerance of "1/2"
 * is written as typed; empty cells stay empty.
 */
export function measurementsCsv(pack) {
  const unit = pack?.unit === 'in' ? 'in' : 'cm';
  const sizes = packSizes(pack);
  const cell = (v) => {
    const n = parseNum(v);
    if (n === null) return typeof v === 'string' ? v.trim() : '';
    return fmt(unit === 'in' ? toInches(n) : n, unit);
  };
  const text = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
  const lines = [['POM', `Measurement (${unit})`, 'Tol +/-', ...sizes]];
  for (const row of Array.isArray(pack?.rows) ? pack.rows : []) {
    const values = row !== null && typeof row?.values === 'object' ? row.values : null;
    lines.push([text(row?.letter), text(row?.name), cell(row?.tol), ...sizes.map((s) => cell(values !== null && Object.hasOwn(values, s) ? values[s] : ''))]);
  }
  return BOM + lines.map((l) => l.map(field).join(',')).join('\r\n');
}
