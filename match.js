// Finds the camera direction by fitting the terrain skyline to the skyline in a camera picture.
import { NA, RAD, project, azOf, norm360, diff } from './core.js';

// How much each pixel looks like "sky above, land below", 0..1, before knowing the terrain.
export function skyEvidence(rgba, w, h) {
  // Red-weighted brightness: haze is blue, so distant hills stand out most in red.
  const g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = rgba[i * 4] * .6 + rgba[i * 4 + 1] * .3 + rgba[i * 4 + 2] * .1;
  const s = new Float32Array(w * h); // blur sideways, which keeps skylines and weakens speckle
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0, n = 0; for (let k = -2; k <= 2; k++) if (x + k >= 0 && x + k < w) { t += g[y * w + x + k]; n++; } s[y * w + x] = t / n; }
  const e = new Float32Array(w * h), R = 3;
  for (let x = 0; x < w; x++) {
    let busy = 0; // strong edges already passed on the way down: below them this is probably land
    for (let y = R; y < h - R; y++) {
      let a = 0, b = 0; for (let k = 1; k <= R; k++) { a += s[(y - k) * w + x]; b += s[(y + k - 1) * w + x]; }
      const d = (a - b) / R, r = d > 0 ? d / (d + 7) : 0; e[y * w + x] = d > 2 ? r / (1 + busy / 40) : 0; busy += Math.max(0, Math.abs(s[y * w + x] - s[(y - 1) * w + x]) - 1.5);
    }
  }
  // Tolerate a few pixels of error, and score each column against its own average so texture gains nothing.
  const o = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    let m = 0; for (let y = 0; y < h; y++) {
      let v = 0; for (let k = -3; k <= 3; k++) if (y + k >= 0 && y + k < h) v = Math.max(v, e[(y + k) * w + x] * (1 - Math.abs(k) * .2)); o[y * w + x] = v; m += v;
    }
    m /= h; for (let y = 0; y < h; y++) o[y * w + x] -= m;
  }
  return o;
}

/* sky: tangent of the skyline per azimuth. cam: camera axes. off, dPitch: current correction. f: focal length in
   picture pixels. range: degrees to search each side. Returns the best fit and whether it can be trusted. */
export function matchSkyline({ rgba, w, h, sky, cam, off, dPitch = 0, f, range = 25, pitchRange = 5 }) {
  const ev = skyEvidence(rgba, w, h), cx = w / 2, cy = h / 2, base = azOf(cam.fwd), half = Math.atan(w / 2 / f) / RAD + 3;
  const at = az => { const a = norm360(az) * NA / 360, i = Math.floor(a), t = a - i; return sky[i % NA] * (1 - t) + sky[(i + 1) % NA] * t; };
  function score(o, p, ff, step) {
    let s = 0, n = 0;
    for (let a = -half; a <= half; a += step) {
      const q = project(cam, base + a, at(base + a + o) + p, ff, cx, cy); if (!q || q[0] < 0 || q[0] >= w) continue; n++;
      const y = Math.round(q[1]); if (y >= 0 && y < h) s += ev[y * w + (q[0] | 0)]; else s -= .1;
    }
    return n ? s / n : -1;
  }
  const best = (o0, oR, oS, p0, pR, pS, ff, step, keep) => {
    let b = { s: -9 }; for (let o = o0 - oR; o <= o0 + oR + 1e-6; o += oS) { let c = -9, cp = 0; for (let p = p0 - pR; p <= p0 + pR + 1e-9; p += pS) { const s = score(o, p, ff, step); if (s > c) { c = s; cp = p; } } keep?.push([o, c]); if (c > b.s) b = { s: c, o, p: cp }; }
    return b;
  };
  const prof = [], pr = pitchRange * RAD;
  // Centre the tilt search on level: tilt comes from gravity and is good to a degree or two, unlike the compass.
  let b = best(off, range, .5, 0, pr, .5 * RAD, f, .5, prof);
  const coarse = b;
  b = best(b.o, .75, .125, b.p, .6 * RAD, .1 * RAD, f, .25); b.k = 1;
  for (const k of [.9, .95, 1.05, 1.1]) { const c = best(b.o, 1, .25, b.p, .5 * RAD, .125 * RAD, f * k, .25); if (c.s > b.s * 1.08) b = { ...c, k }; }
  // Trust it only if the fit is good and clearly better than any other direction.
  const rival = Math.max(-1, ...prof.filter(([o]) => Math.abs(o - coarse.o) > 3).map(q => q[1])), margin = coarse.s - rival;
  const v = []; for (let a = -half; a <= half; a += .5) v.push(at(base + a + b.o)); const lo = Math.min(...v), relief = (Math.max(...v) - lo) * f;
  const edge = Math.abs(coarse.o - off) > range - 1; // best at the end of the search: the real answer may be outside
  return { off: b.o, dPitch: b.p, zoom: b.k, score: b.s, margin, relief, edge, ok: b.s > .22 && margin > .06 && relief > h * .012 && !edge, flat: relief <= h * .012, turn: diff(b.o, off) };
}

/* Combines matches from several frames. A clear match needs a second one a little further round. Faint matches need four that agree
   while the phone turns: a false fit moves when the view changes, the true one does not. */
export class Votes {
  constructor() { this.v = []; }
  add(m, az) { // az: direction from the motion sensors, before correction
    const strong = m.ok, weak = m.score > .18 && m.margin > .025 && m.relief > 4;
    if (m.edge || !strong && !weak) return null;
    const last = this.v[this.v.length - 1]; // a still phone must not vote again and again
    if (last && Math.abs(diff(last.az, az)) < 2.5) { if (last.w >= m.margin) return null; this.v.pop(); }
    this.v.push({ off: m.off, p: m.dPitch, k: m.zoom, az, strong, w: m.margin }); if (this.v.length > 10) this.v.shift();
    let best = null;
    for (const c of this.v) {
      const g = this.v.filter(q => Math.abs(diff(q.off, c.off)) < .6 && Math.abs(q.p - c.p) < .5 * RAD), turns = g.map(q => diff(q.az, c.az)), span = Math.max(...turns) - Math.min(...turns);
      const pass = g.filter(q => q.strong).length >= 2 && span >= 2.5 && g.length >= this.v.length * .5 || g.length >= 4 && span >= 11 && g.length >= this.v.length * .5;
      if (pass && (!best || g.length > best.g.length)) best = { c, g };
    }
    if (!best) return null; const { c, g } = best, W = g.reduce((s, q) => s + q.w, 0), mean = f => g.reduce((s, q) => s + f(q) * q.w, 0) / W;
    return { off: c.off + mean(q => diff(q.off, c.off)), dPitch: mean(q => q.p), zoom: mean(q => q.k), n: g.length };
  }
}
