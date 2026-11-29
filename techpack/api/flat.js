// POST /api/flat {image, view, garmentType} -> {taskId}
// Starts a technical flat drawing from a garment photo. The page polls /api/task.
import { requireImage } from './_http.js';
import { route, runAi, uploadImage, createImageTask, garmentTypeOrThrow, viewOrThrow } from './_kie.js';

export function flatPrompt(view, garmentType) {
  const garment = garmentType || 'garment';
  return [
    `Redraw the ${garment} in this photo as a clean black line technical flat drawing on pure white, ${view} view.`,
    'A fashion tech pack flat: the garment laid flat and symmetrical, seen straight on, drawn in even black outlines.',
    'No shading, no colour, no grey fill, no text, no labels, no measurements, no arrows, no model, no body, no hanger, no background.',
    'Keep the same proportions and every seam, pocket, zip and panel of the photographed garment.',
    'Do not add, remove or move any feature. Show stitching as fine dashed lines.',
  ].join(' ');
}

export async function handle(body, deps) {
  return runAi(deps, async () => {
    const b = body || {};
    requireImage(b.image);
    const view = viewOrThrow(b.view);
    const garmentType = garmentTypeOrThrow(b.garmentType);
    const url = await uploadImage(b.image, deps);
    const taskId = await createImageTask(flatPrompt(view, garmentType), url, deps);
    return { status: 200, json: { taskId } };
  });
}

export default route({ method: 'POST', handle });
