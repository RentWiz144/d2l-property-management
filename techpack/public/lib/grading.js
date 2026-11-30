// Grading maths for the measurement table. Pure functions, shared by the browser and the tests.

/** Step a brand-new row starts with. Only a starting value written into the row; grading never falls back to it. */
export const DEFAULT_STEP = 1;

// A graded measurement beyond this (in cm) is a typing slip, not a garment.
const MAX_VALUE = 1e6;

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

/**
 * Number -> cell text, rounded to `decimals` decimals (2 unless given) without trailing zeros
 * ("56", "12.5").
 */
export function numToCell(n, decimals = 2) {
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  return String(r === 0 ? 0 : r);
}

// A graded value is kept to 4 decimals of a centimetre: fine enough that a measurement and a
// step typed in inches (stored the same way) grade to exact thousandths of an inch, and still
// free of float noise. What is shown, printed and exported is rounded further by fmt().
const STORED_DECIMALS = 4;

const own = (map, key) => (map !== null && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);

// One pass that both fills the row and notes why a cell could not be filled.
function grade(row, sizes, baseSize) {
  const src = row !== null && typeof row === 'object' ? row : {};
  const values = { ...(src.values || {}) };
  const manual = { ...(src.manual || {}) };
  const steps = { ...(src.steps || {}) };
  const out = { ...src, values, manual, steps };
  const issues = [];
  const list = Array.isArray(sizes) ? sizes : [];
  const bi = list.indexOf(baseSize);
  if (bi < 0) return { row: out, issues: [{ size: baseSize, reason: 'no base value' }] };

  const isManual = (size) => own(manual, size) === true && String(own(values, size) ?? '').trim() !== '';
  const base = parseNum(own(values, baseSize));

  if (base === null) {
    for (const size of list) if (size !== baseSize && !isManual(size)) delete values[size];
    return { row: out, issues: [{ size: baseSize, reason: 'no base value' }] };
  }

  // Write a computed number into a non-manual cell, or leave the cell empty and say why.
  const put = (size, n) => {
    const r = Math.round(n * 10 ** STORED_DECIMALS) / 10 ** STORED_DECIMALS;
    if (r < 0) { delete values[size]; issues.push({ size, reason: 'below zero' }); }
    else if (!(r <= MAX_VALUE)) { delete values[size]; issues.push({ size, reason: 'out of range' }); }
    else values[size] = numToCell(r, STORED_DECIMALS);
  };

  if (src.noGrade) {
    for (const size of list) if (size !== baseSize && !isManual(size)) put(size, base);
    return { row: out, issues };
  }

  const walk = (dir) => {
    let prev = base; // null once the chain is broken on this side
    for (let i = bi + dir; i >= 0 && i < list.length; i += dir) {
      const size = list[i];
      const typed = isManual(size) ? parseNum(own(values, size)) : null;
      if (typed !== null) { prev = typed; continue; } // a hand-entered number starts the chain again
      // the step between two neighbours is stored under the later size of the pair
      const stepSize = dir > 0 ? size : list[i + 1];
      const step = parseNum(own(steps, stepSize));
      if (step === null) issues.push({ size: stepSize, reason: 'no step' });
      const computed = prev === null || step === null ? null : prev + dir * step;
      const usable = computed !== null && Number.isFinite(computed);
      if (!isManual(size)) {
        if (computed === null) delete values[size];
        else put(size, computed);
      }
      prev = usable ? computed : null;
    }
  };
  walk(1);
  walk(-1);
  issues.sort((a, b) => list.indexOf(a.size) - list.indexOf(b.size));
  return { row: out, issues };
}

/**
 * Fill the non-manual cells of one row from its base-size value.
 *
 * - row.steps[size] is the difference between `size` and the size immediately before it in
 *   the size order, so it means the same whichever size is the base (the first size has no
 *   step). Grading up from the base adds the step of the size being reached; grading down
 *   subtracts the step of the size being left.
 * - Nothing is guessed. A missing, blank or unreadable step ("", "1/2", "2cm") leaves that
 *   cell empty and stops the chain on that side of the base; the cells after it stay empty
 *   too, until a hand-entered number starts the chain again.
 * - A hand-entered (manual) cell with a number in it is kept and the chain continues from it.
 *   A manual cell holding text is kept too; the chain carries on from what it would have been.
 * - A result below 0 leaves the cell empty.
 * - row.noGrade copies the base value to every non-manual cell.
 * - With no numeric base value nothing can be computed: non-manual cells are left empty.
 *
 * Returns a new row; the input is not changed. See gradeIssues for why a cell is empty.
 */
export function gradeRow(row, sizes, baseSize) {
  return grade(row, sizes, baseSize).row;
}

/**
 * Why a row could not be graded completely: [{size, reason}] in size order, [] when all is well.
 *   "no base value" - the base-size cell holds no number (size = the base size)
 *   "no step"       - the step stored under `size` is needed and is missing or not a number
 *   "below zero"    - the graded result for `size` would be negative, so the cell is empty
 *   "out of range"  - the graded result for `size` is absurdly large, so the cell is empty
 */
export function gradeIssues(row, sizes, baseSize) {
  return grade(row, sizes, baseSize).issues;
}
