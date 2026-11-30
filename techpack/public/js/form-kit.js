// Building blocks shared by the form sections: labelled fields, buttons, image slots.
import { h, nextId, str } from './dom.js';
import { fileToImage, imageSrc, isImage } from './images.js';
import { parseNum } from '../lib/grading.js';
import { toInches, toCm, fmt } from '../lib/units.js';
import { aiOffReason } from './ai.js';

/** A stored centimetre value as the text to show in the pack's unit. Text such as "n/a" is shown as typed. */
export function showLen(v, unit) {
  if (unit !== 'in') return str(v);
  const n = parseNum(typeof v === 'number' ? v : str(v));
  return n === null ? str(v) : fmt(toInches(n), 'in');
}

/**
 * A stored measurement as a table cell shows it: the same number the sheet and the CSV print
 * (see fmt), in either unit. The stored value can be finer (4 decimals of a centimetre, for a
 * measurement typed or graded in inches); it is only replaced when the cell is typed into.
 * Text such as "n/a" is shown as typed.
 */
export function showCell(v, unit) {
  const n = parseNum(typeof v === 'number' ? v : str(v));
  if (n === null) return str(v);
  return unit === 'in' ? fmt(toInches(n), 'in') : fmt(n, 'cm');
}

/**
 * What the user typed in the pack's unit, as the centimetre text to store. Text that is not a
 * number is kept. Inches are stored to 4 decimals of a centimetre, so that what was typed to
 * a thousandth of an inch (21.375) is shown again exactly as typed.
 */
export function readLen(text, unit) {
  if (unit !== 'in') return text;
  const n = parseNum(text);
  if (n === null) return text;
  const cm = Math.round(toCm(n) * 1e4) / 1e4;
  return String(cm === 0 ? 0 : cm);
}

/**
 * A control with a visible label above it.
 * opts: testid, value, type, multiline, rows, list, placeholder, inputmode, hint, class,
 *       onInput(value), onChange(value), attrs {extra attributes}
 */
export function field(label, opts = {}) {
  const id = nextId('fld');
  const hintId = opts.hint ? `${id}-hint` : null;
  const common = {
    id, class: 'input', testid: opts.testid, placeholder: opts.placeholder, list: opts.list,
    'aria-describedby': hintId, autocomplete: 'off', spellcheck: opts.multiline ? 'true' : 'false',
    onInput: opts.onInput && ((e) => opts.onInput(e.target.value)),
    onChange: opts.onChange && ((e) => opts.onChange(e.target.value)),
    ...(opts.attrs || {}),
  };
  const control = opts.multiline
    ? h('textarea', { ...common, rows: opts.rows || 4, value: opts.value ?? '' })
    : h('input', { ...common, type: opts.type || 'text', inputmode: opts.inputmode, value: opts.value ?? '' });
  return h('div', { class: `field ${opts.class || ''}`.trim() },
    h('label', { class: 'field-label', for: id }, label),
    control,
    opts.hint && h('p', { class: 'hint', id: hintId }, opts.hint));
}

/** A labelled <select>. options: [{value, label}] */
export function selectField(label, { testid, value, options, onChange, class: cls } = {}) {
  const id = nextId('sel');
  return h('div', { class: `field ${cls || ''}`.trim() },
    h('label', { class: 'field-label', for: id }, label),
    h('select', { id, class: 'input', testid, value, onChange: (e) => onChange(e.target.value) },
      options.map((o) => h('option', { value: o.value }, o.label))));
}

/** A checkbox with its label beside it. */
export function check(label, { testid, checked, onChange }) {
  return h('label', { class: 'check' },
    h('input', { type: 'checkbox', testid, checked: !!checked, onChange: (e) => onChange(e.target.checked) }),
    h('span', null, label));
}

/** kind: "" | "primary" | "danger" | "quiet" */
export function button(label, { testid, onClick, kind = '', title, pressed, disabled } = {}) {
  return h('button', {
    type: 'button', class: `btn ${kind ? `btn-${kind}` : ''}`.trim(), testid, title, disabled,
    'aria-pressed': pressed === undefined ? null : String(pressed), onClick,
  }, label);
}

/**
 * A button that opens the file picker. The real file input sits inside it so the keyboard and tests reach it.
 * `name` is what a screen reader calls it ("Choose front photo"), since several on the page read "Choose image".
 */
export function fileButton(label, { testid, name, accept = 'image/*', multiple = false, onFiles, kind = '' }) {
  const input = h('input', {
    type: 'file', class: 'file-input', testid, accept, multiple, 'aria-label': name || label,
    onChange: async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      if (files.length) await onFiles(files);
    },
  });
  return h('label', { class: `btn file-btn ${kind ? `btn-${kind}` : ''}`.trim() }, h('span', null, label), input);
}

/** Files -> stored images. A file that is not an image is reported and skipped; nothing else changes. */
export async function readImages(app, files, maxEdge = 1600) {
  const out = [];
  let problem = '';
  for (const file of files) {
    try {
      out.push(await fileToImage(file, maxEdge));
    } catch (err) {
      problem = err?.message || 'That file is not an image.';
    }
  }
  app.notify(problem, 'error');
  return out;
}

/** A small picture of a stored image, or a framed placeholder when there is none. */
export function thumb(image, emptyText, alt = '') {
  if (!isImage(image)) return h('div', { class: 'thumb thumb-empty' }, emptyText);
  return h('div', { class: 'thumb' }, h('img', { src: imageSrc(image), alt: str(alt), loading: 'lazy' }));
}

/**
 * One image the pack holds exactly one of (logo, front photo, a flat...).
 * opts: label, testid (on the file input), image, maxEdge, emptyText, onImage(imageOrNull), extra (nodes shown under the buttons),
 *       pickName (what the file input is called after "Choose"/"Replace"; the label in lower case if not given)
 */
export function imageSlot(app, opts) {
  const has = isImage(opts.image);
  return h('div', { class: 'slot' },
    h('p', { class: 'field-label' }, opts.label),
    thumb(opts.image, opts.emptyText || 'None yet', opts.label),
    h('div', { class: 'slot-actions' },
      fileButton(has ? 'Replace' : 'Choose image', {
        testid: opts.testid, name: `${has ? 'Replace' : 'Choose'} ${opts.pickName || opts.label.toLowerCase()}`,
        onFiles: async (files) => {
          const [image] = await readImages(app, files.slice(0, 1), opts.maxEdge);
          if (image) opts.onImage(image);
        },
      }),
      has && button('Remove', { testid: `${opts.testid}-remove`, kind: 'quiet', onClick: () => opts.onImage(null) })),
    opts.extra);
}

/**
 * A named place in the form for a feature's controls ([data-slot="lines-editor"] and so on).
 * Section rebuilds wipe it, so the section builder passes the contents in. Takes no room while empty.
 */
export function slot(name, ...children) {
  return h('div', { class: 'feature-slot', dataset: { slot: name } }, children);
}

/**
 * A button that starts an AI action. While the server has no AI (or it is not known yet) the
 * button is disabled and its tooltip says why; the same sentence is in the AI status line.
 */
export function aiButton(label, { testid, onClick, kind = '' } = {}) {
  const off = aiOffReason();
  return h('button', {
    type: 'button', class: `btn btn-ai ${kind ? `btn-${kind}` : ''}`.trim(), testid,
    disabled: !!off, title: off || null, onClick,
  }, label);
}
