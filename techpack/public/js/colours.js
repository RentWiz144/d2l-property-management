// Colour detection from the front photo. Runs entirely in the browser: the photo is not
// sent anywhere. The result is a first guess from screen colours, matched to ChoZen's small
// reference list, and is always labelled "approx.".
import { h } from './dom.js';
import { isImage } from './images.js';
import { uid } from '../lib/pack.js';
import { dominantColours, nearestRef } from '../lib/colour.js';
import { COLOUR_REF } from '../lib/colour-ref.js';
import { button } from './form-kit.js';

export const DETECT_CATEGORIES = ['Main body', 'Secondary', 'Trim', 'Accent'];
const SAMPLE_EDGE = 200;   // the photo is read at this size: plenty for dominant colours
const MIN_SHARE = 0.02;    // smaller patches are mostly edges and noise

function decode(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The front photo could not be read. Choose it again.'));
    img.src = dataUrl;
  });
}

/**
 * Up to `k` dominant colours of a stored image: [{hex, share}], biggest first. One more entry
 * {hex, share, accent: true} follows when a small patch of a strong colour (a contrast band,
 * piping) is there that is none of the dominant ones.
 */
export async function detectColours(image, k = DETECT_CATEGORIES.length) {
  if (!isImage(image)) throw new Error('Add a front photo in Garment photos first.');
  const img = await decode(image.dataUrl);
  const scale = Math.min(1, SAMPLE_EDGE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const hgt = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser could not read the photo.');
  ctx.imageSmoothingEnabled = false; // blending neighbours would invent in-between colours
  ctx.drawImage(img, 0, 0, w, hgt);
  return dominantColours(ctx.getImageData(0, 0, w, hgt).data, w, hgt, k, { minShare: MIN_SHARE, accent: true });
}

/**
 * Detected colours -> colour rows: fixed categories in order, nearest reference code + " approx.".
 * An accent entry is always the row "Accent"; with one, at most three dominant colours come before it.
 */
export function colourRows(found) {
  const all = (found || []).filter((c) => c && typeof c === 'object');
  const accent = all.find((c) => c.accent === true);
  const main = all.filter((c) => c.accent !== true).slice(0, DETECT_CATEGORIES.length - (accent ? 1 : 0));
  const row = (c, category) => {
    const ref = nearestRef(c.hex, COLOUR_REF); // null when the list is empty or the colour unreadable
    return { category, code: `${ref ? ref.code : 'No close match'} approx.`, hex: c.hex };
  };
  return [...main.map((c, i) => row(c, DETECT_CATEGORIES[i])), ...(accent ? [row(accent, 'Accent')] : [])];
}

// What the last detection said, per pack, so it is still there after the section is rebuilt.
const notes = new Map();

async function run(app) {
  const pack = app.pack;
  const say = (text, bad = false) => {
    notes.set(pack.id, { text, bad });
    const el = document.querySelector('[data-testid="colours-status"]');
    if (el) { el.textContent = text; el.hidden = !text; el.classList.toggle('is-error', bad); }
  };
  const photo = pack.photos?.front;
  if (!isImage(photo)) { say('Add a front photo in Garment photos first.', true); return; }
  const first = pack.colourways?.[0];
  const had = first?.colours?.length || 0;
  if (had && !window.confirm(`Replace the ${had} colour${had === 1 ? '' : 's'} in "${first.name || 'Colourway 1'}" with colours detected from the front photo?`)) return;
  let rows;
  try {
    rows = colourRows(await detectColours(photo));
  } catch (err) {
    say(err?.message || 'The colours could not be detected.', true);
    return;
  }
  if (app.pack.id !== pack.id || app.pack.photos?.front?.dataUrl !== photo.dataUrl) return; // another pack or photo by now
  if (!rows.length) { say('No colours could be picked out of the front photo.', true); return; }
  notes.set(pack.id, {
    text: `Found ${rows.length} colour${rows.length === 1 ? '' : 's'} in the front photo. The codes are approx. matches of screen colour against ChoZen's own short reference list, not a colour standard: type the real codes over them and confirm every colour against a physical swatch.`,
    bad: false,
  });
  app.update((p) => {
    if (p.colourways.length) p.colourways[0].colours = rows;
    else p.colourways.push({ id: uid(), name: 'Colourway 1', colours: rows });
  }, { sections: ['colours'] });
}

/** The "detect colours" button and its note, for the Colours section. */
export function autoColoursPart(app) {
  const note = notes.get(app.pack.id);
  return [
    h('div', { class: 'toolbar' },
      button('Auto-detect colours', { testid: 'auto-colours', title: 'Pick the main colours out of the front photo. Works in this browser; nothing is sent anywhere.', onClick: () => run(app) })),
    h('p', { class: `hint${note?.bad ? ' is-error' : ''}`, testid: 'colours-status', role: 'status', hidden: !note?.text }, note?.text || ''),
  ];
}
