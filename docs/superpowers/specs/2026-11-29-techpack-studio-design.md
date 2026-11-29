# ChoZen Tech Pack Studio — design

Date: 2026-11-29. Status: approved by owner 2026-11-29, with the additions from the live page below.

## Intent

The ChoZen Collection needs to hand a manufacturer a consistent, complete tech pack and a
purchase order for each garment, without paying for a third-party tool. The model is the app
shown in an Instagram reel (instagram.com/reel/DgSGb6bPrIF, @kaicamaro, 59s, 2026-11-28):
upload a garment photo, get technical drawings, a graded measurement table, materials, and
Pantone colours in a fixed print layout. We rebuild that workflow under ChoZen's own name and
look, and add an order sheet the reel's app does not have.

## Source: what the reel shows

Read from frames at one per second. V = seen on screen. C = only claimed in the caption.

- V Two-pane page: dark form on the left, live white print preview on the right. Tagline: the
  layout is fixed so every pack looks the same. A Reset button and an export button.
- V Header: logo upload, company, designer, style number, style name, main fabric,
  description, size range ("XS, S, M, L, XL, 2XL, 3XL"), date.
- V Garment photos: front and back slots. Garment type dropdown, auto-detected ("jacket").
  Front photo prints on the cover with logo, style name, "style number · description".
- V Technical flats: front and back line drawings generated from the photos, each costing
  credits; a flat can also be uploaded.
- V Calibrate dimension lines: red lines lettered A–K over the flat, each end draggable,
  front/back tabs, Hide lines, Reset; positions saved with the pack.
- V Measurements (cm): one row per lettered point of measure (shoulder, sleeve, body length,
  chest width, hem width, sleeve width, hood length, hood width, ...), one cell per size,
  add row, delete row.
- V Measurement Finder: upload a photo of a model wearing the garment, enter item name and
  model height, get estimated measurements with how each is measured and a warning to confirm
  with a pattern maker; "Import into tech pack" fills the chosen size and the other sizes
  fill in around it.
- V Materials & details: free text, one line per material, lines starting with ">" are notes.
  Auto-detect details produces close-up images labelled front closure, pocket, hood, lining,
  with a warning that the close-ups are AI illustrations and can invent features.
- V Construction points: numbered free text.
- V Colours: numbered Pantone codes; auto-detect, with a note that codes come from a small
  reference set matched on screen colour and need a physical swatch check.
- V Labels, tags & packaging: free text. Artworks: a section exists; contents not shown.
- V Print: landscape pages, each with the header block top and bottom: cover; measurements
  page with lettered flats and POM table; materials & details page; colours page.
- C "All in under 2 minutes."

Not shown, so not known: grading rules used, how artworks are laid out, any saving/accounts.

## Goals

1. One page where a pack is filled in on the left and previewed on the right, matching the
   sections above, in ChoZen's design system (black, silver, chrome, blues).
2. AI in version one: flats from photos, garment type and detail detection, measurement finder.
3. Colour codes suggested from the garment photo.
4. A purchase order built from the pack, printed with it or alone.
5. Tech pack and purchase order export to PDF.
6. Work is not lost on refresh, and a pack can be saved to a file and reopened.

## Non-goals

- Accounts, sharing, multi-user editing, a database.
- Emailing or otherwise sending anything to a manufacturer from the app.
- Pattern making, marker making, or costing beyond the PO's unit price × quantity.
- A credit or billing system.

## Anti-goals

- Using the reel app's name, logo, wording or exact look. Same workflow, ChoZen identity.
- AI output presented as fact. Every AI value is editable and labelled as an estimate.
- The AI key reaching the browser.
- A PO whose style, sizes or colours can differ from the tech pack it travels with.

## Approaches

**AI scope** (owner chose B)
- A. Core app now, AI later. No key needed; flats uploaded by hand.
- B. AI in version one. Needs a paid key and a server piece. **Chosen by owner.**
- C. No AI. Rejected: drops the point of the reel.

**AI provider** (orchestrator's call)
- kie.ai for everything. The repo already uses it (`brand/textures/generate.js`,
  `KIE_API_KEY`). Its docs (read 2026-11-29) list image-to-image models on the same
  `jobs/createTask` endpoint the repo already calls (Nano Banana 2 takes `image_input`), a
  file upload API, and Claude chat models under `api.kie.ai`. One key, one bill. **Chosen.**
- Anthropic API for vision plus a separate image service. Rejected: two keys, two bills.
- Unverified until a key exists: that kie.ai's Claude endpoint accepts image input, and the
  per-image price. Both are checked in the first build step; see hard stops.

**Shape of the app** (orchestrator's call)
- Plain static page plus a few small server functions, no framework, no dependencies.
  Matches the repo (zero dependencies today). The same handler files run under a tiny local
  Node server and as hosted functions. **Chosen.**
- Next.js/React app. Rejected: a build system and dependency tree for one page.
- Single HTML file with the key pasted into the browser. Rejected: exposes the key.

**Order sheet** (owner chose purchase order)
- Purchase order with prices. **Chosen by owner.** Quote request and a switchable sheet were
  offered and not chosen.

## Design

Location: `techpack/` in this repo. Existing scene generator untouched.

```
techpack/
  public/      index.html, styles (screen + print), app modules
  lib/         pure logic shared by browser and tests: grading, colour match, PO maths, pack schema
  api/         server functions: flat, analyze-garment, measure, task-status
  server.js    local server: serves public/ and mounts api/
  test/        unit tests and a browser smoke test
  README.md
```

**Data.** One "pack" object: header, photos, flats, dimension lines, measurement rows,
materials, details, construction points, colours, labels, artworks, purchase order. Stored in
the browser (IndexedDB, because of images), autosaved. Export/import as one `.json` file.
Multiple packs listed by style number.

**Form and preview.** Left form edits the pack; right preview re-renders on every change and
is exactly what prints. Print is landscape with the header block on every page.
Pages: cover, measurements (flats with lettered lines + POM table), materials & details,
colours + construction + labels, artworks, then the purchase order.

**Dimension lines.** Lettered lines drawn as SVG over each flat; ends draggable by mouse and
touch; stored as fractions of image size so they survive resizing. Letters tie to POM rows.

**Measurements.** Rows = points of measure, columns = sizes from the header's size range.
Starter rows per garment type. Entering the base size and a grade step per row fills the
other sizes; any cell can be overridden by hand. Centimetres, with an inches toggle
(orchestrator's call; the reel is cm only).

**AI features.** The browser sends the image to our server function; the function holds the
key, calls kie.ai, and returns the result.
- Flats: garment photo → black-on-white technical line drawing, front and back separately.
  Runs as a job the page polls. The estimated cost is shown before each run.
- Garment analysis: one vision call returns garment type, suggested materials lines,
  construction points, and named details with their position in the photo.
- Detail images: cropped from the real photo at the positions returned, not AI-generated
  (orchestrator's call; differs from the reel, whose own warning says generated close-ups
  can invent pockets and seams).
- Measurement finder: model photo + height + item name → estimated measurements with how
  each is measured, shown for review, then imported into a chosen size.
- With no key configured the AI buttons are disabled with a plain message; everything else
  works, and flats can be uploaded.

**Colours.** Dominant colours extracted from the garment photo in the browser and matched to
a small built-in reference table of approximate values. Shown as "approx.", editable, with
the swatch-check warning. No licensed colour library is bundled (orchestrator's call).

**Purchase order.** Fields: PO number, date, buyer (ChoZen) and ship-to, manufacturer,
currency, delivery date, ship method, incoterm, payment terms, notes, sign-off lines.
A grid of colours × sizes for quantities with row, column and grand totals; unit price per
colour; line totals and order total. Style number, style name, sizes and colours are read
from the pack and cannot be edited on the PO. Prints with the pack or alone.

**Hosting.** Runs locally with `node techpack/server.js`. Built so it can also be deployed
as a hosted site; deploying is a separate, owner-approved step (see hard stops).

## Decisions after builder review (orchestrator's calls unless marked)

1. **Colourways.** The pack gains a colourways list (name, e.g. "Black / Chrome", plus the
   colour codes that make it up). The colours page prints per colourway. The PO grid is
   colourways × sizes, with a unit price per colourway. Trim colours are never orderable lines.
2. **Grading.** Base size is chosen per pack (default M). Each row has a grade step per size
   interval, not one step for the whole range, and a row can be marked "does not grade".
   The POM table has a tolerance (+/-) column. Hand-entered cells are kept on re-grade.
3. **Purchase orders.** A pack holds a list of POs. A PO is a draft until marked issued; an
   issued PO is a frozen snapshot that records the pack revision number and date it was
   issued against. Reorders are new POs. Each pack carries a revision number and date,
   printed in the header block.
4. **PDF.** Export means the browser's print dialog with "Save as PDF". No PDF library.
   Paper is A4 landscape by default with a US Letter switch.
5. **Host and abuse.** The hosted target is Vercel. AI endpoints require a shared passcode
   set as a server setting; without it they refuse. Photos are downscaled in the browser
   before upload to stay inside request limits. Long jobs are polled, never held open.
6. **Measurement finder import.** Results are matched to existing POM rows by name; unmatched
   ones are offered as new rows; nothing is replaced silently. The review screen shows
   old → new per cell. Other sizes are re-graded from the imported size only for cells
   not entered by hand.
7. **Artworks.** Each artwork has an image, name, placement (e.g. left chest), width × height,
   technique (screen print, embroidery, DTG, heat transfer, woven patch), colours, and a note.
8. **Photos leaving the device (owner decided: allowed where necessary).** AI features send garment and
   model photos to kie.ai, whose image models take a hosted image link. The app shows a
   one-line notice before the first upload. Whether model photos may be sent at all is the
   owner's call.

## Additions from the live page (owner's instruction: add anything missing)

Read 2026-11-29 from kaiworkflows.com/tech-pack, signed-out view, no paid action taken.

1. **Export measurements CSV.** A button that downloads the POM table (letter, name,
   tolerance, one column per size) as a `.csv` file.
2. **Construction points on the photo.** Construction points are numbered markers placed on
   the front and back garment photos (tap to place, drag to move), each tied to its numbered
   line of text. An "Auto-label points" AI button proposes markers and text for review.
   They print on their own page: photo with numbered markers beside the numbered list.
3. **Colours by category.** Each colour has a category (e.g. main body, lining, zip, trim)
   and a code; the colours page prints a Category | Code table with the swatch-check note.
4. **Images on labels and artworks.** Labels, tags & packaging accepts images as well as
   text. (Artworks already do.)
5. **Print pages.** One section per page, in this order: cover; measurements (flats with
   lettered lines); measurement points table; materials & details; construction points;
   colours; labels, tags & packaging; artworks; then the purchase order.
6. **Reset.** A Reset button that clears the current pack after a confirmation.
7. **Garment types.** jacket, hoodie, t-shirt, shirt, sweater, dress, skirt, pants, shorts.
   Default rows for any type start from shoulder, sleeve, body length, chest width, hem width.

Where ours differs on purpose: photos and packs survive a reload (theirs do not), and
model photos may be sent to the AI service where needed (owner's decision, 2026-11-29).

## Tests and verification

- Unit tests (Node's built-in runner): grading, unit conversion, colour matching, PO totals,
  pack import/export round trip, each server function against a mocked kie.ai.
- Browser smoke test (Playwright): fill a pack, drag a dimension line, grade a row, fill the
  PO, reload and confirm it persisted, render the print view; screenshots kept for review.
- One real kie.ai call per AI feature once a key exists, with cost stated first.
- Independent review of the finished build by a separate reviewer, not the builder.
- Done means the owner has opened it, made a pack for a real ChoZen garment, and printed it.

## Hard stops

1. No paid AI call until the owner has provided a key and seen the estimated cost.
2. If kie.ai's Claude endpoint rejects images, stop and bring the alternatives back.
3. No deployment to a public URL without the owner's go-ahead.
4. No pull request unless asked. Work stays on `claude/eager-bell-2q9sum`.
5. Nothing is sent to any manufacturer by the app or by the builder.

## Left to the builder

File and module naming, exact form control styling within the ChoZen design system, starter
POM rows per garment type, default grade steps, wording of prompts sent to the AI, the
contents of the approximate colour reference table.
