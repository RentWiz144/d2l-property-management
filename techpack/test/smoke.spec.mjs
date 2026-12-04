// Browser smoke test for ChoZen Tech Pack Studio. Started by run-smoke.mjs.
// `checks` is an ordered list sharing one page; later tasks append their own checks to it.
import assert from 'node:assert/strict';
import path from 'node:path';
import zlib from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Playwright is installed globally, where `require` finds it and a bare ESM import does not.
const { chromium } = createRequire(import.meta.url)('playwright');
import { newPack, newRow, letterFor, serializePack, uid } from '../public/lib/pack.js';
import { newPO, issuePO } from '../public/lib/po.js';

export const tid = (id) => `[data-testid="${id}"]`;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A solid-colour RGB PNG of any size, built without dependencies. */
export function makePng(width, height, [r, g, b] = [180, 30, 40]) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Accept (or dismiss) the next confirm/alert and return its message once it has shown. */
export function nextDialog(page, accept = true) {
  return new Promise((resolve, reject) => {
    const onDialog = async (d) => {
      clearTimeout(timer);
      const message = d.message();
      if (accept) await d.accept(); else await d.dismiss();
      resolve(message);
    };
    // A question that never comes fails the check instead of hanging the whole run.
    const timer = setTimeout(() => { page.off('dialog', onDialog); reject(new Error('the page did not ask anything (no confirm appeared)')); }, 6000);
    page.once('dialog', onDialog);
  });
}

/** Accept (or dismiss) the next `n` confirms, which follow one another at once, and return their messages in order. */
export function nextDialogs(page, n, accept = true) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const onDialog = async (d) => {
      messages.push(d.message());
      if (messages.length === n) { clearTimeout(timer); page.off('dialog', onDialog); }
      if (accept) await d.accept(); else await d.dismiss();
      if (messages.length === n) resolve(messages);
    };
    const timer = setTimeout(() => { page.off('dialog', onDialog); reject(new Error(`the page asked ${messages.length} question(s), not ${n}: ${JSON.stringify(messages)}`)); }, 6000);
    page.on('dialog', onDialog);
  });
}

/** Wait until the page says the pack is stored. */
export async function waitSaved(page) {
  await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === 'Saved', tid('save-status'));
}

const value = (page, id) => page.inputValue(tid(id));
async function expectValue(page, id, expected) {
  await page.waitForFunction(([sel, v]) => document.querySelector(sel)?.value === v, [tid(id), expected])
    .catch(async () => assert.equal(await value(page, id).catch(() => '(missing)'), expected, `${id} value`));
}
async function downloadText(page, id) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(tid(id))]);
  return { text: await readFile(await download.path(), 'utf8'), name: download.suggestedFilename() };
}

const STYLE = 'Orbit Shell Jacket';
const SHEETS = ['cover', 'flats', 'pom', 'materials', 'construction', 'colours', 'labels', 'artworks'];

export const checks = [
  { name: 'page title contains the product name', async fn({ page }) {
    assert.match(await page.title(), /ChoZen Tech Pack Studio/);
    await page.waitForSelector(tid('field-styleName'));
  } },
  { name: 'no console errors on load', async fn({ errors }) {
    assert.deepEqual(errors, []);
  } },
  { name: 'style name typed in the form shows on the cover', async fn({ page }) {
    await page.fill(tid('field-styleName'), STYLE);
    await page.fill(tid('field-styleNumber'), 'CZ-JK-001');
    await page.fill(tid('field-company'), 'The ChoZen Collection');
    await page.waitForFunction((t) => document.querySelector('[data-page="cover"]')?.textContent.includes(t), STYLE);
  } },
  { name: 'grading: base 46 with step 2 gives 48 in the next size', async fn({ page }) {
    await page.fill(tid('cell-A-M'), '46');
    await page.fill(tid('step-A-L'), '2');
    await page.click(tid('grade-A'));
    await expectValue(page, 'cell-A-L', '48.0');
    await page.waitForFunction(() => document.querySelector('[data-page="pom"]')?.textContent.includes('48'));
  } },
  { name: 'grading a row with no base value says so and fills nothing', async fn({ page }) {
    await page.click(tid('grade-B'));
    await page.waitForFunction((sel) => /Row B: type the base size \(M\)/.test(document.querySelector(sel)?.textContent || ''), tid('notice'));
    await expectValue(page, 'cell-B-L', '');
    assert.equal(await page.locator(tid('step-A-XS')).count(), 0, 'the first size has no step');
    assert.equal(await page.locator(tid('step-A-M')).count(), 1, 'the base size has a step from the size before it');
  } },
  { name: 'unit toggle shows 46 cm as 18.11 in, and 46 again in cm', async fn({ page }) {
    await page.click(tid('unit-toggle'));
    await expectValue(page, 'cell-A-M', '18.11');
    await page.click(tid('unit-toggle'));
    await expectValue(page, 'cell-A-M', '46.0');
  } },
  { name: 'size range S, M, L keeps the M value and removes XS', async fn({ page }) {
    assert.equal(await page.locator(tid('cell-A-XS')).count(), 1);
    await page.fill(tid('field-sizeRange'), 'S, M, L');
    const asked = nextDialog(page, true); // the sizes being dropped hold graded values, so the page asks before dropping them
    await page.press(tid('field-sizeRange'), 'Tab');
    assert.match(await asked, /^Removing sizes XS, XL, 2XL, 3XL will delete their measurements\. Continue\?$/);
    await expectValue(page, 'cell-A-M', '46.0');
    await expectValue(page, 'cell-A-L', '48.0');
    assert.equal(await page.locator(tid('cell-A-XS')).count(), 0);
  } },
  { name: 'a 4000x3000 photo is stored at 1600 px or less on its long edge', async fn({ page }) {
    await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(4000, 3000) });
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-page="cover"] img[data-photo="front"]');
      return img && img.complete && img.naturalWidth > 0;
    });
    const size = await page.$eval('[data-page="cover"] img[data-photo="front"]', (img) => [img.naturalWidth, img.naturalHeight]);
    assert.ok(Math.max(...size) <= 1600, `long edge ${Math.max(...size)}`);
    assert.ok(Math.max(...size) >= 1000, `photo was shrunk too far: ${size}`);
  } },
  { name: 'a file that is not an image is refused with a message', async fn({ page }) {
    await page.setInputFiles(tid('photo-back'), { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.includes('That file is not an image.'), tid('notice'));
    assert.equal(await page.locator('[data-page="cover"] img[data-photo="back"]').count(), 0);
  } },
  { name: 'export measurements CSV downloads the table', async fn({ page }) {
    const { text, name } = await downloadText(page, 'export-csv');
    // The file may open with a byte-order mark so spreadsheet programs read it as UTF-8.
    const lines = text.replace(/^\uFEFF/, '').split('\r\n');
    assert.ok(lines[0].startsWith('POM,Measurement (cm)'), lines[0]);
    assert.equal(lines[0], 'POM,Measurement (cm),Tol +/-,S,M,L');
    assert.ok(lines[1].startsWith('A,SHOULDER,'), lines[1]);
    const cells = lines[1].split(',');
    assert.equal(cells.length, 6, lines[1]);
    assert.deepEqual(cells.slice(4).map(Number), [46, 48], lines[1]);
    assert.match(name, /\.csv$/);
  } },
  { name: 'reload keeps the pack', async fn({ page }) {
    await waitSaved(page);
    await page.reload();
    await page.waitForSelector(tid('field-styleName'));
    await expectValue(page, 'field-styleName', STYLE);
    await expectValue(page, 'cell-A-M', '46.0');
    await page.waitForFunction(() => document.querySelector('[data-page="cover"] img[data-photo="front"]')?.naturalWidth > 0);
  } },
  { name: 'export pack then import it restores the style name', async fn({ page, state }) {
    const { text, name } = await downloadText(page, 'export-pack');
    assert.match(name, /\.json$/);
    assert.equal(JSON.parse(text).format, 'chozen-techpack');
    state.packFile = { name, mimeType: 'application/json', buffer: Buffer.from(text) };
    await page.fill(tid('field-styleName'), 'Changed by mistake');
    const asked = nextDialog(page);
    await page.setInputFiles(tid('import-pack'), state.packFile);
    assert.match(await asked, /replace/i);
    await expectValue(page, 'field-styleName', STYLE);
    await page.waitForFunction((t) => document.querySelector('[data-page="cover"]')?.textContent.includes(t), STYLE);
  } },
  { name: 'importing a file that is not a pack says so and changes nothing', async fn({ page }) {
    await page.setInputFiles(tid('import-pack'), { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.includes('Not a ChoZen tech pack file'), tid('notice'));
    await expectValue(page, 'field-styleName', STYLE);
    await expectValue(page, 'cell-A-M', '46.0');
    assert.equal(await page.locator(`${tid('pack-select')} option`).count(), 1);
  } },
  { name: 'colourways: add a colourway and a colour row, shown on the colours sheet', async fn({ page }) {
    await page.click(tid('add-colourway'));
    await page.fill(tid('colourway-0-name'), 'Black / Chrome');
    await page.click(tid('colourway-0-add-colour'));
    await page.fill(tid('colour-0-0-category'), 'Main body');
    await page.fill(tid('colour-0-0-code'), 'CZ-BLACK-01');
    await page.fill(tid('colour-0-0-hex'), '#101216');
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-page="colours"]')?.textContent || '';
      return t.includes('Black / Chrome') && t.includes('CZ-BLACK-01') && t.includes('Confirm every colour against a physical swatch before production.');
    });
  } },
  { name: 'text sections and a flat upload reach their sheets', async fn({ page }) {
    await page.fill(tid('materials'), 'Shell: 100% nylon ripstop 70D\n> Water repellent finish\nLining: mesh');
    await page.fill(tid('construction'), 'Twin needle topstitch at shoulder\nBartack pocket corners');
    await page.fill(tid('labels'), 'Woven main label at centre back neck');
    await page.setInputFiles(tid('flat-front-upload'), { name: 'flat.png', mimeType: 'image/png', buffer: makePng(900, 1100, [250, 250, 250]) });
    await page.waitForFunction(() => document.querySelector('[data-page="flats"] img[data-flat="front"]')?.naturalWidth > 0);
    await page.click(tid('add-artwork'));
    await page.fill(tid('artwork-0-name'), 'Chest logo');
    await page.waitForFunction(() => document.querySelector('[data-page="materials"]')?.textContent.includes('nylon ripstop')
      && document.querySelector('[data-page="construction"]')?.textContent.includes('Bartack')
      && document.querySelector('[data-page="labels"]')?.textContent.includes('Woven main label')
      && document.querySelector('[data-page="artworks"]')?.textContent.includes('Chest logo'));
  } },
  { name: 'screen view at 1500x1000 (screenshot)', async fn({ page, outDir }) {
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); document.getElementById('form').scrollTop = 0; });
    await page.screenshot({ path: path.join(outDir, 'screen-1500x1000-measurements.png'), clip: { x: 0, y: 0, width: 1500, height: 1000 } }).catch(() => {});
    await page.locator('[data-section="measurements"]').scrollIntoViewIfNeeded();
    await page.evaluate(() => { const f = document.getElementById('form'); f.scrollTop = document.querySelector('[data-section="measurements"]').offsetTop - f.offsetTop; document.querySelector('.preview-col').scrollTop = 1500; });
    await page.screenshot({ path: path.join(outDir, 'screen-1500x1000-measurements.png') });
    await page.evaluate(() => { document.getElementById('form').scrollTop = 0; document.querySelector('.preview-col').scrollTop = 0; });
    await page.screenshot({ path: path.join(outDir, 'screen-1500x1000.png') });
    const preview = await page.locator(tid('preview')).boundingBox();
    const form = await page.locator(tid('field-styleName')).boundingBox();
    assert.ok(preview.x > form.x + form.width - 1, 'preview sits to the right of the form on a wide screen');
  } },
  { name: 'print media: form hidden, eight sheets in order', async fn({ page, outDir }) {
    await page.emulateMedia({ media: 'print' });
    try {
      assert.equal(await page.isVisible(tid('field-styleName')), false, 'form is hidden in print');
      assert.equal(await page.isVisible(tid('print')), false, 'toolbar is hidden in print');
      assert.deepEqual(await page.$$eval('.sheet', (els) => els.map((e) => e.dataset.page)), SHEETS);
      for (const name of SHEETS) assert.ok(await page.isVisible(`.sheet[data-page="${name}"]`), `${name} sheet prints`);
      const headers = await page.$$eval('.sheet', (els) => els.map((e) => e.querySelectorAll('.hb').length));
      assert.deepEqual(headers, [0, 2, 2, 2, 2, 2, 2, 2], 'header block top and bottom of every sheet but the cover');
      const colours = await page.$eval('.sheet[data-page="pom"]', (el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
      assert.deepEqual(colours, ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']);
      await page.screenshot({ path: path.join(outDir, 'print-media.png'), fullPage: true });
    } finally {
      await page.emulateMedia({ media: null });
    }
  } },
  { name: 'phone view 390x844: nothing overflows sideways (screenshot)', async fn({ page, outDir }) {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await page.waitForTimeout(300);
      const over = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const clipped = (el) => {
          for (let p = el.parentElement; p; p = p.parentElement) {
            if (getComputedStyle(p).overflowX !== 'visible' && p.getBoundingClientRect().right <= vw + 1) return true;
          }
          return false;
        };
        const bad = [];
        for (const el of document.body.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
          if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) bad.push(`${el.tagName.toLowerCase()}.${el.className || ''}[${el.dataset.testid || ''}] ${Math.round(r.left)}..${Math.round(r.right)}`);
        }
        return { bad: bad.slice(0, 8), scrollWidth: document.documentElement.scrollWidth, vw };
      });
      assert.deepEqual(over.bad, []);
      assert.ok(over.scrollWidth <= over.vw + 1, `page scrolls sideways: ${over.scrollWidth} > ${over.vw}`);
      const preview = await page.locator(tid('preview')).boundingBox();
      const form = await page.locator(tid('field-styleName')).boundingBox();
      assert.ok(preview.y > form.y, 'form comes first when the columns stack');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(outDir, 'phone-390x844.png') });
      await page.screenshot({ path: path.join(outDir, 'phone-390-full.png'), fullPage: true });
    } finally {
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
  } },
  { name: 'removing the base size from the size range picks a new base without an error', async fn({ page, errors }) {
    const before = errors.length;
    assert.equal(await value(page, 'base-size'), 'M');
    await page.fill(tid('field-sizeRange'), 'S, L');
    const asked = nextDialog(page, true); // M holds 46
    await page.press(tid('field-sizeRange'), 'Tab');
    assert.match(await asked, /^Removing sizes M will delete their measurements\. Continue\?$/);
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 0, tid('cell-A-M'));
    assert.ok(['S', 'L'].includes(await value(page, 'base-size')), `base is ${await value(page, 'base-size')}`);
    // Base is now S (44.5 from the first grading); the step to L is still 2.
    await page.click(tid('grade-A'));
    await expectValue(page, 'cell-A-L', '46.5');
    assert.ok(!(await page.textContent('[data-page="pom"]')).includes('NaN'));
    assert.deepEqual(errors.slice(before), []);
  } },
  { name: 'reset asks first; cancelling keeps the pack, accepting clears it', async fn({ page }) {
    const refused = nextDialog(page, false);
    await page.click(tid('reset'));
    assert.match(await refused, /reset/i);
    await expectValue(page, 'field-styleName', STYLE);
    const accepted = nextDialog(page, true);
    await page.click(tid('reset'));
    await accepted;
    await expectValue(page, 'field-styleName', '');
    await expectValue(page, 'field-description', '1st Sample');
    await expectValue(page, 'field-sizeRange', 'XS, S, M, L, XL, 2XL, 3XL');
    // the preview is redrawn a frame after the form (F10: Reset now reads storage before it asks, so the click no longer waits for it)
    await page.waitForFunction(() => document.querySelectorAll('[data-page="cover"] img').length === 0)
      .catch(() => assert.fail('the cover still shows a photo after Reset'));
  } },
];

// ---- Task 4: dimension lines, markers, flats, AI wiring, colour detection ---------------
// Every /api/* call below is answered here by page.route. Nothing reaches the AI service.

const COST_NOTE = 'about 12 credits per drawing at 2K (measured 2026-12-04); check kie.ai for the current price';
const AI_ON = { ai: true, passcodeRequired: false, flatCostNote: COST_NOTE, aiBlockedReason: null };
const SEND_NOTICE = 'This sends the photo to the AI service (kie.ai) to be processed. Continue?';
// F6: asked before every paid AI action that sends a photo, each time (flats keep their own cost question).
const PAID_NOTICE = 'This uses a small amount of paid AI credits and sends the photo to the AI service (kie.ai). Continue?';
const AI_SEPARATOR = '— AI estimate, check before sending —';
const XSS = '<img src=x onerror=window.__xss=1>';

/** Answer every /api/* request from state.api[name]; anything unexpected gets a 500 and is recorded. */
async function installApi({ page, state }) {
  if (state.api) return;
  state.api = {};
  state.calls = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname.replace(/^\/api\//, '');
    const handler = state.api[name];
    if (name === 'config' && !handler) return route.fallback();
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    if (name !== 'config') state.calls.push({ name, headers: req.headers(), body, query: Object.fromEntries(url.searchParams) });
    const out = handler
      ? await handler({ headers: req.headers(), body, query: Object.fromEntries(url.searchParams) })
      : { status: 500, json: { error: `Unexpected call to ${name} in the smoke test.` } };
    return route.fulfill({ status: out.status ?? 200, contentType: 'application/json', body: JSON.stringify(out.json) });
  });
}
const callsTo = (state, name) => state.calls.filter((c) => c.name === name).length;

/** Console errors the browser logs for an HTTP status a check asked for on purpose. */
function forgive(errors, from, pattern) {
  for (let i = errors.length - 1; i >= from; i--) if (pattern.test(errors[i])) errors.splice(i, 1);
}

async function reloadReady(page) {
  await waitSaved(page);
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  await page.waitForSelector(tid('field-styleName'));
}

/** A PNG drawn in the page: "flat" is a black outline on white, "photo" a coloured garment on a pale backdrop. */
async function drawPng(page, kind, width, height) {
  const dataUrl = await page.evaluate(([k, w, h]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = k === 'flat' ? '#ffffff' : '#f6f6f4';
    g.fillRect(0, 0, w, h);
    const body = () => {
      g.beginPath();
      g.moveTo(w * 0.36, h * 0.1); g.lineTo(w * 0.2, h * 0.16); g.lineTo(w * 0.04, h * 0.42); g.lineTo(w * 0.17, h * 0.49);
      g.lineTo(w * 0.26, h * 0.36); g.lineTo(w * 0.26, h * 0.9); g.lineTo(w * 0.74, h * 0.9); g.lineTo(w * 0.74, h * 0.36);
      g.lineTo(w * 0.83, h * 0.49); g.lineTo(w * 0.96, h * 0.42); g.lineTo(w * 0.8, h * 0.16); g.lineTo(w * 0.64, h * 0.1);
      g.quadraticCurveTo(w * 0.5, h * 0.19, w * 0.36, h * 0.1);
      g.closePath();
    };
    if (k === 'flat') {
      g.lineWidth = Math.max(3, w / 220); g.strokeStyle = '#000'; g.lineJoin = 'round';
      body(); g.stroke();
      g.setLineDash([10, 8]); g.lineWidth = 2;
      g.strokeRect(w * 0.26, h * 0.86, w * 0.48, 1);
      g.strokeRect(w * 0.56, h * 0.3, w * 0.12, h * 0.12);
    } else {
      g.fillStyle = '#1d2f5c'; body(); g.fill();
      g.fillStyle = '#b3202c'; g.fillRect(w * 0.26, h * 0.84, w * 0.48, h * 0.06);
      g.fillStyle = '#c8ccd2'; g.fillRect(w * 0.56, h * 0.3, w * 0.12, h * 0.12);
    }
    return c.toDataURL('image/png');
  }, [kind, width, height]);
  return { name: `${kind}.png`, mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1], 'base64'), dataUrl };
}

/** Where a handle or marker sits inside its overlay, in CSS pixels, and how big it is to the finger. */
async function spot(page, id) {
  await page.waitForSelector(tid(id), { state: 'attached' });
  return page.$eval(tid(id), (el) => {
    const box = el.ownerSVGElement.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, w: r.width, h: r.height, fx: (r.left + r.width / 2 - box.left) / box.width, fy: (r.top + r.height / 2 - box.top) / box.height };
  });
}
async function dragBy(page, id, dx, dy) {
  const el = page.locator(tid(id));
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 6 });
  await page.mouse.up();
}
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
const aiStatus = (page) => page.textContent(tid('ai-status'));
async function waitStatus(page, wanted) {
  await page.waitForFunction(([sel, t]) => (document.querySelector(sel)?.textContent || '').includes(t), [tid('ai-status'), wanted])
    .catch(async () => assert.fail(`ai-status is "${await aiStatus(page).catch(() => '(missing)')}", wanted "${wanted}"`));
}
const rowCount = (page) => page.locator('.pom[data-row]').count();
const lineHandles = (page) => page.locator('[data-testid^="line-"][data-testid$="-a"]').count();

checks.push(
  { name: 'T4 uploading a flat creates one dimension line per measurement row, none on top of another', async fn(ctx) {
    const { page, state } = ctx;
    await installApi(ctx);
    state.flat = await drawPng(page, 'flat', 900, 1100);
    await page.setInputFiles(tid('flat-front-upload'), state.flat);
    await page.waitForSelector(tid('line-A-a'), { state: 'attached' });
    const rows = await rowCount(page);
    assert.equal(rows, 6, 'starter rows of a new pack');
    assert.equal(await lineHandles(page), rows);
    assert.equal(await page.locator('[data-testid^="line-"][data-testid$="-b"]').count(), rows);
    const spots = [];
    for (const letter of 'ABCDEF') spots.push(await spot(page, `line-${letter}-a`), await spot(page, `line-${letter}-b`));
    for (const s of spots) {
      assert.ok(s.w >= 28 && s.h >= 28, `handle is ${s.w}x${s.h}, needs 28px or more`);
      assert.ok(s.fx > 0.02 && s.fx < 0.98 && s.fy > 0.02 && s.fy < 0.98, `handle at ${s.fx},${s.fy} is not inside the image`);
    }
    const ys = spots.filter((_, i) => i % 2 === 0).map((s) => Math.round(s.y));
    assert.equal(new Set(ys).size, rows, `lines stacked on top of each other: ${ys}`);
    state.lineA = spots[0];
    await page.waitForFunction((n) => document.querySelectorAll('[data-page="flats"] [data-stage="flat-front"] svg line').length === n, rows);
  } },
  { name: 'T4 adding a POM row adds a line; deleting a row removes its line and the rest keep their place', async fn({ page }) {
    await page.click(tid('add-row'));
    await page.waitForSelector(tid('line-G-a'), { state: 'attached' });
    await page.click(tid('add-row'));
    await page.waitForSelector(tid('line-H-a'), { state: 'attached' });
    assert.equal(await lineHandles(page), 8);
    await dragBy(page, 'line-H-a', 30, -45);
    const h = await spot(page, 'line-H-a');
    await page.click(tid('delete-row-G'));
    await page.waitForSelector(tid('line-H-a'), { state: 'detached' });
    const g = await spot(page, 'line-G-a');
    assert.ok(near(g.x, h.x) && near(g.y, h.y), `row H became G but its line moved: ${JSON.stringify([h, g])}`);
    await page.click(tid('delete-row-G'));
    await page.waitForSelector(tid('line-G-a'), { state: 'detached' });
    assert.equal(await lineHandles(page), 6);
    await page.waitForFunction(() => document.querySelectorAll('[data-page="flats"] [data-stage="flat-front"] svg line').length === 6);
  } },
  { name: 'T4 dragging line-A-a by 40px moves it, and it is still there after a reload', async fn({ page }) {
    const before = await spot(page, 'line-A-a');
    await dragBy(page, 'line-A-a', 40, 25);
    const after = await spot(page, 'line-A-a');
    assert.ok(near(after.x, before.x + 40) && near(after.y, before.y + 25), `moved from ${before.x},${before.y} to ${after.x},${after.y}`);
    await reloadReady(page);
    const again = await spot(page, 'line-A-a');
    assert.ok(near(again.x, before.x + 40) && near(again.y, before.y + 25), `after reload at ${again.x},${again.y}`);
  } },
  { name: 'T4 print media: lines are on the flats sheet; "Hide lines" removes them from editor and print (screenshots)', async fn({ page, outDir }) {
    await page.locator('[data-slot="lines-editor"]').screenshot({ path: path.join(outDir, 'task4-line-editor.png') });
    const inPrint = async () => {
      await page.emulateMedia({ media: 'print' });
      try {
        return {
          lines: await page.locator('[data-page="flats"] svg line').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden').length),
          letters: (await page.locator('[data-page="flats"] svg text').allTextContents()).join(''),
        };
      } finally {
        await page.emulateMedia({ media: null });
      }
    };
    assert.deepEqual(await inPrint(), { lines: 6, letters: 'ABCDEF' });
    await page.emulateMedia({ media: 'print' });
    await page.locator('.sheet[data-page="flats"]').screenshot({ path: path.join(outDir, 'task4-flats-sheet.png') });
    await page.emulateMedia({ media: null });

    await page.click(tid('lines-hide'));
    await page.waitForSelector(tid('line-A-a'), { state: 'detached' });
    await page.waitForFunction(() => document.querySelectorAll('[data-page="flats"] svg line').length === 0);
    assert.deepEqual(await inPrint(), { lines: 0, letters: '' });
    assert.equal(await page.getAttribute(tid('lines-hide'), 'aria-pressed'), 'true');
    await page.click(tid('lines-hide'));
    await page.waitForSelector(tid('line-A-a'), { state: 'attached' });
    await page.waitForFunction(() => document.querySelectorAll('[data-page="flats"] svg line').length === 6);
  } },
  { name: 'T4 lines-reset asks first, then puts the lines back where they started', async fn({ page, state }) {
    const asked = nextDialog(page);
    await page.click(tid('lines-reset'));
    assert.match(await asked, /starting position/i);
    await page.waitForFunction(([sel, x]) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return Math.abs(r.left + r.width / 2 - el.ownerSVGElement.getBoundingClientRect().left - x) < 1.5;
    }, [tid('line-A-a'), state.lineA.x]);
  } },
  { name: 'T4 markers: a click on the photo adds the next number, tied to its construction line (screenshot)', async fn({ page, state, outDir }) {
    state.photo = await drawPng(page, 'photo', 900, 1100);
    await page.setInputFiles(tid('photo-front'), state.photo);
    await page.fill(tid('construction'), 'Twin needle topstitch at shoulder\nBartack pocket corners\nCoverstitch hem');
    await page.waitForSelector(tid('markers-stage'));
    const stage = page.locator(tid('markers-stage'));
    await stage.scrollIntoViewIfNeeded();
    const box = await stage.boundingBox();
    await stage.click({ position: { x: box.width * 0.3, y: box.height * 0.2 } });
    await page.waitForSelector('[data-page="construction"] [data-marker="1"]', { state: 'attached' });
    await stage.click({ position: { x: box.width * 0.62, y: box.height * 0.36 } });
    await stage.click({ position: { x: box.width * 0.5, y: box.height * 0.87 } });
    await page.waitForSelector('[data-page="construction"] [data-marker="3"]', { state: 'attached' });
    assert.equal(await page.locator('[data-page="construction"] [data-marker]').count(), 3);
    const one = await spot(page, 'marker-front-1');
    assert.ok(near(one.fx, 0.3, 0.02) && near(one.fy, 0.2, 0.02), `marker 1 at ${one.fx},${one.fy}`);
    assert.ok(one.w >= 28 && one.h >= 28, `marker is ${one.w}x${one.h}`);
    // dragging moves it; it does not add another
    await dragBy(page, 'marker-front-1', 24, 30);
    const moved = await spot(page, 'marker-front-1');
    assert.ok(near(moved.x, one.x + 24) && near(moved.y, one.y + 30), `dragged to ${moved.x},${moved.y}`);
    assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 3);
    const listed = await page.locator('[data-page="construction"] [data-point]').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(listed, ['1 Twin needle topstitch at shoulder', '2 Bartack pocket corners', '3 Coverstitch hem']);
    await page.emulateMedia({ media: 'print' });
    await page.locator('.sheet[data-page="construction"]').screenshot({ path: path.join(outDir, 'task4-construction-sheet.png') });
    await page.emulateMedia({ media: null });
  } },
  { name: 'T4 markers: double-click removes one; the rest renumber and keep their own text', async fn({ page }) {
    const three = await spot(page, 'marker-front-3');
    await page.locator(tid('marker-front-2')).dblclick();
    await page.waitForSelector(tid('marker-front-3'), { state: 'detached' });
    assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 2);
    const two = await spot(page, 'marker-front-2');
    assert.ok(near(two.x, three.x) && near(two.y, three.y), 'marker 3 became marker 2 where it was');
    await expectValue(page, 'construction', 'Twin needle topstitch at shoulder\nCoverstitch hem\nBartack pocket corners');
    await page.waitForFunction(() => document.querySelectorAll('[data-page="construction"] [data-marker]').length === 2);
  } },
  { name: 'T4 with no AI on the server the AI buttons are disabled and say why', async fn({ page }) {
    for (const id of ['flat-front-generate', 'flat-back-generate', 'auto-details', 'auto-points', 'finder-open']) {
      assert.equal(await page.isDisabled(tid(id)), true, `${id} should be disabled`);
    }
    assert.equal(await page.isDisabled(tid('auto-colours')), false, 'colour detection needs no AI');
    await waitStatus(page, 'AI is not set up on this server.');
    assert.equal(await page.locator(tid('passcode')).count(), 0);
  } },
  { name: 'T4 a server that blocks AI for want of a passcode shows that reason', async fn({ page, state }) {
    state.api.config = () => ({ json: { ai: false, passcodeRequired: false, flatCostNote: COST_NOTE, aiBlockedReason: 'Set a passcode on the server before using AI.' } });
    await reloadReady(page);
    await waitStatus(page, 'Set a passcode on the server before using AI.');
    assert.ok(!(await aiStatus(page)).includes('AI is not set up'));
    assert.equal(await page.isDisabled(tid('flat-front-generate')), true);
    assert.equal(await page.isDisabled(tid('auto-details')), true);
  } },
  { name: 'T4 declining the "sends the photo" notice makes no request', async fn({ page, state }) {
    state.api.config = () => ({ json: AI_ON });
    await reloadReady(page);
    await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('auto-details'));
    const asked = nextDialog(page, false);
    await page.click(tid('auto-details'));
    assert.equal(await asked, PAID_NOTICE);
    await page.waitForTimeout(400);
    assert.deepEqual(state.calls, []);
    assert.equal(await page.inputValue(tid('garment-type')), 'not set');
  } },
  { name: 'T4 an AI failure shows the server\'s words in ai-status and changes nothing', async fn({ page, state, errors }) {
    const from = errors.length;
    state.api.analyze = () => ({ status: 502, json: { error: 'The AI account is out of credits.' } });
    const materials = await page.inputValue(tid('materials'));
    const asked = nextDialog(page, true);
    await page.click(tid('auto-details'));
    assert.equal(await asked, PAID_NOTICE);
    await waitStatus(page, 'The AI account is out of credits.');
    assert.equal(callsTo(state, 'analyze'), 1);
    assert.match(state.calls[0].body.image, /^data:image\/(png|jpeg);base64,/);
    assert.equal(await page.inputValue(tid('materials')), materials);
    assert.equal(await page.inputValue(tid('garment-type')), 'not set');
    assert.equal(await page.locator('[data-testid^="detail-"][data-testid$="-label"]').count(), 0);
    assert.equal(await page.locator(tid('passcode')).count(), 0, 'no passcode field until one is asked for');
    forgive(errors, from, /status of 502/);
  } },
  { name: 'T4 "Passcode required." reveals the passcode field; the retry sends it and auto-details fills the pack as text, never as markup', async fn({ page, state, errors }) {
    const from = errors.length;
    state.api.analyze = ({ headers }) => (headers['x-techpack-passcode'] !== 'letmein'
      ? { status: 401, json: { error: 'Passcode required.' } }
      : { json: {
        garmentType: 'jacket',
        materials: ['Shell: midweight nylon', XSS],
        construction: ['Flat-felled side seams', '<script>window.__xss=2</script>'],
        details: [{ label: 'Chest pocket', box: { x: 0.54, y: 0.28, w: 0.16, h: 0.16 } }, { label: '<b>Hem band</b>', box: { x: 0.24, y: 0.8, w: 0.52, h: 0.12 } }],
        colours: [{ category: 'main body', description: 'navy' }],
      } });
    await page.fill(tid('materials'), 'Lining: mesh');
    const again = nextDialog(page, true); // F6: asked every time, not once per session
    await page.click(tid('auto-details'));
    assert.equal(await again, PAID_NOTICE);
    await waitStatus(page, 'Passcode required.');
    await page.waitForSelector(tid('passcode'));
    assert.equal(await page.inputValue(tid('garment-type')), 'not set');
    await page.fill(tid('passcode'), 'letmein');
    const third = nextDialog(page, true);
    await page.click(tid('auto-details'));
    assert.equal(await third, PAID_NOTICE);
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, '[data-testid^="detail-"][data-testid$="-label"]');
    assert.equal(await page.inputValue(tid('garment-type')), 'jacket');
    assert.equal(await page.inputValue(tid('materials')), `Lining: mesh\n${AI_SEPARATOR}\nShell: midweight nylon\n${XSS}`);
    const construction = await page.inputValue(tid('construction'));
    assert.ok(construction.endsWith(`${AI_SEPARATOR}\nFlat-felled side seams\n<script>window.__xss=2</script>`), construction);
    assert.match(await page.inputValue(tid('detail-0-label')), /Chest pocket.*estimate/);
    assert.match(await aiStatus(page), /estimate/i);
    // detail tiles are cut from the real photo: the first one is the pale grey pocket, not a drawing
    await page.waitForFunction(() => document.querySelectorAll('[data-page="materials"] .doc-tile img').length === 2
      && [...document.querySelectorAll('[data-page="materials"] .doc-tile img')].every((i) => i.complete && i.naturalWidth > 0));
    const tile = await page.$eval('[data-page="materials"] .doc-tile img', (img) => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return { w: img.naturalWidth, h: img.naturalHeight, mid: [...g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3) };
    });
    assert.ok(Math.abs(tile.w / tile.h - (0.16 * 900) / (0.16 * 1100)) < 0.05, `tile is ${tile.w}x${tile.h}`);
    assert.ok(tile.mid.every((v, i) => Math.abs(v - [200, 204, 210][i]) < 14), `tile centre is rgb(${tile.mid})`);
    // AI text is on the page as text
    await page.waitForFunction((t) => document.querySelector('[data-page="materials"]').textContent.includes(t), XSS);
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.locator('img[src="x"], .sheet script, .form-col script, .sheet b').count(), 0);
    assert.equal(state.calls.at(-1).headers['x-techpack-passcode'], 'letmein');
    assert.equal(state.calls.at(-1).body.garmentType ?? 'not set', 'not set');
    // the measurement table followed the new garment type (nothing had been typed into it), and so did the lines
    assert.equal(await rowCount(page), 10);
    assert.equal(await lineHandles(page), 10);
    assert.equal(await page.inputValue(tid('row-D-name')), 'CHEST WIDTH');
    forgive(errors, from, /status of 401/);
  } },
  { name: 'T4 a flat the AI could not draw shows the reason and leaves the slot empty', async fn({ page, state }) {
    await page.setInputFiles(tid('photo-back'), state.photo);
    await page.waitForFunction(() => document.querySelector('[data-page="cover"] img[data-photo="back"]')?.naturalWidth > 0);
    state.api.flat = () => ({ json: { taskId: 'task_fail_1' } });
    state.api.task = () => ({ json: { state: 'fail', error: 'The drawing was refused by the image model.' } });
    // F6: the other AI actions no longer set the once-per-tab "sends the photo" notice, so the first flat shows it, then the cost
    const asked = nextDialogs(page, 2);
    await page.click(tid('flat-back-generate'));
    assert.deepEqual(await asked, [SEND_NOTICE, `Generating a flat uses paid AI credits (${COST_NOTE}). Continue?`]);
    await waitStatus(page, 'The drawing was refused by the image model.');
    const sent = state.calls.find((c) => c.name === 'flat');
    assert.equal(sent.body.view, 'back');
    assert.equal(sent.body.garmentType, 'jacket');
    assert.equal(sent.headers['x-techpack-passcode'], 'letmein');
    assert.equal(state.calls.find((c) => c.name === 'task').query.id, 'task_fail_1');
    assert.equal(await page.locator('[data-page="flats"] img[data-flat="back"]').count(), 0);
    assert.equal(await page.locator(tid('flat-back-upload-remove')).count(), 0);
  } },
  { name: 'T4 declining the cost notice starts no flat', async fn({ page, state }) {
    const flats = callsTo(state, 'flat');
    const asked = nextDialog(page, false);
    await page.click(tid('flat-back-generate'));
    assert.match(await asked, /paid AI credits/);
    await page.waitForTimeout(300);
    assert.equal(callsTo(state, 'flat'), flats);
  } },
  { name: 'T4 polling for a flat stops when another pack is opened', async fn({ page, state }) {
    state.api.flat = () => ({ json: { taskId: 'task_wait_1' } });
    state.api.task = () => ({ json: { state: 'waiting' } });
    const polls = () => state.calls.filter((c) => c.name === 'task' && c.query.id === 'task_wait_1').length;
    const asked = nextDialog(page, true);
    await page.click(tid('flat-back-generate'));
    await asked;
    await waitStatus(page, 'back flat');
    const started = Date.now();
    while (polls() < 1 && Date.now() - started < 6000) await page.waitForTimeout(100);
    assert.ok(polls() >= 1, 'the page polled /api/task');
    await page.click(tid('new-pack'));
    await expectValue(page, 'field-styleName', '');
    const seen = polls();
    await page.waitForTimeout(3600);
    assert.equal(polls(), seen, 'no more polls after leaving the pack');
    // back to the first pack; the abandoned drawing was not put anywhere
    const closing = nextDialog(page, true);
    await page.click(tid('delete-pack'));
    await closing;
    await page.waitForFunction((sel) => document.querySelectorAll(`${sel} option`).length === 1, tid('pack-select'));
    assert.equal(await page.inputValue(tid('garment-type')), 'jacket');
    assert.equal(await page.locator('[data-page="flats"] img[data-flat="back"]').count(), 0);
  } },
  { name: 'T4 flat-back-generate puts the drawing in the back flat slot, with its own lines', async fn({ page, state }) {
    let asked = 0;
    state.api.flat = () => ({ json: { taskId: 'task_ok_1' } });
    state.api.task = ({ query }) => {
      if (query.id !== 'task_ok_1') return { json: { state: 'waiting' } };
      asked += 1;
      return { json: asked < 2 ? { state: 'waiting' } : { state: 'success', imageDataUrl: state.flat.dataUrl } };
    };
    const confirm = nextDialog(page, true);
    await page.click(tid('flat-back-generate'));
    await confirm;
    await page.waitForFunction(() => document.querySelector('[data-page="flats"] img[data-flat="back"]')?.naturalWidth > 0, null, { timeout: 15000 });
    assert.equal(asked, 2);
    assert.match(await aiStatus(page), /back flat.*estimate/i);
    assert.match(await page.textContent('[data-slot="flat-back-tools"]'), /AI drawing \(estimate\)/);
    await page.click(tid('lines-tab-back'));
    await page.waitForSelector(tid('line-A-a'), { state: 'attached' });
    assert.equal(await lineHandles(page), 10);
    assert.equal(await page.getAttribute(tid('lines-tab-back'), 'aria-pressed'), 'true');
    await page.waitForFunction(() => document.querySelectorAll('[data-page="flats"] [data-stage="flat-back"] svg line').length === 10);
    await page.click(tid('lines-tab-front'));
    await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-pressed') === 'true', tid('lines-tab-front'));
  } },
  { name: 'T4 auto-colours fills a colourway from the front photo without calling the server (screenshot)', async fn({ page, state, outDir }) {
    const calls = state.calls.length;
    assert.equal(await page.locator(tid('colourway-0-name')).count(), 0);
    await page.click(tid('auto-colours'));
    await page.waitForSelector(tid('colour-0-0-code'));
    await expectValue(page, 'colourway-0-name', 'Colourway 1');
    const n = await page.locator('[data-testid^="colour-0-"][data-testid$="-code"]').count();
    assert.ok(n >= 2 && n <= 4, `${n} colour rows`);
    for (let j = 0; j < n; j++) {
      assert.match(await page.inputValue(tid(`colour-0-${j}-code`)), /\S approx\.$/);
      assert.match(await page.inputValue(tid(`colour-0-${j}-hex`)), /^#[0-9a-f]{6}$/);
    }
    assert.equal(await page.inputValue(tid('colour-0-0-category')), 'Main body');
    assert.match(await page.inputValue(tid('colour-0-0-code')), /^CZ-(NAVY|BLUE|INDIGO|MIDNIGHT)/, 'the navy body is the main colour');
    assert.equal(state.calls.length, calls, 'colour detection made a server call');
    await page.waitForFunction(() => /approx\./.test(document.querySelector('[data-page="colours"] .doc-table tbody')?.textContent || ''));
    await page.locator('[data-section="colours"]').scrollIntoViewIfNeeded();
    await page.locator('[data-section="colours"]').screenshot({ path: path.join(outDir, 'task4-colours.png') });
  } },
  { name: 'T4 measurement finder: results are reviewed old to new, then imported into the chosen size and graded (screenshot)', async fn({ page, state, outDir }) {
    state.api.measure = () => ({ json: {
      measurements: [
        { name: 'Chest Width', cm: 54, how: 'Straight across, 2.5 cm below the armhole' },
        { name: 'Hood depth', cm: 35, how: 'Top of hood to neck seam' },
        { name: 'Body length', cm: 68.5, how: '<i>High point shoulder</i> to hem' },
      ],
      notes: 'Arms are raised, so sleeve length is less certain.',
    } });
    await page.fill(tid('cell-D-M'), '52');
    await page.fill(tid('cell-C-L'), '70');
    await page.click(tid('finder-open'));
    await page.waitForSelector(tid('finder-run'));
    await page.click(tid('finder-run'));
    await waitStatus(page, 'photo');
    assert.equal(callsTo(state, 'measure'), 0, 'nothing is sent without a photo');
    await page.setInputFiles(tid('finder-photo'), state.photo);
    await page.fill(tid('finder-name'), 'Orbit shell jacket');
    await page.fill(tid('finder-height'), '178');
    await page.selectOption(tid('finder-size'), 'M');
    const asked = nextDialog(page, true);
    await page.click(tid('finder-run'));
    assert.equal(await asked, PAID_NOTICE);
    await page.waitForSelector(tid('finder-import'));
    const sent = state.calls.find((c) => c.name === 'measure').body;
    assert.deepEqual([sent.itemName, String(sent.modelHeight), sent.garmentType], ['Orbit shell jacket', '178', 'jacket']);
    const review = (await page.textContent(tid('finder-results'))).replace(/\s+/g, ' ');
    for (const part of ['Chest Width', 'D CHEST WIDTH', '52 → 54', 'Straight across, 2.5 cm below the armhole', 'Hood depth', 'approx.', '<i>High point shoulder</i> to hem', 'pattern maker', 'Arms are raised']) {
      assert.ok(review.includes(part), `review is missing "${part}": ${review}`);
    }
    assert.equal(await page.isChecked(tid('finder-add-0')), false, 'a new row is only added when asked for');
    await page.screenshot({ path: path.join(outDir, 'task4-finder.png') });
    await page.click(tid('finder-import'));
    await page.waitForSelector(tid('finder-run'), { state: 'hidden' });
    await expectValue(page, 'cell-D-M', '54.0');
    await expectValue(page, 'cell-D-L', '56.5');
    await expectValue(page, 'cell-D-S', '51.5');
    await expectValue(page, 'cell-C-M', '68.5');
    await expectValue(page, 'cell-C-L', '70.0'); // typed by hand: kept
    await expectValue(page, 'cell-C-XL', '72.0');
    assert.equal(await rowCount(page), 10, 'the unmatched measurement was not added');
    assert.ok(await page.$eval(tid('cell-D-M'), (el) => el.closest('.cell').classList.contains('is-manual')));
    await page.waitForFunction(() => document.querySelector('[data-page="pom"]').textContent.includes('56.5'));
  } },
  { name: 'T4 measurement finder: a ticked unmatched measurement becomes a new row with its own line', async fn({ page }) {
    await page.click(tid('finder-open'));
    await page.setInputFiles(tid('finder-photo'), { name: 'model.png', mimeType: 'image/png', buffer: makePng(600, 900, [90, 90, 96]) });
    await page.fill(tid('finder-name'), 'Orbit shell jacket');
    await page.fill(tid('finder-height'), '178');
    const asked = nextDialog(page, true);
    await page.click(tid('finder-run'));
    assert.equal(await asked, PAID_NOTICE);
    await page.waitForSelector(tid('finder-import'));
    await page.check(tid('finder-add-0'));
    await page.uncheck(tid('finder-use-0'));
    await page.click(tid('finder-import'));
    await page.waitForSelector(tid('row-K-name'));
    await expectValue(page, 'row-K-name', 'HOOD DEPTH');
    await expectValue(page, 'cell-K-M', '35.0');
    await expectValue(page, 'cell-K-L', '');
    await expectValue(page, 'cell-D-M', '54.0');
    assert.equal(await lineHandles(page), 11);
  } },
  { name: 'T4 auto-points proposes markers with their text, numbered on from the existing points', async fn({ page, state }) {
    state.api.points = () => ({ json: { points: [
      { n: 1, x: 0.5, y: 0.14, text: 'Neck binding, single needle' },
      { n: 2, x: 0.9, y: 0.42, text: 'Cuff: <u>coverstitch</u>' },
    ] } });
    const before = (await page.inputValue(tid('construction'))).split('\n');
    const asked = nextDialog(page, true);
    await page.click(tid('auto-points'));
    assert.equal(await asked, PAID_NOTICE);
    await page.waitForSelector(tid('marker-front-7'), { state: 'attached' });
    const sent = state.calls.find((c) => c.name === 'points').body;
    assert.equal(sent.view, 'front');
    const after = (await page.inputValue(tid('construction'))).split('\n');
    assert.deepEqual(after, [...before, 'Neck binding, single needle', 'Cuff: <u>coverstitch</u>']);
    const at = await spot(page, 'marker-front-7');
    assert.ok(near(at.fx, 0.9, 0.02) && near(at.fy, 0.42, 0.02), `marker 7 at ${at.fx},${at.fy}`);
    const listed = await page.locator('[data-page="construction"] [data-point]').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(listed.slice(5), ['6 Neck binding, single needle', '7 Cuff: <u>coverstitch</u>']);
    assert.match(await aiStatus(page), /estimate/i);
    assert.equal(await page.locator('.sheet u').count(), 0);
  } },
  { name: 'T4 phone 390px: a handle can be dragged by touch, and nothing overflows sideways (screenshot)', async fn({ browser, baseUrl, state, outDir }) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const phone = await context.newPage();
    const problems = [];
    phone.on('pageerror', (e) => problems.push(e.message));
    try {
      await phone.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      await phone.goto(baseUrl, { waitUntil: 'load' });
      await phone.waitForSelector('body[data-ready="true"]');
      await phone.setInputFiles(tid('flat-front-upload'), state.flat);
      await phone.waitForSelector(tid('line-C-b'), { state: 'attached' });
      await phone.locator(tid('line-C-b')).scrollIntoViewIfNeeded();
      const before = await spot(phone, 'line-C-b');
      assert.ok(before.w >= 28 && before.h >= 28, `touch target is ${before.w}x${before.h}`);
      const b = await phone.locator(tid('line-C-b')).boundingBox();
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      const scrolled = await phone.evaluate(() => window.scrollY);
      const cdp = await context.newCDPSession(phone);
      const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([px, py]) => ({ x: px, y: py, id: 1 })) });
      await touch('touchStart', [[x, y]]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', [[x - i * 5, y + i * 10]]);
      await touch('touchEnd', []);
      await phone.waitForTimeout(150);
      const after = await spot(phone, 'line-C-b');
      assert.ok(near(after.x, before.x - 40, 2.5) && near(after.y, before.y + 80, 2.5), `touch drag moved the handle from ${before.x},${before.y} to ${after.x},${after.y}`);
      assert.ok(Math.abs((await phone.evaluate(() => window.scrollY)) - scrolled) < 2, 'the page scrolled instead of the handle moving');
      const over = await phone.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
      assert.ok(over.sw <= over.vw + 1, `page scrolls sideways: ${over.sw} > ${over.vw}`);
      await phone.screenshot({ path: path.join(outDir, 'task4-phone-lines.png') });
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
);


// ---- Review fixes (A1 to A7) -------------------------------------------------------------

const MM = 96 / 25.4;
const PAGE_MM = { A4: [297, 210], Letter: [279.4, 215.9] };
const PNG_URL = (w, h, rgb) => ({ dataUrl: `data:image/png;base64,${makePng(w, h, rgb).toString('base64')}`, w, h });

/** Print the page to PDF the way the print dialog does and count its pages. */
async function pdfPages(page) {
  const pdf = await page.pdf({ landscape: true, preferCSSPageSize: true });
  return (pdf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) || []).length;
}

/** The sheets that print, in order: page name, header blocks, height in px, as laid out for print. */
async function printedSheets(page) {
  await page.emulateMedia({ media: 'print' });
  try {
    return await page.$$eval('.sheet', (els) => els.filter((e) => e.getClientRects().length > 0).map((e) => ({
      page: e.dataset.page, title: e.dataset.title || '', hb: e.querySelectorAll('.hb').length, h: e.getBoundingClientRect().height,
      titleLines: Math.max(0, ...[...e.querySelectorAll('.hb-title .hb-value')].map((v) => Math.round(v.getBoundingClientRect().height / parseFloat(getComputedStyle(v).lineHeight)))),
    })));
  } finally {
    await page.emulateMedia({ media: null });
  }
}

/** Every printed sheet fits its page, has its header block top and bottom, and the PDF has one page per sheet. */
async function expectPaged(page, paper, wanted = {}) {
  await page.waitForFunction((p) => document.body.dataset.paper === p, paper);
  await page.waitForTimeout(120); // one frame for the preview to be rebuilt and paginated
  const sheets = await printedSheets(page);
  const room = (PAGE_MM[paper][1] - 20) * MM;
  for (const s of sheets) {
    assert.ok(s.h <= room + 0.6, `${paper}: the ${s.page} sheet "${s.title}" is ${Math.round(s.h)}px tall, the page has ${Math.round(room)}px`);
    assert.equal(s.hb, s.page === 'cover' ? 0 : 2, `${paper}: header blocks on the ${s.page} sheet "${s.title}"`);
    assert.ok(s.titleLines <= 1, `${paper}: the title of "${s.title}" wraps onto ${s.titleLines} lines`);
  }
  const count = (name) => sheets.filter((s) => s.page === name).length;
  for (const [name, min] of Object.entries(wanted)) assert.ok(count(name) >= min, `${paper}: expected ${min} or more ${name} sheets, got ${count(name)}`);
  const pages = await pdfPages(page);
  assert.equal(pages, sheets.length, `${paper}: the PDF has ${pages} pages for ${sheets.length} sheets (${sheets.map((s) => s.page).join(', ')})`);
  return sheets;
}

async function importPack(page, pack) {
  await page.setInputFiles(tid('import-pack'), { name: 'pack.techpack.json', mimeType: 'application/json', buffer: Buffer.from(serializePack(pack)) });
  await page.waitForFunction(([sel, id]) => document.querySelector(sel)?.value === id, [tid('pack-select'), pack.id]);
  await page.waitForFunction((t) => (document.querySelector('[data-page="cover"]')?.textContent || '').includes(t), pack.header.styleName);
}

async function setPaper(page, paper) {
  if ((await page.getAttribute('body', 'data-paper')) !== paper) await page.click(tid('paper-toggle'));
  await page.waitForFunction((p) => document.body.dataset.paper === p, paper);
}

function packWith({ name, sizes, rows = 6, paper = 'A4' }) {
  const pack = newPack();
  pack.paper = paper;
  pack.header = { ...pack.header, company: 'The ChoZen Collection', designer: 'A. Designer', styleNumber: 'CZ-BIG-01', styleName: name, mainFabric: 'Nylon ripstop 70D', sizeRange: sizes.join(', ') };
  pack.rows = Array.from({ length: rows }, (_, i) => {
    const row = newRow(`POINT OF MEASURE ${i + 1}`, letterFor(i), sizes, 1);
    sizes.forEach((s, j) => { row.values[s] = String(40 + i + j * 1.5); });
    return row;
  });
  return pack;
}

/** A new browser context with its own storage. */
async function freshContext({ browser, baseUrl }, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, ...opts });
  const problems = [];
  // `prepare(page)` runs before the page is loaded (to answer /api/* or set a test hook).
  const open = async (prepare) => {
    const p = await context.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    if (prepare) await prepare(p);
    await p.goto(baseUrl, { waitUntil: 'load' });
    await p.waitForSelector('body[data-ready="true"]');
    return p;
  };
  return { context, problems, open };
}
const ready = (page) => page.waitForSelector('body[data-ready="true"]');

checks.push(
  { name: 'A7 printed flats sheet: an AI flat carries the "AI drawing (estimate)" caption, an uploaded one does not', async fn({ page }) {
    const CAPTION = 'AI drawing (estimate) — check against the garment.';
    await page.waitForFunction((t) => (document.querySelector('[data-page="flats"] [data-stage="flat-back"]')?.closest('figure')?.textContent || '').includes(t), CAPTION);
    const front = await page.$eval('[data-page="flats"] [data-stage="flat-front"]', (el) => el.closest('figure').textContent);
    assert.ok(!front.includes('AI drawing'), `the uploaded flat is captioned: ${front}`);
    await page.emulateMedia({ media: 'print' });
    try { assert.ok(await page.isVisible('[data-page="flats"] .ai-caption'), 'the caption prints'); } finally { await page.emulateMedia({ media: null }); }
  } },
  { name: 'A6 file inputs have their own names, tolerance inputs name their row, preview images have alt text', async fn({ page }) {
    const names = await page.$$eval('input[type="file"]', (els) => els.map((e) => e.getAttribute('aria-label') || ''));
    assert.ok(names.every(Boolean), `a file input has no name: ${JSON.stringify(names)}`);
    assert.equal(new Set(names).size, names.length, `file inputs share a name: ${JSON.stringify(names)}`);
    assert.equal(await page.getAttribute(tid('field-logo'), 'aria-label'), 'Choose logo image');
    assert.equal(await page.getAttribute(tid('photo-front'), 'aria-label'), 'Replace front photo');
    assert.equal(await page.getAttribute(tid('flat-back-upload'), 'aria-label'), 'Replace back flat');
    assert.match(await page.getAttribute(tid('tol-A'), 'aria-label'), /row A\b/);
    assert.match(await page.getAttribute(tid('tol-C'), 'aria-label'), /row C\b/);
    const alts = await page.$$eval('.sheet img', (els) => els.map((e) => e.getAttribute('alt') || ''));
    assert.ok(alts.length >= 5, `only ${alts.length} images in the preview`);
    assert.ok(alts.every((a) => a.trim()), `a preview image has no alt text: ${JSON.stringify(alts)}`);
  } },
  { name: 'A6 a measurement typed as 54.25 shows the same text in the CSV and on the printed table', async fn({ page }) {
    await page.fill(tid('cell-A-M'), '54.25');
    await page.fill(tid('tol-A'), '0.75');
    // both edits have reached the sheet (the preview is redrawn a frame after each)
    await page.waitForFunction(() => {
      const tr = document.querySelector('[data-page="pom"] .pom-table tbody tr');
      return /54\.\d/.test(tr?.querySelector('td.is-base')?.textContent || '') && /^0\.\d+$/.test(tr.children[2].textContent);
    });
    const sheet = await page.$eval('[data-page="pom"] .pom-table tbody tr', (tr) => ({ value: tr.querySelector('td.is-base').textContent, tol: tr.children[2].textContent }));
    const { text } = await downloadText(page, 'export-csv');
    const lines = text.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(','));
    const col = lines[0].indexOf('M');
    assert.equal(lines[1][col], sheet.value, 'CSV cell and sheet cell');
    assert.equal(lines[1][2], sheet.tol, 'CSV tolerance and sheet tolerance');
    // F12: centimetres keep up to 2 decimals, so nothing typed to a quarter is rounded away
    assert.equal(sheet.value, '54.25');
    assert.equal(sheet.tol, '0.75');
  } },
  { name: 'A6 phone 390px: step inputs and "Does not grade" are at least 40px tall', async fn({ page }) {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await page.waitForTimeout(200);
      const step = await page.locator(tid('step-A-S')).boundingBox();
      const tick = await page.locator(tid('nograde-A')).evaluate((el) => el.closest('label').getBoundingClientRect().height);
      assert.ok(step.height >= 40, `step input is ${step.height}px tall`);
      assert.ok(tick >= 40, `"Does not grade" is ${tick}px tall`);
    } finally {
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
  } },
  { name: 'A4 removing sizes that hold measurements asks first; declining restores the size range', async fn({ page }) {
    const before = await value(page, 'field-sizeRange');
    assert.equal(before, 'XS, S, M, L, XL, 2XL, 3XL');
    await expectValue(page, 'cell-D-XL', '59.0');
    await page.fill(tid('field-sizeRange'), 'XS, S, M, L');
    const asked = nextDialog(page, false);
    await page.press(tid('field-sizeRange'), 'Enter');
    assert.equal(await asked, 'Removing sizes XL, 2XL, 3XL will delete their measurements. Continue?');
    await expectValue(page, 'field-sizeRange', before);
    await expectValue(page, 'cell-D-XL', '59.0');
    await expectValue(page, 'cell-D-M', '54.0');
    await page.waitForFunction(() => (document.querySelector('[data-page="pom"] thead')?.textContent || '').includes('3XL'));
  } },
  { name: 'A4 respelling a size ("M" to "m") keeps its column and asks nothing', async fn({ page }) {
    let dialogs = 0;
    const count = (d) => { dialogs += 1; d.dismiss().catch(() => {}); };
    page.on('dialog', count);
    try {
      await page.fill(tid('field-sizeRange'), 'XS, S, m, L, XL, 2XL, 3XL');
      await page.press(tid('field-sizeRange'), 'Tab');
      await expectValue(page, 'cell-D-m', '54.0');
      await expectValue(page, 'cell-C-L', '70.0');
      assert.equal(await value(page, 'base-size'), 'm');
      assert.equal(await page.locator(tid('step-D-m')).count(), 1, 'the step went with the column');
      assert.ok(await page.$eval(tid('cell-D-m'), (el) => el.closest('.cell').classList.contains('is-manual')), 'still marked as typed by hand');
      await page.fill(tid('field-sizeRange'), 'XS, S, M, L, XL, 2XL, 3XL');
      await page.press(tid('field-sizeRange'), 'Tab');
      await expectValue(page, 'cell-D-M', '54.0');
      assert.equal(await value(page, 'base-size'), 'M');
      assert.equal(dialogs, 0, 'a change of spelling should not ask anything');
    } finally {
      page.off('dialog', count);
    }
  } },
  { name: 'A2 the pack built so far prints one page per sheet, header block top and bottom, on A4 and US Letter', async fn({ page }) {
    await setPaper(page, 'A4');
    const a4 = await expectPaged(page, 'A4');
    assert.deepEqual([...new Set(a4.map((s) => s.page))], SHEETS);
    await setPaper(page, 'Letter');
    await expectPaged(page, 'Letter');
    await setPaper(page, 'A4');
  } },
  { name: 'A2 30 measurement rows x 7 sizes on A4 continue onto further sheets (screenshot)', async fn({ page, outDir, state }) {
    state.homeId = await value(page, 'pack-select');
    const pack = packWith({ name: 'Thirty rows', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'], rows: 30 });
    await importPack(page, pack);
    const sheets = await expectPaged(page, 'A4', { pom: 2 });
    const pom = sheets.filter((s) => s.page === 'pom');
    assert.deepEqual(pom.map((s) => s.title), pom.map((_, i) => `Measurement points (${i + 1} of ${pom.length})`));
    const rows = await page.$$eval('[data-page="pom"] .pom-table tbody', (els) => els.map((b) => b.rows.length));
    assert.equal(rows.reduce((a, b) => a + b, 0), 30, `rows per sheet: ${rows}`);
    assert.deepEqual(await page.$$eval('[data-page="pom"] .pom-table tbody tr td:first-child', (els) => els.map((e) => e.textContent)), Array.from({ length: 30 }, (_, i) => letterFor(i)));
    assert.equal(await page.locator('[data-page="pom"] .pom-table thead').count(), pom.length, 'every continuation sheet repeats the column headings');
    await page.emulateMedia({ media: 'print' });
    await page.locator('.sheet[data-page="pom"]').nth(1).screenshot({ path: path.join(outDir, 'a2-pom-continuation.png') });
    await page.emulateMedia({ media: null });
  } },
  { name: 'A2 11 measurement rows x 12 sizes on US Letter fit their pages', async fn({ page }) {
    const sizes = ['3XS', '2XS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL'];
    await importPack(page, packWith({ name: 'Twelve sizes', sizes, rows: 11, paper: 'Letter' }));
    const sheets = await expectPaged(page, 'Letter');
    assert.equal(await page.locator('[data-page="pom"] .pom-table tbody tr').count(), 11);
    assert.equal(sheets.filter((s) => s.page === 'pom').length, await page.locator('[data-page="pom"]').count());
  } },
  { name: 'A2 60 material lines, 40 construction points, 6 colourways x 6 colours and 8 artworks all continue onto further sheets, A4 and US Letter', async fn({ page }) {
    const pack = packWith({ name: 'Long everything', sizes: ['S', 'M', 'L'], rows: 6 });
    pack.materialsText = Array.from({ length: 60 }, (_, i) => (i % 9 === 4 ? `> Note for line ${i + 1}` : `Material ${i + 1}: 100% recycled polyester, 120 gsm`)).join('\n');
    pack.constructionText = Array.from({ length: 40 }, (_, i) => `Construction point ${i + 1}: twin needle topstitch, 3 mm from edge`).join('\n');
    pack.labelsText = Array.from({ length: 45 }, (_, i) => `Label ${i + 1}: woven, centre back neck`).join('\n');
    pack.labelImages = Array.from({ length: 14 }, (_, i) => ({ id: uid(), label: `Label image ${i + 1}`, image: PNG_URL(240, 160, [40, 40, 60]) }));
    pack.details = Array.from({ length: 14 }, (_, i) => ({ id: uid(), label: `Detail ${i + 1}`, image: PNG_URL(200, 200, [90, 30, 30]) }));
    pack.colourways = Array.from({ length: 6 }, (_, i) => ({ id: uid(), name: `Colourway ${i + 1}`, colours: Array.from({ length: 6 }, (_, j) => ({ category: `Part ${j + 1}`, code: `CZ-${i + 1}${j + 1} approx.`, hex: '#224466' })) }));
    pack.artworks = Array.from({ length: 8 }, (_, i) => ({ id: uid(), image: PNG_URL(300, i % 2 ? 420 : 200, [20, 80, 160]), name: `Artwork ${i + 1}`, placement: 'left chest', width: '9', height: '6', technique: 'Embroidery', colours: 'White, silver', note: 'Centre on pocket.' }));
    await importPack(page, pack);
    const wanted = { materials: 2, construction: 2, colours: 2, labels: 2, artworks: 2 };
    for (const paper of ['A4', 'Letter']) {
      await setPaper(page, paper);
      await expectPaged(page, paper, wanted);
      const text = async (name) => (await page.$$eval(`[data-page="${name}"]`, (els) => els.map((e) => e.textContent))).join(' ');
      const materials = await text('materials');
      for (const n of [1, 30, 60]) assert.ok(materials.includes(`Material ${n}:`) || materials.includes(`Note for line ${n}`), `${paper}: material line ${n} is missing`);
      assert.equal(await page.locator('[data-page="materials"] .doc-list li').count(), 60);
      assert.equal(await page.locator('[data-page="materials"] .doc-tile').count(), 14);
      assert.equal(await page.locator('[data-page="construction"] [data-point]').count(), 40);
      assert.equal(await page.locator('[data-page="colours"] .colourway tbody tr').count(), 36);
      assert.equal(await page.locator('[data-page="labels"] .doc-list li').count(), 45);
      assert.equal(await page.locator('[data-page="labels"] .doc-tile').count(), 14);
      assert.equal(await page.locator('[data-page="artworks"] .artwork').count(), 8);
      const notes = await page.$$eval('[data-page="colours"]', (els) => els.map((e) => e.textContent.includes('Confirm every colour against a physical swatch before production.')));
      assert.ok(notes.every(Boolean), `${paper}: every colours sheet carries the swatch warning`);
    }
    await setPaper(page, 'A4');
  } },
  { name: 'A2 the three test packs are removed again', async fn({ page, state }) {
    const others = await page.$$eval(`${tid('pack-select')} option`, (els, home) => els.map((o) => o.value).filter((v) => v !== home), state.homeId);
    assert.equal(others.length, 3);
    for (const id of others) {
      await page.selectOption(tid('pack-select'), id);
      await page.waitForFunction(([sel, v]) => document.querySelector(sel)?.value === v, [tid('pack-select'), id]);
      const closing = nextDialog(page, true);
      await page.click(tid('delete-pack'));
      await closing;
      await page.waitForFunction(([sel, v]) => ![...document.querySelectorAll(`${sel} option`)].some((o) => o.value === v), [tid('pack-select'), id]);
    }
    await page.selectOption(tid('pack-select'), state.homeId);
    await expectValue(page, 'cell-D-M', '54.0');
    await expectValue(page, 'cell-A-M', '54.25');
  } },
  { name: 'A1 text typed just before a reload is kept; file inputs of a new pack are named', async fn(ctx) {
    const { problems, open, context } = await freshContext(ctx);
    try {
      const page = await open();
      assert.equal(await page.getAttribute(tid('field-logo'), 'aria-label'), 'Choose logo image');
      assert.equal(await page.getAttribute(tid('photo-front'), 'aria-label'), 'Choose front photo');
      assert.equal(await page.getAttribute(tid('photo-back'), 'aria-label'), 'Choose back photo');
      assert.equal(await page.getAttribute(tid('flat-front-upload'), 'aria-label'), 'Choose front flat');
      // a pack heavy enough that writing it takes real time
      await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(2400, 1800) });
      await page.waitForFunction(() => document.querySelector('[data-page="cover"] img[data-photo="front"]')?.naturalWidth > 0);
      await waitSaved(page);
      for (const typed of ['Typed then reloaded', 'Typed again, reloaded again', 'Third time']) {
        await page.fill(tid('field-styleName'), typed);
        await page.reload(); // straight away: no wait for "Saved"
        await ready(page);
        await expectValue(page, 'field-styleName', typed);
      }
      // Reset, accept, reload at once: still cleared
      const accepted = nextDialog(page, true);
      await page.click(tid('reset'));
      await accepted;
      await page.reload();
      await ready(page);
      await expectValue(page, 'field-styleName', '');
      assert.equal(await page.locator('[data-page="cover"] img').count(), 0);
      // open another pack, reload at once: that pack is the one open
      await page.fill(tid('field-styleName'), 'First pack');
      await waitSaved(page);
      const first = await value(page, 'pack-select');
      await page.click(tid('new-pack'));
      await expectValue(page, 'field-styleName', '');
      await page.fill(tid('field-styleName'), 'Second pack');
      await waitSaved(page);
      await page.selectOption(tid('pack-select'), first);
      await page.reload();
      await ready(page);
      assert.equal(await value(page, 'pack-select'), first);
      await expectValue(page, 'field-styleName', 'First pack');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'A3 a stored pack that cannot be opened is set aside with a notice; the others open', async fn(ctx) {
    const { problems, open, context } = await freshContext(ctx);
    try {
      const page = await open();
      const good = packWith({ name: 'Good pack', sizes: ['S', 'M', 'L'], rows: 3 });
      const odd = JSON.parse(JSON.stringify(packWith({ name: 'Odd pack', sizes: ['S', 'M'], rows: 2 })));
      odd.labelImages = [{ label: { toString: 1 }, image: { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' } }];
      odd.details = [{ id: 7, label: { valueOf: 2, toString: 3 }, image: null }];
      odd.colourways = [{ name: { toString: 1 }, colours: [{ category: { toString: 1 }, code: ['x'] }] }];
      odd.artworks = [{ name: { toString: 1 }, note: { toString: 1 } }];
      await page.evaluate(([goodPack, oddPack]) => new Promise((resolve, reject) => {
        const open = indexedDB.open('chozen-techpack');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const t = open.result.transaction(['packs', 'meta'], 'readwrite');
          const packs = t.objectStore('packs');
          packs.clear();
          packs.put(goodPack);
          packs.put(oddPack);
          const loop = { id: 'garbage-1', header: { styleName: 'Garbage' }, big: 10n };
          loop.self = loop; // cannot be read back as a pack at all
          packs.put(loop);
          packs.put({ id: 'garbage-2', rows: 'not rows', header: 7, big: [1n] });
          t.objectStore('meta').put('garbage-1', 'currentId');
          t.oncomplete = () => { open.result.close(); resolve(); };
          t.onerror = () => reject(t.error);
        };
      }), [good, odd]);
      await page.reload();
      await ready(page);
      await page.waitForFunction((sel) => (document.querySelector(sel)?.textContent || '').includes('2 saved packs could not be opened and were set aside.'), tid('notice'));
      assert.equal(await page.locator(`${tid('pack-select')} option`).count(), 2);
      await page.selectOption(tid('pack-select'), good.id);
      await expectValue(page, 'field-styleName', 'Good pack');
      await page.selectOption(tid('pack-select'), odd.id);
      await expectValue(page, 'field-styleName', 'Odd pack');
      await page.waitForFunction(() => document.querySelectorAll('[data-page="labels"] .doc-tile').length === 1);
      assert.equal(await value(page, 'label-image-0-label'), '');
      assert.equal(await value(page, 'colourway-0-name'), '');
      // the set-aside packs do not come back, and the notice is not repeated
      await waitSaved(page);
      await page.reload();
      await ready(page);
      assert.equal(await page.locator(`${tid('pack-select')} option`).count(), 2);
      assert.equal(await page.isVisible(tid('notice')), false);
      assert.deepEqual(problems, []);

      // one bad pack on its own: the wording for one, and a fresh pack to work in
      await page.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open('chozen-techpack');
        open.onsuccess = () => {
          const t = open.result.transaction(['packs'], 'readwrite');
          t.objectStore('packs').clear();
          const loop = { id: 'garbage-3' }; loop.self = loop;
          t.objectStore('packs').put(loop);
          t.oncomplete = () => { open.result.close(); resolve(); };
          t.onerror = () => reject(t.error);
        };
      }));
      await page.reload();
      await ready(page);
      await page.waitForFunction((sel) => (document.querySelector(sel)?.textContent || '').includes('One saved pack could not be opened and was set aside.'), tid('notice'));
      await expectValue(page, 'field-sizeRange', 'XS, S, M, L, XL, 2XL, 3XL');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'A5 two tabs: a change saved in one tab shows in the other; a tab with unsaved edits keeps its own and says so (screenshot)', async fn(ctx) {
    const { problems, open, context } = await freshContext(ctx);
    try {
      const one = await open();
      await one.fill(tid('field-styleName'), 'Started in tab one');
      await waitSaved(one);
      const two = await open();
      await expectValue(two, 'field-styleName', 'Started in tab one');
      await one.fill(tid('field-styleName'), 'Edited in tab one');
      await expectValue(two, 'field-styleName', 'Edited in tab one');
      await two.waitForFunction((t) => (document.querySelector('[data-page="cover"]')?.textContent || '').includes(t), 'Edited in tab one');
      assert.equal(await two.isVisible(tid('notice')), false);
      // a pack made in tab one is listed in tab two; deleting it there removes it here
      await one.click(tid('new-pack'));
      await one.fill(tid('field-styleName'), 'Second pack');
      await two.waitForFunction((sel) => [...document.querySelectorAll(`${sel} option`)].some((o) => o.textContent.includes('Second pack')), tid('pack-select'));
      await expectValue(two, 'field-styleName', 'Edited in tab one');
      const closing = nextDialog(one, true);
      await one.click(tid('delete-pack'));
      await closing;
      await two.waitForFunction((sel) => document.querySelectorAll(`${sel} option`).length === 1, tid('pack-select'));
      // tab two has an edit not yet saved when tab one's save arrives: it keeps its own text and says so
      await waitSaved(two);
      await two.evaluate((sel) => {
        const input = document.querySelector(sel);
        input.value = 'Unsaved in tab two';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const id = document.querySelector('[data-testid="pack-select"]').value;
        new BroadcastChannel('chozen-techpack').postMessage({ type: 'save', id });
      }, tid('field-styleName'));
      await two.waitForFunction((sel) => (document.querySelector(sel)?.textContent || '').includes('This pack was changed in another tab. Reload to see it.'), tid('notice'));
      await expectValue(two, 'field-styleName', 'Unsaved in tab two');
      await two.screenshot({ path: path.join(ctx.outDir, 'a5-two-tab-notice.png'), clip: { x: 0, y: 0, width: 1300, height: 360 } });
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'A6 a failed save is reported in the notice bar in plain words', async fn(ctx) {
    const { open, context } = await freshContext(ctx);
    try {
      const page = await open();
      await waitSaved(page);
      await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }; });
      await page.fill(tid('field-styleName'), 'Will not be stored');
      await page.waitForFunction((sel) => /could not be saved/i.test(document.querySelector(sel)?.textContent || ''), tid('notice'));
      const notice = await page.textContent(tid('notice'));
      assert.match(notice, /Export pack/);
      assert.ok(!/quota|exception|DOMException|IndexedDB/i.test(notice), notice);
      assert.match(await page.textContent(tid('save-status')), /Not saved/);
    } finally {
      await context.close();
    }
  } },
);


// ---- Task 5: purchase orders --------------------------------------------------------------

const poText = async (page) => (await page.$$eval('[data-page="po"]', (els) => els.map((e) => e.textContent))).join(' ').replace(/\s+/g, ' ');
const waitPo = (page, wanted) => page.waitForFunction((t) => [...document.querySelectorAll('[data-page="po"]')].some((e) => e.textContent.replace(/\s+/g, ' ').includes(t)), wanted)
  .catch(async () => assert.fail(`the purchase order sheet does not show "${wanted}": ${await poText(page)}`));
const waitText = (page, id, wanted) => page.waitForFunction(([sel, t]) => (document.querySelector(sel)?.textContent || '').includes(t), [tid(id), wanted])
  .catch(async () => assert.fail(`${id} reads "${await page.textContent(tid(id)).catch(() => '(missing)')}", wanted "${wanted}"`));
const visibleInPrint = async (page, selector) => {
  await page.emulateMedia({ media: 'print' });
  try { return await page.$$eval(selector, (els) => els.filter((e) => e.getClientRects().length > 0).length); } finally { await page.emulateMedia({ media: null }); }
};

checks.push(
  { name: 'T5 with no colourway the purchase orders section says to add one', async fn({ page, state }) {
    await page.click(tid('new-pack'));
    await expectValue(page, 'field-styleName', '');
    state.poPackId = await value(page, 'pack-select');
    await page.fill(tid('field-company'), 'The ChoZen Collection');
    await page.fill(tid('field-styleNumber'), 'CZ-PO-1');
    await page.fill(tid('field-styleName'), 'Order Jacket');
    await page.waitForFunction(() => (document.querySelector('[data-section="pos"]')?.textContent || '').includes('Add a colourway in Colours first.'));
    assert.equal(await page.isDisabled(tid('po-new')), true);
    assert.equal(await page.locator('[data-page="po"]').count(), 0);
    assert.equal(await page.locator('[data-section="pos"] h2').textContent(), 'Purchase orders');
  } },
  { name: 'T5 a new purchase order: quantities 20 + 10 at 12.5 total 30 units and 375.00, and the sheet shows it', async fn({ page }) {
    await page.click(tid('add-colourway'));
    await page.fill(tid('colourway-0-name'), 'Black');
    await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('po-new'));
    assert.ok(!(await page.textContent('[data-section="pos"]')).includes('Add a colourway in Colours first.'));
    await page.click(tid('po-new'));
    await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
    await expectValue(page, 'po-buyer', 'The ChoZen Collection');
    await expectValue(page, 'po-currency', 'USD');
    await waitText(page, 'po-status', 'Draft');
    await page.fill(tid('po-qty-0-M'), '20');
    await page.fill(tid('po-qty-0-L'), '10');
    await page.fill(tid('po-price-0'), '12.5');
    await waitText(page, 'po-total-units', '30');
    assert.equal((await page.textContent(tid('po-total-units'))).trim(), '30');
    await waitText(page, 'po-total-amount', '375.00');
    assert.match(await page.textContent(tid('po-total-amount')), /USD 375\.00/);
    await waitPo(page, 'PURCHASE ORDER');
    for (const part of ['CZ-PO-1', 'Order Jacket', 'PO-CZ-PO-1-01', 'Black', 'USD 375.00', '12.50', 'Buyer', 'Manufacturer', 'Rev 1']) await waitPo(page, part);
    assert.deepEqual(await page.$$eval('[data-page="po"]', (els) => els.map((e) => e.querySelectorAll('.hb').length)), [2]);
    // style, sizes and colourway names are shown, not editable
    const facts = (await page.textContent(tid('po-facts'))).replace(/\s+/g, ' ');
    for (const part of ['CZ-PO-1', 'Order Jacket', 'XS, S, M, L, XL, 2XL, 3XL', 'Black']) assert.ok(facts.includes(part), `facts: ${facts}`);
    assert.equal(await page.locator(`${tid('po-facts')} input, ${tid('po-facts')} select, ${tid('po-facts')} textarea`).count(), 0);
  } },
  { name: 'T5 a quantity of "1,000" counts as 1000; "10.5" and an unreadable price are marked, counted and block issuing with the reason', async fn({ page }) {
    await page.fill(tid('po-qty-0-S'), '1,000');
    await waitText(page, 'po-total-units', '1030');
    assert.equal(await page.getAttribute(tid('po-qty-0-S'), 'aria-invalid'), null);
    assert.equal(await page.isVisible(tid('po-invalid')), false);
    await page.fill(tid('po-qty-0-XL'), '10.5');
    await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-invalid') === 'true', tid('po-qty-0-XL'));
    await waitText(page, 'po-invalid', '1 quantity needs fixing');
    await page.waitForFunction((sel) => getComputedStyle(document.querySelector(sel)).borderTopColor === 'rgb(255, 107, 122)', tid('po-qty-0-XL'))
      .catch(() => assert.fail('an unreadable quantity should have the red border'));
    assert.equal((await page.textContent(tid('po-total-units'))).trim(), '1030', 'an unreadable quantity counts as nothing');
    await page.fill(tid('po-price-0'), 'twelve');
    await waitText(page, 'po-invalid', '1 quantity and 1 price need fixing');
    assert.equal(await page.getAttribute(tid('po-price-0'), 'aria-invalid'), 'true');
    let asked = 0;
    const count = (d) => { asked += 1; d.dismiss().catch(() => {}); };
    page.on('dialog', count);
    try {
      await page.click(tid('po-issue'));
      await waitText(page, 'notice', 'Fix the highlighted quantities or prices first.');
    } finally { page.off('dialog', count); }
    assert.equal(asked, 0, 'nothing to confirm while the order cannot be issued');
    assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
    await page.fill(tid('po-price-0'), '12.5');
    await page.fill(tid('po-qty-0-XL'), '');
    await page.fill(tid('po-qty-0-S'), '');
    await waitText(page, 'po-total-units', '30');
    await page.waitForFunction((sel) => document.querySelector(sel)?.hidden === true, tid('po-invalid'));
    assert.equal(await page.getAttribute(tid('po-qty-0-XL'), 'aria-invalid'), null);
    // an order with no number cannot be issued either
    await page.fill(tid('po-number'), '');
    await page.click(tid('po-issue'));
    await waitText(page, 'notice', 'Give the purchase order a number first.');
    await page.fill(tid('po-number'), 'PO-CZ-PO-1-01');
  } },
  { name: 'T5 currency: amounts carry the chosen code, or the code typed for "other", with two decimals', async fn({ page }) {
    assert.deepEqual(await page.$$eval(`${tid('po-currency')} option`, (els) => els.map((o) => o.textContent)), ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CNY', 'Other']);
    await page.selectOption(tid('po-currency'), 'EUR');
    await waitText(page, 'po-total-amount', 'EUR 375.00');
    await waitPo(page, 'EUR 375.00');
    assert.ok(!/[$€£¥]/.test(await poText(page)), 'no currency symbols are guessed');
    await page.selectOption(tid('po-currency'), 'other');
    await page.fill(tid('po-currency-code'), 'SEK');
    await waitText(page, 'po-total-amount', 'SEK 375.00');
    await waitPo(page, 'SEK 375.00');
    await page.selectOption(tid('po-currency'), 'USD');
    await waitPo(page, 'USD 375.00');
    assert.equal(await page.locator(tid('po-currency-code')).count(), 0);
  } },
  { name: 'T5 a draft follows the pack: a renamed colourway and a changed style number show on its sheet', async fn({ page }) {
    await page.fill(tid('colourway-0-name'), 'Onyx');
    await waitPo(page, 'Onyx');
    assert.ok(!(await poText(page)).includes('Black'));
    await page.waitForFunction(() => (document.querySelector('[data-testid="po-facts"]')?.textContent || '').includes('Onyx'));
    await page.fill(tid('colourway-0-name'), 'Black');
    await waitPo(page, 'Black');
    await expectValue(page, 'po-qty-0-M', '20');
  } },
  { name: 'T5 purchase orders survive a reload', async fn({ page }) {
    await page.fill(tid('po-manufacturer'), 'Northside Garments Ltd\n12 Mill Road');
    await page.fill(tid('po-shipto'), 'ChoZen Warehouse, Unit 4');
    await page.fill(tid('po-delivery'), '2027-02-15');
    await page.fill(tid('po-shipmethod'), 'Sea freight');
    await page.fill(tid('po-incoterm'), 'FOB');
    await page.fill(tid('po-terms'), '30% deposit, balance before shipping');
    await page.fill(tid('po-notes'), 'Pack 10 per carton.');
    await reloadReady(page);
    await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
    await expectValue(page, 'po-qty-0-M', '20');
    await expectValue(page, 'po-qty-0-L', '10');
    await expectValue(page, 'po-price-0', '12.5');
    await expectValue(page, 'po-manufacturer', 'Northside Garments Ltd\n12 Mill Road');
    await expectValue(page, 'po-incoterm', 'FOB');
    assert.equal((await page.textContent(tid('po-total-units'))).trim(), '30');
    for (const part of ['Northside Garments Ltd', 'ChoZen Warehouse, Unit 4', '2027-02-15', 'Sea freight', 'FOB', '30% deposit, balance before shipping', 'Pack 10 per carton.', 'USD 375.00']) await waitPo(page, part);
    assert.equal(await value(page, 'field-styleName'), 'Order Jacket');
  } },
  { name: 'T5 purchase order form on screen and on a phone (screenshots)', async fn({ page, outDir }) {
    await page.evaluate(() => document.activeElement?.blur());
    // the form column scrolls on its own: bring the order's fields to the top of it, then photograph the column
    await page.evaluate(() => { const f = document.getElementById('form'); f.scrollTop += document.querySelector('[data-testid="po-facts"]').getBoundingClientRect().top - f.getBoundingClientRect().top - 60; });
    await page.locator('#form').screenshot({ path: path.join(outDir, 'task5-po-form.png') });
    await page.evaluate(() => { const f = document.getElementById('form'); f.scrollTop += document.querySelector('[data-testid="po-total-units"]').getBoundingClientRect().bottom - f.getBoundingClientRect().bottom + 220; });
    await page.locator('#form').screenshot({ path: path.join(outDir, 'task5-po-form-totals.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await page.waitForTimeout(250);
      const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
      assert.ok(over.sw <= over.vw + 1, `page scrolls sideways with a purchase order: ${over.sw} > ${over.vw}`);
      const qty = await page.locator(tid('po-qty-0-M')).boundingBox();
      assert.ok(qty.height >= 40 && qty.x >= 0 && qty.x + qty.width <= 391, `quantity input ${JSON.stringify(qty)}`);
      await page.locator(tid('po-qty-0-M')).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(outDir, 'task5-po-form-phone.png') });
    } finally {
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
  } },
  { name: 'T5 issuing asks first, freezes the order and makes it read-only (screenshot of the printed sheet)', async fn({ page, outDir }) {
    const refused = nextDialog(page, false);
    await page.click(tid('po-issue'));
    assert.equal(await refused, 'Issue this purchase order? It will be frozen against Rev 1.');
    assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
    const accepted = nextDialog(page, true);
    await page.click(tid('po-issue'));
    await accepted;
    await page.waitForFunction((sel) => /^\s*Issued \d{4}-\d{2}-\d{2} · Rev 1\s*$/.test(document.querySelector(sel)?.textContent || ''), tid('po-status'))
      .catch(async () => assert.fail(`po-status is "${await page.textContent(tid('po-status'))}"`));
    for (const id of ['po-number', 'po-manufacturer', 'po-shipto', 'po-delivery', 'po-shipmethod', 'po-incoterm', 'po-terms', 'po-notes', 'po-qty-0-M', 'po-price-0']) {
      assert.equal(await page.isEditable(tid(id)), false, `${id} can still be edited`);
    }
    assert.equal(await page.isDisabled(tid('po-currency')), true);
    assert.equal(await page.locator(tid('po-issue')).count(), 0);
    assert.equal(await page.locator(tid('po-delete')).count(), 0, 'an issued order cannot be deleted');
    assert.equal(await page.locator(tid('po-duplicate')).count(), 1);
    await waitPo(page, 'Issued');
    await page.emulateMedia({ media: 'print' });
    await page.locator('.sheet[data-page="po"]').first().screenshot({ path: path.join(outDir, 'task5-po-sheet.png') });
    await page.emulateMedia({ media: null });
  } },
  { name: 'T5 after issuing, renaming the colourway leaves the issued order as it was and starts Rev 2 of the pack', async fn({ page }) {
    await page.fill(tid('colourway-0-name'), 'Jet');
    await page.waitForFunction(() => (document.querySelector('[data-page="colours"]')?.textContent || '').includes('Jet'));
    await page.waitForFunction(() => /Rev 2/.test(document.querySelector('[data-page="flats"] .hb')?.textContent || ''));
    const po = await poText(page);
    assert.ok(po.includes('Black') && !po.includes('Jet'), `issued order: ${po}`);
    assert.ok(po.includes('Rev 1') && !po.includes('Rev 2'), 'the issued order still names the revision it was issued against');
    assert.ok(po.includes('USD 375.00'));
    await page.fill(tid('field-styleNumber'), 'CZ-PO-1B');
    await page.fill(tid('field-sizeRange'), 'S, M, L');
    await page.press(tid('field-sizeRange'), 'Tab');
    await page.waitForFunction(() => (document.querySelector('[data-page="flats"] .hb')?.textContent || '').includes('CZ-PO-1B'));
    const after = await poText(page);
    assert.ok(after.includes('CZ-PO-1') && !after.includes('CZ-PO-1B') && after.includes('3XL'), `issued order after more edits: ${after}`);
    await page.waitForFunction(() => /Rev 2/.test(document.querySelector('[data-page="pom"] .hb')?.textContent || ''));
    assert.ok(!/Rev 3/.test(await page.textContent('[data-page="pom"] .hb')), 'one new revision, not one per edit');
    await reloadReady(page);
    const reloaded = await poText(page);
    assert.ok(reloaded.includes('Black') && !reloaded.includes('Jet') && reloaded.includes('USD 375.00') && reloaded.includes('Issued'), `after reload: ${reloaded}`);
    assert.match(await page.textContent(tid('po-status')), /^\s*Issued/);
    assert.equal(await page.isEditable(tid('po-qty-0-M')), false);
  } },
  { name: 'T5 "Duplicate as new draft" copies quantities and prices under the next number; a draft can be deleted after a confirm', async fn({ page }) {
    await page.click(tid('po-duplicate'));
    await expectValue(page, 'po-number', 'PO-CZ-PO-1B-02');
    await waitText(page, 'po-status', 'Draft');
    await expectValue(page, 'po-qty-0-M', '20');
    await expectValue(page, 'po-qty-0-L', '10');
    await expectValue(page, 'po-price-0', '12.5');
    await expectValue(page, 'po-manufacturer', 'Northside Garments Ltd\n12 Mill Road');
    assert.equal(await page.isEditable(tid('po-qty-0-M')), true);
    assert.equal((await page.textContent(tid('po-total-units'))).trim(), '30');
    assert.equal(await page.locator(`${tid('po-select')} option`).count(), 2);
    await waitPo(page, 'Jet'); // the draft follows the pack as it is now
    await waitPo(page, 'PO-CZ-PO-1B-02');
    await waitPo(page, 'Rev 2');
    assert.equal(await page.locator('[data-page="po"]').count(), 1, 'one sheet: the selected order');
    const refused = nextDialog(page, false);
    await page.click(tid('po-delete'));
    assert.match(await refused, /Delete draft purchase order "PO-CZ-PO-1B-02"\?/);
    assert.equal(await page.locator(`${tid('po-select')} option`).count(), 2);
    const accepted = nextDialog(page, true);
    await page.click(tid('po-delete'));
    await accepted;
    await page.waitForFunction((sel) => document.querySelectorAll(`${sel} option`).length === 1, tid('po-select'));
    await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
    assert.match(await page.textContent(tid('po-status')), /^\s*Issued/);
    await waitPo(page, 'Black');
  } },
  { name: 'T5 print scope: "Tech pack only" leaves the purchase order out, "Purchase order only" leaves the tech pack out, on screen-to-print and in the PDF', async fn({ page }) {
    assert.deepEqual(await page.$$eval(`${tid('print-scope')} option`, (els) => els.map((o) => o.textContent)), ['Tech pack + purchase order', 'Tech pack only', 'Purchase order only']);
    assert.equal(await visibleInPrint(page, '.sheet'), 9);
    assert.equal(await pdfPages(page), 9);
    await page.selectOption(tid('print-scope'), { label: 'Tech pack only' });
    assert.equal(await visibleInPrint(page, '.sheet[data-page="po"]'), 0);
    assert.equal(await visibleInPrint(page, '.sheet[data-page="cover"]'), 1);
    assert.equal(await visibleInPrint(page, '.sheet'), 8);
    assert.equal(await pdfPages(page), 8);
    await page.selectOption(tid('print-scope'), { label: 'Purchase order only' });
    assert.equal(await visibleInPrint(page, '.sheet[data-page="cover"]'), 0);
    assert.equal(await visibleInPrint(page, '.sheet[data-page="po"]'), 1);
    assert.equal(await visibleInPrint(page, '.sheet'), 1);
    assert.equal(await pdfPages(page), 1);
    await page.selectOption(tid('print-scope'), { label: 'Tech pack + purchase order' });
    assert.equal(await visibleInPrint(page, '.sheet'), 9);
    await expectPaged(page, 'A4', { po: 1 });
  } },
  { name: 'T5 a purchase order with 40 colourways runs over several sheets, totals and signatures once, A4 and US Letter', async fn({ page, state }) {
    const pack = packWith({ name: 'Forty colourways', sizes: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'], rows: 3 });
    pack.colourways = Array.from({ length: 40 }, (_, i) => ({ id: uid(), name: `Colourway ${i + 1}`, colours: [] }));
    const po = newPO(pack, 'PO-BIG-01');
    Object.assign(po, { manufacturer: 'Northside Garments Ltd', shipTo: 'ChoZen Warehouse', notes: 'Pack 10 per carton.' });
    for (const cw of pack.colourways) { po.qty[cw.id] = { M: '10', L: '5' }; po.price[cw.id] = '8'; }
    pack.pos = [po];
    await importPack(page, pack);
    for (const paper of ['A4', 'Letter']) {
      await setPaper(page, paper);
      const sheets = await expectPaged(page, paper, { po: 2 });
      const n = sheets.filter((s) => s.page === 'po').length;
      assert.deepEqual(sheets.filter((s) => s.page === 'po').map((s) => s.title), Array.from({ length: n }, (_, i) => `Purchase order (${i + 1} of ${n})`));
      const all = await poText(page);
      for (const k of [1, 20, 40]) assert.ok(all.includes(`Colourway ${k}`), `${paper}: colourway ${k} is missing`);
      assert.equal(await page.locator('[data-page="po"] .po-table tbody tr[data-cw]').count(), 40);
      assert.equal(await page.locator('[data-page="po"] .po-table tr.is-total').count(), 1);
      assert.equal(await page.locator('[data-page="po"] .po-sign').count(), 1);
      assert.ok(all.includes('USD 4,800.00'), `${paper}: order total: ${all.slice(-400)}`);
      assert.ok(all.includes('600'), 'total units');
    }
    await setPaper(page, 'A4');
    const closing = nextDialog(page, true);
    await page.click(tid('delete-pack'));
    await closing;
    await page.waitForFunction(([sel, v]) => ![...document.querySelectorAll(`${sel} option`)].some((o) => o.value === v), [tid('pack-select'), pack.id]);
    await page.selectOption(tid('pack-select'), state.poPackId);
    await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
  } },
);

// ---- Final review fixes (F1 to F15) --------------------------------------------------------
// Each check opens its own browser context (its own storage), so they do not lean on one another.

const HANG = Symbol('never answered');
/** Answer /api/* on one page from `api[name]` (a function returning {status, json} or HANG). -> the calls made. */
async function fakeApi(page, api) {
  const calls = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const name = new URL(req.url()).pathname.replace(/^\/api\//, '');
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    if (name !== 'config') calls.push({ name, body });
    const handler = api[name];
    if (!handler) return name === 'config' ? route.fallback() : route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Unexpected call in the smoke test."}' });
    const out = await handler({ body });
    if (out === HANG) return undefined; // left unanswered: only the page's own time limit ends it
    return route.fulfill({ status: out.status ?? 200, contentType: 'application/json', body: JSON.stringify(out.json) }).catch(() => {});
  });
  return calls;
}
const count = (calls, name) => calls.filter((c) => c.name === name).length;
const noticeText = (page) => page.textContent(tid('notice'));
const waitNotice = (page, wanted) => waitText(page, 'notice', wanted);

/** A pack with one colourway ("Black") and a draft order: M 20 + L 10 at 12.5. */
async function draftOrder(page, { m = '20', l = '10', price = '12.5' } = {}) {
  await page.fill(tid('field-styleNumber'), 'CZ-PO-1');
  await page.fill(tid('field-styleName'), 'Order Jacket');
  await page.click(tid('add-colourway'));
  await page.fill(tid('colourway-0-name'), 'Black');
  await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('po-new'));
  await page.click(tid('po-new'));
  await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
  await page.fill(tid('po-qty-0-M'), m);
  if (l) await page.fill(tid('po-qty-0-L'), l);
  if (price) await page.fill(tid('po-price-0'), price);
  await waitSaved(page);
}
async function issueOrder(page) {
  const asked = nextDialog(page, true);
  await page.click(tid('po-issue'));
  assert.match(await asked, /^Issue this purchase order\?/);
  await waitText(page, 'po-status', 'Issued');
  await waitSaved(page);
}
/** The order shown is issued and still has the quantities it was issued with (M 20, L 10 at 12.5). */
async function expectIssuedAsIssued(page, who) {
  await waitText(page, 'po-status', 'Issued');
  await expectValue(page, 'po-qty-0-M', '20');
  await expectValue(page, 'po-qty-0-L', '10');
  assert.equal(await page.isEditable(tid('po-qty-0-M')), false, `${who}: the issued order can be edited`);
  await waitPo(page, 'USD 375.00');
  const sheet = await page.$$eval('[data-page="po"] .po-table tbody tr[data-cw] td.col-num', (els) => els.map((e) => e.textContent.trim()).filter(Boolean));
  assert.deepEqual(sheet.slice(0, 4), ['20', '10', '30', '12.50'], `${who}: quantities on the sheet`);
  assert.match(await poText(page), /Issued \d{4}-\d{2}-\d{2} against tech pack Rev 1/);
}

/**
 * Tab A issues the order while tab B has typing that is not saved yet. -> both tabs, with B
 * holding a changed quantity (99) and a new style name, and knowing A has saved.
 */
async function staleTabs(ctx) {
  const fresh = await freshContext(ctx);
  const a = await fresh.open();
  await draftOrder(a);
  const b = await fresh.open();
  await expectValue(b, 'po-qty-0-M', '20');
  // B types without ever pausing for the quarter second after which the page saves
  await b.evaluate((sel) => {
    const input = document.querySelector(sel);
    let n = 0;
    const type = () => { n += 1; input.value = `Typed in tab B ${n}`; input.dispatchEvent(new Event('input', { bubbles: true })); };
    type();
    window.__typing = setInterval(type, 50);
  }, tid('field-styleName'));
  await b.fill(tid('po-qty-0-M'), '99');
  await issueOrder(a);
  await waitNotice(b, 'This pack was changed in another tab.');
  assert.match(await b.inputValue(tid('field-styleName')), /^Typed in tab B \d+$/);
  await expectValue(b, 'po-qty-0-M', '99');
  return { ...fresh, a, b };
}
const stopTyping = (page) => page.evaluate(() => clearInterval(window.__typing));

async function staleChoice(ctx, choice) {
  const { a, b, context, problems } = await staleTabs(ctx);
  try {
    await stopTyping(b);
    // B's save is refused: the stored pack is newer than the one B opened
    await b.waitForSelector(tid('stale-notice'));
    const said = (await b.textContent(tid('stale-notice'))).replace(/\s+/g, ' ');
    assert.match(said, /was saved in another tab/);
    assert.deepEqual(await b.$$eval(`${tid('stale-notice')} button`, (els) => els.map((e) => e.textContent)), ['Load the other tab\'s version', 'Keep mine and overwrite']);
    await waitText(b, 'save-status', 'Not saved: changed in another tab.');
    await expectValue(b, 'po-qty-0-M', '99'); // B's edits are still on the page
    const typed = await b.inputValue(tid('field-styleName'));
    assert.match(typed, /^Typed in tab B \d+$/);
    // nothing of B's has reached storage: a third tab sees the pack as A left it
    const c = await context.newPage();
    await c.goto(ctx.baseUrl, { waitUntil: 'load' });
    await ready(c);
    await expectValue(c, 'field-styleName', 'Order Jacket');
    await expectIssuedAsIssued(c, 'a third tab');
    await c.close();
    if (choice === 'keep') {
      await b.screenshot({ path: path.join(ctx.outDir, 'f1-stale-tab-notice.png'), clip: { x: 0, y: 0, width: 1300, height: 300 } });
      await b.click(tid('stale-keep'));
      await waitSaved(b);
      await expectValue(b, 'field-styleName', typed); // B's own edit is kept and stored...
      await expectValue(a, 'field-styleName', typed); // ...and reaches tab A
    } else {
      await b.click(tid('stale-load'));
      await expectValue(b, 'field-styleName', 'Order Jacket');
      await waitSaved(b);
    }
    await b.waitForSelector(tid('stale-notice'), { state: 'hidden' });
    await expectIssuedAsIssued(b, `tab B after "${choice}"`); // the order A issued, not B's draft with 99
    for (const [page, who] of [[a, 'tab A'], [b, 'tab B']]) {
      await page.reload();
      await ready(page);
      await expectIssuedAsIssued(page, `${who} after a reload`);
      await expectValue(page, 'field-styleName', choice === 'keep' ? typed : 'Order Jacket');
      assert.equal(await page.isVisible(tid('stale-notice')), false);
    }
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
}

checks.push(
  { name: 'F1 stale tab, "Keep mine and overwrite": the notice has two buttons; the order issued in the other tab stays issued with its quantities (screenshot)', fn: (ctx) => staleChoice(ctx, 'keep') },
  { name: 'F1 stale tab, "Load the other tab\'s version": this tab\'s edits go, the issued order stays as issued', fn: (ctx) => staleChoice(ctx, 'load') },
  { name: 'F1 a stale tab closed without choosing does not write over the issued order (page-close save)', async fn(ctx) {
    const { a, b, context, problems } = await staleTabs(ctx);
    try {
      await b.reload(); // still typing: the page-close write must not put B's draft over A's issued order
      await ready(b);
      await expectIssuedAsIssued(b, 'tab B after closing');
      await a.reload();
      await ready(a);
      await expectIssuedAsIssued(a, 'tab A');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F2 unit price 12.345 x 100 prints "12.345" and "1,234.50"; 12.5 prints "12.50"; more than 4 decimals is marked', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page, { m: '100', l: '', price: '12.345' });
      await waitText(page, 'po-amount-0', 'USD 1,234.50');
      await waitPo(page, 'USD 1,234.50');
      const cells = () => page.$$eval('[data-page="po"] .po-table tbody tr[data-cw] td.col-money', (els) => els.map((e) => e.textContent.trim()));
      await page.waitForFunction(() => document.querySelector('[data-page="po"] .po-table tbody tr[data-cw] td.col-money')?.textContent.trim() === '12.345');
      assert.deepEqual(await cells(), ['12.345', 'USD 1,234.50']);
      await page.fill(tid('po-price-0'), '12.5');
      await page.waitForFunction(() => document.querySelector('[data-page="po"] .po-table tbody tr[data-cw] td.col-money')?.textContent.trim() === '12.50');
      assert.deepEqual(await cells(), ['12.50', 'USD 1,250.00']);
      await page.fill(tid('po-price-0'), '12.34567');
      await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-invalid') === 'true', tid('po-price-0'));
      await waitText(page, 'po-invalid', '1 price needs fixing');
      await waitText(page, 'po-amount-0', 'USD 0.00');
      // an issued order shows the price in the form the way it prints
      await page.fill(tid('po-price-0'), '12.345');
      await issueOrder(page);
      await expectValue(page, 'po-price-0', '12.345');
      await waitPo(page, 'USD 1,234.50');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F3 issuing refuses while a colourway with quantities has no unit price', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page, { price: '' });
      let asked = 0;
      const counter = (d) => { asked += 1; d.dismiss().catch(() => {}); };
      page.on('dialog', counter);
      try {
        await page.click(tid('po-issue'));
        await waitNotice(page, 'Enter a unit price for every colourway that has quantities first.');
      } finally { page.off('dialog', counter); }
      assert.equal(asked, 0, 'nothing to confirm while the order cannot be issued');
      assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
      await page.fill(tid('po-price-0'), '12.5');
      await issueOrder(page);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F4 issuing refuses a number that another issued order already uses, whatever its case or spacing', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page);
      await issueOrder(page);
      await page.click(tid('po-duplicate'));
      await expectValue(page, 'po-number', 'PO-CZ-PO-1-02');
      await page.fill(tid('po-number'), '  po-cz-po-1-01 ');
      let asked = 0;
      const counter = (d) => { asked += 1; d.dismiss().catch(() => {}); };
      page.on('dialog', counter);
      try {
        await page.click(tid('po-issue'));
        await waitNotice(page, 'Another issued purchase order already uses this number.');
      } finally { page.off('dialog', counter); }
      assert.equal(asked, 0);
      assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
      await page.fill(tid('po-number'), 'PO-CZ-PO-1-02');
      await issueOrder(page);
      assert.equal(await page.locator(`${tid('po-select')} option`).count(), 2);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F5 a purchase order with 40 lines of notes runs over further sheets: totals with the table, signatures last, PDF pages = sheets, A4 and US Letter (screenshot)', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      const pack = packWith({ name: 'Forty note lines', sizes: ['S', 'M', 'L'], rows: 3 });
      pack.colourways = [{ id: uid(), name: 'Black', colours: [] }, { id: uid(), name: 'Silver', colours: [] }];
      const po = newPO(pack, 'PO-NOTES-01');
      const noteLines = Array.from({ length: 40 }, (_, i) => `Note ${i + 1}: carton ${i + 1} holds 10 units, size stickers on the short side.`);
      Object.assign(po, { manufacturer: 'Northside Garments Ltd', shipTo: 'ChoZen Warehouse', notes: noteLines.join('\n') });
      for (const cw of pack.colourways) { po.qty[cw.id] = { M: '10', L: '5' }; po.price[cw.id] = '8'; }
      pack.pos = [po];
      await importPack(page, pack);
      for (const paper of ['A4', 'Letter']) {
        await setPaper(page, paper);
        const sheets = (await expectPaged(page, paper, { po: 2 })).filter((s) => s.page === 'po');
        assert.deepEqual(sheets.map((s) => s.title), sheets.map((_, i) => `Purchase order (${i + 1} of ${sheets.length})`));
        const per = await page.$$eval('[data-page="po"]', (els) => els.map((e) => ({
          notes: [...e.querySelectorAll('.po-note')].map((n) => n.textContent),
          heading: e.querySelector('.po-notes .doc-h')?.textContent || '',
          total: e.querySelectorAll('.po-table tr.is-total').length,
          rows: e.querySelectorAll('.po-table tr[data-cw]').length,
          sign: e.querySelectorAll('.po-sign').length,
        })));
        assert.deepEqual(per.flatMap((s) => s.notes), noteLines, `${paper}: every note line once, in order`);
        assert.deepEqual(per.map((s) => s.total), per.map((_, i) => (i === 0 ? 1 : 0)), `${paper}: the totals row is on the sheet with the table`);
        assert.equal(per[0].rows, 2);
        assert.deepEqual(per.map((s) => s.sign), per.map((_, i) => (i === per.length - 1 ? 1 : 0)), `${paper}: signatures on the last sheet only`);
        assert.equal(per.find((s) => s.notes.length).heading, 'Notes');
        assert.equal(per[per.length - 1].heading, 'Notes (continued)');
      }
      await setPaper(page, 'A4');
      await page.waitForTimeout(120);
      await page.emulateMedia({ media: 'print' });
      await page.locator('.sheet[data-page="po"]').nth(1).screenshot({ path: path.join(ctx.outDir, 'f5-po-notes-continued.png') });
      await page.emulateMedia({ media: null });
      // one endless paragraph is cut at spaces and runs on as well
      const long = packWith({ name: 'One long note', sizes: ['S', 'M', 'L'], rows: 3 });
      long.colourways = [{ id: uid(), name: 'Black', colours: [] }];
      const po2 = newPO(long, 'PO-NOTES-02');
      po2.notes = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ');
      po2.qty[long.colourways[0].id] = { M: '1' };
      long.pos = [po2];
      await importPack(page, long);
      await expectPaged(page, 'A4', { po: 2 });
      const words = (await page.$$eval('[data-page="po"] .po-note', (els) => els.map((e) => e.textContent).join(' '))).split(/\s+/);
      assert.equal(words.length, 1500);
      assert.equal(words[1499], 'word1499');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F6 every paid AI action asks every time: the second use asks again, and declining sends nothing', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      let calls;
      const page = await open(async (p) => {
        calls = await fakeApi(p, {
          config: () => ({ json: AI_ON }),
          analyze: () => ({ json: { garmentType: 'jacket', materials: ['Shell: nylon'], construction: [], details: [], colours: [] } }),
          points: () => ({ json: { points: [{ n: 1, x: 0.5, y: 0.2, text: 'Neck binding' }] } }),
          measure: () => ({ json: { measurements: [{ name: 'Chest width', cm: 54, how: 'Straight across' }], notes: '' } }),
        });
      });
      await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(600, 800) });
      await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('auto-details'));
      await page.waitForSelector(tid('markers-stage'));
      const use = async (id, name, accept) => {
        const asked = nextDialog(page, accept);
        await page.click(tid(id));
        assert.equal(await asked, PAID_NOTICE, `${id} asks`);
        if (accept) await page.waitForFunction(() => document.body.dataset.aiBusy === 'false');
        else await page.waitForTimeout(300);
        return count(calls, name);
      };
      for (const [id, name] of [['auto-details', 'analyze'], ['auto-points', 'points']]) {
        assert.equal(await use(id, name, true), 1, `${id}: first use sends`);
        assert.equal(await use(id, name, false), 1, `${id}: declining the second time sends nothing`);
        assert.equal(await use(id, name, true), 2, `${id}: accepting sends again`);
      }
      await page.click(tid('finder-open'));
      await page.setInputFiles(tid('finder-photo'), { name: 'model.png', mimeType: 'image/png', buffer: makePng(600, 900, [90, 90, 96]) });
      await page.fill(tid('finder-name'), 'Jacket');
      await page.fill(tid('finder-height'), '178');
      assert.equal(await use('finder-run', 'measure', true), 1);
      assert.equal(await use('finder-run', 'measure', false), 1, 'finder: declining the second time sends nothing');
      assert.equal(await use('finder-run', 'measure', true), 2);
      forgive(problems, 0, /favicon/);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F7 a save that fails twice is tried again until it works; the edit survives a reload, an other-tab message and a page close', async fn(ctx) {
    const { open, context } = await freshContext(ctx);
    try {
      const page = await open();
      await waitSaved(page);
      // the next `n` writes of a pack fail the way a full disk does
      const failNext = (n) => page.evaluate((times) => {
        window.__realPut ||= IDBObjectStore.prototype.put;
        window.__putFailed = 0;
        IDBObjectStore.prototype.put = function put(...args) {
          if (this.name === 'packs' && window.__putFailed < times) { window.__putFailed += 1; throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
          return window.__realPut.apply(this, args);
        };
      }, n);
      await failNext(2);
      await page.fill(tid('field-styleName'), 'Saved on the third try');
      await waitText(page, 'save-status', 'Not saved');
      await waitNotice(page, 'could not be saved');
      // another tab's message must not replace a pack whose edits have not reached storage
      await page.evaluate(() => new BroadcastChannel('chozen-techpack').postMessage({ type: 'save', id: document.querySelector('[data-testid="pack-select"]').value }));
      await page.waitForTimeout(400);
      await expectValue(page, 'field-styleName', 'Saved on the third try');
      // no further edit: the page retries by itself (after 2 s, then 5 s)
      await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === 'Saved', tid('save-status'), { timeout: 20000 });
      assert.equal(await page.evaluate(() => window.__putFailed), 2);
      assert.ok(!/could not be saved/.test(await noticeText(page)), 'the "could not be saved" notice is cleared once the write succeeds');
      await page.reload();
      await ready(page);
      await expectValue(page, 'field-styleName', 'Saved on the third try');
      // a failed save is retried on the next edit...
      await failNext(1);
      await page.fill(tid('field-company'), 'Failed once');
      await waitText(page, 'save-status', 'Not saved');
      await page.fill(tid('field-designer'), 'Next edit');
      await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === 'Saved', tid('save-status'), { timeout: 1500 })
        .catch(() => assert.fail('the next edit did not retry the failed save'));
      // ...and is part of what is written when the page closes
      await failNext(1);
      await page.fill(tid('field-mainFabric'), 'Kept at close');
      await waitText(page, 'save-status', 'Not saved');
      await page.reload();
      await ready(page);
      await expectValue(page, 'field-mainFabric', 'Kept at close');
      await expectValue(page, 'field-company', 'Failed once');
      await expectValue(page, 'field-designer', 'Next edit');
    } finally {
      await context.close();
    }
  } },
  { name: 'F8 an AI request that never answers times out with a message, and "Cancel" stops one that is running; the buttons work again', async fn(ctx) {
    const { open, context } = await freshContext(ctx);
    try {
      let calls;
      const api = { config: () => ({ json: AI_ON }), analyze: () => HANG };
      const page = await open(async (p) => {
        await p.addInitScript(() => { window.__aiTimeoutMs = 700; });
        calls = await fakeApi(p, api);
      });
      await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(600, 800) });
      await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('auto-details'));
      const start = async () => { const asked = nextDialog(page, true); await page.click(tid('auto-details')); await asked; };
      assert.equal(await page.isVisible(tid('ai-cancel')), false, 'no Cancel button while nothing is running');
      await start();
      await page.waitForSelector(tid('ai-cancel'));
      assert.equal(await page.textContent(tid('ai-cancel')), 'Cancel');
      assert.equal(await page.evaluate(() => document.body.dataset.aiBusy), 'true');
      await waitStatus(page, 'The AI service took too long to answer. Try again.');
      await page.waitForSelector(tid('ai-cancel'), { state: 'hidden' });
      assert.equal(await page.evaluate(() => document.body.dataset.aiBusy), 'false');
      assert.equal(count(calls, 'analyze'), 1);
      // Cancel: with a long time limit, only the button ends the wait
      await page.evaluate(() => { window.__aiTimeoutMs = 60000; });
      await start();
      await page.waitForSelector(tid('ai-cancel'));
      await page.waitForTimeout(300);
      await page.click(tid('ai-cancel'));
      await waitStatus(page, 'Cancelled. Nothing was changed.');
      await page.waitForSelector(tid('ai-cancel'), { state: 'hidden' });
      assert.equal(await page.evaluate(() => document.body.dataset.aiBusy), 'false');
      assert.equal(await page.inputValue(tid('materials')), '');
      // the buttons are free again: the next request goes out and is answered
      api.analyze = () => ({ json: { garmentType: 'jacket', materials: ['Shell: nylon'], construction: [], details: [], colours: [] } });
      await start();
      await page.waitForFunction((sel) => document.querySelector(sel)?.value.includes('Shell: nylon'), tid('materials'));
      assert.equal(count(calls, 'analyze'), 3);
    } finally {
      await context.close();
    }
  } },
  { name: 'F9 deleting construction line two of four removes its marker; the marker for "three" stays where it was placed, now numbered 2', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(900, 1100) });
      await page.fill(tid('construction'), 'one\ntwo\nthree\nfour');
      await page.waitForSelector(tid('markers-stage'));
      const stage = page.locator(tid('markers-stage'));
      await stage.scrollIntoViewIfNeeded();
      const box = await stage.boundingBox();
      for (const [x, y] of [[0.2, 0.2], [0.5, 0.4], [0.7, 0.6], [0.4, 0.8]]) {
        await stage.click({ position: { x: box.width * x, y: box.height * y } });
        await page.waitForTimeout(60);
      }
      await page.waitForSelector(tid('marker-front-4'), { state: 'attached' });
      const [one, three, four] = [await spot(page, 'marker-front-1'), await spot(page, 'marker-front-3'), await spot(page, 'marker-front-4')];
      await page.fill(tid('construction'), 'one\nthree\nfour');
      await page.waitForSelector(tid('marker-front-4'), { state: 'detached' });
      assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 3);
      const now = [await spot(page, 'marker-front-1'), await spot(page, 'marker-front-2'), await spot(page, 'marker-front-3')];
      assert.ok(near(now[0].fx, one.fx, 0.005) && near(now[0].fy, one.fy, 0.005), 'marker 1 did not move');
      assert.ok(near(now[1].fx, three.fx, 0.005) && near(now[1].fy, three.fy, 0.005), `the marker for "three" is now marker 2 where it was placed (${now[1].fx},${now[1].fy} against ${three.fx},${three.fy})`);
      assert.ok(near(now[2].fx, four.fx, 0.005) && near(now[2].fy, four.fy, 0.005), 'the marker for "four" is now marker 3 where it was placed');
      await page.waitForFunction(() => document.querySelectorAll('[data-page="construction"] [data-marker]').length === 3);
      const listed = await page.locator('[data-page="construction"] [data-point]').evaluateAll((els) => els.map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.querySelector('.pt-no.is-marked') ? ' *' : ''}`));
      assert.deepEqual(listed, ['1 one *', '2 three *', '3 four *']);
      assert.equal(await page.isVisible(tid('notice')), false, 'an edit that can be followed says nothing');
      // a line typed in between moves the later markers down; typing inside a line moves nothing
      await page.fill(tid('construction'), 'one\nnew\nthree\nfour');
      await page.waitForSelector(tid('marker-front-4'), { state: 'attached' });
      assert.equal(await page.locator(tid('marker-front-2')).count(), 0);
      const three2 = await spot(page, 'marker-front-3');
      assert.ok(near(three2.fx, three.fx, 0.005) && near(three2.fy, three.fy, 0.005));
      await page.fill(tid('construction'), 'one\nnew line\nthree\nfour');
      await page.waitForTimeout(150);
      assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 3);
      // several lines rewritten at once cannot be followed: markers stay, and the page says so
      await page.fill(tid('construction'), 'one\nfour\nnew line\nthree');
      await waitNotice(page, 'The construction list changed. Check that each marker still matches its line.');
      assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 3);
      // the text box kept the focus and what was typed
      await expectValue(page, 'construction', 'one\nfour\nnew line\nthree');
      await reloadReady(page);
      assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 3);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F10 importing over a pack keeps its issued order and says so; Reset and Delete say how many issued orders they delete', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page);
      await issueOrder(page);
      const exported = JSON.parse((await downloadText(page, 'export-pack')).text);
      assert.equal(exported.pack.savedSeq, undefined, 'the save counter is not part of the exported file');
      assert.equal(exported.pack.pos[0].status, 'issued');
      // a file of the same pack in which the order is a draft again with other quantities, and one more without it at all
      const asDraft = JSON.parse(JSON.stringify(exported));
      Object.assign(asDraft.pack.pos[0], { status: 'draft', snapshot: null, issuedAt: null, qty: { [asDraft.pack.colourways[0].id]: { M: '999' } } });
      asDraft.pack.header.styleName = 'From the file';
      const without = JSON.parse(JSON.stringify(asDraft));
      without.pack.pos = [];
      without.pack.header.styleName = 'From the second file';
      for (const [file, name] of [[asDraft, 'From the file'], [without, 'From the second file']]) {
        const asked = nextDialog(page, true);
        await page.setInputFiles(tid('import-pack'), { name: 'pack.techpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
        const said = await asked;
        assert.match(said, /is already here\. Replace it with the version in the file\?/);
        assert.match(said, /Its 1 issued purchase order will be kept as it is now/);
        await expectValue(page, 'field-styleName', name);
        await expectIssuedAsIssued(page, `after importing "${name}"`);
        await reloadReady(page);
        await expectValue(page, 'field-styleName', name);
        await expectIssuedAsIssued(page, `after importing "${name}" and a reload`);
      }
      assert.equal(await page.locator(`${tid('pack-select')} option`).count(), 1);
      // Reset and Delete are the two things that remove an issued order, and they say so
      const noReset = nextDialog(page, false);
      await page.click(tid('reset'));
      assert.match(await noReset, /^Reset this pack\? .*This deletes its 1 issued purchase order as well\. This cannot be undone\.$/);
      const noDelete = nextDialog(page, false);
      await page.click(tid('delete-pack'));
      assert.match(await noDelete, /^Delete "CZ-PO-1 · From the second file" from this browser\? Its 1 issued purchase order will be deleted too\. This cannot be undone\./);
      await expectIssuedAsIssued(page, 'after declining Reset and Delete');
      const yesReset = nextDialog(page, true);
      await page.click(tid('reset'));
      await yesReset;
      await expectValue(page, 'field-styleName', '');
      await reloadReady(page);
      await expectValue(page, 'field-styleName', '');
      assert.equal(await page.locator('[data-page="po"]').count(), 0, 'Reset removed the issued order');
      assert.equal(await page.locator(tid('po-select')).count(), 0);
      // with no issued order, neither question mentions one
      const plainReset = nextDialog(page, false);
      await page.click(tid('reset'));
      assert.ok(!/issued/.test(await plainReset));
      const plainDelete = nextDialog(page, false);
      await page.click(tid('delete-pack'));
      assert.ok(!/issued/.test(await plainDelete));
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F11 removing a colourway or a size with quantities in a draft order asks first, with the colourway\'s current name and the units', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page);
      await page.fill(tid('colourway-0-name'), 'Onyx'); // renamed after the card was drawn
      const kept = nextDialog(page, false);
      await page.click(tid('colourway-0-remove'));
      assert.equal(await kept, 'Remove colourway "Onyx" and its colours? It has 30 units in draft purchase order PO-CZ-PO-1-01; those quantities will be removed too. Its unit price in draft purchase order PO-CZ-PO-1-01 will be removed too.');
      await expectValue(page, 'colourway-0-name', 'Onyx');
      await expectValue(page, 'po-qty-0-M', '20');
      // a size that holds quantities (L has 10)
      await page.fill(tid('field-sizeRange'), 'XS, S, M, XL, 2XL, 3XL');
      const noSize = nextDialog(page, false);
      await page.press(tid('field-sizeRange'), 'Tab');
      assert.equal(await noSize, 'Removing sizes L will delete 10 units entered in draft purchase order PO-CZ-PO-1-01. Continue?');
      await expectValue(page, 'field-sizeRange', 'XS, S, M, L, XL, 2XL, 3XL');
      await expectValue(page, 'po-qty-0-L', '10');
      // a size with nothing in it goes without a question
      let asked = 0;
      const counter = (d) => { asked += 1; d.dismiss().catch(() => {}); };
      page.on('dialog', counter);
      try {
        await page.fill(tid('field-sizeRange'), 'XS, S, M, L, XL, 2XL');
        await page.press(tid('field-sizeRange'), 'Tab');
        await page.waitForFunction((sel) => !document.querySelector(sel), tid('po-qty-0-3XL'));
      } finally { page.off('dialog', counter); }
      assert.equal(asked, 0);
      // accepting removes the quantities from the draft
      await page.fill(tid('field-sizeRange'), 'XS, S, M, XL, 2XL');
      const yesSize = nextDialog(page, true);
      await page.press(tid('field-sizeRange'), 'Tab');
      await yesSize;
      await waitText(page, 'po-total-units', '20');
      const yes = nextDialog(page, true);
      await page.click(tid('colourway-0-remove'));
      assert.match(await yes, /^Remove colourway "Onyx" and its colours\? It has 20 units in draft purchase order PO-CZ-PO-1-01;/);
      await page.waitForFunction((sel) => !document.querySelector(sel), tid('colourway-0-name'));
      // a colourway with no quantities is asked about by name only
      await page.click(tid('add-colourway'));
      await page.fill(tid('colourway-0-name'), 'Silver');
      const plain = nextDialog(page, false);
      await page.click(tid('colourway-0-remove'));
      assert.equal(await plain, 'Remove colourway "Silver" and its colours?');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F12 inches typed to a thousandth (21.375) show again as typed, on the sheet and in the CSV; 54 cm prints "54.0", 54.25 prints "54.25"', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      const sheetCell = () => page.$eval('[data-page="pom"] .pom-table tbody tr td.is-base', (td) => td.textContent);
      const waitCell = (wanted) => page.waitForFunction((t) => document.querySelector('[data-page="pom"] .pom-table tbody tr td.is-base')?.textContent === t, wanted)
        .catch(async () => assert.fail(`the sheet shows "${await sheetCell()}", wanted "${wanted}"`));
      const csvCell = async () => {
        const lines = (await downloadText(page, 'export-csv')).text.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(','));
        return [lines[1][lines[0].indexOf('M')], lines[1][2]];
      };
      await page.fill(tid('cell-A-M'), '54');
      await waitCell('54.0');
      await page.fill(tid('cell-A-M'), '54.25');
      await page.fill(tid('tol-A'), '0.75');
      await waitCell('54.25');
      assert.deepEqual(await csvCell(), ['54.25', '0.75']);
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'cell-A-M', '21.358');
      await page.fill(tid('cell-A-M'), '21.375');
      await page.fill(tid('tol-A'), '0.25');
      await waitCell('21.375');
      assert.deepEqual(await csvCell(), ['21.375', '0.25']);
      await reloadReady(page);
      await expectValue(page, 'cell-A-M', '21.375');
      await expectValue(page, 'tol-A', '0.25');
      await waitCell('21.375');
      await page.fill(tid('cell-A-M'), '18.11');
      await waitCell('18.11');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F13 the set-aside notice has a Download button that saves the set-aside records as one .json file', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open('chozen-techpack');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const t = open.result.transaction(['packs'], 'readwrite');
          const loop = { id: 'garbage-1', header: { styleName: 'Garbage' }, big: 10n };
          loop.self = loop;
          t.objectStore('packs').put(loop);
          t.objectStore('packs').put({ id: 'garbage-2', rows: 'not rows', header: 7, big: [1n], when: new Date(0) });
          t.oncomplete = () => { open.result.close(); resolve(); };
          t.onerror = () => reject(t.error);
        };
      }));
      await page.reload();
      await ready(page);
      await waitNotice(page, '2 saved packs could not be opened and were set aside.');
      assert.equal(await page.textContent(tid('aside-download')), 'Download');
      const { text, name } = await downloadText(page, 'aside-download');
      assert.match(name, /^chozen-techpack-set-aside-\d{4}-\d{2}-\d{2}\.json$/);
      const file = JSON.parse(text);
      assert.equal(file.format, 'chozen-techpack-set-aside');
      assert.deepEqual(file.records.map((r) => r.id).sort(), ['garbage-1', 'garbage-2']);
      const one = file.records.find((r) => r.id === 'garbage-1');
      assert.deepEqual([one.header.styleName, one.big, one.self], ['Garbage', '10n', '[circular]']);
      assert.equal(file.records.find((r) => r.id === 'garbage-2').rows, 'not rows');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'F15 measurements imported from the finder print an "estimated by AI" footnote until "Measurements confirmed" is ticked', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open((p) => fakeApi(p, {
        config: () => ({ json: AI_ON }),
        measure: () => ({ json: { measurements: [{ name: 'Chest width', cm: 54, how: 'Straight across' }], notes: '' } }),
      }));
      const NOTE = 'Some measurements were estimated by AI from a photo. Confirm with a pattern maker.';
      const footnotes = () => page.$$eval('[data-page="pom"] [data-ai-footnote]', (els) => els.map((e) => e.textContent));
      assert.deepEqual(await footnotes(), []);
      assert.equal(await page.locator(tid('measurements-confirmed')).count(), 0, 'nothing to confirm before anything is imported');
      await page.waitForFunction((sel) => document.querySelector(sel) && !document.querySelector(sel).disabled, tid('finder-open'));
      await page.click(tid('finder-open'));
      await page.setInputFiles(tid('finder-photo'), { name: 'model.png', mimeType: 'image/png', buffer: makePng(600, 900, [90, 90, 96]) });
      await page.fill(tid('finder-name'), 'Jacket');
      await page.fill(tid('finder-height'), '178');
      const asked = nextDialog(page, true);
      await page.click(tid('finder-run'));
      await asked;
      await page.waitForSelector(tid('finder-import'));
      await page.click(tid('finder-import'));
      await expectValue(page, 'cell-D-M', '54.0');
      await page.waitForFunction(() => document.querySelectorAll('[data-page="pom"] [data-ai-footnote]').length > 0);
      assert.deepEqual([...new Set(await footnotes())], [NOTE]);
      assert.equal(await visibleInPrint(page, '[data-page="pom"] [data-ai-footnote]'), (await footnotes()).length, 'the footnote prints');
      assert.equal(await page.isChecked(tid('measurements-confirmed')), false);
      await reloadReady(page);
      assert.deepEqual([...new Set(await footnotes())], [NOTE], 'still there after a reload');
      await page.check(tid('measurements-confirmed'));
      await page.waitForFunction(() => document.querySelectorAll('[data-page="pom"] [data-ai-footnote]').length === 0);
      await reloadReady(page);
      assert.equal(await page.isChecked(tid('measurements-confirmed')), true);
      assert.deepEqual(await footnotes(), []);
      await page.uncheck(tid('measurements-confirmed'));
      await page.waitForFunction(() => document.querySelectorAll('[data-page="pom"] [data-ai-footnote]').length > 0);
      await expectPaged(page, 'A4');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
);

// ---- Second review fixes (G1 to G7) ----------------------------------------------------------

/** Every [key, value] of one object store of the page's database, read without the app's help. */
const idbAll = (page, store) => page.evaluate((name) => new Promise((resolve, reject) => {
  const open = indexedDB.open('chozen-techpack');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const t = db.transaction([name], 'readonly');
    const keys = t.objectStore(name).getAllKeys();
    const values = t.objectStore(name).getAll();
    t.oncomplete = () => { db.close(); resolve(keys.result.map((k, i) => [k, values.result[i]])); };
    t.onerror = () => reject(t.error);
  };
}), store);
const packId = (page) => page.inputValue(tid('pack-select'));
/** Before the page loads: messages from other tabs are held back while window.__deaf is set. */
const deafHook = (p) => p.addInitScript(() => {
  const Real = window.BroadcastChannel;
  window.BroadcastChannel = class extends Real {
    set onmessage(fn) { super.onmessage = (e) => { if (!window.__deaf) fn(e); }; }
    get onmessage() { return super.onmessage; }
  };
});
/** The next `n` writes of a pack record fail the way a full disk does. */
const failPackPuts = (page, n) => page.evaluate((times) => {
  window.__realPut ||= IDBObjectStore.prototype.put;
  window.__putFailed = 0;
  IDBObjectStore.prototype.put = function put(...args) {
    if (this.name === 'packs' && window.__putFailed < times) { window.__putFailed += 1; throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
    return window.__realPut.apply(this, args);
  };
}, n);
const barLocked = (page) => page.$$eval(`${tid('reset')}, ${tid('delete-pack')}`, (els) => els.map((e) => [e.disabled, e.getAttribute('title')]));
const moneyCells = (page) => page.$$eval('[data-page="po"] .po-table tbody tr[data-cw]', (rows) => rows.map((r) => [...r.querySelectorAll('td.col-money')].map((td) => td.textContent.trim())));

/** Tab A deletes the pack both tabs hold; with `typing`, tab B has edits that are not saved yet. */
async function deletedTabs(ctx, { typing }) {
  const fresh = await freshContext(ctx);
  const a = await fresh.open();
  await a.fill(tid('field-styleName'), 'Doomed Jacket');
  await waitSaved(a);
  const id = await packId(a);
  const b = await fresh.open();
  await expectValue(b, 'field-styleName', 'Doomed Jacket');
  if (typing) {
    await b.evaluate((sel) => {
      const input = document.querySelector(sel);
      let n = 0;
      const type = () => { n += 1; input.value = `Typed in tab B ${n}`; input.dispatchEvent(new Event('input', { bubbles: true })); };
      type();
      window.__typing = setInterval(type, 50);
    }, tid('field-styleName'));
  }
  const asked = nextDialog(a, true);
  await a.click(tid('delete-pack'));
  assert.match(await asked, /^Delete "Doomed Jacket" from this browser\?/);
  await a.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v, [tid('pack-select'), id]);
  await waitSaved(a);
  return { ...fresh, a, b, id };
}
/** The deleted pack has left its mark in storage and has no record (and no issued orders) there. */
async function expectTombstone(page, id) {
  await page.waitForFunction(() => true);
  const meta = await idbAll(page, 'meta');
  const mark = meta.find(([key]) => key === `deleted:${id}`);
  assert.ok(mark, `no "deleted:${id}" in the meta store: ${JSON.stringify(meta.map(([k]) => k))}`);
  assert.match(String(mark[1]?.at), /^\d{4}-\d{2}-\d{2}T/, 'the mark carries the time');
  assert.ok(!(await idbAll(page, 'packs')).some(([key]) => key === id), 'the deleted pack has a record again');
  assert.ok(!(await idbAll(page, 'issued')).some(([, r]) => r.packId === id), 'issued orders of the deleted pack are still stored');
}
async function deletedWithEdits(ctx, choice) {
  const { a, b, id, context, problems } = await deletedTabs(ctx, { typing: true });
  try {
    await b.waitForSelector(tid('deleted-notice'));
    assert.match((await b.textContent(tid('deleted-notice'))).replace(/\s+/g, ' '), /was deleted in another tab\. Your latest changes to it are still on this page/);
    assert.deepEqual(await b.$$eval(`${tid('deleted-notice')} button`, (els) => els.map((e) => e.textContent)), ['Save it again as a copy', 'Discard']);
    await stopTyping(b);
    const typed = await b.inputValue(tid('field-styleName'));
    assert.match(typed, /^Typed in tab B \d+$/);
    // B's edits stay on the page and are not written: half a second later storage still has no such pack
    await b.fill(tid('field-designer'), 'Still typing');
    await b.waitForTimeout(600);
    await waitText(b, 'save-status', 'Not saved: deleted in another tab.');
    await expectTombstone(a, id);
    assert.deepEqual(await barLocked(b), [[true, 'Choose a version first.'], [true, 'Choose a version first.']]);
    if (choice === 'copy') {
      await b.screenshot({ path: path.join(ctx.outDir, 'g4-deleted-pack-notice.png'), clip: { x: 0, y: 0, width: 1300, height: 300 } });
      await b.click(tid('deleted-copy'));
      await b.waitForSelector(tid('deleted-notice'), { state: 'hidden' });
      await waitSaved(b);
      await expectValue(b, 'field-styleName', typed);
      const copyId = await packId(b);
      assert.notEqual(copyId, id, 'the copy has a new id');
      await expectTombstone(b, id); // the mark is untouched
      await reloadReady(b);
      await expectValue(b, 'field-styleName', typed);
      await expectValue(b, 'field-designer', 'Still typing');
      assert.equal(await packId(b), copyId);
      // the other tab gets the copy as a new pack
      await a.waitForFunction(([sel, v]) => [...document.querySelectorAll(`${sel} option`)].some((o) => o.value === v), [tid('pack-select'), copyId]);
    } else {
      await b.click(tid('deleted-discard'));
      await b.waitForSelector(tid('deleted-notice'), { state: 'hidden' });
      await b.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v, [tid('pack-select'), id]);
      await waitSaved(b);
      assert.notEqual(await b.inputValue(tid('field-styleName')), typed);
      await reloadReady(b);
      assert.equal(await b.locator(`${tid('pack-select')} option`).count(), 1);
      assert.equal(await b.inputValue(tid('field-styleName')), '');
      await expectTombstone(b, id);
    }
    assert.deepEqual(await barLocked(b), [[false, null], [false, null]]);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
}

checks.push(
  { name: 'G1 inches: 20 in graded with steps 0.125 / 0.125 / 0.25 shows 20.125, 20.25, 20.50 in the form, on the sheet and in the CSV; in cm no cell shows more than 2 decimals and the stored value is kept', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.click(tid('unit-toggle'));
      await page.fill(tid('cell-A-M'), '20');
      await page.fill(tid('step-A-L'), '0.125');
      await page.fill(tid('step-A-XL'), '0.125');
      await page.fill(tid('step-A-2XL'), '0.25');
      await page.click(tid('grade-A'));
      await expectValue(page, 'cell-A-L', '20.125');
      await expectValue(page, 'cell-A-XL', '20.25');
      await expectValue(page, 'cell-A-2XL', '20.50');
      await expectValue(page, 'cell-A-M', '20.00');
      const csvRow = async () => {
        const lines = (await downloadText(page, 'export-csv')).text.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(','));
        return Object.fromEntries(lines[0].map((name, i) => [name, lines[1][i]]));
      };
      const inches = await csvRow();
      assert.deepEqual([inches.M, inches.L, inches.XL, inches['2XL']], ['20.00', '20.125', '20.25', '20.50']);
      const sheetRow = () => page.$$eval('[data-page="pom"] .pom-table tbody tr:first-child td', (tds) => tds.map((td) => td.textContent.trim()));
      await page.waitForFunction(() => document.querySelector('[data-page="pom"] .pom-table tbody tr')?.textContent.includes('20.125'));
      for (const shown of ['20.00', '20.125', '20.25', '20.50']) assert.ok((await sheetRow()).includes(shown), `the sheet shows ${shown}: ${await sheetRow()}`);
      // in centimetres every cell shows what the sheet and the CSV print: 2 decimals at most
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'cell-A-L', '51.12');
      const cells = await page.$$eval('[data-testid^="cell-A-"]', (els) => els.map((e) => e.value));
      assert.equal(cells.length, 7);
      for (const v of cells) assert.match(v, /^\d+\.\d{1,2}$/, `cm cell shows "${v}"`);
      const cm = await csvRow();
      assert.deepEqual([cm.M, cm.L, cm.XL, cm['2XL']], ['50.8', '51.12', '51.44', '52.07']);
      assert.deepEqual([await value(page, 'cell-A-M'), await value(page, 'cell-A-XL'), await value(page, 'cell-A-2XL')], ['50.8', '51.44', '52.07']);
      // ...while the pack keeps the finer value, so inches are still exact after a look at cm and a reload
      const stored = async () => JSON.parse((await downloadText(page, 'export-pack')).text).pack.rows[0].values;
      assert.deepEqual([(await stored()).L, (await stored()).XL], ['51.1175', '51.435']);
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'cell-A-L', '20.125');
      await reloadReady(page);
      await expectValue(page, 'cell-A-L', '20.125');
      await expectValue(page, 'cell-A-XL', '20.25');
      // typing into the cm cell is what replaces the stored value
      await page.click(tid('unit-toggle'));
      await page.fill(tid('cell-A-L'), '51.12');
      await page.waitForTimeout(50);
      assert.equal((await stored()).L, '51.12');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G2 an order issued with one colourway left empty prints a dash for its price and amount; its duplicate has no price there, so 500 units typed in it refuse to issue; a typed price of 0 asks first and prints "0.00"', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.fill(tid('field-styleNumber'), 'CZ-PO-2');
      for (const [i, name] of [[0, 'Black'], [1, 'Red']]) {
        await page.click(tid('add-colourway'));
        await page.fill(tid(`colourway-${i}-name`), name);
      }
      await page.click(tid('po-new'));
      await expectValue(page, 'po-number', 'PO-CZ-PO-2-01');
      await page.fill(tid('po-qty-0-M'), '20');
      await page.fill(tid('po-price-0'), '12.5');
      await waitPo(page, 'USD 250.00');
      // already on the draft: the colourway with nothing in it shows no price and no amount
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['—', '—']]);
      await issueOrder(page); // Red is empty
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['—', '—']]);
      await expectValue(page, 'po-price-1', '');
      const frozen = JSON.parse((await downloadText(page, 'export-pack')).text).pack.pos[0];
      assert.equal(frozen.snapshot.price[Object.keys(frozen.snapshot.qty)[1]], null, 'the missing price is frozen as null');
      await reloadReady(page);
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['—', '—']]);
      await page.click(tid('po-duplicate'));
      await expectValue(page, 'po-number', 'PO-CZ-PO-2-02');
      await expectValue(page, 'po-price-0', '12.5');
      await expectValue(page, 'po-price-1', ''); // not 0
      await page.fill(tid('po-qty-1-M'), '500');
      await waitText(page, 'po-total-units', '520');
      let asked = 0;
      const counter = (d) => { asked += 1; d.dismiss().catch(() => {}); };
      page.on('dialog', counter);
      try {
        await page.click(tid('po-issue'));
        await waitNotice(page, 'Enter a unit price for every colourway that has quantities first.');
      } finally { page.off('dialog', counter); }
      assert.equal(asked, 0, 'nothing to confirm while the order cannot be issued');
      assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
      // a price of exactly 0 is asked about by name; "no" leaves the draft as it is
      await page.fill(tid('po-price-1'), '0');
      const no = nextDialog(page, false);
      await page.click(tid('po-issue'));
      assert.equal(await no, 'Unit price is 0 for Red. Issue anyway?');
      await page.waitForTimeout(150);
      assert.match(await page.textContent(tid('po-status')), /^\s*Draft/);
      const yes = nextDialogs(page, 2, true);
      await page.click(tid('po-issue'));
      const said = await yes;
      assert.equal(said[0], 'Unit price is 0 for Red. Issue anyway?');
      assert.match(said[1], /^Issue this purchase order\?/);
      await waitText(page, 'po-status', 'Issued');
      await page.waitForFunction(() => document.querySelectorAll('[data-page="po"] .po-table tbody tr[data-cw]')[1]?.querySelector('td.col-money')?.textContent.trim() === '0.00');
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['0.00', 'USD 0.00']]);
      await waitSaved(page);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G3 a tab that never heard the order was issued, edits it and writes as the page closes: the order stays issued with its quantities, and its record in the issued store is untouched', async fn(ctx) {
    const fresh = await freshContext(ctx);
    try {
      const a = await fresh.open();
      await draftOrder(a);
      const b = await fresh.open(deafHook);
      await expectValue(b, 'po-qty-0-M', '20');
      await b.evaluate(() => { window.__deaf = true; });
      assert.deepEqual(await idbAll(a, 'issued'), [], 'nothing is in the issued store before an order is issued');
      await issueOrder(a);
      const id = await packId(a);
      const before = await idbAll(a, 'issued');
      assert.equal(before.length, 1);
      assert.equal(before[0][0], `${id}:${before[0][1].po.id}`, 'keyed by pack id and order id');
      assert.equal(before[0][1].po.status, 'issued');
      // tab B still shows the draft; it changes a quantity and the page-close write follows at once
      assert.match(await b.textContent(tid('po-status')), /^\s*Draft/);
      await b.evaluate((sel) => {
        const input = document.querySelector(sel);
        input.value = '99';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        window.dispatchEvent(new Event('pagehide'));
      }, tid('po-qty-0-M'));
      // that blind write did reach the pack record (as a draft with 99)...
      await a.waitForFunction(() => true);
      await b.waitForTimeout(300);
      const record = (await idbAll(a, 'packs')).find(([key]) => key === id)[1];
      const inRecord = record.pos[0];
      assert.ok(inRecord.status === 'issued' || Object.values(inRecord.qty)[0].M === '99', 'the pack record holds either the issued order or the blind write');
      // ...and the issued order is what every tab shows, now and after a reload
      assert.deepEqual(await idbAll(a, 'issued'), before);
      await b.reload();
      await ready(b);
      await expectIssuedAsIssued(b, 'tab B after the blind write and a reload');
      await expectIssuedAsIssued(a, 'tab A');
      await a.reload();
      await ready(a);
      await expectIssuedAsIssued(a, 'tab A after a reload');
      // ordinary saves afterwards do not write the issued store either
      await a.fill(tid('field-designer'), 'After issuing');
      await waitSaved(a);
      assert.deepEqual(await idbAll(a, 'issued'), before);
      assert.equal((await idbAll(a, 'packs')).find(([key]) => key === id)[1].pos[0].status, 'issued', 'the next save puts the issued order back into the pack record');
      assert.deepEqual(fresh.problems, []);
    } finally {
      await fresh.context.close();
    }
  } },
  { name: 'G3 an issued order stored by the earlier version (inside its pack only) gets its record in the issued store when the database is upgraded', async fn(ctx) {
    const context = await ctx.browser.newContext({ viewport: { width: 1300, height: 900 } });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const problems = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      const pack = packWith({ name: 'From version one', sizes: ['S', 'M', 'L'], rows: 2 });
      pack.colourways = [{ id: uid(), name: 'Black', colours: [] }];
      const draft = newPO(pack, 'PO-OLD-01');
      draft.qty[pack.colourways[0].id] = { M: '20', L: '10' };
      draft.price[pack.colourways[0].id] = '12.5';
      pack.pos = [issuePO(draft, pack), newPO(pack, 'PO-OLD-02')];
      // the database as version 1 made it: two stores, the order only inside the pack record
      await page.goto(`${ctx.baseUrl}/styles/app.css`);
      await page.evaluate((stored) => new Promise((resolve, reject) => {
        const open = indexedDB.open('chozen-techpack', 1);
        open.onupgradeneeded = () => { open.result.createObjectStore('packs', { keyPath: 'id' }); open.result.createObjectStore('meta'); };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const t = open.result.transaction(['packs', 'meta'], 'readwrite');
          t.objectStore('packs').put({ ...stored, savedSeq: 3 });
          t.objectStore('meta').put(stored.id, 'currentId');
          t.oncomplete = () => { open.result.close(); resolve(); };
          t.onerror = () => reject(t.error);
        };
      }), JSON.parse(JSON.stringify(pack)));
      await page.goto(ctx.baseUrl, { waitUntil: 'load' });
      await ready(page);
      await expectValue(page, 'field-styleName', 'From version one');
      const issued = await idbAll(page, 'issued');
      assert.deepEqual(issued.map(([key]) => key), [`${pack.id}:${pack.pos[0].id}`], 'one record: the issued order, not the draft');
      assert.deepEqual(issued[0][1].po, JSON.parse(JSON.stringify(pack.pos[0])));
      await page.selectOption(tid('po-select'), pack.pos[0].id);
      await expectIssuedAsIssued(page, 'after the upgrade');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G4 while the stale notice is shown Reset and Delete are disabled ("Choose a version first."); "Keep mine and overwrite" whose first write fails is tried again still forced, and saves', async fn(ctx) {
    const { a, b, context, problems } = await staleTabs(ctx);
    try {
      await stopTyping(b);
      await b.waitForSelector(tid('stale-notice'));
      assert.deepEqual(await barLocked(b), [[true, 'Choose a version first.'], [true, 'Choose a version first.']]);
      assert.deepEqual(await barLocked(a), [[false, null], [false, null]]);
      const typed = await b.inputValue(tid('field-styleName'));
      await failPackPuts(b, 1);
      await b.click(tid('stale-keep'));
      await waitText(b, 'save-status', 'Not saved. Trying again.');
      // no further click: the retry (after 2 s) is still "keep mine", so it is not refused again
      await b.waitForFunction((sel) => document.querySelector(sel)?.textContent.trim() === 'Saved', tid('save-status'), { timeout: 12000 })
        .catch(async () => assert.fail(`the retried write did not save: "${await b.textContent(tid('save-status'))}", stale notice shown: ${await b.isVisible(tid('stale-notice'))}`));
      assert.equal(await b.evaluate(() => window.__putFailed), 1);
      assert.equal(await b.isVisible(tid('stale-notice')), false);
      assert.deepEqual(await barLocked(b), [[false, null], [false, null]]);
      await expectValue(a, 'field-styleName', typed);
      await expectIssuedAsIssued(b, 'tab B after keeping its own');
      await reloadReady(b);
      await expectValue(b, 'field-styleName', typed);
      await expectIssuedAsIssued(b, 'tab B after a reload');
      forgive(problems, 0, /quota/i);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G4 a pack deleted in another tab: a tab with no unsaved edits closes it and says "This pack was deleted in another tab."', async fn(ctx) {
    const { a, b, id, context, problems } = await deletedTabs(ctx, { typing: false });
    try {
      await waitNotice(b, 'This pack was deleted in another tab.');
      await b.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v && ![...document.querySelectorAll(`${sel} option`)].some((o) => o.value === v), [tid('pack-select'), id]);
      await expectValue(b, 'field-styleName', '');
      assert.equal(await b.isVisible(tid('deleted-notice')), false);
      assert.equal(await packId(b), await packId(a), 'both tabs show the pack that took its place');
      await expectTombstone(a, id);
      await reloadReady(b);
      assert.equal(await b.locator(`${tid('pack-select')} option`).count(), 1);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G4 a pack deleted in another tab while it has unsaved edits here: saving stops, and "Save it again as a copy" stores it under a new id (screenshot)', fn: (ctx) => deletedWithEdits(ctx, 'copy') },
  { name: 'G4 a pack deleted in another tab while it has unsaved edits here: "Discard" closes it and nothing of it is stored', fn: (ctx) => deletedWithEdits(ctx, 'discard') },
  { name: 'G4 a tab that never heard of the delete cannot store the pack again: its save is refused and the same notice appears', async fn(ctx) {
    const fresh = await freshContext(ctx);
    try {
      const a = await fresh.open();
      await draftOrder(a);
      await issueOrder(a);
      const id = await packId(a);
      const b = await fresh.open(deafHook);
      await expectValue(b, 'field-styleName', 'Order Jacket');
      await b.evaluate(() => { window.__deaf = true; });
      const asked = nextDialog(a, true);
      await a.click(tid('delete-pack'));
      assert.match(await asked, /Its 1 issued purchase order will be deleted too\./);
      await a.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v, [tid('pack-select'), id]);
      await waitSaved(a);
      await expectTombstone(a, id);
      await b.fill(tid('field-styleName'), 'Typed after the delete');
      await b.waitForSelector(tid('deleted-notice'));
      await waitText(b, 'save-status', 'Not saved: deleted in another tab.');
      await expectTombstone(a, id);
      await b.click(tid('deleted-copy'));
      await waitSaved(b);
      await expectValue(b, 'field-styleName', 'Typed after the delete');
      // the copy keeps the order as issued, under the copy's own id
      const copyId = await packId(b);
      assert.notEqual(copyId, id);
      assert.deepEqual((await idbAll(b, 'issued')).map(([, r]) => r.packId), [copyId]);
      await reloadReady(b);
      assert.equal(await packId(b), copyId);
      await expectIssuedAsIssued(b, 'the copy after a reload');
      await expectTombstone(b, id);
      assert.deepEqual(fresh.problems, []);
    } finally {
      await fresh.context.close();
    }
  } },
  { name: 'G5 selecting the words of construction line two and typing them again keeps marker 2; a pasted list of the same length keeps every marker and asks to check them', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.setInputFiles(tid('photo-front'), { name: 'front.png', mimeType: 'image/png', buffer: makePng(900, 1100) });
      await page.fill(tid('construction'), 'one\ntwo\nthree');
      await page.waitForSelector(tid('markers-stage'));
      const stage = page.locator(tid('markers-stage'));
      await stage.scrollIntoViewIfNeeded();
      const box = await stage.boundingBox();
      for (const [x, y] of [[0.2, 0.2], [0.5, 0.4], [0.7, 0.6]]) {
        await stage.click({ position: { x: box.width * x, y: box.height * y } });
        await page.waitForTimeout(60);
      }
      await page.waitForSelector(tid('marker-front-3'), { state: 'attached' });
      const placed = [await spot(page, 'marker-front-1'), await spot(page, 'marker-front-2'), await spot(page, 'marker-front-3')];
      const markers = () => page.$$eval('[data-testid^="marker-front-"]', (els) => els.map((e) => e.dataset.testid).sort());
      const samePlaces = async (why) => {
        assert.deepEqual(await markers(), ['marker-front-1', 'marker-front-2', 'marker-front-3'], why);
        for (const [i, was] of placed.entries()) {
          const now = await spot(page, `marker-front-${i + 1}`);
          assert.ok(near(now.fx, was.fx, 0.005) && near(now.fy, was.fy, 0.005), `${why}: marker ${i + 1} moved`);
        }
      };
      // select "two", delete it, type "TWO"
      await page.focus(tid('construction'));
      await page.$eval(tid('construction'), (el) => el.setSelectionRange(4, 7));
      await page.keyboard.press('Backspace');
      await expectValue(page, 'construction', 'one\n\nthree');
      await page.waitForTimeout(200);
      await samePlaces('with line two emptied, before anything is typed in its place');
      await page.keyboard.type('TWO');
      await expectValue(page, 'construction', 'one\nTWO\nthree');
      await page.keyboard.press('Tab'); // leaving the field settles the markers
      await page.waitForTimeout(200);
      await samePlaces('after retyping line two and leaving the field');
      await page.waitForTimeout(1700); // and nothing changes once the pause has run out either
      await samePlaces('after the pause');
      assert.equal(await page.isVisible(tid('notice')), false, 'an edit to one line says nothing');
      const listed = () => page.locator('[data-page="construction"] [data-point]').evaluateAll((els) => els.map((e) => `${e.textContent.replace(/\s+/g, ' ').trim()}${e.querySelector('.pt-no.is-marked') ? ' *' : ''}`));
      assert.deepEqual(await listed(), ['1 one *', '2 TWO *', '3 three *']);
      // select all, delete, paste another list of three lines
      await page.focus(tid('construction'));
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      await expectValue(page, 'construction', '');
      await page.keyboard.insertText('alpha\nbeta\ngamma');
      await expectValue(page, 'construction', 'alpha\nbeta\ngamma');
      await page.keyboard.press('Tab');
      await waitNotice(page, 'The construction list changed. Check that each marker still matches its line.');
      await samePlaces('after pasting a new list of the same length');
      // without leaving the field, a deleted line takes its marker with it once typing has paused
      await page.focus(tid('construction'));
      await page.$eval(tid('construction'), (el) => el.setSelectionRange(0, 6));
      await page.keyboard.press('Backspace');
      await expectValue(page, 'construction', 'beta\ngamma');
      await page.waitForTimeout(300);
      assert.equal((await markers()).length, 3, 'not key by key');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid^="marker-front-"]').length === 2, null, { timeout: 4000 });
      const beta = await spot(page, 'marker-front-1');
      assert.ok(near(beta.fx, placed[1].fx, 0.005) && near(beta.fy, placed[1].fy, 0.005), 'the marker for "beta" is now marker 1 where it was placed');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'construction', 'the text box kept the focus');
      await reloadReady(page);
      assert.equal(await page.locator('[data-testid^="marker-front-"]').count(), 2);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G6 a number that differs only by spaces inside it or by case is refused; an import that leaves two issued orders with one number says so and keeps both', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page);
      await issueOrder(page);
      const id = await packId(page);
      await page.click(tid('po-duplicate'));
      await expectValue(page, 'po-number', 'PO-CZ-PO-1-02');
      await page.fill(tid('po-number'), 'po-cz-po-1 -01');
      let asked = 0;
      const counter = (d) => { asked += 1; d.dismiss().catch(() => {}); };
      page.on('dialog', counter);
      try {
        await page.click(tid('po-issue'));
        await waitNotice(page, 'Another issued purchase order already uses this number.');
      } finally { page.off('dialog', counter); }
      assert.equal(asked, 0);
      await page.fill(tid('po-number'), 'PO-CZ-PO-1-02');
      await waitSaved(page);
      const before = await idbAll(page, 'issued');
      assert.equal(before.length, 1);
      // a file of this pack in which a different issued order carries the same number, spelt another way
      const file = JSON.parse((await downloadText(page, 'export-pack')).text);
      const theirs = { ...JSON.parse(JSON.stringify(file.pack.pos[0])), id: uid(), number: 'po-cz-po-1 -01' };
      const tampered = JSON.parse(JSON.stringify(file.pack.pos[0]));
      tampered.snapshot.qty[file.pack.colourways[0].id].M = 999; // the file's idea of the order this browser issued
      file.pack.pos = [tampered, theirs];
      const replace = nextDialog(page, true);
      await page.setInputFiles(tid('import-pack'), { name: 'pack.techpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
      assert.match(await replace, /Its 1 issued purchase order will be kept as it is now/);
      await waitNotice(page, 'Two issued purchase orders share the number PO-CZ-PO-1-01.');
      await waitSaved(page);
      const options = () => page.$$eval(`${tid('po-select')} option`, (els) => els.map((e) => e.textContent).sort());
      assert.deepEqual(await options(), ['PO-CZ-PO-1-01 · Issued', 'po-cz-po-1 -01 · Issued']);
      // the record this browser had is exactly as it was; the file's other order has been added
      const after = await idbAll(page, 'issued');
      assert.deepEqual(after.find(([key]) => key === before[0][0]), before[0]);
      assert.deepEqual(after.map(([key]) => key).sort(), [before[0][0], `${id}:${theirs.id}`].sort());
      await reloadReady(page);
      assert.deepEqual(await options(), ['PO-CZ-PO-1-01 · Issued', 'po-cz-po-1 -01 · Issued']);
      await page.selectOption(tid('po-select'), before[0][1].po.id);
      await expectIssuedAsIssued(page, 'the order this browser issued, after the import and a reload');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'G7 removing a colourway that only has a unit price in a draft order (no quantities) says the price goes too', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await page.fill(tid('field-styleNumber'), 'CZ-PO-1');
      await page.click(tid('add-colourway'));
      await page.fill(tid('colourway-0-name'), 'Black');
      await page.click(tid('po-new'));
      await expectValue(page, 'po-number', 'PO-CZ-PO-1-01');
      await page.fill(tid('po-price-0'), '12.5');
      await waitSaved(page);
      const kept = nextDialog(page, false);
      await page.click(tid('colourway-0-remove'));
      assert.equal(await kept, 'Remove colourway "Black" and its colours? Its unit price in draft purchase order PO-CZ-PO-1-01 will be removed too.');
      await expectValue(page, 'po-price-0', '12.5');
      const gone = nextDialog(page, true);
      await page.click(tid('colourway-0-remove'));
      await gone;
      await page.waitForFunction((sel) => !document.querySelector(sel), tid('colourway-0-name'));
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
);

// ---- Third review fixes (H1 to H6) -----------------------------------------------------------

const ALREADY_ISSUED = 'This purchase order was already issued in another tab. Showing the issued version.';
const LATE_WRITE = 'A pack that was deleted in another tab was closed. Changes made to it afterwards were not kept.';

/** Change the page's database directly, without the app's help: "clear" a store, or "put" {value, key}. */
const idbDo = (page, store, op, arg = {}) => page.evaluate(([name, what, x]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('chozen-techpack');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const t = db.transaction([name], 'readwrite');
    if (what === 'clear') t.objectStore(name).clear();
    else if (x.key === undefined) t.objectStore(name).put(x.value);
    else t.objectStore(name).put(x.value, x.key);
    t.oncomplete = () => { db.close(); resolve(); };
    t.onerror = () => reject(t.error);
  };
}), [store, op, arg]);

/** Tab A holds a pack with one issued order (M 20, L 10 at 12.5); tab B has it open too, deaf to other tabs if asked. */
async function issuedTabs(ctx, { deaf = false } = {}) {
  const fresh = await freshContext(ctx);
  const a = await fresh.open();
  await draftOrder(a);
  await issueOrder(a);
  const id = await packId(a);
  const b = await fresh.open(deaf ? deafHook : undefined);
  await expectIssuedAsIssued(b, 'tab B');
  if (deaf) await b.evaluate(() => { window.__deaf = true; });
  return { ...fresh, a, b, id };
}
/** Reset the open pack (its id is `id`): the blank pack that takes its place has another id. */
async function resetPack(page, id) {
  const asked = nextDialog(page, true);
  await page.click(tid('reset'));
  assert.match(await asked, /^Reset this pack\? .*This deletes its 1 issued purchase order as well\./);
  await expectValue(page, 'field-styleName', '');
  await page.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v, [tid('pack-select'), id])
    .catch(() => assert.fail('after Reset the pack still has its old id'));
  await waitSaved(page);
  assert.deepEqual(await page.$$eval(`${tid('pack-select')} option`, (els) => els.map((o) => o.value)), [await packId(page)], 'tab A lists only the new pack');
}
/** Every order a stored pack marks as issued has its record in the issued store. */
async function expectAllProtected(page) {
  const issued = (await idbAll(page, 'issued')).map(([key]) => key);
  for (const [key, raw] of await idbAll(page, 'packs')) {
    for (const po of raw.pos || []) if (po?.status === 'issued') assert.ok(issued.includes(`${key}:${po.id}`), `pack ${key} holds an issued order with no record in the issued store`);
  }
}

checks.push(
  { name: 'H1 Reset in tab A while tab B is mid-typing: the old pack is deleted for good and the blank pack has a new id; B is asked "Save it again as a copy" / "Discard" (never "Keep mine and overwrite"), and its copy keeps the order protected under the copy\'s id', async fn(ctx) {
    const { a, b, id, context, problems } = await issuedTabs(ctx);
    try {
      await b.evaluate((sel) => {
        const input = document.querySelector(sel);
        let n = 0;
        const type = () => { n += 1; input.value = `Typed in tab B ${n}`; input.dispatchEvent(new Event('input', { bubbles: true })); };
        type();
        window.__typing = setInterval(type, 50);
      }, tid('field-styleName'));
      await resetPack(a, id);
      const freshId = await packId(a);
      await expectTombstone(a, id);
      await b.waitForSelector(tid('deleted-notice'));
      await stopTyping(b);
      assert.equal(await b.isVisible(tid('stale-notice')), false, 'tab B offers "Keep mine and overwrite" after a Reset');
      assert.deepEqual(await b.$$eval(`${tid('deleted-notice')} button`, (els) => els.map((e) => e.textContent)), ['Save it again as a copy', 'Discard']);
      const typed = await b.inputValue(tid('field-styleName'));
      // B's edits are not written while it waits: the old id stays gone
      await b.fill(tid('field-designer'), 'Still typing');
      await b.waitForTimeout(600);
      await waitText(b, 'save-status', 'Not saved: deleted in another tab.');
      await expectTombstone(a, id);
      await expectAllProtected(a);
      await b.click(tid('deleted-copy'));
      await b.waitForSelector(tid('deleted-notice'), { state: 'hidden' });
      await waitSaved(b);
      const copyId = await packId(b);
      assert.ok(copyId !== id && copyId !== freshId, 'the copy has an id of its own');
      await expectTombstone(b, id);
      assert.deepEqual((await idbAll(b, 'issued')).map(([, r]) => r.packId), [copyId], 'the copy\'s issued order has its record');
      await expectAllProtected(b);
      await reloadReady(b);
      assert.equal(await packId(b), copyId);
      await expectValue(b, 'field-styleName', typed);
      await expectIssuedAsIssued(b, 'the copy after a reload');
      assert.equal(await b.isVisible(tid('notice')), false, `nothing to report after the reload: ${await noticeText(b)}`);
      // tab A keeps its blank pack and hears of the copy
      await a.waitForFunction(([sel, v]) => [...document.querySelectorAll(`${sel} option`)].some((o) => o.value === v), [tid('pack-select'), copyId]);
      assert.equal(await packId(a), freshId);
      await expectValue(a, 'field-styleName', '');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'H1/H4 a tab that never heard of the Reset edits the old pack and writes as the page closes: the late write is dropped at the next load, no issued record is made for it, and the page says once that the changes were not kept', async fn(ctx) {
    const { a, b, id, context, problems } = await issuedTabs(ctx, { deaf: true });
    try {
      await resetPack(a, id);
      const freshId = await packId(a);
      await expectTombstone(a, id);
      // tab B still shows the old pack with its issued order; it edits and the page-close write follows at once
      await b.evaluate((sel) => {
        const input = document.querySelector(sel);
        input.value = 'Typed after the reset';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        window.dispatchEvent(new Event('pagehide'));
      }, tid('field-styleName'));
      await b.waitForTimeout(300);
      const late = (await idbAll(a, 'packs')).find(([key]) => key === id);
      assert.ok(late && late[1].header.styleName === 'Typed after the reset' && late[1].pos[0].status === 'issued', 'the blind write did not reach storage, so this check proves nothing');
      assert.ok(!(await idbAll(a, 'issued')).some(([, r]) => r.packId === id), 'the reset pack has issued records again');
      // the next load drops it: nothing is healed for a deleted pack, and the page says so once
      await b.reload();
      await ready(b);
      await waitNotice(b, LATE_WRITE);
      assert.equal(await noticeText(b), `${LATE_WRITE}Dismiss`);
      assert.deepEqual(await b.$$eval(`${tid('pack-select')} option`, (els) => els.map((o) => o.value)), [freshId]);
      await expectValue(b, 'field-styleName', '');
      assert.equal(await b.locator(tid('po-select')).count(), 0);
      await expectTombstone(b, id);
      await expectAllProtected(b);
      await reloadReady(b);
      assert.equal(await b.isVisible(tid('notice')), false, 'the notice is shown again on the next load');
      await reloadReady(a);
      assert.equal(await a.isVisible(tid('notice')), false);
      assert.equal(await packId(a), freshId);
      await expectTombstone(a, id);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'H1 an order the pack marks as issued that has lost its record in the issued store gets it back, on the next save and on the next load; after that a direct edit of the "packs" record that flips its frozen quantity is reverted on reload', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await draftOrder(page);
      await issueOrder(page);
      const id = await packId(page);
      const before = await idbAll(page, 'issued');
      assert.equal(before.length, 1);
      // lost while the page is open: the next save gives the order its record again
      await idbDo(page, 'issued', 'clear');
      await page.fill(tid('field-designer'), 'After the loss');
      await page.waitForFunction(() => true);
      await waitText(page, 'save-status', 'Saving');
      await waitSaved(page);
      assert.deepEqual(await idbAll(page, 'issued'), before, 'the save did not restore the record');
      // lost while the page is closed: the next load does
      await idbDo(page, 'issued', 'clear');
      await reloadReady(page);
      assert.deepEqual(await idbAll(page, 'issued'), before, 'the load did not restore the record');
      await expectIssuedAsIssued(page, 'after the record was restored');
      // so the order is protected again: the pack record is edited by hand, the issued order is not moved
      const record = (await idbAll(page, 'packs')).find(([key]) => key === id)[1];
      const cw = Object.keys(record.pos[0].snapshot.qty)[0];
      record.pos[0].snapshot.qty[cw].M = 999;
      record.pos[0].snapshot.price[cw] = 1;
      await idbDo(page, 'packs', 'put', { value: record });
      assert.equal((await idbAll(page, 'packs')).find(([key]) => key === id)[1].pos[0].snapshot.qty[cw].M, 999);
      await reloadReady(page);
      await expectIssuedAsIssued(page, 'after the pack record was edited by hand');
      assert.deepEqual(await idbAll(page, 'issued'), before);
      await page.fill(tid('field-designer'), 'After the edit');
      await waitText(page, 'save-status', 'Saving');
      await waitSaved(page);
      assert.equal((await idbAll(page, 'packs')).find(([key]) => key === id)[1].pos[0].snapshot.qty[cw].M, 20, 'the next save puts the issued order back into the pack record');
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'H2 issuing an order another tab has already issued: this tab says so and shows the stored issued order (M 25), not its own version (M 20); the record is untouched', async fn(ctx) {
    const fresh = await freshContext(ctx);
    try {
      const a = await fresh.open();
      await draftOrder(a);
      const b = await fresh.open(deafHook);
      await expectValue(b, 'po-qty-0-M', '20');
      await b.evaluate(() => { window.__deaf = true; });
      await a.fill(tid('po-qty-0-M'), '25');
      await waitText(a, 'po-total-units', '35');
      await waitSaved(a);
      await issueOrder(a);
      const before = await idbAll(a, 'issued');
      assert.equal(before.length, 1);
      assert.equal(Object.values(before[0][1].po.snapshot.qty)[0].M, 25);
      // tab B never heard: it still shows the draft with 20 and issues it
      assert.match(await b.textContent(tid('po-status')), /^\s*Draft/);
      await expectValue(b, 'po-qty-0-M', '20');
      const asked = nextDialog(b, true);
      await b.click(tid('po-issue'));
      assert.match(await asked, /^Issue this purchase order\?/);
      await waitNotice(b, ALREADY_ISSUED);
      await waitText(b, 'po-status', 'Issued');
      await expectValue(b, 'po-qty-0-M', '25');
      assert.equal(await b.isEditable(tid('po-qty-0-M')), false);
      await waitPo(b, 'USD 437.50');
      assert.equal(await b.isVisible(tid('stale-notice')), false);
      await waitSaved(b);
      assert.deepEqual(await idbAll(b, 'issued'), before, 'the issued record was changed');
      const shown = JSON.parse((await downloadText(b, 'export-pack')).text).pack.pos[0];
      assert.deepEqual(shown, before[0][1].po, 'tab B shows the order exactly as tab A issued it');
      await reloadReady(b);
      await waitText(b, 'po-status', 'Issued');
      await expectValue(b, 'po-qty-0-M', '25');
      await a.reload();
      await ready(a);
      await expectValue(a, 'po-qty-0-M', '25');
      assert.deepEqual(await idbAll(a, 'issued'), before);
      assert.deepEqual(fresh.problems, []);
    } finally {
      await fresh.context.close();
    }
  } },
  { name: 'H3 issuing an order of a pack that was deleted in another tab is refused: the order stays a draft, the deleted-pack notice shows and no issued record is left; a record left behind for a deleted pack is removed at the next load', async fn(ctx) {
    const fresh = await freshContext(ctx);
    try {
      const a = await fresh.open();
      await draftOrder(a);
      const id = await packId(a);
      const b = await fresh.open(deafHook);
      await expectValue(b, 'po-qty-0-M', '20');
      await b.evaluate(() => { window.__deaf = true; });
      const gone = nextDialog(a, true);
      await a.click(tid('delete-pack'));
      assert.match(await gone, /^Delete "CZ-PO-1 · Order Jacket" from this browser\?/);
      await a.waitForFunction(([sel, v]) => document.querySelector(sel)?.value !== v, [tid('pack-select'), id]);
      await waitSaved(a);
      await expectTombstone(a, id);
      // tab B never heard of the delete and issues the order
      const asked = nextDialog(b, true);
      await b.click(tid('po-issue'));
      assert.match(await asked, /^Issue this purchase order\?/);
      await b.waitForSelector(tid('deleted-notice'));
      assert.match((await b.textContent(tid('deleted-notice'))).replace(/\s+/g, ' '), /"CZ-PO-1 · Order Jacket" was deleted in another tab\./);
      await waitText(b, 'save-status', 'Not saved: deleted in another tab.');
      await b.waitForTimeout(400);
      assert.match(await b.textContent(tid('po-status')), /^\s*Draft/, 'the order is shown as issued');
      assert.equal(await b.isEditable(tid('po-qty-0-M')), true);
      assert.equal(await b.isVisible(tid('notice')), false, `no other message: ${await noticeText(b)}`);
      assert.deepEqual(await idbAll(b, 'issued'), [], 'an issued record was left for the deleted pack');
      await expectTombstone(b, id);
      // a record that did get left behind for a deleted pack (by an earlier version) goes at the next load
      const orphan = { id: 'left-behind', status: 'issued', number: 'PO-X', snapshot: { sizes: [], colourways: [], qty: {}, price: {} } };
      await idbDo(b, 'issued', 'put', { value: { packId: id, poId: orphan.id, po: orphan }, key: `${id}:${orphan.id}` });
      assert.equal((await idbAll(b, 'issued')).length, 1);
      await b.click(tid('deleted-discard'));
      await b.waitForSelector(tid('deleted-notice'), { state: 'hidden' });
      await reloadReady(b);
      assert.deepEqual(await idbAll(b, 'issued'), [], 'the orphan record is still stored');
      await expectTombstone(b, id);
      assert.equal(await b.isVisible(tid('notice')), false, `nothing was written late, so nothing is reported: ${await noticeText(b)}`);
      assert.deepEqual(fresh.problems, []);
    } finally {
      await fresh.context.close();
    }
  } },
  { name: 'H5 step and tolerance inputs show the value as the sheet prints it: 0.125 in is "0.32" in cm (stored 0.3175 untouched) and "0.125" in inches; a step of 1 cm shows "1.0"', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      await importPack(page, packWith({ name: 'Step Jacket', sizes: ['S', 'M', 'L'], rows: 1 }));
      await waitSaved(page);
      await expectValue(page, 'step-A-M', '1.0');
      await expectValue(page, 'tol-A', '1.0');
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'step-A-L', '0.394');
      await expectValue(page, 'tol-A', '0.394');
      await page.fill(tid('step-A-M'), '0.125');
      await page.fill(tid('tol-A'), '0.125');
      await waitSaved(page);
      const stored = async () => {
        const row = JSON.parse((await downloadText(page, 'export-pack')).text).pack.rows[0];
        return [row.steps.M, row.steps.L, row.tol];
      };
      assert.deepEqual(await stored(), [0.3175, 1, '0.3175']);
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'step-A-M', '0.32');
      await expectValue(page, 'tol-A', '0.32');
      await expectValue(page, 'step-A-L', '1.0');
      await page.click(tid('unit-toggle'));
      await expectValue(page, 'step-A-M', '0.125');
      await expectValue(page, 'tol-A', '0.125');
      await page.click(tid('unit-toggle'));
      await waitSaved(page);
      // showing a value never changes it: only typing into the input does
      assert.deepEqual(await stored(), [0.3175, 1, '0.3175']);
      await reloadReady(page);
      await expectValue(page, 'step-A-M', '0.32');
      await page.fill(tid('step-A-M'), '0.32');
      await page.fill(tid('tol-A'), '0.5');
      await waitSaved(page);
      assert.deepEqual(await stored(), [0.32, 1, '0.5']);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
  { name: 'H6 an issued order whose colourway has no units and a frozen price of 0 that was never typed prints a dash for its unit price and amount; a 0 that was typed still prints "0.00"', async fn(ctx) {
    const { open, context, problems } = await freshContext(ctx);
    try {
      const page = await open();
      const pack = packWith({ name: 'Old Order Jacket', sizes: ['S', 'M', 'L'], rows: 1 });
      pack.colourways = [{ id: uid(), name: 'Black', colours: [] }, { id: uid(), name: 'Red', colours: [] }, { id: uid(), name: 'Blue', colours: [] }];
      const [black, red, blue] = pack.colourways.map((cw) => cw.id);
      const draft = newPO(pack, 'PO-OLD-01');
      draft.qty[black] = { M: '20' };
      draft.price[black] = '12.5';
      draft.price[blue] = '0'; // typed, with no quantities
      const issued = issuePO(draft, pack);
      issued.snapshot.price[red] = 0; // as the earlier version froze a price that was never typed
      assert.equal(issued.snapshot.price[blue], 0);
      pack.pos = [issued];
      await importPack(page, pack);
      await waitText(page, 'po-status', 'Issued');
      await waitPo(page, 'USD 250.00');
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['—', '—'], ['0.00', 'USD 0.00']]);
      await waitSaved(page);
      await reloadReady(page);
      await waitPo(page, 'USD 250.00');
      assert.deepEqual(await moneyCells(page), [['12.50', 'USD 250.00'], ['—', '—'], ['0.00', 'USD 0.00']]);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  } },
);

// ---- R1: the cover sheet keeps both photos inside the sheet, whatever their shape ----------

/** Where the cover's content box and its two photos sit in print media, in px, plus how each photo is fitted. */
async function coverBoxes(page) {
  await page.emulateMedia({ media: 'print' });
  try {
    return await page.$eval('[data-page="cover"]', (sheet) => {
      const cs = getComputedStyle(sheet);
      const r = sheet.getBoundingClientRect();
      const content = {
        left: r.left + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.paddingRight),
        top: r.top + parseFloat(cs.paddingTop), bottom: r.bottom - parseFloat(cs.paddingBottom),
      };
      const photos = [...sheet.querySelectorAll('[data-photo]')].map((img) => {
        const b = img.getBoundingClientRect();
        const ratio = img.naturalWidth / img.naturalHeight;
        // The picture as drawn inside its box under object-fit: contain.
        const drawnW = Math.min(b.width, b.height * ratio);
        return {
          side: img.dataset.photo, left: b.left, right: b.right, top: b.top, bottom: b.bottom, w: b.width, h: b.height,
          fit: getComputedStyle(img).objectFit, ratio, drawnW, drawnH: drawnW / ratio,
          sheetOverflow: getComputedStyle(sheet).overflow,
        };
      });
      return { content, photos, sheetWidth: r.width, pageWidth: document.documentElement.clientWidth };
    });
  } finally {
    await page.emulateMedia({ media: null });
  }
}

const COVER_SHAPES = [
  ['portrait 2:3 back beside a 4:5 front (the real run)', [1280, 1600], [1067, 1600]],
  ['two portrait 2:3 photos', [1067, 1600], [1067, 1600]],
  ['square beside landscape', [1200, 1200], [1600, 1000]],
  ['landscape beside portrait 2:3', [1600, 900], [1067, 1600]],
];

checks.push({ name: 'R1 on the printed cover both photos lie inside the sheet with equal margins, uncropped and undistorted, for portrait, square and landscape photos on A4 and Letter', async fn(ctx) {
  const { open, context, problems } = await freshContext(ctx);
  try {
    const page = await open();
    for (const paper of ['A4', 'Letter']) {
      for (const [what, front, back] of COVER_SHAPES) {
        const pack = packWith({ name: `Cover ${paper} ${front.join('x')} ${back.join('x')}`, sizes: ['S', 'M', 'L'], rows: 2, paper });
        pack.photos = { front: PNG_URL(front[0], front[1], [20, 20, 24]), back: PNG_URL(back[0], back[1], [60, 60, 70]) };
        await importPack(page, pack);
        await setPaper(page, paper);
        await page.waitForFunction(() => {
          const imgs = [...document.querySelectorAll('[data-page="cover"] [data-photo]')];
          return imgs.length === 2 && imgs.every((i) => i.complete && i.naturalWidth > 0);
        });
        const { content, photos } = await coverBoxes(page);
        const tag = `${paper}, ${what}`;
        assert.equal(photos.length, 2, `${tag}: two photos on the cover`);
        const [f, b] = photos;
        for (const ph of photos) {
          assert.ok(ph.left >= content.left - 0.6 && ph.right <= content.right + 0.6,
            `${tag}: the ${ph.side} photo spans ${Math.round(ph.left)}..${Math.round(ph.right)}px, the sheet's content box ${Math.round(content.left)}..${Math.round(content.right)}px`);
          assert.ok(ph.top >= content.top - 0.6 && ph.bottom <= content.bottom + 0.6,
            `${tag}: the ${ph.side} photo spans ${Math.round(ph.top)}..${Math.round(ph.bottom)}px top to bottom, the content box ${Math.round(content.top)}..${Math.round(content.bottom)}px`);
          assert.equal(ph.fit, 'contain', `${tag}: the ${ph.side} photo is fitted whole (object-fit)`);
          assert.ok(ph.drawnW > 40 && ph.drawnH > 40, `${tag}: the ${ph.side} photo is drawn at a readable size (${Math.round(ph.drawnW)}x${Math.round(ph.drawnH)}px)`);
          assert.ok(Math.abs(ph.drawnW / ph.drawnH - ph.ratio) < 0.01, `${tag}: the ${ph.side} photo keeps its proportions`);
        }
        assert.ok(near(f.w, b.w, 0.6) && near(f.h, b.h, 0.6), `${tag}: the two photo boxes are the same size (${Math.round(f.w)}x${Math.round(f.h)} and ${Math.round(b.w)}x${Math.round(b.h)}px)`);
        assert.ok(f.right <= b.left + 0.6, `${tag}: the photos do not overlap`);
        // The right-hand box ends where the sheet's content ends: the same margin right as left.
        assert.ok(near(b.right, content.right, 0.6), `${tag}: the back photo's box ends ${Math.round(content.right - b.right)}px short of the right margin`);
        await expectPaged(page, paper);
      }
    }
    await page.emulateMedia({ media: 'print' });
    await page.locator('[data-page="cover"]').screenshot({ path: path.join(ctx.outDir, 'r1-cover-print.png') });
    await page.emulateMedia({ media: null });
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
} });

// ---- R4: a thin band of a strong colour on a dark garment is found as the accent -----------

checks.push({ name: 'R4 auto-colours on a black garment with a thin royal-blue band above the hem adds the blue as "Accent"; a garment with no strong colour gets no accent row', async fn(ctx) {
  const { open, context, problems } = await freshContext(ctx);
  try {
    const page = await open();
    const serverCalls = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/') && !r.url().endsWith('/api/config')) serverCalls.push(r.url()); });
    // A black dress on white, a charcoal panel, and (when asked) a blue band about 1% of the garment.
    const photo = (band) => page.evaluate((withBand) => {
      const w = 1200; const h = 1500;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#0c0c0e'; g.fillRect(360, 150, 480, 1200);
      g.fillStyle = '#3a3c40'; g.fillRect(480, 300, 240, 120);
      if (withBand) { g.fillStyle = '#1030e0'; g.fillRect(360, 1260, 480, 15); }
      return { dataUrl: c.toDataURL('image/png'), w, h };
    }, band);
    const rows = async () => {
      const n = await page.locator('[data-testid^="colour-0-"][data-testid$="-code"]').count();
      const out = [];
      for (let j = 0; j < n; j++) out.push({ category: await page.inputValue(tid(`colour-0-${j}-category`)), code: await page.inputValue(tid(`colour-0-${j}-code`)), hex: await page.inputValue(tid(`colour-0-${j}-hex`)) });
      return out;
    };

    const banded = packWith({ name: 'Banded Dress', sizes: ['S', 'M', 'L'], rows: 1 });
    banded.photos.front = await photo(true);
    await importPack(page, banded);
    await page.click(tid('auto-colours'));
    await page.waitForSelector(tid('colour-0-0-code'));
    const found = await rows();
    assert.deepEqual(found.map((r) => r.category), ['Main body', 'Secondary', 'Accent'], JSON.stringify(found));
    assert.equal(found[0].hex, '#0c0c0e');
    assert.equal(found[1].hex, '#3a3c40');
    assert.equal(found[2].hex, '#1030e0', 'the accent is the blue band');
    assert.match(found[2].code, /^CZ-\S*(BLUE|ROYAL|COBALT)\S* approx\.$/i, `the accent's code is a blue: ${found[2].code}`);
    assert.match(await page.textContent(tid('colours-status')), /^Found 3 colours in the front photo\./);

    const plain = packWith({ name: 'Plain Dress', sizes: ['S', 'M', 'L'], rows: 1 });
    plain.photos.front = await photo(false);
    await importPack(page, plain);
    await page.click(tid('auto-colours'));
    await page.waitForSelector(tid('colour-0-0-code'));
    const none = await rows();
    assert.deepEqual(none.map((r) => [r.category, r.hex]), [['Main body', '#0c0c0e'], ['Secondary', '#3a3c40']], JSON.stringify(none));
    assert.deepEqual(serverCalls, [], 'colour detection made a server call');
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
} });

checks.push({ name: 'no console or page errors during the run', async fn({ errors }) {
  assert.deepEqual(errors, []);
} });

export async function run({ baseUrl, outDir }) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  // The web font is optional: answer its request locally so the run needs no network.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.setDefaultTimeout(8000);

  const ctx = { page, context, browser, baseUrl, outDir, errors, state: {} };
  let failed = 0;
  try {
    await page.goto(baseUrl, { waitUntil: 'load' }).catch((e) => errors.push(`goto: ${e.message}`));
    for (const check of checks) {
      try {
        let timer;
        await Promise.race([
          check.fn(ctx),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('check did not finish within 90 seconds')), 90000); }),
        ]).finally(() => clearTimeout(timer));
        console.log(`PASS  ${check.name}`);
      } catch (err) {
        failed++;
        console.log(`FAIL  ${check.name}\n      ${String(err?.message || err).split('\n').slice(0, 6).join('\n      ')}`);
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  return failed;
}
