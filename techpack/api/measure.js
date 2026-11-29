// POST /api/measure {image, itemName, modelHeight, garmentType} -> {measurements, notes}
// Estimated flat garment measurements from a photo of a model wearing the garment.
import { HttpError, requireImage, text, list, number } from './_http.js';
import { route, runAi, visionJson, garmentTypeOrThrow } from './_kie.js';

const SYSTEM = [
  'You are a garment technologist estimating garment measurements from one photo of a person wearing the garment.',
  'Use the stated height of the model as the scale reference for everything you estimate.',
  'Give flat garment measurements in centimetres (the garment laid flat, measured edge to edge; widths are half the circumference), not body measurements.',
  'These are estimates only and will be confirmed by a pattern maker.',
  'Return only JSON matching this schema, with no prose and no code fences:',
  '{"measurements": [{"name": string, "cm": number, "how": string}], "notes": string}',
  'name: the point of measure, e.g. "Shoulder", "Sleeve", "Body length", "Chest width", "Hem width".',
  'cm: a number only, one decimal place at most. how: one short line saying how that point is measured on the flat garment.',
  'Give up to 12 measurements that suit this garment type. Leave out any you cannot judge from the photo.',
  'notes: one short line on what limits accuracy in this photo (pose, angle, fit), under 200 characters.',
].join('\n');

// A number is taken as centimetres; anything else must be short and contain a figure.
function heightText(value) {
  const n = number(value);
  if (n !== null) {
    if (n < 50 || n > 250) throw new HttpError(400, 'Model height should be in centimetres, between 50 and 250.');
    return `${n} cm`;
  }
  const s = text(value, 40);
  if (!s || !/\d/.test(s)) throw new HttpError(400, 'Enter the height of the model.');
  return s;
}

export function cleanMeasurements(raw) {
  const measurements = list(raw.measurements, (m) => {
    const name = text(m.name);
    const given = number(m.cm);
    if (!name || given === null) return null;
    // Round first: 0.04 is 0.0 on the page, and a zero measurement is not one.
    const cm = Math.round(given * 10) / 10;
    if (!(cm > 0) || cm > 400) return null;
    return { name, cm, how: text(m.how) };
  });
  return { measurements, notes: text(raw.notes) };
}

export async function handle(body, deps) {
  return runAi(deps, async () => {
    const b = body || {};
    requireImage(b.image);
    const itemName = text(b.itemName);
    if (!itemName) throw new HttpError(400, 'Enter the name of the item.');
    const height = heightText(b.modelHeight);
    const garmentType = garmentTypeOrThrow(b.garmentType);
    const ask = [
      `Item: ${itemName}.`,
      garmentType ? `Garment type: ${garmentType}.` : '',
      `The model is ${height} tall.`,
      'Estimate the flat measurements of this item only, ignoring anything else worn in the photo.',
    ].filter(Boolean).join(' ');
    const raw = await visionJson(SYSTEM, ask, b.image, deps);
    return { status: 200, json: cleanMeasurements(raw) };
  });
}

export default route({ method: 'POST', handle });
