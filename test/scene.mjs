// Terrain loading and made-up camera pictures for tests.
import fs from 'node:fs'; import zlib from 'node:zlib'; import * as C from '../core.js';
export const J = f => JSON.parse(fs.readFileSync(new URL('../' + f, import.meta.url)));
export function png(k) { // minimal decoder for 8-bit RGB
  const b = fs.readFileSync(new URL(`../tiles/${k}.png`, import.meta.url)), id = []; if (b[25] !== 2) throw Error('not RGB');
  for (let p = 8; p < b.length;) { const n = b.readUInt32BE(p); if (b.toString('latin1', p + 4, p + 8) === 'IDAT') id.push(b.subarray(p + 8, p + 8 + n)); p += 12 + n; }
  const r = zlib.inflateSync(Buffer.concat(id)), o = new Uint8Array(256 * 256 * 4), w = 768; let pr = new Uint8Array(w);
  for (let y = 0, p = 0; y < 256; y++) { const f = r[p++], c = new Uint8Array(w);
    for (let i = 0; i < w; i++) { const a = i > 2 ? c[i - 3] : 0, u = pr[i], l = i > 2 ? pr[i - 3] : 0, q = a + u - l, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - l);
      c[i] = r[p++] + [0, a, u, a + u >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : l][f]; }
    for (let x = 0; x < 256; x++) for (let j = 0; j < 3; j++) o[(y * 256 + x) * 4 + j] = c[x * 3 + j]; pr = c; }
  return C.decode(o);
}
export const terrain = new C.Terrain(J('tiles/index.json'), png);
export async function at(la, lo, eye = 2) { await terrain.load(la, lo, 150); return C.viewshed(terrain, la, lo, eye, 150); }
export function rng(s) { return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const smooth = (R, n) => { const a = Array.from({ length: n + 2 }, R); return x => { const i = Math.floor(x), t = x - i, u = t * t * (3 - 2 * t); return a[(i % n + n) % n] * (1 - u) + a[((i + 1) % n + n) % n] * u; }; };
export function render(vs, cam, f, w, h, R, { haze = 40000, clouds = 0, buildings = 0, noise = 4, none = false } = {}) {
  const o = new Uint8ClampedArray(w * h * 4), cl = Array.from({ length: 9 }, () => smooth(R, 24)), tx = smooth(R, 97), ty = smooth(R, 89), bl = [];
  for (let i = 0; i < buildings; i++) bl.push([R() * w, 8 + R() * w * .16, h * (.2 + R() * .33), 60 + R() * 150]);
  const wob = smooth(R, 12), sky = [120 + R() * 50, 160 + R() * 30, 205 + R() * 40], sf = none ? smooth(R, 7) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = [0, 1, 2].map(i => cam.fwd[i] + cam.right[i] * (x + .5 - w / 2) / f - cam.up[i] * (y + .5 - h / 2) / f), hz = Math.hypot(p[0], p[1]), v = p[2] / hz, az = C.azOf(p);
    let c; const a = az * C.NA / 360, i0 = Math.floor(a) % C.NA, i1 = (i0 + 1) % C.NA, t = a - Math.floor(a), g = Math.min(1, Math.max(0, v * 2.2)), base = sky.map((s, i) => s + (1 - g) * [95, 60, 25][i]);
    const top = none ? .02 + .03 * sf(x / w * 6) : vs.max[i0 * vs.nd + vs.nd - 1] * (1 - t) + vs.max[i1 * vs.nd + vs.nd - 1] * t;
    if (v > top) { c = base; if (clouds) { const n = cl.reduce((q, k, j) => q + k(x / w * (2 + j) + v * 9 * (j % 3 - 1) + j * 3) * wob(v * 20 + j) / 9, 0) * 2.6, m = Math.min(1, Math.max(0, (n - .55) * 5)) * clouds; c = c.map(q => q * (1 - m) + 246 * m); } }
    else { let lo = 0, hi = vs.nd - 1; while (lo < hi) { const m = lo + hi >> 1; vs.max[i0 * vs.nd + m] >= v ? hi = m : lo = m + 1; }
      const D = none ? 3000 : vs.D[lo], s = !none && vs.sea[i0 * vs.nd + lo], q = 1 - Math.exp(-D / haze), n = (tx(x * .23 + D * .01) + ty(y * .31 + x * .05) - 1) * 38, l = s ? [70, 105, 125] : [66 + n, 88 + n, 52 + n]; c = l.map((u, i) => u * (1 - q) + (sky[i] + [95, 60, 25][i] - 6) * q); }
    for (const [bx, bw, bh, bc] of bl) if (x > bx && x < bx + bw && y > h - bh) c = [bc, bc, bc].map(u => u + ((x - bx | 0) % 6 < 3 && y % 7 < 3 ? -35 : 0));
    const i = (y * w + x) * 4; for (let k = 0; k < 3; k++) o[i + k] = c[k] + (R() + R() - 1) * noise * 2; o[i + 3] = 255;
  }
  return o;
}
