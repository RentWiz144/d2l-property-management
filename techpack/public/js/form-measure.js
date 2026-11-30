// Measurements section: one card per point of measure, one cell per size.
// Values are stored in centimetres whatever unit is on screen.
import { h } from './dom.js';
import { packSizes, pickBaseSize, newRow, reletter, letterFor, starterRows } from '../lib/pack.js';
import { gradeRow, gradeIssues, parseNum } from '../lib/grading.js';
import { field, selectField, button, check, slot, aiButton, showCell, readLen } from './form-kit.js';
import { syncLines } from './overlay.js';
import { openFinder } from './finder.js';
import { aiHome } from './ai.js';

const SEC = { sections: ['measurements'] };
// Adding, deleting or replacing rows changes the dimension lines too (one line per row).
const ROWS = { sections: ['measurements', 'flats'] };

function rowCard(app, row, sizes, base) {
  const { unit } = app.pack;
  const L = row.letter;
  const edit = (fn, opts) => app.update((p) => { const r = p.rows.find((x) => x.id === row.id); if (r) fn(r, p); }, opts);

  const cell = (size, index) => {
    const isBase = size === base;
    // A step is the difference between a size and the size before it, so the first size has none.
    const before = index > 0 ? sizes[index - 1] : null;
    const manual = row.manual?.[size] === true && String(row.values?.[size] ?? '').trim() !== '';
    const box = h('div', { class: `cell${isBase ? ' is-base' : ''}${manual ? ' is-manual' : ''}` });
    box.append(...[
      h('label', { class: 'cell-main' },
        h('span', { class: 'cell-size' }, size, isBase && h('span', { class: 'cell-tag' }, 'base')),
        h('input', {
          class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', testid: `cell-${L}-${size}`,
          value: showCell(row.values?.[size], unit), 'aria-label': `${row.name || `Row ${L}`}, size ${size}, ${unit}`,
          onInput: (e) => {
            const v = readLen(e.target.value, unit);
            const typed = v.trim() !== '';
            box.classList.toggle('is-manual', typed);
            // A cell typed by hand is kept when the row is graded; clearing it hands it back to grading.
            edit((r) => {
              if (typed) { r.values[size] = v; r.manual[size] = true; } else { delete r.values[size]; delete r.manual[size]; }
            });
          },
        })),
      before === null || row.noGrade
        ? null
        : h('label', { class: 'cell-step' },
          h('span', null, 'step'),
          h('input', {
            class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', testid: `step-${L}-${size}`,
            value: showCell(row.steps?.[size], unit), 'aria-label': `${row.name || `Row ${L}`}, step from size ${before} to size ${size}, ${unit}`,
            // Shown as the sheet prints it (see showCell); the stored step changes only when it is typed into.
            onInput: (e) => {
              const n = parseNum(readLen(e.target.value, unit));
              edit((r) => { if (n === null) delete r.steps[size]; else r.steps[size] = Math.abs(n); });
            },
          }))].filter(Boolean));
    return box;
  };

  // Grading guesses nothing: say which cells it had to leave empty, once there is a base value to grade from.
  const REASONS = { 'no step': (s) => `no step for ${s}`, 'below zero': (s) => `${s} would be below zero`, 'out of range': (s) => `${s} is out of range` };
  const issues = parseNum(String(row.values?.[base] ?? '')) === null ? []
    : gradeIssues(row, sizes, base).filter((i) => REASONS[i.reason]).map((i) => REASONS[i.reason](i.size));

  return h('div', { class: 'pom', dataset: { row: L } },
    h('div', { class: 'pom-head' },
      h('span', { class: 'pom-letter', 'aria-hidden': 'true' }, L),
      field(`Point of measure ${L}`, { testid: `row-${L}-name`, value: row.name, class: 'pom-name', onInput: (v) => edit((r) => { r.name = v; }) }),
      field(`Tol +/- (${unit})`, { testid: `tol-${L}`, value: showCell(row.tol, unit), inputmode: 'decimal', class: 'pom-tol', attrs: { 'aria-label': `Tol +/- (${unit}), row ${L}` }, onInput: (v) => edit((r) => { r.tol = readLen(v, unit); }) })),
    h('div', { class: 'cells' }, sizes.map(cell)),
    issues.length ? h('p', { class: 'hint pom-issues', testid: `issues-${L}` }, `Grading leaves cells empty: ${[...new Set(issues)].join('; ')}.`) : null,
    h('div', { class: 'pom-actions' },
      check('Does not grade', { testid: `nograde-${L}`, checked: row.noGrade, onChange: (on) => edit((r) => { r.noGrade = on; }, SEC) }),
      button('Grade row', {
        testid: `grade-${L}`, title: 'Fill the other sizes from the base size and the steps',
        onClick: () => {
          // `row` is the row as it was when this card was drawn; typing since then is in app.pack.
          const now = app.pack.rows.find((r) => r.id === row.id) || row;
          if (parseNum(String(now.values?.[base] ?? '')) === null) { app.notify(`Row ${L}: type the base size (${base}) measurement first, then grade.`, 'info'); return; }
          app.notify('');
          app.update((p) => { p.rows = p.rows.map((r) => (r.id === row.id ? gradeRow(r, sizes, base) : r)); }, SEC);
        },
      }),
      button('Delete row', {
        testid: `delete-row-${L}`, kind: 'quiet',
        onClick: () => {
          const now = app.pack.rows.find((r) => r.id === row.id) || row;
          if (Object.keys(now.values || {}).length && !window.confirm(`Delete row ${L}${now.name ? ` (${now.name})` : ''} and its measurements?`)) return;
          app.update((p) => { p.rows = reletter(p.rows.filter((r) => r.id !== row.id)); syncLines(p); }, ROWS);
        },
      })));
}

export function measurementsSection(app) {
  const { pack } = app;
  const sizes = packSizes(pack);
  const base = pickBaseSize(sizes, pack.baseSize);
  const inches = pack.unit === 'in';

  const tools = h('div', { class: 'toolbar' },
    sizes.length ? selectField('Base size', {
      testid: 'base-size', value: base, class: 'field-narrow',
      options: sizes.map((s) => ({ value: s, label: s })),
      onChange: (v) => app.update((p) => { p.baseSize = v; }, SEC),
    }) : null,
    h('div', { class: 'field field-narrow' },
      h('span', { class: 'field-label' }, 'Units'),
      button(inches ? 'Inches' : 'Centimetres', {
        testid: 'unit-toggle', pressed: inches, title: 'Switch between centimetres and inches. Measurements are stored in centimetres either way.',
        onClick: () => app.update((p) => { p.unit = p.unit === 'in' ? 'cm' : 'in'; }, { bump: false, sections: ['measurements', 'artworks'] }),
      })),
    button('Grade all rows', {
      testid: 'grade-all',
      onClick: () => app.update((p) => { p.rows = p.rows.map((r) => gradeRow(r, sizes, base)); }, SEC),
    }));

  return [
    tools,
    h('p', { class: 'hint' }, `Type the base size, then grade. Each step is the difference from the size before it. Cells you type yourself are marked and kept. Showing ${inches ? 'inches' : 'centimetres'}.`),
    // The measurement finder: a photo of the garment worn plus the model's height gives estimates to review.
    slot('finder',
      h('div', { class: 'toolbar' }, aiButton('Measurement finder', { testid: 'finder-open', onClick: () => openFinder(app) })),
      h('p', { class: 'hint' }, 'Estimates measurements from a photo of the garment being worn. You review every number before anything is imported.')),
    aiHome('measurements'),
    // Shown once measurements have been imported from the measurement finder: until it is
    // ticked, the printed measurement sheet says that some numbers are AI estimates.
    pack.aiMeasurements === true ? h('div', { class: 'ai-confirm' },
      check('Measurements confirmed', {
        testid: 'measurements-confirmed', checked: pack.measurementsConfirmed === true,
        onChange: (on) => app.update((p) => { p.measurementsConfirmed = on; }, { bump: false }),
      }),
      h('p', { class: 'hint' }, 'Some measurements here were estimated by AI from a photo. Until this is ticked, the printed measurement sheet says so. Tick it once a pattern maker has confirmed the numbers.')) : null,
    sizes.length ? null : h('p', { class: 'empty' }, 'Add sizes to the size range in Header to enter measurements.'),
    h('div', { class: 'poms' }, pack.rows.map((row) => rowCard(app, row, sizes, base))),
    h('div', { class: 'toolbar' },
      button('Add row', {
        testid: 'add-row',
        onClick: () => app.update((p) => { p.rows = reletter([...p.rows, newRow('', letterFor(p.rows.length), sizes, 1)]); syncLines(p); }, ROWS),
      }),
      button('Load starter rows', {
        testid: 'starter-rows', kind: 'quiet', title: 'Replace the table with the starter rows for the garment type',
        onClick: () => {
          if (pack.rows.length && !window.confirm('Replace every measurement row with the starter rows for this garment type? Measurements typed so far will be removed.')) return;
          app.update((p) => { p.rows = starterRows(p.garmentType, sizes); syncLines(p); }, ROWS);
        },
      })),
  ];
}
