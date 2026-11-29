// Tiny element helper. Text always goes in as text nodes, never as markup.

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'hidden', 'open', 'readOnly', 'multiple', 'htmlFor']);

/**
 * h('label', {class: 'field', testid: 'x', onInput: fn}, 'Text', child, [more])
 * - class, testid (-> data-testid), dataset {..}, style {..}, onEvent listeners
 * - value / checked / disabled / ... are set as properties (value after the children, so a
 *   <select> can find its option)
 * - null / undefined / false attributes and children are skipped
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  const late = [];
  for (const [key, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (key === 'class') el.className = v;
    else if (key === 'testid') el.dataset.testid = v;
    else if (key === 'dataset') Object.assign(el.dataset, v);
    else if (key === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (key.startsWith('on') && typeof v === 'function') el.addEventListener(key.slice(2).toLowerCase(), v);
    else if (PROPS.has(key)) late.push([key, v]);
    else el.setAttribute(key, v === true ? '' : String(v));
  }
  add(el, children);
  for (const [key, v] of late) el[key] = v;
  return el;
}

function add(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) add(el, child);
    else el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Remove everything inside a node and put the given children there instead. */
export function fill(el, ...children) {
  el.replaceChildren();
  add(el, children);
  return el;
}

let seq = 0;
/** A page-unique id for wiring a label to its control. */
export function nextId(prefix = 'f') {
  seq += 1;
  return `${prefix}-${seq}`;
}

/** Offer text as a file download. */
export function downloadText(filename, text, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** A style number or name made safe to use as a file name. */
export function fileSlug(text, fallback) {
  const s = String(text ?? '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
  return s || fallback;
}
