// Things drawn over a picture: lettered dimension lines over the flats and numbered
// construction markers over the garment photos. Positions are stored as fractions (0..1) of
// the picture, so they stay put whatever size the picture is shown or printed at.
//
// The first half is plain data logic (also run by the unit tests); the second half builds
// the SVG editors for the form and the static SVG for the printed sheets.
import { h, fill } from './dom.js';
import { isImage, imageSrc } from './images.js';

const SIDES = ['front', 'back'];
const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0));

// ---- dimension lines: one per measurement row --------------------------------------------

const LINE_LEFT = 0.25;
const LINE_RIGHT = 0.75;
const TOP = 0.12;
const BOTTOM = 0.88;

/** Starting position of line `i` of `n`: horizontal, stacked evenly down the picture. */
function defaultLine(i, n) {
  const y = n > 1 ? TOP + (i * (BOTTOM - TOP)) / (n - 1) : 0.5;
  return { x1: LINE_LEFT, y1: y, x2: LINE_RIGHT, y2: y };
}

/** A height in the widest empty band between the lines already there. */
function freeHeight(taken) {
  const ys = [0.06, ...[...taken].sort((a, b) => a - b), 0.94];
  let best = 0.5;
  let widest = -1;
  for (let i = 1; i < ys.length; i++) {
    const gap = ys[i] - ys[i - 1];
    if (gap > widest) { widest = gap; best = (ys[i] + ys[i - 1]) / 2; }
  }
  return best;
}

const isLine = (l) => l && typeof l === 'object' && ['x1', 'y1', 'x2', 'y2'].every((k) => Number.isFinite(Number(l[k])));

/**
 * The lines of one side, exactly one per measurement row and in row order:
 * [{rowId, letter, x1, y1, x2, y2}]. A row keeps its saved line through re-lettering (lines
 * are tied to the row, and carry its current letter); a row with no saved line gets a
 * starting position that is not on top of another line. Saved lines of deleted rows are dropped.
 */
export function linesFor(pack, side) {
  const rows = Array.isArray(pack?.rows) ? pack.rows.filter((r) => r && typeof r === 'object') : [];
  const saved = Array.isArray(pack?.lines?.[side]) ? pack.lines[side].filter(isLine) : [];
  const byRow = new Map();
  const byLetter = new Map();
  for (const l of saved) {
    if (typeof l.rowId === 'string' && l.rowId) byRow.set(l.rowId, l);
    else if (l.letter) byLetter.set(String(l.letter), l); // a file that only kept the letters
  }
  const found = rows.map((row) => byRow.get(row.id) || byLetter.get(String(row.letter)) || null);
  const fresh = !found.some(Boolean); // nothing to keep: lay every line out from the start
  const taken = found.filter(Boolean).map((l) => (Number(l.y1) + Number(l.y2)) / 2);
  return rows.map((row, i) => {
    let at = found[i];
    if (!at && fresh) at = defaultLine(i, rows.length);
    if (!at) {
      const y = freeHeight(taken);
      taken.push(y);
      at = { x1: LINE_LEFT, y1: y, x2: LINE_RIGHT, y2: y };
    }
    return { rowId: row.id, letter: String(row.letter ?? ''), x1: clamp01(at.x1), y1: clamp01(at.y1), x2: clamp01(at.x2), y2: clamp01(at.y2) };
  });
}

/** Every line at its starting position. */
export function defaultLines(pack) {
  return linesFor({ rows: pack?.rows, lines: {} }, 'front');
}

/**
 * Bring the saved lines into step with the rows, for each side that has a flat. Call it
 * inside app.update() whenever rows are added, deleted or re-lettered, or a flat is set.
 */
export function syncLines(pack) {
  if (!pack.lines || typeof pack.lines !== 'object') pack.lines = { front: [], back: [] };
  for (const side of SIDES) {
    if (!Array.isArray(pack.lines[side])) pack.lines[side] = [];
    if (isImage(pack.flats?.[side])) pack.lines[side] = linesFor(pack, side);
  }
  return pack;
}

// ---- construction points: numbered text lines, each with at most one marker ---------------

/** Printed above lines the AI suggested, in the materials and construction text. */
export const AI_SEPARATOR = '— AI estimate, check before sending —';
const isSeparator = (line) => /^—.*—$/.test(line);

/** The construction text as it prints: numbered points, with any AI separator kept as an unnumbered note. */
export function constructionItems(text) {
  const out = [];
  let n = 0;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (isSeparator(line)) out.push({ note: line.replace(/^—\s*|\s*—$/g, '') });
    else out.push({ n: ++n, text: line });
  }
  return out;
}

/** The numbered construction points, in order: point n is the n-th of these. */
export function constructionPoints(text) {
  return constructionItems(text).filter((item) => item.n).map((item) => item.text);
}

const oneLine = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');

/** Text with AI-suggested lines added at the end, under the separator (added once). */
export function appendAiLines(text, lines) {
  const extra = (Array.isArray(lines) ? lines : []).map(oneLine).filter((l) => l && !isSeparator(l));
  const base = String(text ?? '').replace(/\s+$/, '');
  if (!extra.length) return String(text ?? '');
  const marked = base.split(/\r?\n/).some((l) => isSeparator(l.trim()));
  return [base, marked ? null : AI_SEPARATOR, ...extra].filter((l) => l !== null && l !== '').join('\n');
}

const markerNo = (m) => Number(m?.n);
const sideMarkers = (markers, side) => (Array.isArray(markers?.[side]) ? markers[side] : []);

/** The lowest number no marker on either photo uses yet. */
export function nextMarkerNumber(markers) {
  const used = new Set(SIDES.flatMap((side) => sideMarkers(markers, side).map(markerNo)));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/**
 * Remove marker `n` (in place). Later markers move down one number, and construction line
 * `n` moves to the end of the text, so every marker that is left still sits beside the
 * text it had. No text is deleted.
 */
export function removeMarker(pack, n) {
  if (!pack.markers || typeof pack.markers !== 'object') pack.markers = { front: [], back: [] };
  for (const side of SIDES) {
    pack.markers[side] = sideMarkers(pack.markers, side)
      .filter((m) => markerNo(m) !== n)
      .map((m) => (markerNo(m) > n ? { ...m, n: markerNo(m) - 1 } : m));
  }
  const raw = String(pack.constructionText ?? '').replace(/\s+$/, '').split(/\r?\n/);
  let count = 0;
  const at = raw.findIndex((line) => line.trim() && !isSeparator(line.trim()) && ++count === n);
  if (at >= 0 && at < raw.length - 1) {
    const [line] = raw.splice(at, 1);
    raw.push(line);
    pack.constructionText = raw.join('\n');
  }
  return pack;
}

/**
 * Add AI-proposed points (in place): their text goes at the end of the construction text and
 * each gets a marker on `side` carrying its line number. Markers that had no text yet move
 * up so no two share a number.
 */
export function addProposedPoints(pack, side, points) {
  const good = (Array.isArray(points) ? points : [])
    .map((p) => ({ x: Number(p?.x), y: Number(p?.y), text: oneLine(p?.text) }))
    .filter((p) => p.text && Number.isFinite(p.x) && Number.isFinite(p.y) && !isSeparator(p.text));
  if (!good.length) return 0;
  if (!pack.markers || typeof pack.markers !== 'object') pack.markers = { front: [], back: [] };
  const base = constructionPoints(pack.constructionText).length;
  for (const s of SIDES) pack.markers[s] = sideMarkers(pack.markers, s).map((m) => (markerNo(m) > base ? { ...m, n: markerNo(m) + good.length } : m));
  pack.constructionText = appendAiLines(pack.constructionText, good.map((p) => p.text));
  good.forEach((p, i) => pack.markers[side].push({ n: base + i + 1, x: clamp01(p.x), y: clamp01(p.y) }));
  return good.length;
}

// ---- SVG ---------------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Like h(), for SVG elements. Text children go in as text nodes. */
function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (key === 'testid') el.setAttribute('data-testid', v);
    else if (key.startsWith('on') && typeof v === 'function') el.addEventListener(key.slice(2).toLowerCase(), v);
    else el.setAttribute(key, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const pct = (v) => `${(clamp01(v) * 100).toFixed(3)}%`;

/** The picture with an SVG laid exactly over it. */
function stage(container, image, testid, cls) {
  const svg = s('svg', { class: `ov ${cls}` });
  const box = h('div', { class: 'ov-stage', testid },
    h('img', { src: imageSrc(image), alt: '', draggable: 'false' }),
    svg);
  fill(container, box);
  return { box, svg };
}

/**
 * Follow one pointer (mouse, pen or finger) from pointerdown until it lifts.
 * move(dx, dy, event) gets the distance from where it went down, in CSS pixels.
 */
function follow(down, el, move, end) {
  if (down.button > 0) return;
  // Capture keeps the moves coming to this element when the pointer runs ahead of it.
  try { el.setPointerCapture(down.pointerId); } catch { /* a synthetic pointer cannot be captured */ }
  const onMove = (e) => { if (e.pointerId === down.pointerId) move(e.clientX - down.clientX, e.clientY - down.clientY, e); };
  const onEnd = (e) => {
    if (e.pointerId !== down.pointerId) return;
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onEnd);
    el.removeEventListener('pointercancel', onEnd);
    try { el.releasePointerCapture(down.pointerId); } catch { /* already released */ }
    end?.(e);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onEnd);
  el.addEventListener('pointercancel', onEnd);
}

/**
 * Keep the page from scrolling under a finger that starts on a handle or marker. The CSS
 * touch-action does this where the browser honours it on SVG shapes; this covers the rest.
 */
function holdStill(el) {
  el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** Arrow keys as a step in fractions of the picture (Shift for a bigger step); null for any other key. */
function arrowStep(e) {
  const dir = ARROWS[e.key];
  if (!dir) return null;
  e.preventDefault();
  const size = e.shiftKey ? 0.05 : 0.01;
  return [dir[0] * size, dir[1] * size];
}

// Finger-sized hit areas: 32px across, round a smaller visible dot.
const HIT_R = 16;

/**
 * Editor for the dimension lines of one flat. Each line is red with its row letter and a
 * round handle at each end; a handle is dragged with mouse, pen or finger, or moved with the
 * arrow keys. onChange(lines) is called with the whole list whenever a line moves.
 */
export function lineEditor(container, image, lines, onChange) {
  const { svg } = stage(container, image, 'lines-stage', 'ov-edit');
  const cur = (lines || []).map((l) => ({ ...l }));
  const report = () => onChange(cur.map((l) => ({ ...l })));

  cur.forEach((line, i) => {
    const stroke = s('line', { class: 'ov-line' });
    const tag = s('circle', { class: 'ov-tag', r: line.letter.length > 1 ? 12 : 10 });
    const letter = s('text', { class: 'ov-letter' }, line.letter);
    const ends = {};
    const place = () => {
      for (const k of ['x1', 'y1', 'x2', 'y2']) stroke.setAttribute(k, pct(line[k]));
      const mx = pct((line.x1 + line.x2) / 2);
      const my = pct((line.y1 + line.y2) / 2);
      tag.setAttribute('cx', mx); tag.setAttribute('cy', my);
      letter.setAttribute('x', mx); letter.setAttribute('y', my);
      for (const [end, [kx, ky]] of Object.entries({ a: ['x1', 'y1'], b: ['x2', 'y2'] })) {
        for (const c of ends[end]?.children || []) { c.setAttribute('cx', pct(line[kx])); c.setAttribute('cy', pct(line[ky])); }
      }
    };
    const handle = (end, kx, ky) => {
      const moveTo = (x, y) => { line[kx] = clamp01(x); line[ky] = clamp01(y); place(); report(); };
      const g = s('g', {
        class: 'ov-handle', testid: `line-${line.letter}-${end}`, tabindex: 0, role: 'button',
        'aria-label': `Line ${line.letter}, ${end === 'a' ? 'first' : 'second'} end. Drag, or use the arrow keys.`,
        onPointerdown: (down) => {
          const rect = svg.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const from = { x: line[kx], y: line[ky] };
          g.classList.add('is-held');
          follow(down, g, (dx, dy) => moveTo(from.x + dx / rect.width, from.y + dy / rect.height), () => g.classList.remove('is-held'));
        },
        onKeydown: (e) => { const step = arrowStep(e); if (step) moveTo(line[kx] + step[0], line[ky] + step[1]); },
      }, s('circle', { class: 'ov-hit', r: HIT_R }), s('circle', { class: 'ov-dot', r: 6 }));
      holdStill(g);
      ends[end] = g;
      return g;
    };
    const a = handle('a', 'x1', 'y1');
    const b = handle('b', 'x2', 'y2');
    svg.append(s('g', { class: 'ov-item', 'data-line': line.letter || String(i + 1) }, stroke, tag, letter, a, b));
    place();
  });
}

const LONG_PRESS_MS = 600;
const SLOP_PX = 5;

/**
 * Editor for the numbered markers on one garment photo.
 *   onChange(markers, change) - `markers` is this photo's new list;
 *   change is {added: marker} | {removed: n} | {moved: n}.
 * A click or tap on an empty part of the photo adds a marker; dragging moves one; a
 * double-click, a long press or the Delete key removes one (the later ones renumber).
 * opts.side names the photo in the data-testids; opts.nextNumber() overrides the number a
 * new marker gets (default: one more than the highest here).
 */
export function markerEditor(container, image, markers, onChange, opts = {}) {
  const side = opts.side || 'front';
  const { box, svg } = stage(container, image, 'markers-stage', 'ov-edit');
  const cur = (markers || []).filter((m) => m && Number.isFinite(Number(m.x)) && Number.isFinite(Number(m.y))).map((m) => ({ ...m }));
  let quietUntil = 0; // a drag or long press ends with a click that must not add a marker
  const copy = () => cur.map((m) => ({ ...m }));

  const remove = (m) => {
    quietUntil = Date.now() + 400;
    const n = Number(m.n);
    onChange(copy().filter((x) => x !== m && Number(x.n) !== n).map((x) => (Number(x.n) > n ? { ...x, n: Number(x.n) - 1 } : x)), { removed: n });
  };

  for (const m of cur) {
    const g = s('g', {
      class: 'ov-marker', testid: `marker-${side}-${m.n}`, tabindex: 0, role: 'button',
      'aria-label': `Marker ${m.n}. Drag or use the arrow keys to move it; press Delete to remove it.`,
    }, s('circle', { class: 'ov-hit', r: HIT_R }), s('circle', { class: 'ov-pin', r: 11 }), s('text', { class: 'ov-pin-no' }, m.n));
    const place = () => {
      for (const c of g.children) {
        c.setAttribute(c.tagName === 'text' ? 'x' : 'cx', pct(m.x));
        c.setAttribute(c.tagName === 'text' ? 'y' : 'cy', pct(m.y));
      }
    };
    const moveTo = (x, y) => { m.x = clamp01(x); m.y = clamp01(y); place(); onChange(copy(), { moved: Number(m.n) }); };
    g.addEventListener('pointerdown', (down) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const from = { x: m.x, y: m.y };
      let dragged = false;
      let gone = false;
      const hold = setTimeout(() => { if (!dragged) { gone = true; remove(m); } }, LONG_PRESS_MS);
      follow(down, g, (dx, dy) => {
        if (gone || (!dragged && Math.hypot(dx, dy) < SLOP_PX)) return;
        dragged = true;
        clearTimeout(hold);
        moveTo(from.x + dx / rect.width, from.y + dy / rect.height);
      }, () => {
        clearTimeout(hold);
        if (dragged) quietUntil = Date.now() + 400;
      });
    });
    holdStill(g);
    g.addEventListener('dblclick', (e) => { e.preventDefault(); remove(m); });
    g.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on a phone
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(m); return; }
      const step = arrowStep(e);
      if (step) moveTo(m.x + step[0], m.y + step[1]);
    });
    svg.append(g);
    place();
  }

  box.addEventListener('click', (e) => {
    if (Date.now() < quietUntil || (e.target instanceof Element && e.target.closest('.ov-marker'))) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const n = opts.nextNumber ? opts.nextNumber() : cur.reduce((max, m) => Math.max(max, Number(m.n) || 0), 0) + 1;
    const added = { n, x: clamp01((e.clientX - rect.left) / rect.width), y: clamp01((e.clientY - rect.top) / rect.height) };
    onChange([...copy(), added], { added });
  });
}

/** The dimension lines as a static SVG for the printed flat (sizes in mm, so they print the same at any zoom). */
export function renderLines(_image, lines) {
  return s('svg', { class: 'ov ov-print', 'aria-hidden': 'true' }, (lines || []).filter(isLine).map((l) => {
    const mx = pct((Number(l.x1) + Number(l.x2)) / 2);
    const my = pct((Number(l.y1) + Number(l.y2)) / 2);
    const letter = String(l.letter ?? '');
    return s('g', { 'data-line': letter },
      s('line', { class: 'ov-line', x1: pct(l.x1), y1: pct(l.y1), x2: pct(l.x2), y2: pct(l.y2) }),
      s('circle', { class: 'ov-end', cx: pct(l.x1), cy: pct(l.y1), r: '0.9mm' }),
      s('circle', { class: 'ov-end', cx: pct(l.x2), cy: pct(l.y2), r: '0.9mm' }),
      s('circle', { class: 'ov-tag', cx: mx, cy: my, r: letter.length > 1 ? '3.3mm' : '2.7mm' }),
      s('text', { class: 'ov-letter', x: mx, y: my }, letter));
  }));
}

/** The numbered markers as a static SVG for the printed photo. */
export function renderMarkers(_image, markers) {
  return s('svg', { class: 'ov ov-print', 'aria-hidden': 'true' }, (markers || [])
    .filter((m) => m && Number.isFinite(Number(m.x)) && Number.isFinite(Number(m.y)))
    .map((m) => s('g', { 'data-marker': String(m.n ?? '') },
      s('circle', { class: 'ov-pin', cx: pct(m.x), cy: pct(m.y), r: '2.9mm' }),
      s('text', { class: 'ov-pin-no', x: pct(m.x), y: pct(m.y) }, String(m.n ?? '')))));
}

/** A small round number for the printed list of points: solid when that number has a marker on a photo. */
export function numberBadge(n, solid) {
  return s('svg', { class: `pt-no${solid ? ' is-marked' : ''}`, role: 'img', 'aria-label': `Point ${n}${solid ? ', marked on the photo' : ''}` },
    s('circle', { cx: '50%', cy: '50%', r: '2.9mm' }),
    s('text', { x: '50%', y: '50%' }, String(n)));
}
