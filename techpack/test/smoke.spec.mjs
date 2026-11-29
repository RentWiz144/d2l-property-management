// Browser smoke test for ChoZen Tech Pack Studio. Started by run-smoke.mjs.
// `checks` is an ordered list sharing one page; later tasks append their own checks to it.
import assert from 'node:assert/strict';
import path from 'node:path';
import zlib from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Playwright is installed globally, where `require` finds it and a bare ESM import does not.
const { chromium } = createRequire(import.meta.url)('playwright');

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
  return new Promise((resolve) => page.once('dialog', async (d) => {
    const message = d.message();
    if (accept) await d.accept(); else await d.dismiss();
    resolve(message);
  }));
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
    await expectValue(page, 'cell-A-L', '48');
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
    await expectValue(page, 'cell-A-M', '46');
  } },
  { name: 'size range S, M, L keeps the M value and removes XS', async fn({ page }) {
    assert.equal(await page.locator(tid('cell-A-XS')).count(), 1);
    await page.fill(tid('field-sizeRange'), 'S, M, L');
    await page.press(tid('field-sizeRange'), 'Tab');
    await expectValue(page, 'cell-A-M', '46');
    await expectValue(page, 'cell-A-L', '48');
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
    await expectValue(page, 'cell-A-M', '46');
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
    await expectValue(page, 'cell-A-M', '46');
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
    await page.press(tid('field-sizeRange'), 'Tab');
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
    assert.equal(await page.locator('[data-page="cover"] img').count(), 0);
  } },
  { name: 'no console or page errors during the run', async fn({ errors }) {
    assert.deepEqual(errors, []);
  } },
];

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
        await check.fn(ctx);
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
