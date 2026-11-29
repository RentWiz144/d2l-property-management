// Colour maths: sRGB hex -> CIE Lab (D65), CIE76 distance, dominant colours of an image,
// nearest entry of a reference table. All results are approximations of on-screen colour.

/** "#abc" / "#aabbcc" / "aabbcc" -> [r, g, b] (0..255), or null if it is not a hex colour. */
export function hexToRgb(hex) {
  if (typeof hex !== 'string') return null;
  let h = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToLab([r, g, b]) {
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Hex -> [L, a, b]; null if the hex is not valid. */
export function hexToLab(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToLab(rgb) : null;
}

const isLab = (v) => Array.isArray(v) && v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

/** CIE76 colour difference between two Lab triples; Infinity when either is missing or not a colour. */
export function deltaE(lab1, lab2) {
  if (!isLab(lab1) || !isLab(lab2)) return Infinity;
  return Math.hypot(lab1[0] - lab2[0], lab1[1] - lab2[1], lab1[2] - lab2[2]);
}

// Buckets whose average colours are closer than this are shades of one colour.
const MERGE_DISTANCE = 10;
// Only the largest buckets are considered for merging, which bounds the work on any image.
const MAX_CANDIDATES = 48;

/**
 * Dominant colours of RGBA pixel data (as from canvas getImageData().data).
 * Pixels are bucketed at 4 bits per channel; pixels with alpha < 128 or with every channel
 * above 240 (near-white background) are ignored. Shades of one colour are merged.
 * Returns up to k entries [{hex, share}] sorted by share (share of the counted pixels).
 * If ignoring the background leaves nothing but the image does have opaque pixels (a white
 * garment on white), the single most common opaque colour is returned with share 1.
 */
export function dominantColours(rgbaBytes, width, height, k = 4) {
  const data = rgbaBytes || [];
  const end = Math.min(data.length - (data.length % 4), Math.max(0, Math.floor(width) * Math.floor(height)) * 4 || 0);
  const count = Math.max(0, Math.floor(Number(k)) || 0);
  const buckets = new Map();
  const pale = new Map(); // exact near-white colours, in case they are all there is
  let total = 0;
  for (let i = 0; i < end; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (data[i + 3] < 128) continue;
    if (r > 240 && g > 240 && b > 240) {
      const exact = (r << 16) | (g << 8) | b;
      pale.set(exact, (pale.get(exact) || 0) + 1);
      continue;
    }
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bk = buckets.get(key);
    if (!bk) { bk = { n: 0, r: 0, g: 0, b: 0 }; buckets.set(key, bk); }
    bk.n++; bk.r += r; bk.g += g; bk.b += b;
    total++;
  }
  if (!total) {
    let best = -1;
    let bestN = 0;
    for (const [exact, n] of pale) if (n > bestN) { best = exact; bestN = n; }
    if (best < 0 || !count) return [];
    return [{ hex: rgbToHex((best >> 16) & 255, (best >> 8) & 255, best & 255), share: 1 }];
  }
  const top = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, MAX_CANDIDATES);
  const groups = [];
  for (const bk of top) {
    const lab = rgbToLab([bk.r / bk.n, bk.g / bk.n, bk.b / bk.n]);
    const g = groups.find((x) => deltaE(x.lab, lab) < MERGE_DISTANCE);
    if (g) { g.n += bk.n; g.r += bk.r; g.g += bk.g; g.b += bk.b; }
    else groups.push({ ...bk, lab });
  }
  return groups
    .sort((a, b) => b.n - a.n)
    .slice(0, count)
    .map((g) => ({ hex: rgbToHex(g.r / g.n, g.g / g.n, g.b / g.n), share: g.n / total }));
}

/** Closest reference colour: {code, name, hex, distance}; null if hex is invalid or ref is empty. */
export function nearestRef(hex, ref) {
  const lab = hexToLab(hex);
  if (!lab || !Array.isArray(ref)) return null;
  let best = null;
  for (const entry of ref) {
    const other = hexToLab(entry?.hex);
    if (!other) continue;
    const distance = deltaE(lab, other);
    if (!best || distance < best.distance) best = { code: entry.code, name: entry.name, hex: entry.hex, distance };
  }
  return best;
}
