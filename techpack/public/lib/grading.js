// Grading maths for the measurement table. Pure functions, shared by the browser and the tests.

/** Step used when a size interval has no step of its own and no neighbouring step to follow. */
export const DEFAULT_STEP = 1;

/**
 * Read a measurement cell as a number.
 * "12,5" -> 12.5; "" / "n/a" / null -> null. Never returns NaN.
 */
export function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Number -> cell text, rounded to 2 decimals without trailing zeros ("56", "12.5"). */
export function numToCell(n) {
  const r = Math.round(n * 100) / 100;
  return String(r === 0 ? 0 : r);
}

/**
 * Fill the non-manual cells of one row from its base-size value.
 *
 * - row.steps[size] is the change from the neighbouring size nearer the base to `size`
 *   (added above the base, subtracted below it). A size with no step follows the previous
 *   interval on its side, then DEFAULT_STEP.
 * - A hand-entered (manual) cell with a number in it is kept and the chain continues from it.
 *   A manual cell holding text is kept too; the chain carries on from what it would have been.
 * - row.noGrade copies the base value to every non-manual cell.
 * - With no numeric base value nothing can be computed: non-manual cells are left empty.
 *
 * Returns a new row; the input is not changed.
 */
export function gradeRow(row, sizes, baseSize) {
  const src = row || {};
  const values = { ...(src.values || {}) };
  const manual = { ...(src.manual || {}) };
  const steps = { ...(src.steps || {}) };
  const out = { ...src, values, manual, steps };
  const list = Array.isArray(sizes) ? sizes : [];
  const bi = list.indexOf(baseSize);
  if (bi < 0) return out;

  const isManual = (size) => manual[size] === true && String(values[size] ?? '').trim() !== '';
  const base = parseNum(values[baseSize]);

  if (base === null) {
    for (const size of list) if (size !== baseSize && !isManual(size)) delete values[size];
    return out;
  }

  const walk = (from, to, dir) => {
    let prev = base;
    let lastStep = null;
    for (let i = from; i !== to; i += dir) {
      const size = list[i];
      const step = src.noGrade ? 0 : (parseNum(steps[size]) ?? lastStep ?? DEFAULT_STEP);
      lastStep = step;
      const computed = prev + dir * step;
      if (isManual(size)) {
        prev = parseNum(values[size]) ?? computed;
      } else {
        values[size] = numToCell(computed);
        prev = computed;
      }
    }
  };
  walk(bi + 1, list.length, 1);
  walk(bi - 1, -1, -1);
  return out;
}
