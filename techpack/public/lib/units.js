// Unit conversion and display formatting. Measurements are stored in centimetres.
import { parseNum } from './grading.js';

const CM_PER_INCH = 2.54;

/** cm -> inches; null for anything that is not a number. */
export function toInches(cm) {
  const n = parseNum(cm);
  return n === null ? null : n / CM_PER_INCH;
}

/** inches -> cm; null for anything that is not a number. */
export function toCm(inches) {
  const n = parseNum(inches);
  return n === null ? null : n * CM_PER_INCH;
}

/** Format for display: 1 decimal for cm, 2 decimals for inches, "" for null / non-numbers. */
export function fmt(n, unit) {
  const v = parseNum(n);
  if (v === null) return '';
  const s = v.toFixed(unit === 'in' ? 2 : 1);
  return Number(s) === 0 ? s.replace('-', '') : s;
}
