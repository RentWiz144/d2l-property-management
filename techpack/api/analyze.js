// POST /api/analyze {image, garmentType?} -> garment type, materials, construction,
// named details with their position in the photo, colours. Everything is an estimate.
import { requireImage, text, textList, list, number, clamp01 } from './_http.js';
import { route, runAi, visionJson, garmentTypeOrThrow, GARMENT_TYPES } from './_kie.js';

const SYSTEM = [
  'You are a garment technologist helping to draft a clothing tech pack from one photo.',
  'Everything you give is an estimate from a photo and will be checked by a person.',
  'Describe only what is visible. If something cannot be seen, leave it out; do not invent features.',
  'Return only JSON matching this schema, with no prose and no code fences:',
  '{"garmentType": one of ' + JSON.stringify([...GARMENT_TYPES, 'not set']) + ',',
  ' "materials": [string],        // up to 8 lines, e.g. "Shell: midweight cotton twill (estimate)"',
  ' "construction": [string],     // up to 10 short construction points, e.g. "Twin-needle topstitch at hem"',
  ' "details": [{"label": string, "box": {"x": number, "y": number, "w": number, "h": number}}],',
  '                               // up to 6 visible details (pocket, closure, hood, cuff ...); box is the',
  '                               // area in the photo as fractions 0..1 of width and height, x,y = top-left',
  ' "colours": [{"category": string, "description": string}]}',
  '                               // category e.g. "main body", "lining", "zip", "trim"; plain colour words',
  'Each string is one short line, under 200 characters.',
].join('\n');

// Smallest side a detail box may have once it is fitted inside the photo. Anything
// thinner cannot be seen or picked up on the page.
const MIN_BOX_SIDE = 0.02;

// The box fitted inside the photo, or null if it is not a box or too thin to use.
export function cleanBox(box) {
  if (!box || typeof box !== 'object') return null;
  const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((k) => number(box[k]));
  if ([x, y, w, h].some((v) => v === null)) return null;
  const cx = clamp01(x);
  const cy = clamp01(y);
  const cw = Math.min(clamp01(w), 1 - cx);
  const ch = Math.min(clamp01(h), 1 - cy);
  if (cw < MIN_BOX_SIDE || ch < MIN_BOX_SIDE) return null;
  return { x: cx, y: cy, w: cw, h: ch };
}

export function cleanAnalysis(raw) {
  const type = typeof raw.garmentType === 'string' ? raw.garmentType.trim().toLowerCase() : '';
  const details = list(raw.details, (d) => {
    const label = text(d.label);
    const box = cleanBox(d.box);
    return label && box ? { label, box } : null;
  });
  const colours = list(raw.colours, (c) => {
    const category = text(c.category);
    const description = text(c.description);
    return category || description ? { category, description } : null;
  });
  return {
    garmentType: GARMENT_TYPES.includes(type) ? type : 'not set',
    materials: textList(raw.materials),
    construction: textList(raw.construction),
    details,
    colours,
  };
}

export async function handle(body, deps) {
  return runAi(deps, async () => {
    const b = body || {};
    requireImage(b.image);
    const hint = garmentTypeOrThrow(b.garmentType);
    const ask = hint
      ? `Analyse the garment in this photo. The user has it down as a ${hint}; correct that if the photo shows otherwise.`
      : 'Analyse the garment in this photo.';
    const raw = await visionJson(SYSTEM, ask, b.image, deps);
    return { status: 200, json: cleanAnalysis(raw) };
  });
}

export default route({ method: 'POST', handle });
