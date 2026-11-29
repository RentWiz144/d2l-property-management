// The only file that reads the kie.ai key. It is used for the Authorization header of
// calls to api.kie.ai and nowhere else: never logged, never put in a response or an error.
import { HttpError, readJson, send, query, parseImage } from './_http.js';

const BASE = 'https://api.kie.ai';
const SHORT_MS = 25_000; // upload, create task, task status
const LONG_MS = 50_000; // one vision reply; hosted functions stop at 60 s
const MAX_RESULT_BYTES = 12e6;

export const GARMENT_TYPES = ['jacket', 'hoodie', 't-shirt', 'shirt', 'sweater', 'dress', 'skirt', 'pants', 'shorts'];
export const FLAT_COST_NOTE = 'about 8 credits per drawing at 2K; check kie.ai for the current price';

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

export function checkPasscode(req, env) {
  const want = env && env.TECHPACK_PASSCODE;
  if (!want) return true;
  const got = req && req.headers ? req.headers['x-techpack-passcode'] : undefined;
  return typeof got === 'string' && sameText(got, String(want));
}

// What the handlers use when nothing is injected (tests inject their own).
export function defaultDeps() {
  return {
    fetch: globalThis.fetch,
    env: { KIE_API_KEY: process.env.KIE_API_KEY, TECHPACK_PASSCODE: process.env.TECHPACK_PASSCODE },
  };
}

async function call(path, { method = 'GET', body, timeout = SHORT_MS }, deps) {
  let res;
  try {
    res = await deps.fetch(BASE + path, {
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
  const json = await call('/api/file-base64-upload', { method: 'POST', body: { base64Data: dataUrl, uploadPath: 'techpack', fileName } }, deps);
  const url = json.data && json.data.downloadUrl;
  if (typeof url !== 'string' || !url) throw new KieError(200, UNREADABLE);
  return url;
}

export async function createImageTask(prompt, imageUrl, deps) {
  const json = await call('/api/v1/jobs/createTask', {
    method: 'POST',
    body: { model: 'nano-banana-2', input: { prompt, image_input: [imageUrl], aspect_ratio: 'auto', resolution: '2K', output_format: 'png' } },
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

// Downloads a finished drawing and returns it as a data URL. The key is not sent:
// the file lives on a storage host, not on api.kie.ai.
export async function fetchResultImage(url, deps) {
  const failed = new KieError(0, 'The drawing was made but could not be downloaded. Try again.');
  if (typeof url !== 'string' || !url.startsWith('https://')) throw failed;
  let res;
  let bytes;
  try {
    res = await deps.fetch(url, { signal: AbortSignal.timeout(SHORT_MS) });
    if (!res.ok) throw failed;
    bytes = Buffer.from(await res.arrayBuffer());
  } catch {
    throw failed;
  }
  if (!bytes.length || bytes.length > MAX_RESULT_BYTES) throw failed;
  const declared = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const type = /^image\/(png|jpeg|webp)$/.test(declared) ? declared : 'image/png';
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
  if (!checkPasscode({ headers: deps.headers || {} }, deps.env)) return { status: 401, json: { error: 'Passcode required.' } };
  return null;
}

// Belt and braces: if text that came from upstream ever carried the key, blank it.
function scrub(result, env) {
  const key = env && env.KIE_API_KEY;
  const error = result && result.json && result.json.error;
  if (!key || String(key).length < 8 || typeof error !== 'string' || !error.includes(key)) return result;
  return { status: result.status, json: { ...result.json, error: error.split(key).join('[hidden]') } };
}

// Runs the body of an AI route and turns every expected failure into {status, json}.
export async function runAi(deps, fn) {
  const refused = gate(deps);
  if (refused) return refused;
  try {
    return scrub(await fn(), deps.env);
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
