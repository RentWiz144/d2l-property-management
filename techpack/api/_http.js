// Small HTTP helpers shared by every server function. No secrets are read here.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const TOO_BIG = 'That upload is too large for the server. Use a smaller photo.';
const BAD_JSON = 'The request was not valid JSON.';
const UNREADABLE = 'That request could not be read.';

function parse(text) {
  if (!text.trim()) return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, BAD_JSON);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, BAD_JSON);
  return value;
}

// Reads a JSON object body. Works when the host has already parsed it onto req.body
// (Vercel) and when the body is still a stream (local server). Over the limit -> 413.
export async function readJson(req, limitBytes = 4e6) {
  const announced = Number(req.headers?.['content-length']);
  let body;
  try {
    // On Vercel this is a getter that parses on first use and throws on malformed JSON.
    body = req.body;
  } catch {
    throw new HttpError(400, UNREADABLE);
  }
  if (body !== undefined && body !== null) {
    if (announced > limitBytes) throw new HttpError(413, TOO_BIG);
    if (Buffer.isBuffer(body) || typeof body === 'string') {
      if (Buffer.byteLength(body) > limitBytes) throw new HttpError(413, TOO_BIG);
      return parse(body.toString());
    }
    if (typeof body === 'object' && !Array.isArray(body)) return body;
    throw new HttpError(400, BAD_JSON);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = announced > limitBytes;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (!over && size > limitBytes) {
        over = true;
        chunks.length = 0;
      }
      // Keep reading (and discarding) so the sender can receive the 413, but not forever.
      if (over && size > limitBytes * 4) req.destroy();
      if (!over) chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return reject(new HttpError(413, TOO_BIG));
      try {
        resolve(parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', () => reject(new HttpError(400, 'The request was cut off before it finished.')));
    // After 'end' this is a no-op; before it, the sender went away or was cut off above.
    req.on('close', () => reject(over ? new HttpError(413, TOO_BIG) : new HttpError(400, 'The request was cut off before it finished.')));
  });
}

export function send(res, status, obj, headers = {}) {
  if (res.headersSent) return;
  const text = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

// Query string as a plain object, taken from the raw URL so it is the same on every host.
export function query(req) {
  const url = String(req.url || '');
  const at = url.indexOf('?');
  const out = {};
  if (at === -1) return out;
  for (const [k, v] of new URLSearchParams(url.slice(at + 1))) if (!(k in out)) out[k] = v;
  return out;
}

// ---- request and model-output checks ------------------------------------

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

// {mediaType, data} for a png/jpeg/webp data URL, otherwise null.
export function parseImage(value) {
  if (typeof value !== 'string') return null;
  const m = DATA_URL.exec(value);
  return m ? { mediaType: m[1], data: m[2] } : null;
}

export function requireImage(value) {
  const img = parseImage(value);
  if (!img) throw new HttpError(400, 'A photo is required (PNG, JPEG or WebP).');
  return img;
}

// One line of plain text, control characters removed, capped.
export function text(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Model output is looked at this far and no further, however long the array is.
const MAX_INPUT_ITEMS = 200;

// The first `maxItems` non-empty lines among the first 200 entries.
export function textList(value, maxItems = 12) {
  const out = [];
  if (!Array.isArray(value)) return out;
  const end = Math.min(value.length, MAX_INPUT_ITEMS);
  for (let i = 0; i < end && out.length < maxItems; i++) {
    const line = text(value[i]);
    if (line) out.push(line);
  }
  return out;
}

// The first `maxItems` valid entries among the first 200. `clean(entry)` returns the
// tidied entry, or a falsy value to leave it out; entries that are not objects are skipped.
export function list(value, clean, maxItems = 12) {
  const out = [];
  if (!Array.isArray(value)) return out;
  const end = Math.min(value.length, MAX_INPUT_ITEMS);
  for (let i = 0; i < end && out.length < maxItems; i++) {
    const v = value[i];
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const item = clean(v);
    if (item) out.push(item);
  }
  return out;
}

// A finite number from a number or a plain numeric string ("71.5", "71,5"); otherwise null.
export function number(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^\s*-?\d+(?:[.,]\d+)?\s*$/.test(value)) return Number(value.trim().replace(',', '.'));
  return null;
}

export function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}
