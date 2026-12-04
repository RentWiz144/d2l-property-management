// POST /api/flat {image, view, garmentType} -> {taskId}
// Starts a technical flat drawing from a garment photo. The page polls /api/task.
import { requireImage } from './_http.js';
import { route, runAi, uploadImage, createImageTask, garmentTypeOrThrow, viewOrThrow } from './_kie.js';

// Wording checked against real drawings (2026-12-04): a plain "no text" made the model drop
// the garment's own lettering and logos, so what belongs to the garment and what the model
// must not add are said separately.
export function flatPrompt(view, garmentType) {
  const garment = garmentType || 'garment';
  return [
    `Redraw the ${garment} in this photo as a clean black line technical flat drawing, ${view} view.`,
    'A fashion tech pack flat: the garment laid flat and symmetrical, seen straight on, drawn in even black outlines.',
    // A back photo is usually someone wearing the garment, half turned.
    view === 'back'
      ? 'This is the back of the garment. If the photo shows a person wearing the garment or an angled view, draw the garment alone, flat and straight-on from the back, and nothing of its front.'
      : 'If a person is wearing the garment, draw the garment alone.',
    'Keep the same proportions and every seam, pocket, zip and panel of the photographed garment.',
    "Keep the garment's own lettering, logos, artwork, trims, stripes and fringe, drawn as clean outlines in their true positions.",
    'Do not add, remove or move any feature. Show stitching as fine dashed lines.',
    'Add no labels, annotations, dimensions, arrows or captions of your own.',
    'No model, no body, no hanger, no shading, no colour, no grey fill, pure white background.',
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
