// Images: every picture the pack keeps is downscaled in the browser first, so a 20 MB phone
// photo never reaches storage, the export file or the AI service at full size.

const NOT_AN_IMAGE = 'That file is not an image.';

function decode(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(NOT_AN_IMAGE));
    img.src = url;
  });
}

function hasTransparency(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

function draw(source, sx, sy, sw, sh, w, h, keepAlpha) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: keepAlpha === 'check' });
  if (!ctx) throw new Error('This browser could not process the image.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  let alpha = keepAlpha === true;
  if (keepAlpha === 'check') alpha = hasTransparency(ctx, w, h);
  if (alpha) return canvas.toDataURL('image/png');
  // JPEG has no transparency: put the picture on white.
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * File -> {dataUrl, w, h}, long edge at most maxEdge. Photos become JPEG 0.9; images with
 * transparency stay PNG. Anything that is not an image rejects with "That file is not an image."
 */
export async function fileToImage(file, maxEdge = 1600) {
  if (!file || typeof file !== 'object' || (file.type && !file.type.startsWith('image/'))) throw new Error(NOT_AN_IMAGE);
  const url = URL.createObjectURL(file);
  try {
    const img = await decode(url);
    const sw = img.naturalWidth || 1000;   // an SVG may carry no size of its own
    const sh = img.naturalHeight || 1000;
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const mayHaveAlpha = !/^image\/(jpeg|jpg|bmp)$/i.test(file.type || '');
    return { dataUrl: draw(img, 0, 0, sw, sh, w, h, mayHaveAlpha ? 'check' : false), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Cut a region out of a stored image. box = {x, y, w, h} as 0..1 fractions of the image.
 * Resolves to {dataUrl, w, h} (the stored image has to be decoded first, so this is async).
 */
export async function cropImage(image, box) {
  if (!isImage(image)) throw new Error(NOT_AN_IMAGE);
  const img = await decode(image.dataUrl);
  const iw = img.naturalWidth || image.w || 1;
  const ih = img.naturalHeight || image.h || 1;
  const frac = (v, d) => Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : d));
  const x = frac(box?.x, 0);
  const y = frac(box?.y, 0);
  const sw = Math.max(1, Math.round(Math.min(frac(box?.w, 1), 1 - x) * iw));
  const sh = Math.max(1, Math.round(Math.min(frac(box?.h, 1), 1 - y) * ih));
  const sx = Math.min(iw - 1, Math.round(x * iw));
  const sy = Math.min(ih - 1, Math.round(y * ih));
  return { dataUrl: draw(img, sx, sy, sw, sh, sw, sh, /^data:image\/png/i.test(image.dataUrl)), w: sw, h: sh };
}

/** True for a stored image we are willing to show: an object holding an image data URL. */
export function isImage(image) {
  return !!image && typeof image === 'object' && typeof image.dataUrl === 'string' && /^data:image\//i.test(image.dataUrl);
}

// The preview is rebuilt on every edit. Pointing <img> at a short blob: address instead of a
// megabyte data URL lets the browser reuse the decoded picture instead of decoding it again.
const blobUrls = new Map();

/** The address to put in an <img src> for a stored image; "" if it is not a usable image. */
export function imageSrc(image) {
  if (!isImage(image)) return '';
  const { dataUrl } = image;
  const known = blobUrls.get(dataUrl);
  if (known) return known;
  let src = dataUrl;
  try {
    const m = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl.slice(0, 80));
    if (m) {
      const bin = atob(dataUrl.slice(m[0].length));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      src = URL.createObjectURL(new Blob([bytes], { type: m[1] }));
    }
  } catch {
    src = dataUrl;
  }
  blobUrls.set(dataUrl, src);
  return src;
}
