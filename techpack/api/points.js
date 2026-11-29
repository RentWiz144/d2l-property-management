// POST /api/points {image, view, garmentType} -> {points: [{n, x, y, text}]}
// Proposed construction points on a garment photo, for the user to review and move.
import { requireImage, text, list, number, clamp01 } from './_http.js';
import { route, runAi, visionJson, garmentTypeOrThrow, viewOrThrow } from './_kie.js';

const SYSTEM = [
  'You are a garment technologist marking construction points on one garment photo for a tech pack.',
  'Mark only construction that is visible in the photo: seams, stitching, closures, pockets, hems, cuffs, reinforcements.',
  'These are estimates only and will be reviewed by a person. Do not invent features.',
  'Return only JSON matching this schema, with no prose and no code fences:',
  '{"points": [{"n": number, "x": number, "y": number, "text": string}]}',
  'n: 1, 2, 3 ... in reading order. x, y: where the point sits in the photo as fractions 0..1 of width and height, from the top-left.',
  'text: one short construction note for that spot, under 200 characters, e.g. "Bartack at pocket opening".',
  'Give up to 10 points.',
].join('\n');

export function cleanPoints(raw) {
  const points = [];
  for (const p of list(raw.points)) {
    const x = number(p.x);
    const y = number(p.y);
    const note = text(p.text);
    if (x === null || y === null || !note) continue;
    points.push({ n: points.length + 1, x: clamp01(x), y: clamp01(y), text: note });
    if (points.length === 12) break;
  }
  return { points };
}

export async function handle(body, deps) {
  return runAi(deps, async () => {
    const b = body || {};
    requireImage(b.image);
    const view = viewOrThrow(b.view);
    const garmentType = garmentTypeOrThrow(b.garmentType) || 'garment';
    const raw = await visionJson(SYSTEM, `This is the ${view} of a ${garmentType}. Mark its construction points.`, b.image, deps);
    return { status: 200, json: cleanPoints(raw) };
  });
}

export default route({ method: 'POST', handle });
