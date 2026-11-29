// Measurement table -> CSV text (RFC 4180: CRLF line ends, quotes doubled).
import { packSizes } from './pack.js';
import { parseNum, numToCell } from './grading.js';
import { toInches, fmt } from './units.js';

function field(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Header: POM,Measurement (cm),Tol +/-,<sizes...>
 * Numeric cells are written as plain numbers (in inches, 2 decimals, when pack.unit is "in");
 * text cells such as "n/a" are written as typed; empty cells stay empty.
 */
export function measurementsCsv(pack) {
  const inches = pack?.unit === 'in';
  const sizes = packSizes(pack);
  const cell = (v) => {
    const n = parseNum(v);
    if (n === null) return typeof v === 'string' ? v.trim() : '';
    return inches ? fmt(toInches(n), 'in') : numToCell(n);
  };
  const lines = [['POM', `Measurement (${inches ? 'in' : 'cm'})`, 'Tol +/-', ...sizes]];
  for (const row of Array.isArray(pack?.rows) ? pack.rows : []) {
    const values = row?.values || {};
    lines.push([row?.letter ?? '', row?.name ?? '', cell(row?.tol), ...sizes.map((s) => cell(values[s]))]);
  }
  return lines.map((l) => l.map(field).join(',')).join('\r\n');
}
