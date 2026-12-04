# ChoZen Tech Pack Studio

A page for building a garment tech pack and a purchase order, and printing both as a PDF.
You fill in a form on the left. The printed pages show on the right as you type.

It runs on your own computer. Your packs are kept in your browser, not on a server.

## What you need

- Node.js version 22 or newer.
- A modern browser (Chrome, Edge or Safari).
- Nothing else. There is nothing to install.

## Start it

1. Open a terminal in this repository's top folder.
2. Run `npm run techpack`.
3. The terminal prints an address, normally `http://127.0.0.1:4173`. Open it in your browser.
4. To stop it, press Ctrl+C in the terminal.

If the port is taken, run `node techpack/server.js --port 5000` (any free number).

## Make a pack

1. Fill in **Header**: company, style number, style name, size range, date.
2. Add the front and back **garment photos**. Pick the garment type.
3. Add **technical flats**: upload a line drawing, or let the AI draw one (see AI below).
4. Drag the red lettered lines on the flat to the points each row measures.
5. In **Measurements**, type the base size, then press **Grade row**.
   You can work in centimetres or inches. Inches grade exactly, to a thousandth of an inch (20 + 0.125 is 20.125).
   The table, the printed page and the CSV all show the same rounded number: up to 2 decimals in cm, up to 3 in inches.
6. Fill in materials, construction points, colours, labels and artworks.
   Numbered markers on the photos follow their construction line when you leave the text box or pause typing.
7. Check the pages on the right. They are exactly what prints.

Your work saves itself as you type. It is still there after a reload.

## Print or save as PDF

1. Next to **Print**, choose what to print: tech pack and purchase order, tech pack only, or purchase order only.
2. Choose the paper with the **Paper** button: A4 or US Letter.
3. Press **Print / Save as PDF**.
4. In the browser's print window choose **Landscape**.
5. Leave **Background graphics** switched off.
6. To get a PDF, choose **Save as PDF** as the printer.

Long sections continue on extra pages by themselves. Every page except the cover carries the header block at the top and bottom.

## Purchase orders

1. Add at least one colourway in **Colours**.
2. In **Purchase orders**, press **New purchase order**.
3. Type a quantity for each colourway and size, and a unit price per colourway. A price can have up to 4 decimals, for example `12.345`.
4. Pick the currency. Amounts print with the currency code, for example `USD 375.00`.
5. Press **Issue purchase order** when it is agreed. Every colourway with quantities needs a unit price, and the PO number must not be one an issued order already uses (spaces and capitals do not make a number different).

A missing price is never treated as 0. A colourway with no price prints a dash (—) for its price and amount.
If you really mean a price of 0 for a colourway with quantities, type `0`. The page then asks "Unit price is 0 for …. Issue anyway?" before it issues.

An issued order is frozen. It keeps the style, sizes, colours, quantities and prices it had on that day.
If you edit the pack afterwards, the pack moves to the next revision and the issued order does not change.
To reorder or correct an order, press **Duplicate as new draft**. It copies the quantities and the prices that were typed; a colourway that had no price stays without one. Drafts can be deleted.
An issued order cannot be edited or deleted on its own. **Reset** and **Delete** (the whole pack) do remove its issued orders. Both warn you first and say how many. Nothing else removes one.
Issued orders are kept in their own place in the browser, apart from the pack. They stay exactly as issued even if another tab, or a file you import, holds a different version of the pack.
Importing a file over a pack that is already here keeps that pack's issued orders as they are. Issued orders that are only in the file are added.
If that leaves two issued orders with the same number, the page tells you. It does not block the import.
Removing a colourway warns you if a draft order holds quantities or a unit price for it.

Long notes continue on extra pages. The totals stay with the table and the signature lines are on the last page.

The app never sends anything to a manufacturer. You send the PDF yourself.

## Keep and move your packs

Packs live in the browser you made them in. Another browser or computer will not see them.

1. Press **Export pack** to save the open pack as a `.json` file. Photos are inside it.
2. On the other computer, press **Import** and choose that file.
3. Export important packs now and then as a backup. Clearing the browser's data deletes its packs.

**Export measurements CSV** saves the measurement table for a spreadsheet.

If you have the page open in two tabs, a change saved in one shows in the other.
If both tabs changed the same pack, the second one to save stops and asks: **Load the other tab's version** or **Keep mine and overwrite**.
Either way, an order issued in the other tab stays issued, exactly as it was.
Until you have chosen, **Reset** and **Delete** are switched off in that tab.

If you delete a pack in one tab, the other tab closes it and says so.
If the other tab has changes to it that were not saved yet, it asks instead: **Save it again as a copy** (a new pack) or **Discard**.
A deleted pack is never stored again under its old identity. If you import its exported file later, it comes back as a new pack.
**Reset** counts as deleting the pack and starting a new, empty one. Another tab that still has the old pack open reacts as it does to a delete, and a file exported before the reset comes back as a new pack.
If a tab was closed while it still showed a pack that had been deleted elsewhere, its last changes are not kept; the next time the page opens it says so once.

If two tabs issue the same order, the first one counts. The second tab says the order was already issued and shows that issued version.

If a save fails (for example the browser's storage is full), the page says so and keeps trying. Use **Export pack** in the meantime.

A saved pack that cannot be opened is set aside so the others still open. The notice that tells you has a **Download** button.
It saves everything that was set aside as one `.json` file, so the data is not lost. Download it when you see the notice: the notice is shown once.

## AI features (optional)

Everything above works with no AI. With AI switched on you also get:

- a flat drawn from a garment photo,
- garment type, materials, construction points and detail close-ups suggested from the front photo,
- construction points placed on the photo,
- the measurement finder, which estimates measurements from a photo of the garment being worn.

Colour detection is not AI. It runs in your browser and sends nothing anywhere.

### Switch AI on

1. Get an API key from kie.ai.
2. Start the app with the key set:
   `KIE_API_KEY=your-key npm run techpack`
3. Reload the page. The AI buttons are now active.

The key stays on the server. It never reaches the browser.

The app talks to two kie.ai addresses: `api.kie.ai` (the AI itself) and `kieai.redpandaai.co` (photo upload).
The one `KIE_API_KEY` is used for both.

### What AI costs and sends

- Every AI action uses paid credits on your kie.ai account, and the page asks before each one, every time.
- For a flat, the page also tells you the estimated cost: about 12 credits per drawing at 2K (measured 2026-12-04). Check kie.ai for the current price.
- Photos you use with AI are sent to kie.ai. They are stored temporarily on kie.ai's hosting so its models can read them.
- While an AI request is running there is a **Cancel** button. A request that gets no answer stops by itself after about a minute and a half.
- Think before sending photos of people. That is your decision.

### If the AI buttons say the service cannot be reached

On a network that requires an HTTP proxy (some offices and cloud machines), Node does not use the proxy by itself.
Start the server with `NODE_USE_ENV_PROXY=1` (Node 22.21 or newer):
`NODE_USE_ENV_PROXY=1 KIE_API_KEY=your-key npm run techpack`

On an ordinary home or office connection you do not need this.

### A passcode

`TECHPACK_PASSCODE` is a password for the AI buttons. Set it like the key:
`KIE_API_KEY=your-key TECHPACK_PASSCODE=your-passcode npm run techpack`

- On your own computer it is optional.
- Anywhere other people can reach the app, AI refuses to run until a passcode is set. This protects your credits.

## What is an estimate

Treat these as a first draft and check each one before it goes to a factory:

- **AI flats.** A drawing can add or miss a seam or pocket. Printed AI flats are marked "AI drawing (estimate)".
- **AI materials, construction points and details.** They are added under a line that says they are AI estimates.
- **Measurement finder numbers.** They are worked out from a photo. Confirm them with a pattern maker. Until you tick **Measurements confirmed** in Measurements, the printed measurement page says that some numbers were estimated by AI.
- **Grade steps.** The starter steps are starting points. Your pattern maker's grade rule replaces them.
- **Colour codes.** They are approximate matches of screen colour against ChoZen's own short list. No licensed colour library is included. Confirm every colour against a physical swatch before production.

## Not yet proven

- AI flats have been run against kie.ai itself (2026-12-04) and work. Garment details, auto-labelled points and the measurement finder have only been tested against a stand-in service: kie.ai's photo-reading models were unavailable on the day of testing.
- Only Chrome has been tested. Edge and Safari should work but have not been checked.

## Putting it online (owner's decision)

The app is built so it can be hosted on Vercel. Do this only when the owner has decided to.

1. Create a Vercel project from this repository.
2. Set the project's **Root Directory** to `techpack`.
3. Add two environment variables: `KIE_API_KEY` and `TECHPACK_PASSCODE`.
4. Deploy.

On a hosted copy, AI refuses to run until `TECHPACK_PASSCODE` is set. Always set one: without it anyone with the link could spend your credits.
Packs still live in each visitor's own browser. Nothing is shared between people.

## Limits

- No accounts and no sharing. One person, one browser.
- No pattern making or costing beyond quantity × unit price.
- AI output is an estimate. Colour codes are approximate.
- Very large packs depend on the browser's storage. If the page says it could not save, export the pack.

## For whoever maintains it

- Run all checks from the repository's top folder: `npm run techpack:test`
- Unit tests only: `node --test techpack/test/*.test.js`
- Browser checks only: `node techpack/test/run-smoke.mjs` (needs Playwright; screenshots go to `techpack/test/out/`)
- No tests call the real AI service.
- Layout: `public/` is the page, `public/lib/` is shared logic, `api/` holds the server functions and the key handling, `server.js` is the local server.
