// Talking to the server's AI routes, and the one status line (with the passcode field) that
// reports on them. The AI key lives on the server; the browser only ever sees /api/*.
// Everything an AI route returns is treated as untrusted text and numbers.
import { h } from './dom.js';
import { fileToImage, isImage } from './images.js';

const NOT_SET_UP = 'AI is not set up on this server.';
const UNREADABLE = 'The server sent an answer that could not be read. Try again.';
const SEND_NOTICE = 'This sends the photo to the AI service (kie.ai) to be processed. Continue?';
const PAID_NOTICE = 'This uses a small amount of paid AI credits and sends the photo to the AI service (kie.ai). Continue?';
const TOO_LONG = 'The AI service took too long to answer. Try again.';
// How long one request may take before the page gives up on it.
const TIMEOUT_MS = { flat: 60000, task: 60000, analyze: 90000, points: 90000, measure: 90000 };
const PASSCODE_KEY = 'chozen-techpack-passcode';
const NOTICE_KEY = 'chozen-techpack-ai-notice';
// Request bodies are capped at 4,000,000 bytes by the server; leave room for the rest of the JSON.
const MAX_IMAGE_CHARS = 3400000;

// sessionStorage: kept for this tab only, gone when it closes. Never localStorage, never the pack.
function remembered(key) {
  try { return window.sessionStorage.getItem(key) || ''; } catch { return ''; }
}
function remember(key, value) {
  try { if (value) window.sessionStorage.setItem(key, value); else window.sessionStorage.removeItem(key); } catch { /* storage blocked: ask again next time */ }
}

const line = (v, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\s*-?\d+(?:[.,]\d+)?\s*$/.test(v) ? Number(v.trim().replace(',', '.')) : null);
const objects = (v, max) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).slice(0, max) : []);
const typeArg = (garmentType) => (typeof garmentType === 'string' && garmentType && garmentType !== 'not set' ? garmentType : undefined);

// ---- config ------------------------------------------------------------------------------

let config = null;
let configPromise = null;

/** {ai, passcodeRequired, flatCostNote, aiBlockedReason}, fetched once. A server that cannot be asked counts as "no AI". */
export function getConfig() {
  if (!configPromise) {
    configPromise = fetch('api/config', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((json) => {
        const c = json && typeof json === 'object' ? json : {};
        config = {
          ai: c.ai === true,
          passcodeRequired: c.passcodeRequired === true,
          flatCostNote: line(c.flatCostNote),
          aiBlockedReason: line(c.aiBlockedReason) || null,
        };
        paint();
        return config;
      });
  }
  return configPromise;
}

/** Why the AI buttons cannot be used right now; "" when they can. */
export function aiOffReason() {
  if (!config) return 'Checking whether AI is available…';
  return config.ai ? '' : (config.aiBlockedReason || NOT_SET_UP);
}

// ---- the status line ---------------------------------------------------------------------
// One element for the whole page. It sits in whichever "home" the last AI action was started
// from, so the message appears next to the button that was pressed. Form sections are rebuilt
// often; each rebuild asks aiHome() for its home and gets the same element back.

const ui = { text: '', kind: 'idle', home: 'flats', needPasscode: false, busy: false, stop: null, cancelled: false };
let box = null;
let cancelBtn = null;
let statusEl = null;
let passWrap = null;
let passInput = null;

function build() {
  statusEl = h('p', { class: 'ai-status', testid: 'ai-status', role: 'status', 'aria-live': 'polite' });
  passInput = h('input', {
    id: 'ai-passcode', class: 'input', type: 'password', testid: 'passcode', autocomplete: 'off', spellcheck: 'false',
    value: remembered(PASSCODE_KEY),
    onInput: (e) => remember(PASSCODE_KEY, e.target.value),
  });
  passWrap = h('div', { class: 'field ai-pass' },
    h('label', { class: 'field-label', for: 'ai-passcode' }, 'AI passcode'),
    passInput,
    h('p', { class: 'hint' }, 'Ask whoever runs this server. Kept for this browser tab only.'));
  // Shown only while a request is running: stops waiting for it.
  cancelBtn = h('button', { type: 'button', class: 'btn btn-quiet ai-cancel', testid: 'ai-cancel', hidden: true, onClick: cancelAi }, 'Cancel');
  box = h('div', { class: 'ai-box' }, h('div', { class: 'ai-line' }, statusEl, cancelBtn), passWrap);
}

function paint() {
  if (!box) return;
  const text = ui.text || aiOffReason();
  const kind = ui.text ? ui.kind : 'off';
  statusEl.textContent = text;
  statusEl.className = `ai-status is-${kind}`;
  statusEl.hidden = !text;
  const wantPass = !!config?.ai && (config.passcodeRequired || ui.needPasscode);
  if (wantPass && !passWrap.parentNode) box.append(passWrap);
  if (!wantPass && passWrap.parentNode) passWrap.remove();
  cancelBtn.hidden = !ui.busy;
  box.hidden = !text && !wantPass && !ui.busy;
  if (document.body) document.body.dataset.aiBusy = String(ui.busy);
}

/** A place in the form (or a dialog) where the status line may sit. */
export function aiHome(name) {
  if (!box) build();
  const home = h('div', { class: 'ai-home', dataset: { aiHome: name } });
  if (ui.home === name) { home.append(box); paint(); }
  return home;
}

/** Show a message. kind: "busy" | "ok" | "error" | "idle". `home` moves the line next to the action it is about. */
export function setAiStatus(text, kind = 'idle', home) {
  if (!box) build();
  ui.text = String(text ?? '');
  ui.kind = kind;
  if (home) ui.home = home;
  const place = document.querySelector(`[data-ai-home="${ui.home}"]`);
  if (place && box.parentNode !== place) place.append(box);
  paint();
}

const passcode = () => remembered(PASSCODE_KEY);

/** False (with the reason shown at `home`) when an AI action cannot start yet. */
export function aiReady(home) {
  const off = aiOffReason();
  if (off) { setAiStatus(off, 'error', home); return false; }
  if (ui.busy) return false;
  if (config.passcodeRequired && !passcode()) {
    setAiStatus('Passcode required.', 'error', home);
    passInput?.focus();
    return false;
  }
  return true;
}

/**
 * Asked before every paid AI action that sends a photo (auto-detect details, auto-label
 * points, the measurement finder), each time it is used. False if the user says no.
 */
export function confirmPaid() {
  return window.confirm(PAID_NOTICE);
}

/** The once-per-tab notice before a photo is sent for a flat (the cost is asked about every time). */
export function confirmSend() {
  if (remembered(NOTICE_KEY)) return true;
  if (!window.confirm(SEND_NOTICE)) return false;
  remember(NOTICE_KEY, 'yes');
  return true;
}

/** Asked before every flat, with the server's note on what it costs. */
export function confirmFlatCost() {
  return window.confirm(`Generating a flat uses paid AI credits (${config?.flatCostNote || 'check kie.ai for the current price'}). Continue?`);
}

function aborted() {
  return new DOMException('Stopped.', 'AbortError');
}

/** The Cancel button: stop waiting for the request that is running. */
function cancelAi() {
  if (!ui.busy || !ui.stop) return;
  ui.cancelled = true;
  ui.stop.abort();
}

/**
 * Run one AI job with the status line around it. Only one runs at a time.
 * job(signal) resolves to the sentence to show when it worked. If it throws, the message is
 * shown and nothing else happens: the pack is only ever changed by job() itself, at its very
 * end. `signal` is aborted when the user presses Cancel; the job passes it to its requests.
 * `stoppedText` is shown instead when the job was abandoned (AbortError) for another reason;
 * `cancelledText` when it was cancelled.
 */
export async function runAi(home, busyText, job, stoppedText = '', cancelledText = 'Cancelled. Nothing was changed.') {
  if (ui.busy) return false;
  ui.busy = true;
  ui.cancelled = false;
  ui.stop = new AbortController();
  const { signal } = ui.stop;
  setAiStatus(busyText, 'busy', home);
  const finish = (text, kind) => { ui.busy = false; ui.stop = null; setAiStatus(text, kind); };
  try {
    const done = await job(signal);
    // Cancel pressed while the answer was being put to use counts as cancelled only if the job agreed.
    finish(done || '', done ? 'ok' : 'idle');
    return true;
  } catch (err) {
    if (ui.cancelled && (err?.name === 'AbortError' || signal.aborted)) finish(cancelledText, 'error');
    else if (err?.name === 'AbortError') finish(stoppedText, stoppedText ? 'error' : 'idle');
    else finish(err instanceof Error && err.message ? err.message : 'The AI request failed. Nothing was changed.', 'error');
    return false;
  }
}

// ---- requests ----------------------------------------------------------------------------

/** The time limit for a request to `path`. A test may shorten it with window.__aiTimeoutMs. */
function timeoutFor(path) {
  const test = Number(globalThis.__aiTimeoutMs);
  if (Number.isFinite(test) && test > 0) return test;
  const name = /api\/([a-z]+)/.exec(path)?.[1];
  return TIMEOUT_MS[name] ?? 90000;
}

async function call(path, { method = 'POST', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  const pass = passcode();
  if (pass) {
    // A header cannot carry every character; say so rather than fail as a "network error".
    if (/[^\x20-\x7e]/.test(pass)) throw new Error('The passcode can only contain plain letters, numbers and symbols.');
    headers['x-techpack-passcode'] = pass;
  }
  // The request is given up after its time limit, or at once when `signal` is aborted.
  const stop = new AbortController();
  let timedOut = false;
  const onAbort = () => stop.abort();
  if (signal?.aborted) stop.abort(); else signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; stop.abort(); }, timeoutFor(path));
  let res;
  let json = null;
  try {
    try {
      res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: stop.signal, cache: 'no-store' });
    } catch (err) {
      if (timedOut) throw new Error(TOO_LONG);
      if (err?.name === 'AbortError') throw err;
      throw new Error('Could not reach the server. Check the connection and try again.');
    }
    try { json = await res.json(); } catch { json = null; }
    if (timedOut) throw new Error(TOO_LONG);
    if (stop.signal.aborted) throw aborted();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (!res.ok) {
    // The server explains itself in plain words; show them as they are.
    const err = new Error(typeof json?.error === 'string' && json.error.trim() ? json.error.trim() : `The server returned an error (${res.status}).`);
    err.status = res.status;
    if (res.status === 401) { ui.needPasscode = true; paint(); }
    throw err;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error(UNREADABLE);
  return json;
}

function decode(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That photo could not be read. Choose it again.'));
    img.src = dataUrl;
  });
}

/** The stored image as a data URL the server accepts (PNG, JPEG or WebP, small enough to post). */
async function uploadable(image) {
  if (!isImage(image)) throw new Error('Add a photo first.');
  const { dataUrl } = image;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(dataUrl.slice(0, 40)) && dataUrl.length <= MAX_IMAGE_CHARS) return dataUrl;
  const img = await decode(dataUrl);
  const sw = img.naturalWidth || 1;
  const sh = img.naturalHeight || 1;
  for (const edge of [1600, 1280, 1024, 800, 600]) {
    const scale = Math.min(1, edge / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', 0.85);
    if (out.length <= MAX_IMAGE_CHARS) return out;
  }
  throw new Error('That photo is too large to send. Use a smaller photo.');
}

/** A data URL from the server -> stored image {dataUrl, w, h}, long edge 1600 px at most. */
async function storedImage(dataUrl) {
  const m = typeof dataUrl === 'string' ? /^data:(image\/(?:png|jpeg|webp));base64,/.exec(dataUrl.slice(0, 40)) : null;
  if (!m) throw new Error(UNREADABLE);
  let blob;
  try {
    const bin = atob(dataUrl.slice(m[0].length));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], { type: m[1] });
  } catch {
    throw new Error(UNREADABLE);
  }
  try {
    return await fileToImage(blob, 1600);
  } catch {
    throw new Error('The AI service returned a drawing that could not be opened. Try again.');
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(aborted()); return; }
    const stop = () => { clearTimeout(timer); reject(aborted()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Start a technical flat from a garment photo and wait for it: POST /api/flat, then
 * GET /api/task every 3 s for up to 3 minutes. Resolves to a stored image {dataUrl, w, h}.
 * onState("waiting" | "success") is called as it goes. opts.signal abandons the wait (the
 * polling stops at once; the promise rejects with an AbortError). Throws Error(what to show).
 */
export async function requestFlat(image, view, garmentType, onState, opts = {}) {
  const { signal, intervalMs = 3000, timeoutMs = 180000 } = opts;
  const started = await call('api/flat', { body: { image: await uploadable(image), view, garmentType: typeArg(garmentType) }, signal });
  const taskId = typeof started.taskId === 'string' ? started.taskId : '';
  if (!taskId) throw new Error(UNREADABLE);
  const deadline = Date.now() + timeoutMs;
  let stumbles = 0;
  for (;;) {
    onState?.('waiting');
    await sleep(intervalMs, signal);
    let task;
    try {
      task = await call(`api/task?id=${encodeURIComponent(taskId)}`, { method: 'GET', signal });
      stumbles = 0;
    } catch (err) {
      // The drawing is already paid for: one dropped connection should not lose it.
      const passing = err?.name !== 'AbortError' && (err.status === undefined || err.status >= 500);
      if (!passing || ++stumbles >= 3 || Date.now() > deadline) throw err;
      continue;
    }
    if (task.state === 'success') {
      const stored = await storedImage(task.imageDataUrl);
      onState?.('success');
      return stored;
    }
    if (task.state === 'fail') throw new Error(line(task.error, 300) || 'The AI service could not make this drawing.');
    if (Date.now() > deadline) throw new Error('The drawing is taking longer than 3 minutes. Try again in a little while.');
  }
}

/** Garment analysis of one photo. Every value is an estimate. -> {garmentType, materials, construction, details:[{label, box}], colours} */
export async function analyze(image, garmentType, opts = {}) {
  const json = await call('api/analyze', { body: { image: await uploadable(image), garmentType: typeArg(garmentType) }, signal: opts.signal });
  const lines = (v) => (Array.isArray(v) ? v.map((x) => line(x)).filter(Boolean).slice(0, 12) : []);
  return {
    garmentType: line(json.garmentType, 40).toLowerCase(),
    materials: lines(json.materials),
    construction: lines(json.construction),
    details: objects(json.details, 6).map((d) => {
      const b = d.box && typeof d.box === 'object' ? d.box : {};
      const box = { x: num(b.x), y: num(b.y), w: num(b.w), h: num(b.h) };
      return { label: line(d.label), box };
    }).filter((d) => d.label && Object.values(d.box).every((v) => v !== null) && d.box.w > 0 && d.box.h > 0),
    colours: objects(json.colours, 12).map((c) => ({ category: line(c.category), description: line(c.description) })),
  };
}

/** Estimated flat measurements from a photo of the garment worn. args: {image, itemName, modelHeight, garmentType} -> {measurements:[{name, cm, how}], notes} */
export async function measure(args, opts = {}) {
  const a = args || {};
  const json = await call('api/measure', {
    body: { image: await uploadable(a.image), itemName: a.itemName, modelHeight: a.modelHeight, garmentType: typeArg(a.garmentType) },
    signal: opts.signal,
  });
  return {
    measurements: objects(json.measurements, 20)
      .map((m) => ({ name: line(m.name), cm: num(m.cm), how: line(m.how) }))
      .filter((m) => m.name && m.cm !== null && m.cm > 0),
    notes: line(json.notes, 300),
  };
}

/** Proposed construction points on one garment photo. -> {points:[{n, x, y, text}]} */
export async function autoPoints(image, view, garmentType, opts = {}) {
  const json = await call('api/points', { body: { image: await uploadable(image), view, garmentType: typeArg(garmentType) }, signal: opts.signal });
  const points = objects(json.points, 12)
    .map((p) => ({ x: num(p.x), y: num(p.y), text: line(p.text) }))
    .filter((p) => p.text && p.x !== null && p.y !== null);
  return { points: points.map((p, i) => ({ n: i + 1, ...p })) };
}
