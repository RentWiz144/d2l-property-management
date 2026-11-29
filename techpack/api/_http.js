// Small HTTP helpers shared by every server function. No secrets are read here.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const TOO_BIG = 'That upload is too large for the server. Use a smaller photo.';
const BAD_JSON = 'The request was not valid JSON.';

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
export async function readJson(req, limitBytes = 8e6) {
  const announced = Number(req.headers?.['content-length']);
  const body = req.body;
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

export function textList(value, maxItems = 12) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => text(v)).filter(Boolean).slice(0, maxItems);
}

export function list(value, maxItems = 12) {
  return Array.isArray(value) ? value.filter((v) => v && typeof v === 'object' && !Array.isArray(v)).slice(0, maxItems * 4) : [];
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
