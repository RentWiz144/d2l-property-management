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

/**
 * Format for display, "" for null / non-numbers. Trailing zeros are trimmed, but never below
 * the smallest number of decimals for the unit:
 *   cm: up to 2 decimals, at least 1 (54 -> "54.0", 54.3 -> "54.3", 54.25 -> "54.25")
 *   in: up to 3 decimals, at least 2 (21.375 -> "21.375", 18.11 -> "18.11")
 */
export function fmt(n, unit) {
  const v = parseNum(n);
  if (v === null) return '';
  const [most, least] = unit === 'in' ? [3, 2] : [2, 1];
  let s = v.toFixed(most);
  for (let cut = most; cut > least && s.endsWith('0'); cut--) s = s.slice(0, -1);
  return Number(s) === 0 ? s.replace('-', '') : s;
}
