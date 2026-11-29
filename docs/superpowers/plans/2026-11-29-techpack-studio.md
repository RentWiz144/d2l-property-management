# ChoZen Tech Pack Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ChoZen-branded web app in `techpack/` that builds a fixed-layout garment tech pack (with AI flats, garment analysis and measurement finder via kie.ai) and a purchase order, both printable to PDF.

**Architecture:** A static page (`techpack/public/`) of plain ES modules: one pack object in IndexedDB, a form that edits it, a preview that re-renders it and is what prints. Pure logic lives in `techpack/public/lib/` and is imported by both the browser and Node tests. Server functions in `techpack/api/` hold the kie.ai key and are mounted by a small local server and by Vercel unchanged.

**Tech Stack:** Node 22, no npm dependencies. `node:test`, `node:http`, global `fetch`. Browser: ES modules, IndexedDB, SVG, Canvas, print CSS. Playwright (already installed globally) for the smoke test only.

**Spec:** `docs/superpowers/specs/2026-11-29-techpack-studio-design.md` — read it first; it wins over this plan where they differ.

> **Amendments after independent review (2026-11-29) — these override the task text below.**
> - Upload API host is `https://kieai.redpandaai.co` (verified: `api.kie.ai/api/file-base64-upload` returns 404). Other kie.ai calls stay on `https://api.kie.ai`.
> - Flats are requested as `output_format: "jpg"` at 2K; `/api/task` caps the result at 3,000,000 bytes; request bodies cap at 4,000,000 bytes.
> - AI routes refuse when `TECHPACK_PASSCODE` is unset unless the local server is bound to loopback. `/api/config` also returns `aiBlockedReason`.
> - Grade steps: `steps[size]` is the difference between `size` and the size before it in the range, independent of the base size. A missing or unreadable step leaves the cell empty (no fallback); `gradeIssues()` reports why.
> - Purchase orders: `parseQty` / `parseMoney` read quantities and prices; `poTotals` returns an `invalid` list; an issued PO freezes quantities and prices too; `issuePO` throws plain-words errors when the PO is not ready.
> - Run unit tests with `node --test techpack/test/*.test.js` (the directory form fails on Node 22).

## Global Constraints

- Everything lives under `techpack/`. Do not touch any existing file outside it except adding scripts to the root `package.json` in Task 6.
- `techpack/package.json` is `{"name":"chozen-techpack","private":true,"type":"module"}`. No dependencies, no build step.
- The kie.ai key is read only in `techpack/api/_kie.js` from `process.env.KIE_API_KEY`. It never appears in `public/`, in logs, or in responses.
- No paid kie.ai call in any test. All API tests inject a fake `fetch`.
- Product name on screen and in print: "ChoZen Tech Pack Studio". Never use the words "Tech pack studio" alone, "K.AI", or any wording copied from kaiworkflows.com.
- Every AI-produced value is editable and carries the word "estimate" or "approx." next to it.
- Colour codes are labelled "approx." and the colours page prints: "Confirm every colour against a physical swatch before production."
- Design tokens (dark theme, exact): void `#05070B`, surface-raised `#0D121A`, gunmetal `#151C27`, line `#263142`, ink `#EEF2F7`, ink-muted `#9AA7B8`, silver `#C3CAD4`, navy `#0A1F44`, blue `#3D7BFF`, on-blue `#05070B`, glow `#5CC8FF`, success `#3DDC97`, danger `#FF6B7A`. Chrome gradient `#F5F8FB`→`#6B7685` is decorative only. Radii 2px inputs, 6px buttons/cards. Focus ring `0 0 0 1px #5CC8FF66, 0 0 24px #3D7BFF40`. Fonts: display `"Orbitron","Eurostile","Arial Black",sans-serif`; text `"Exo 2","Segoe UI",system-ui,sans-serif` (Google Fonts link, system fallback must look fine offline). No blue or glow text on gunmetal.
- Print pages are white with black text, landscape, header block top and bottom of every page. Paper: A4 default, US Letter switch.
- Garment types, exact: jacket, hoodie, t-shirt, shirt, sweater, dress, skirt, pants, shorts.
- Default size range: `XS, S, M, L, XL, 2XL, 3XL`. Default base size: `M`. Default description: `1st Sample`.
- Commit after every task with a message ending in the two attribution lines used by existing commits on this branch.

## Review Focus

1. A size range edited after measurements exist (sizes added, removed, reordered): values for surviving sizes must be kept, not shifted to the wrong column. → Task 1 test `resizeRows keeps values by size name`.
2. A photo too large for the server or for kie.ai (20 MB phone photo): must be downscaled in the browser to ≤ 1600 px long edge before upload and never crash the page. → Task 4 test in smoke: upload of a 4000×3000 image yields a stored image ≤ 1600 px.
3. kie.ai failing or out of credits (HTTP 402, state `fail`, timeout): the page shows the reason in words and leaves the pack unchanged. → Task 2 tests `maps 402 to out-of-credits` and `fail state returns failMsg`.
4. An issued PO after the pack changes (colourway renamed, size removed): the issued PO prints exactly as issued. → Task 1 test `issuePO freezes a snapshot`.
5. Non-numeric or empty measurement cells ("", "n/a", "12,5"): grading, CSV and unit toggle must not produce `NaN`. → Task 1 test `parseNum handles comma, blank and text`.

---

### Task 1: Pure logic library

**Files:**
- Create: `techpack/package.json`, `techpack/public/lib/pack.js`, `grading.js`, `units.js`, `csv.js`, `po.js`, `colour.js`, `colour-ref.js`
- Test: `techpack/test/lib.test.js`

**Interfaces (Produces):**

```js
// pack.js
export const GARMENT_TYPES; export const DEFAULT_SIZES; // arrays of strings
export function parseSizes(text)            // "XS, S,M" -> ["XS","S","M"]; trims, drops blanks and duplicates
export function newPack()                   // -> Pack (shape below), with starter rows for "not set"
export function starterRows(garmentType, sizes) // -> PomRow[]; first five always SHOULDER, SLEEVE, BODY LENGTH, CHEST WIDTH, HEM WIDTH
export function resizeRows(rows, oldSizes, newSizes) // -> rows; values/manual/steps keyed by size name survive
export function bumpRevision(pack)          // -> pack with revision+1 and revisionDate = today (YYYY-MM-DD)
export function serializePack(pack)         // -> JSON string {format:"chozen-techpack", version:1, pack}
export function parsePack(text)             // -> Pack; throws Error("Not a ChoZen tech pack file") on anything else
// grading.js
export function parseNum(v)                 // "12,5" -> 12.5; "" / "n/a" / null -> null
export function gradeRow(row, sizes, baseSize) // -> row; fills non-manual cells from base value and row.steps; row.noGrade copies base to all
// units.js
export function toInches(cm)  export function toCm(inches)  export function fmt(n, unit) // 1 decimal cm, 2 decimal in, "" for null
// csv.js
export function measurementsCsv(pack)       // header: POM,Measurement (cm),Tol +/-,<sizes...>; RFC 4180 quoting; CRLF
// po.js
export function newPO(pack, number)         // -> PO draft
export function poTotals(po, pack)          // -> {byColourway:{[id]:{units,amount}}, bySize:{[size]:units}, units, amount}
export function issuePO(po, pack)           // -> PO with status "issued", issuedAt, packRevision, snapshot {styleNumber,styleName,sizes,colourways}
export function poView(po, pack)            // -> {styleNumber,styleName,sizes,colourways} from snapshot if issued, else live from pack
// colour.js
export function hexToLab(hex)  export function deltaE(lab1, lab2)       // CIE76
export function dominantColours(rgbaBytes, width, height, k = 4)        // -> [{hex, share}] sorted by share; ignores near-white background and alpha < 128
export function nearestRef(hex, ref)        // -> {code, name, hex, distance}
// colour-ref.js
export const COLOUR_REF                     // [{code, name, hex}] ~60 entries, approximate, spread across hue/lightness
```

Pack shape (the one object everything shares):

```js
{ id, revision: 1, revisionDate, unit: "cm", paper: "A4", baseSize: "M",
  header: { logo, company, designer, styleNumber, styleName, mainFabric, description, sizeRange, date },
  garmentType: "not set",
  photos: { front, back },        // each null or {dataUrl, w, h}
  flats:  { front, back },        // same
  lines:  { front: [], back: [] },// {letter, x1,y1,x2,y2} as 0..1 fractions
  rows:   [],                     // PomRow {id, letter, name, tol, noGrade, steps:{[sizeAfterBase or before]: number}, values:{[size]: string}, manual:{[size]: true}}
  materialsText, details: [],     // {id, label, image:{dataUrl,w,h}}
  constructionText, markers: { front: [], back: [] }, // {n, x, y}
  colourways: [],                 // {id, name, colours:[{category, code, hex}]}
  labelsText, labelImages: [], artworks: [], // artwork {id, image, name, placement, width, height, technique, colours, note}
  pos: [] }                       // PO {id, number, status:"draft"|"issued", date, buyer, shipTo, manufacturer, currency, deliveryDate, shipMethod, incoterm, paymentTerms, notes, qty:{[colourwayId]:{[size]: number}}, price:{[colourwayId]: number}, issuedAt, packRevision, snapshot}
```

`steps` semantics: `steps[size]` is the change from the neighbouring size nearer the base to `size`; default step applies where a size has none.

- [ ] **Step 1: Write the failing tests** in `techpack/test/lib.test.js` (`node:test`, `node:assert/strict`):

```js
test('parseSizes trims, drops blanks and duplicates', () => assert.deepEqual(parseSizes(' XS, S,,M ,S'), ['XS','S','M']));
test('newPack defaults', () => { const p = newPack(); assert.equal(p.baseSize,'M'); assert.equal(p.header.description,'1st Sample');
  assert.deepEqual(p.rows.slice(0,5).map(r=>r.name), ['SHOULDER','SLEEVE','BODY LENGTH','CHEST WIDTH','HEM WIDTH']); assert.deepEqual(p.rows.map(r=>r.letter).slice(0,3), ['A','B','C']); });
test('resizeRows keeps values by size name', () => { const r=[{values:{S:'50',M:'52',L:'54'},manual:{M:true},steps:{}}];
  const out=resizeRows(r,['S','M','L'],['M','L','XL']); assert.deepEqual(out[0].values,{M:'52',L:'54'}); assert.equal(out[0].manual.M,true); });
test('parseNum handles comma, blank and text', () => { assert.equal(parseNum('12,5'),12.5); assert.equal(parseNum(''),null); assert.equal(parseNum('n/a'),null); assert.equal(parseNum(7),7); });
test('gradeRow steps per interval, keeps manual', () => { const sizes=['S','M','L','XL','2XL'];
  const row={values:{M:'54',XL:'61'},manual:{M:true,XL:true},steps:{S:2,L:2,XL:3,'2XL':3}};
  const g=gradeRow(row,sizes,'M'); assert.deepEqual(g.values,{S:'52',M:'54',L:'56',XL:'61','2XL':'64'}); });
test('gradeRow noGrade copies base', () => { const g=gradeRow({values:{M:'15'},manual:{M:true},steps:{},noGrade:true},['S','M','L'],'M'); assert.deepEqual(g.values,{S:'15',M:'15',L:'15'}); });
test('gradeRow with empty base leaves cells empty, never NaN', () => { const g=gradeRow({values:{},manual:{},steps:{L:2}},['M','L'],'M'); assert.ok(!JSON.stringify(g).includes('NaN')); });
test('units round trip', () => { assert.equal(fmt(toInches(2.54),'in'),'1.00'); assert.equal(fmt(null,'cm'),''); });
test('csv quotes and has one column per size', () => { const p=newPack(); p.rows[0].name='CHEST, WIDTH'; p.rows[0].values.M='54';
  const lines=measurementsCsv(p).split('\r\n'); assert.equal(lines[0],'POM,Measurement (cm),Tol +/-,XS,S,M,L,XL,2XL,3XL'); assert.ok(lines[1].startsWith('A,"CHEST, WIDTH",')); });
test('pack round trip and rejection', () => { const p=newPack(); assert.deepEqual(parsePack(serializePack(p)),p); assert.throws(()=>parsePack('{"a":1}'),/Not a ChoZen tech pack file/); assert.throws(()=>parsePack('nope'),/Not a ChoZen tech pack file/); });
test('poTotals', () => { const p=newPack(); p.colourways=[{id:'c1',name:'Black',colours:[]},{id:'c2',name:'Silver',colours:[]}];
  const po=newPO(p,'PO-001'); po.qty={c1:{S:10,M:20},c2:{M:5}}; po.price={c1:12.5,c2:14};
  const t=poTotals(po,p); assert.equal(t.units,35); assert.equal(t.amount,445); assert.equal(t.bySize.M,25); assert.equal(t.byColourway.c1.amount,375); });
test('issuePO freezes a snapshot', () => { const p=newPack(); p.header.styleNumber='CZ-1'; p.colourways=[{id:'c1',name:'Black',colours:[]}];
  const po=issuePO(newPO(p,'PO-001'),p); p.colourways[0].name='Renamed'; p.header.sizeRange='S, M';
  const v=poView(po,p); assert.equal(v.colourways[0].name,'Black'); assert.equal(v.sizes.length,7); assert.equal(po.packRevision,1); assert.equal(po.status,'issued'); });
test('nearestRef picks the closest', () => { const ref=[{code:'A',name:'black',hex:'#000000'},{code:'B',name:'white',hex:'#ffffff'}]; assert.equal(nearestRef('#111111',ref).code,'A'); });
test('dominantColours ignores white background', () => { const px=new Uint8ClampedArray(4*100); for(let i=0;i<100;i++){const c=i<70?[255,255,255]:[200,0,0]; px.set([...c,255],i*4);} const d=dominantColours(px,10,10,2); assert.equal(d[0].hex.toLowerCase(),'#c80000'); });
test('COLOUR_REF is well formed', () => { assert.ok(COLOUR_REF.length>=50); for(const c of COLOUR_REF) assert.match(c.hex,/^#[0-9a-f]{6}$/i); });
```

- [ ] **Step 2: Run** `cd techpack && node --test test/lib.test.js` — expected: fails, modules missing.
- [ ] **Step 3: Implement** the modules to the signatures above. `dominantColours`: bucket to 4 bits per channel, skip pixels with alpha < 128 or all channels > 240, return the average colour of the top-k buckets. `COLOUR_REF` codes are generic textile-style names with an "approx." intent (e.g. `{code:"19-4010 approx.", ...}` is NOT allowed — use plain descriptive codes like `"CZ-NAVY-01"` plus a `name`; the user types real Pantone codes over them).
- [ ] **Step 4: Run** the tests — expected: all pass.
- [ ] **Step 5: Commit** `feat(techpack): pure logic library`.

### Task 2: Server functions and local server

**Files:**
- Create: `techpack/api/_kie.js`, `_http.js`, `config.js`, `flat.js`, `task.js`, `analyze.js`, `measure.js`, `points.js`, `techpack/server.js`, `techpack/vercel.json`
- Test: `techpack/test/api.test.js`

**Interfaces (Produces):** each `api/<name>.js` default-exports `async function handler(req, res)` (Node `IncomingMessage`/`ServerResponse`; body may be pre-parsed on `req.body` (Vercel) or a stream (local) — `_http.js` `readJson(req, limitBytes = 8e6)` handles both and `send(res, status, obj)` writes JSON). Every handler also exports `handle(body, deps)` returning `{status, json}` for tests, with `deps = {fetch, env}`.

| Route | Request JSON | Response JSON |
|---|---|---|
| `GET /api/config` | – | `{ai: boolean, passcodeRequired: boolean, flatCostNote: string}` |
| `POST /api/flat` | `{image: dataUrl, view: "front"\|"back", garmentType}` | `{taskId}` |
| `GET /api/task?id=` | – | `{state: "waiting"\|"success"\|"fail", imageDataUrl?, error?}` (on success the result image is fetched server-side and returned as a data URL) |
| `POST /api/analyze` | `{image, garmentType?}` | `{garmentType, materials: string[], construction: string[], details: [{label, box:{x,y,w,h}}], colours:[{category, description}]}` (box as 0..1 fractions) |
| `POST /api/measure` | `{image, itemName, modelHeight, garmentType}` | `{measurements: [{name, cm, how}], notes}` |
| `POST /api/points` | `{image, view, garmentType}` | `{points: [{n, x, y, text}]}` |

`_kie.js`:
```js
export function kieEnabled(env)                         // !!env.KIE_API_KEY
export function checkPasscode(req, env)                 // true if env.TECHPACK_PASSCODE unset, else header x-techpack-passcode must equal it
export async function uploadImage(dataUrl, deps)        // POST https://api.kie.ai/api/file-base64-upload {base64Data, uploadPath:"techpack", fileName} -> url (data.downloadUrl)
export async function createImageTask(prompt, imageUrl, deps) // POST /api/v1/jobs/createTask {model:"nano-banana-2", input:{prompt, image_input:[url], aspect_ratio:"auto", resolution:"2K", output_format:"png"}} -> taskId
export async function taskInfo(taskId, deps)            // GET /api/v1/jobs/recordInfo?taskId= -> {state, resultUrls, failMsg}
export async function visionJson(system, userText, dataUrl, deps) // POST /claude/v1/messages {model:"claude-sonnet-5-5", max_tokens:2000, system, messages:[{role:"user",content:[{type:"image",source:{type:"base64",media_type,data}},{type:"text",text}]}]} -> parsed JSON object from the first text block (strip code fences)
export class KieError extends Error { status; userMessage }
```
Error mapping (`userMessage`): HTTP 401/403 → "The AI key was rejected."; 402 → "The AI account is out of credits."; 429 → "The AI service is busy. Try again in a minute."; other → "The AI service returned an error (<status>)." Handlers answer: 503 `{error:"AI is not set up on this server."}` when no key; 401 `{error:"Passcode required."}`; 400 for missing/invalid fields; 413 when body exceeds limit; otherwise the mapped message with status 502.

Vision output is validated before it is returned: unknown `garmentType` → `"not set"`; boxes and points clamped to 0..1; non-numeric `cm` dropped; arrays capped at 12 items; strings capped at 200 chars.

`server.js`: `node techpack/server.js [--port 4173]`; serves `public/` (correct MIME for `.html .js .css .json .svg .png .jpg`), mounts `/api/<name>` → `api/<name>.js`, refuses paths escaping `public/`, prints the URL. Exports `createServer()` for tests. `vercel.json`: `{"outputDirectory":"public","functions":{"api/*.js":{"maxDuration":60}}}`.

- [ ] **Step 1: Write failing tests** (`techpack/test/api.test.js`) using a fake `fetch` that records calls and returns scripted responses:
  - `config reports ai false without key`
  - `flat without key returns 503`
  - `flat rejects missing image with 400`
  - `flat uploads then creates task` — asserts call order, model `nano-banana-2`, `image_input` equals the uploaded URL, `Authorization: Bearer k`, response `{taskId:"t1"}`
  - `passcode enforced when set` — 401 without header, 200 with it
  - `maps 402 to out-of-credits` — status 502, error "The AI account is out of credits."
  - `task success returns data url` — fake recordInfo `state:"success"`, `resultJson:'{"resultUrls":["https://x/y.png"]}'`, fake image bytes → `imageDataUrl` starts `data:image/png;base64,`
  - `fail state returns failMsg`
  - `analyze clamps boxes and normalises garment type` — model returns box x 1.4 and type "Parka" → x ≤ 1, type "not set"
  - `analyze tolerates fenced JSON` and `analyze returns 502 on non-JSON text`
  - `measure drops non-numeric cm`
  - `server serves index and blocks traversal` — `GET /` 200 html; `GET /../package.json` 403 or 404; `GET /api/config` 200
  - `key never appears in any response body`
- [ ] **Step 2: Run** `cd techpack && node --test test/api.test.js` — expected: fail.
- [ ] **Step 3: Implement.** Prompts (builder's wording) must ask: flat → "clean black line technical flat drawing on pure white, front/back view, no shading, no colour, no text, no model, same proportions and every seam, pocket, zip and panel of the photographed garment"; analyze/measure/points → "Return only JSON matching this schema …", estimates only, measure uses model height as the scale reference and gives flat garment measurements in cm with how each is measured.
- [ ] **Step 4: Run** tests — expected: pass. Also `node techpack/server.js --port 4173 &` then `curl -s localhost:4173/api/config` → JSON; stop the server.
- [ ] **Step 5: Commit** `feat(techpack): AI server functions and local server`.

### Task 3: Page shell, storage, form and print preview

**Files:**
- Create: `techpack/public/index.html`, `styles/app.css`, `styles/print.css`, `js/main.js`, `js/store.js`, `js/form.js`, `js/preview.js`, `js/images.js`, `js/dom.js`
- Test: `techpack/test/smoke.spec.mjs` (created here, extended in Tasks 4–5), `techpack/test/run-smoke.mjs`

**Interfaces:**
- Consumes: everything from Task 1.
- Produces:
```js
// store.js
export async function loadState()            // -> {packs: Pack[], currentId}; creates one pack if empty
export async function savePack(pack)         // debounced by caller; IndexedDB db "chozen-techpack", store "packs", key id
export async function deletePack(id)  export async function setCurrent(id)
// main.js
export const app = { pack, update(mutatorFn, {bump = true} = {}), subscribe(fn) } // update mutates a clone, bumps nothing by itself except via bump flag at print/issue time, saves, notifies
// images.js
export async function fileToImage(file, maxEdge = 1600) // -> {dataUrl, w, h}; JPEG 0.9 for photos, PNG kept for images with alpha; rejects non-images with Error("That file is not an image.")
export function cropImage(image, box)        // -> {dataUrl,w,h}
// preview.js
export function renderPreview(pack, root)    // builds all print pages; each page is <section class="sheet" data-page="cover|flats|pom|materials|construction|colours|labels|artworks|po">
// dom.js
export function h(tag, attrs, ...children)   // tiny element helper; text is always set via textContent (no innerHTML with user data)
```
- `data-testid` hooks the smoke test relies on: `field-company`, `field-designer`, `field-styleNumber`, `field-styleName`, `field-mainFabric`, `field-description`, `field-sizeRange`, `field-date`, `garment-type`, `photo-front`, `photo-back` (file inputs), `base-size`, `unit-toggle`, `paper-toggle`, `add-row`, `row-<letter>-name`, `cell-<letter>-<size>`, `step-<letter>-<size>`, `tol-<letter>`, `nograde-<letter>`, `grade-<letter>`, `materials`, `construction`, `labels`, `add-colourway`, `add-artwork`, `export-csv`, `export-pack`, `import-pack`, `print`, `reset`, `pack-select`, `new-pack`, `preview`.

Layout: header bar (product name in display font, pack selector, New, Import, Export pack, Export measurements CSV, Print / Save as PDF, Reset); below it two columns — form (max 520px, scrolls) and preview (scaled sheets). Under 900px wide the columns stack, form first. Form sections in spec order: Header, Garment photos, Technical flats (upload slots only in this task), Measurements, Materials & details, Construction points (text only here), Colours (colourways, each with rows of category + code + swatch), Labels/tags/packaging (text + images), Artworks. Print: `@page { size: A4 landscape; margin: 10mm }`, `body[data-paper="Letter"]` switches to `size: letter landscape`; only `.sheet` elements print, one per page, form hidden. Header block (company, designer, date, main fabric, style number, size range, description, style name, "Rev N · date") top and bottom of every sheet except the cover, which shows logo, style name, "styleNumber · description", front and back photos, "TECH PACK · date".

- [ ] **Step 1: Write the smoke test** `techpack/test/smoke.spec.mjs` as a plain Node script using `playwright` (`chromium.launch()`), started by `run-smoke.mjs` which boots `createServer()` on a free port, runs the checks, saves screenshots to `techpack/test/out/` (git-ignored), exits non-zero on any failed assertion. Checks for this task:
  - page title contains "ChoZen Tech Pack Studio"; no console errors
  - typing into `field-styleName` shows that text in `[data-page="cover"]`
  - setting `cell-A-M` to `46`, `step-A-L` to `2`, clicking `grade-A` gives `cell-A-L` = `48`
  - changing `field-sizeRange` to `S, M, L` keeps `cell-A-M` = `46` and removes the XS cell
  - uploading a generated 4000×3000 PNG to `photo-front` yields an `<img>` in the cover whose natural long edge ≤ 1600
  - `export-csv` triggers a download whose first line starts `POM,Measurement (cm)`
  - reload: `field-styleName` still holds the text
  - `page.emulateMedia({media:'print'})`: form not visible, 8 sheets present in order cover, flats, pom, materials, construction, colours, labels, artworks
  - `reset` asks for confirmation; accepting clears `field-styleName`
- [ ] **Step 2: Run** `node techpack/test/run-smoke.mjs` — expected: fail (no page).
- [ ] **Step 3: Implement** the page to the interfaces and tokens in Global Constraints.
- [ ] **Step 4: Run** the smoke test — expected: pass. Open `test/out/*.png` and check the form is readable and the sheets look like a document.
- [ ] **Step 5: Commit** `feat(techpack): page shell, storage, form and print preview`.

### Task 4: Overlays, flats, AI wiring and colour detection

**Files:**
- Create: `techpack/public/js/overlay.js`, `js/ai.js`, `js/finder.js`, `js/colours.js`
- Modify: `js/form.js`, `js/preview.js`, `styles/app.css`, `test/smoke.spec.mjs`

**Interfaces:**
- Consumes: Task 1 lib; Task 2 routes; Task 3 `app`, `fileToImage`, `cropImage`, `h`.
- Produces:
```js
// overlay.js
export function lineEditor(container, image, lines, onChange)     // SVG over image; each line: red stroke, letter label, two round handles; pointer events (mouse + touch); coords stored 0..1
export function markerEditor(container, image, markers, onChange) // click empty area adds next number; drag moves; double-click/long-press removes and renumbers
export function renderLines(image, lines) / renderMarkers(image, markers) // static SVG for the preview
// ai.js
export async function getConfig()
export async function requestFlat(image, view, garmentType, onState) // POST /api/flat then poll /api/task every 3s up to 3 min -> {dataUrl,w,h}; throws Error(userMessage)
export async function analyze(image, garmentType)  export async function measure(args)  export async function autoPoints(image, view, garmentType)
// finder.js
export function matchMeasurements(found, rows) // -> {matches:[{rowId, name, old, new}], unmatched:[{name, cm, how}]}; name match is case-insensitive on normalised words ("Chest Width" = "CHEST WIDTH" = "chest")
```
- New `data-testid`s: `flat-front-upload`, `flat-back-upload`, `flat-front-generate`, `flat-back-generate`, `lines-tab-front`, `lines-tab-back`, `lines-hide`, `lines-reset`, `line-<letter>-a`, `line-<letter>-b` (handles), `markers-tab-front`, `markers-tab-back`, `auto-points`, `auto-details`, `auto-colours`, `finder-open`, `finder-photo`, `finder-name`, `finder-height`, `finder-run`, `finder-import`, `finder-size`, `ai-status`, `passcode`.

Behaviour the tests pin:
- Lines: when a flat is first set, one line per POM row is created at default positions for the garment type (stacked horizontal lines are acceptable defaults); adding a row adds a line; deleting a row removes its line. "Reset" restores defaults; "Hide lines" hides them in the editor and the print.
- AI buttons are disabled with the text "AI is not set up on this server." when `/api/config` says `ai:false`; when `passcodeRequired`, a passcode field is shown and sent as `x-techpack-passcode` (kept in `sessionStorage` only).
- Before the first upload in a session a confirm reads: "This sends the photo to the AI service (kie.ai) to be processed. Continue?" Before each flat: "Generating a flat uses paid AI credits (<flatCostNote>). Continue?"
- `auto-details`: calls analyze; sets garment type if "not set"; appends suggested material and construction lines below existing text under a line "— AI estimate, check before sending —"; adds detail tiles cropped from the real front photo with `cropImage`.
- `auto-colours`: runs `dominantColours` on the front photo in the browser (no server call), and fills the first colourway (creating "Colourway 1" if none) with up to 4 rows: category from a fixed list (Main body, Secondary, Trim, Accent), code = nearest reference code + " approx.", hex swatch.
- Finder dialog: photo, item name, model height → results table with "how measured" → `finder-import` shows old → new per matched cell for the chosen size, a checkbox per unmatched measurement to add as a new row, then applies: sets that size's cell as manual and re-grades non-manual cells.
- Any AI failure shows the server's message in `ai-status` and changes nothing in the pack.

- [ ] **Step 1: Extend the smoke test** (Playwright `page.route` fakes for `/api/*`, no real AI): upload a flat via `flat-front-upload` → 5 lines appear; drag `line-A-a` by 40px → after reload the handle is at the moved position; print media shows the lines on `[data-page="flats"]`; click on the marker editor → marker "1" appears in `[data-page="construction"]`; with config `ai:false` the generate buttons are disabled; with faked routes, `flat-back-generate` (dialogs accepted) puts an image in the back flat slot; `auto-details` adds 2 detail tiles and sets `garment-type` to `jacket`; `auto-colours` creates a colourway with ≥ 1 row whose code ends "approx."; finder flow with faked `/api/measure` (`Chest Width` 54) and size M sets `cell-D-M` to `54`; a faked 502 `{error:"The AI account is out of credits."}` shows that sentence in `ai-status`.
  Add `techpack/test/finder.test.js`: `matchMeasurements matches case-insensitively and reports unmatched`.
- [ ] **Step 2: Run** both — expected: new checks fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test techpack/test/` and `node techpack/test/run-smoke.mjs` — expected: pass.
- [ ] **Step 5: Commit** `feat(techpack): dimension lines, markers, flats, AI and colour detection`.

### Task 5: Purchase orders

**Files:**
- Create: `techpack/public/js/po.js`
- Modify: `js/form.js`, `js/preview.js`, `styles/app.css`, `styles/print.css`, `test/smoke.spec.mjs`

**Interfaces:** Consumes Task 1 `newPO`, `poTotals`, `issuePO`, `poView`, `bumpRevision`. `data-testid`s: `po-new`, `po-select`, `po-number`, `po-manufacturer`, `po-shipto`, `po-currency`, `po-delivery`, `po-shipmethod`, `po-incoterm`, `po-terms`, `po-notes`, `po-qty-<colourwayIndex>-<size>`, `po-price-<colourwayIndex>`, `po-total-units`, `po-total-amount`, `po-issue`, `po-status`, `print-scope` (select: "Tech pack + purchase order", "Tech pack only", "Purchase order only").

Behaviour: a "Purchase orders" form section after Artworks. With no colourways it says "Add a colourway in Colours first." Buyer defaults to the header company. PO number defaults `PO-<styleNumber or "STYLE">-<nn>`. Grid rows = colourways, columns = sizes, plus row totals, a totals row, unit price and line amount per colourway. Style number, style name, sizes and colourway names appear read-only. `po-issue` confirms ("Issue this purchase order? It will be frozen against Rev N."), then the PO's inputs become read-only and `po-status` reads "Issued <date> · Rev N". The pack's revision is bumped the first time the pack is edited after any PO was issued against the current revision. Printed PO sheet (`data-page="po"`, one per selected PO): title "PURCHASE ORDER", number, date, buyer, ship-to, manufacturer, style, pack revision, grid with totals, currency amounts to 2 decimals, delivery date, ship method, incoterm, payment terms, notes, two signature lines (Buyer, Manufacturer) with date lines. `print-scope` controls which sheets print via a body attribute.

- [ ] **Step 1: Extend the smoke test:** add a colourway "Black"; `po-new`; qty Black/M = 20, Black/L = 10, price 12.5 → `po-total-units` "30", `po-total-amount` contains "375.00"; `[data-page="po"]` shows "PURCHASE ORDER" and the style number; `po-issue` (accept) → `po-status` starts "Issued"; rename the colourway to "Jet" → PO sheet still says "Black" and the header block shows "Rev 2"; `print-scope` = "Purchase order only" in print media hides the cover sheet.
- [ ] **Step 2: Run** — expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** all tests — expected: pass.
- [ ] **Step 5: Commit** `feat(techpack): purchase orders`.

### Task 6: Docs, scripts and full verification

**Files:**
- Create: `techpack/README.md`, `techpack/.gitignore` (`test/out/`)
- Modify: root `package.json` (add scripts `"techpack": "node techpack/server.js"`, `"techpack:test": "node --test techpack/test/*.test.js && node techpack/test/run-smoke.mjs"`)

- [ ] **Step 1:** Write `techpack/README.md`: what it is; run (`npm run techpack`, open the printed URL); AI setup (`KIE_API_KEY`, optional `TECHPACK_PASSCODE`; what works without a key); how to print (browser print dialog, landscape, background graphics off); saving/moving packs (Export pack / Import); deploying to Vercel (root directory `techpack`, the two environment variables, passcode strongly recommended) marked as an owner decision; limits (AI output is an estimate; colour codes approximate; no licensed colour library).
- [ ] **Step 2:** Run `npm run techpack:test` from the repo root — expected: all unit tests and the smoke test pass. Run `node index.js --list` — expected: the existing scene generator still lists its four presets.
- [ ] **Step 3:** Commit `docs(techpack): README and scripts`.
