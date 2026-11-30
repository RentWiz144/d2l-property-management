// Keeping the numbered markers on the photos beside their own line of the construction text
// when that text is edited. Pure functions, shared by the browser and the tests.
//
// A "line" here is one numbered construction point: the text's non-empty lines, in order,
// without the AI separator. Marker n goes with line n.

const SIDES = ['front', 'back'];

/**
 * Work out where each old line went after an edit.
 * -> {ok, map, shift}
 *   map[i]  the new number (1-based) of old line i + 1, or 0 if that line was removed;
 *   shift   how far a marker beyond the old text (one with no line yet) moves;
 *   ok      false when the change cannot be followed (several lines rewritten at once):
 *           map is then "every line stays where it was".
 *
 * What can be followed: lines removed, lines inserted, one line edited, one line split in
 * two (Enter in the middle of it) and neighbouring lines joined into one.
 */
export function mapLines(oldLines, newLines) {
  const a = Array.isArray(oldLines) ? oldLines : [];
  const b = Array.isArray(newLines) ? newLines : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const gone = a.length - head - tail; // old lines that are not where they were
  const come = b.length - head - tail; // new lines in their place
  const delta = b.length - a.length;
  const same = { ok: true, map: a.map((_, i) => i + 1), shift: 0 };

  // Which of the `gone` old lines lives on, and as which of the `come` new lines (0-based, or -1).
  let from = -1;
  let to = -1;
  if (gone === 0 && come === 0) return same;
  if (gone === 0 || come === 0) { /* lines inserted, or lines removed: nothing lives on in the gap */ }
  else if (gone === 1 && come === 1) return same; // one line edited where it stands
  else if (gone === 1) { from = 0; to = 0; } // one line split: it is the first of the new ones
  else if (come === 1) {
    const now = b[head];
    if (now.startsWith(a[head])) from = 0; // the following lines were joined onto it
    else if (now.endsWith(a[head + gone - 1])) from = gone - 1;
    else return { ...same, ok: false };
    to = 0;
  } else return { ...same, ok: false };

  const map = a.map((_, i) => {
    if (i < head) return i + 1;
    if (i >= a.length - tail) return i + 1 + delta;
    return i - head === from ? head + to + 1 : 0;
  });
  // Lines added at the very end are text catching up with markers already placed: those stay.
  const appended = gone === 0 && tail === 0;
  return { ok: true, map, shift: appended ? 0 : delta };
}

const numberOf = (m) => Number(m?.n);

/**
 * The markers of both photos after the construction text changed from oldLines to newLines.
 * Markers of removed lines are removed, the others take their line's new number; a marker
 * that had no line yet keeps its place after the text.
 * -> {markers: {front, back}, changed, ok}. ok false: the edit could not be followed and the
 * markers are returned as they were.
 */
export function remapMarkers(markers, oldLines, newLines) {
  const src = markers && typeof markers === 'object' ? markers : {};
  const { ok, map, shift } = mapLines(oldLines, newLines);
  const out = { ...src };
  let changed = false;
  for (const side of SIDES) {
    const list = Array.isArray(src[side]) ? src[side] : [];
    const next = [];
    for (const m of list) {
      const n = numberOf(m);
      if (!Number.isInteger(n) || n < 1) { next.push(m); continue; }
      const now = n <= map.length ? map[n - 1] : Math.max(1, n + shift);
      if (now === 0) { changed = true; continue; }
      if (now !== n) changed = true;
      next.push(now === n ? m : { ...m, n: now });
    }
    out[side] = next;
  }
  // Two markers must never share a number (an unplaced one can run into the text's last line).
  if (changed) {
    const used = new Set();
    for (const side of SIDES) {
      out[side] = out[side].map((m) => {
        let n = numberOf(m);
        if (!Number.isInteger(n)) return m;
        const first = n;
        while (used.has(n)) n++;
        used.add(n);
        return n === first ? m : { ...m, n };
      });
    }
  }
  return { markers: changed ? out : src, changed, ok };
}
