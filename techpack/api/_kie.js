// The only file that reads the kie.ai key. It is used for the Authorization header of
// calls to the two kie.ai hosts below and nowhere else: never logged, never put in a
// response or an error.
import { isIP } from 'node:net';
import { HttpError, readJson, send, query, parseImage } from './_http.js';

// Tasks, task status, credit and the vision model.
const API_BASE = 'https://api.kie.ai';
// File upload is a separate kie.ai service on its own host; the same path on
// api.kie.ai answers 404 (checked 2026-11-29). Same key, same request body.
const UPLOAD_BASE = 'https://kieai.redpandaai.co';
const SHORT_MS = 25_000; // upload, create task, task status
const LONG_MS = 50_000; // one vision reply; hosted functions stop at 60 s
// A finished drawing goes back to the page as base64 inside JSON (4/3 the size), and a
// hosted function may answer with about 4.5 MB at most.
const MAX_RESULT_BYTES = 3_000_000;

export const GARMENT_TYPES = ['jacket', 'hoodie', 't-shirt', 'shirt', 'sweater', 'dress', 'skirt', 'pants', 'shorts'];
export const FLAT_COST_NOTE = 'about 12 credits per drawing at 2K (measured 2026-12-04); check kie.ai for the current price';

const UNREACHABLE = 'Could not reach the AI service. Check the connection and try again.';
const TOO_SLOW = 'The AI service took too long to answer. Try again.';
const UNREADABLE = 'The AI reply could not be read. Try again.';

export class KieError extends Error {
  constructor(status, userMessage) {
    super(userMessage);
    this.name = 'KieError';
    this.status = status;
    this.userMessage = userMessage;
  }
}

export function messageForStatus(status) {
  if (status === 401 || status === 403) return 'The AI key was rejected.';
  if (status === 402) return 'The AI account is out of credits.';
  if (status === 429) return 'The AI service is busy. Try again in a minute.';
  return `The AI service returned an error (${status}).`;
}

export function kieEnabled(env) {
  return !!(env && env.KIE_API_KEY);
}

function sameText(a, b) {
  // Compare every character so the time taken does not reveal how much matched.
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export const NO_PASSCODE = 'Set a passcode on the server before using AI.';

// True when no passcode is set and the server is not marked as local. AI costs money
// per call, so a server other people can reach must not run it without a passcode.
// TECHPACK_LOCAL is "1" only when server.js adds it, for a server listening on this
// computer alone; it is not read from the process environment.
export function passcodeMissing(env) {
  return !(env && env.TECHPACK_PASSCODE) && !(env && env.TECHPACK_LOCAL === '1');
}

// With a passcode set, the x-techpack-passcode header must equal it. With none set,
// only a local server passes.
export function checkPasscode(req, env) {
  const want = env && env.TECHPACK_PASSCODE;
  if (!want) return !passcodeMissing(env);
  const got = req && req.headers ? req.headers['x-techpack-passcode'] : undefined;
  return typeof got === 'string' && sameText(got, String(want));
}

// What the handlers use when nothing is injected (tests inject their own, and the local
// server adds TECHPACK_LOCAL). A hosted function gets exactly this: no TECHPACK_LOCAL.
export function defaultDeps() {
  return {
    fetch: globalThis.fetch,
    env: { KIE_API_KEY: process.env.KIE_API_KEY, TECHPACK_PASSCODE: process.env.TECHPACK_PASSCODE },
  };
}

async function call(path, { method = 'GET', body, timeout = SHORT_MS, base = API_BASE }, deps) {
  let res;
  try {
    res = await deps.fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${deps.env.KIE_API_KEY}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new KieError(0, err && (err.name === 'TimeoutError' || err.name === 'AbortError') ? TOO_SLOW : UNREACHABLE);
  }
  if (!res.ok) throw new KieError(res.status, messageForStatus(res.status));
  let json;
  try {
    json = await res.json();
  } catch {
    throw new KieError(res.status, UNREADABLE);
  }
  if (!json || typeof json !== 'object') throw new KieError(res.status, UNREADABLE);
  // kie.ai also reports failures as {code, msg} inside an HTTP 200.
  if (json.code !== undefined && Number(json.code) !== 200) {
    const code = Number(json.code);
    throw new KieError(code, messageForStatus(Number.isFinite(code) ? code : 500));
  }
  if (json.type === 'error' || json.error) throw new KieError(res.status, 'The AI service returned an error instead of an answer.');
  return json;
}

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export async function uploadImage(dataUrl, deps) {
  const img = parseImage(dataUrl);
  if (!img) throw new HttpError(400, 'A photo is required (PNG, JPEG or WebP).');
  const fileName = `techpack-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${EXT[img.mediaType]}`;
  const json = await call('/api/file-base64-upload', { method: 'POST', base: UPLOAD_BASE, body: { base64Data: dataUrl, uploadPath: 'techpack', fileName } }, deps);
  const url = json.data && json.data.downloadUrl;
  if (typeof url !== 'string' || !url) throw new KieError(200, UNREADABLE);
  return url;
}

export async function createImageTask(prompt, imageUrl, deps) {
  const json = await call('/api/v1/jobs/createTask', {
    method: 'POST',
    // jpg, not png: a 2K line drawing as png can be too large to send back to the page.
    body: { model: 'nano-banana-2', input: { prompt, image_input: [imageUrl], aspect_ratio: 'auto', resolution: '2K', output_format: 'jpg' } },
  }, deps);
  const taskId = json.data && json.data.taskId;
  if (typeof taskId !== 'string' || !taskId) throw new KieError(200, UNREADABLE);
  return taskId;
}

export async function taskInfo(taskId, deps) {
  const json = await call(`/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`, {}, deps);
  const data = json.data && typeof json.data === 'object' ? json.data : {};
  let resultUrls = [];
  if (typeof data.resultJson === 'string' && data.resultJson) {
    try {
      const parsed = JSON.parse(data.resultJson);
      if (parsed && Array.isArray(parsed.resultUrls)) resultUrls = parsed.resultUrls.filter((u) => typeof u === 'string');
    } catch {
      // left empty; the caller reports it
    }
  }
  return { state: typeof data.state === 'string' ? data.state : 'waiting', resultUrls, failMsg: typeof data.failMsg === 'string' ? data.failMsg : '' };
}

// The address of a finished drawing, if it is https on an ordinary public host name.
// The address comes from upstream, so it is not trusted: an IP address, "localhost" or a
// bare name with no dot could point this server at itself or at the network it sits in.
function resultUrl(value) {
  if (typeof value !== 'string') return null;
  let url;
  try {
    url = new URL(value); // also turns 2130706433, 0x7f.1 and 127.1 into 127.0.0.1
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('[') || isIP(host)) return null;
  if (!host.includes('.')) return null;
  if (host === 'localhost' || host.endsWith('.localhost')) return null;
  return url;
}

// The body as one Buffer, or an error as soon as it is known to be over the limit.
// Read piece by piece so an oversized or endless body is never held in memory.
async function readCapped(res, limit) {
  if (!res.body) throw new Error('no body');
  if (Number(res.headers.get('content-length')) > limit) {
    await res.body.cancel().catch(() => {});
    throw new Error('too large');
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

// image/jpeg, image/png or image/webp, otherwise null. The type the host declares
// decides; only when it declares none (or just "bytes") is the file itself looked at.
function imageType(declared, bytes) {
  const type = String(declared || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/png' || type === 'image/webp') return type;
  if (type && type !== 'application/octet-stream' && type !== 'binary/octet-stream') return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Downloads a finished drawing and returns it as a data URL. The key is not sent:
// the file lives on a storage host, not on api.kie.ai. Redirects are refused, so the
// host that was checked is the host that answers.
export async function fetchResultImage(url, deps) {
  const failed = new KieError(0, 'The drawing was made but could not be downloaded. Try again.');
  const target = resultUrl(url);
  if (!target) throw failed;
  // One signal for both ways of giving up: too slow, or too large.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SHORT_MS);
  let res;
  let bytes;
  try {
    res = await deps.fetch(target.href, { redirect: 'error', signal: stop.signal });
    if (!res.ok) throw failed;
    bytes = await readCapped(res, MAX_RESULT_BYTES);
  } catch {
    stop.abort(); // drop the connection: nothing more is wanted from it
    throw failed;
  } finally {
    clearTimeout(timer);
  }
  const type = bytes.length ? imageType(res.headers.get('content-type'), bytes) : null;
  if (!type) throw failed;
  return `data:${type};base64,${bytes.toString('base64')}`;
}

function parseJsonObject(reply) {
  let s = String(reply).trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();
  const tryParse = (t) => {
    try {
      return JSON.parse(t);
    } catch {
      return undefined;
    }
  };
  let value = tryParse(s);
  if (value === undefined && !s.startsWith('[')) {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a !== -1 && b > a) value = tryParse(s.slice(a, b + 1));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new KieError(200, UNREADABLE);
  return value;
}

export async function visionJson(system, userText, dataUrl, deps) {
  const img = parseImage(dataUrl);
  if (!img) throw new HttpError(400, 'A photo is required (PNG, JPEG or WebP).');
  const json = await call('/claude/v1/messages', {
    method: 'POST',
    timeout: LONG_MS,
    body: {
      model: 'claude-sonnet-5-5',
      max_tokens: 2000,
      system,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } }, { type: 'text', text: userText }] }],
    },
  }, deps);
  const block = Array.isArray(json.content) ? json.content.find((b) => b && b.type === 'text' && typeof b.text === 'string') : null;
  if (!block) throw new KieError(200, UNREADABLE);
  return parseJsonObject(block.text);
}

// ---- shared handler plumbing --------------------------------------------

// 503 / 401 answer when AI may not be used, otherwise null.
export function gate(deps) {
  if (!kieEnabled(deps.env)) return { status: 503, json: { error: 'AI is not set up on this server.' } };
  if (passcodeMissing(deps.env)) return { status: 401, json: { error: NO_PASSCODE } };
  if (!checkPasscode({ headers: deps.headers || {} }, deps.env)) return { status: 401, json: { error: 'Passcode required.' } };
  return null;
}

// Text that came from upstream, with the key blanked wherever it appears, whatever
// its length. Call it on the whole text, before anything shortens it.
export function hideKey(value, env) {
  if (typeof value !== 'string') return '';
  const key = env && env.KIE_API_KEY ? String(env.KIE_API_KEY) : '';
  return key ? value.split(key).join('[hidden]') : value;
}

// Runs the body of an AI route and turns every expected failure into {status, json}.
export async function runAi(deps, fn) {
  const refused = gate(deps);
  if (refused) return refused;
  try {
    return await fn();
  } catch (err) {
    if (err instanceof KieError) return { status: 502, json: { error: err.userMessage } };
    if (err instanceof HttpError) return { status: err.status, json: { error: err.message } };
    throw err;
  }
}

export function garmentTypeOrThrow(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '' || value === 'not set') {
    if (required) throw new HttpError(400, 'Choose a garment type first.');
    return '';
  }
  if (typeof value !== 'string' || !GARMENT_TYPES.includes(value)) throw new HttpError(400, 'Unknown garment type.');
  return value;
}

export function viewOrThrow(value) {
  if (value !== 'front' && value !== 'back') throw new HttpError(400, 'View must be "front" or "back".');
  return value;
}

// Builds the (req, res) function a host calls. `deps` is only passed by tests and the
// local server; hosts call with (req, res) and get the real fetch and environment.
export function route({ method, ai = true, handle }) {
  return async function handler(req, res, injected) {
    try {
      if (req.method !== method) return send(res, 405, { error: `Use ${method} for this address.` }, { Allow: method });
      const deps = { ...(injected || defaultDeps()), headers: req.headers || {} };
      if (ai) {
        // Refuse before reading a large body.
        const refused = gate(deps);
        if (refused) {
          req.resume?.();
          return send(res, refused.status, refused.json);
        }
      }
      const body = method === 'GET' ? query(req) : await readJson(req);
      const out = await handle(body, deps);
      return send(res, out.status, out.json);
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      // No detail in the log or the reply: an unexpected error text is not vetted.
      console.error(`techpack api: unexpected ${err && err.name ? err.name : 'error'} on ${method} ${String(req.url || '').split('?')[0]}`);
      return send(res, 500, { error: 'Something went wrong on the server.' });
    }
  };
}
