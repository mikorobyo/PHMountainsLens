// Geometry, terrain and visibility. No DOM use except the tile decoder, so it can be tested in Node.
export const RAD = Math.PI / 180, RE = 6371000, K = RE / (1 - 0.13); // K: earth radius adjusted for refraction
export const BOUNDS = { w: 116.4, e: 127.2, s: 4.3, n: 21.4 };
export const inBounds = (la, lo) => la > BOUNDS.s && la < BOUNDS.n && lo > BOUNDS.w && lo < BOUNDS.e;
export const norm360 = a => ((a % 360) + 360) % 360;
export const diff = (a, b) => ((a - b + 540) % 360 + 360) % 360 - 180; // a - b, in -180..180

export function distBear(la1, lo1, la2, lo2) {
  const a = la1 * RAD, c = la2 * RAD, dl = (lo2 - lo1) * RAD;
  const q = Math.sin((c - a) / 2) ** 2 + Math.cos(a) * Math.cos(c) * Math.sin(dl / 2) ** 2;
  return [2 * RE * Math.asin(Math.sqrt(q)),
    norm360(Math.atan2(Math.sin(dl) * Math.cos(c), Math.cos(a) * Math.sin(c) - Math.sin(a) * Math.cos(c) * Math.cos(dl)) / RAD)];
}
export function dest(la, lo, az, d) {
  const f = la * RAD, t = az * RAD, s = d / RE;
  const g = Math.asin(Math.sin(f) * Math.cos(s) + Math.cos(f) * Math.sin(s) * Math.cos(t));
  return [g / RAD, lo + Math.atan2(Math.sin(t) * Math.sin(s) * Math.cos(f), Math.cos(s) - Math.sin(f) * Math.sin(g)) / RAD];
}
// Magnetic declination (degrees east), a linear fit to WMM values for the Philippines, epoch 2027.
export const declination = (la, lo) => DECL[0] + DECL[1] * (la - 12) + DECL[2] * (lo - 122);
export const DECL = [-2.2994, -0.1923, -0.0672];

export function px(la, lo, z) {
  const n = 2 ** z * 256, r = la * RAD;
  return [(lo + 180) / 360 * n, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n];
}

const NEAR_KM = 60; // zoom 10 tiles inside this distance, zoom 9 beyond
export class Terrain {
  constructor(index, loadTile) {
    this.has = { 10: new Set(index[10]), 9: new Set(index[9]) };
    this.loadTile = loadTile; this.tiles = new Map();
  }
  need(la, lo, km) {
    const out = [];
    for (const [z, r] of [[10, Math.min(km, NEAR_KM + 5)], [9, km]]) {
      const dy = r / 111, dx = dy / Math.cos(la * RAD);
      const [x0, y0] = px(la + dy, lo - dx, z), [x1, y1] = px(la - dy, lo + dx, z);
      for (let x = x0 >> 8; x <= x1 >> 8; x++) for (let y = y0 >> 8; y <= y1 >> 8; y++)
        if (this.has[z].has(`${x}_${y}`)) out.push(`${z}/${x}_${y}`);
    }
    return out;
  }
  async load(la, lo, km, onProgress = () => {}) {
    const need = this.need(la, lo, km), todo = need.filter(k => !this.tiles.has(k));
    for (const k of this.tiles.keys()) if (this.tiles.size > 150 && !need.includes(k)) this.tiles.delete(k);
    let done = 0;
    const run = async () => {
      for (let k; (k = todo.pop());) { this.tiles.set(k, await this.loadTile(k)); onProgress(++done); }
    };
    await Promise.all(Array.from({ length: 8 }, run));
  }
  // Height in metres with bilinear smoothing. Sets this.sea for the nearest cell.
  h(la, lo, z = 10) {
    const [x, y] = px(la, lo, z), i = Math.floor(x - .5), j = Math.floor(y - .5), fx = x - .5 - i, fy = y - .5 - j;
    const n = this.cell(z, Math.floor(x), Math.floor(y)); this.sea = n === -1; this.lake = n < -1; if (this.sea) return 0;
    const c = (a, b) => height(this.cell(z, a, b));
    return (c(i, j) * (1 - fx) + c(i + 1, j) * fx) * (1 - fy) + (c(i, j + 1) * (1 - fx) + c(i + 1, j + 1) * fx) * fy;
  }
  cell(z, x, y) { // see decode()
    const tx = x >> 8, ty = y >> 8;
    if (this._z !== z || this._x !== tx || this._y !== ty || !this._t) {
      this._z = z; this._x = tx; this._y = ty; this._t = this.tiles.get(`${z}/${tx}_${ty}`) || null;
    }
    if (!this._t) return -1;
    const p = ((y & 255) * 256 + (x & 255)); return this._t[p];
  }
}
// RGBA pixels to cells. R,G hold metres; B is 1 for sea (stored as -1) and 2 for lake (stored as -2 - metres).
const height = v => v < -1 ? -v - 2 : v < 0 ? 0 : v;
export function decode(rgba) {
  const o = new Int16Array(65536);
  for (let i = 0, p = 0; i < 65536; i++, p += 4) o[i] = rgba[p + 2] === 1 ? -1 : rgba[p + 2] ? -2 - rgba[p] * 256 - rgba[p + 1] : rgba[p] * 256 + rgba[p + 1];
  return o;
}

export const NA = 1440; // azimuth samples, 0.25 degree apart
export function distances(maxM) {
  const D = []; for (let d = 60; d < maxM; d += Math.min(500, Math.max(60, d * .008))) D.push(d); return D;
}
const NOISE_M = 12;
export function viewshed(t, la, lo, eye, maxKm) {
  const D = distances(maxKm * 1000), nd = D.length, h0 = t.h(la, lo) + eye;
  const max = new Float32Array(NA * nd), ang = new Float32Array(NA * nd), sea = new Uint8Array(NA * nd);
  const cosLa = Math.cos(la * RAD);
  for (let a = 0; a < NA; a++) {
    const az = a * 360 / NA, far = dest(la, lo, az, maxKm * 1000), S = maxKm * 1000;
    let m = -9;
    for (let k = 0; k < nd; k++) {
      const d = D[k], s = d / S;
      // straight interpolation is within ~50 m of the great circle at these ranges, except for longitude drift, corrected here
      const pla = la + (far[0] - la) * s, plo = lo + d * Math.sin(az * RAD) / (111195 * Math.cos((la + pla) / 2 * RAD));
      const raw = t.h(pla, plo, d < NEAR_KM * 1000 ? 10 : 9);
      // The 150 m grid is several metres off close by, enough to wall in someone on a ridge. Allow for that near the viewer.
      const h = t.sea ? 0 : raw - Math.min(raw, NOISE_M * Math.max(0, 1 - d / 1500)), v = (h - h0 - d * d / (2 * K)) / d, i = a * nd + k;
      ang[i] = v; sea[i] = t.sea ? 1 : t.lake ? 2 : 0; if (v > m) m = v; max[i] = m;
    }
  }
  return { la, lo, h0, D, nd, max, ang, sea, maxKm, cosLa };
}
const stepAt = (vs, d) => { let a = 0, b = vs.nd; while (a < b) { const m = a + b >> 1; vs.D[m] <= d ? a = m + 1 : b = m; } return a - 1; };
// Is a point at height h, distance d, azimuth az in view? Returns [visible, tangent of elevation angle].
export function sees(vs, d, az, h, eps = .0005, gap = Math.max(400, d * .012)) {
  const v = (h - vs.h0 - d * d / (2 * K)) / d, k = stepAt(vs, d - Math.min(gap, d * .4));
  if (k < 0) return [true, v];
  const a = Math.round(az * NA / 360) % NA;
  return [vs.max[a * vs.nd + k] <= v + eps, v];
}
export function skyline(vs) {
  const o = new Float32Array(NA); for (let a = 0; a < NA; a++) o[a] = vs.max[a * vs.nd + vs.nd - 1]; return o;
}

export class SeaNames {
  constructor(j) { Object.assign(this, j); this.g = []; for (let i = 0; i < j.rle.length; i += 2) for (let n = j.rle[i + 1]; n--;) this.g.push(j.rle[i]); this.ny = this.g.length / j.nx; }
  at(la, lo) {
    const i = Math.min(this.nx - 1, Math.max(0, Math.floor((lo - this.w) / this.st))), j = Math.min(this.ny - 1, Math.max(0, Math.floor((la - this.s) / this.st)));
    return this.g[j * this.nx + i];
  }
}

const LAKE_RANGE = a => Math.min(80, 6 + Math.sqrt(a) * 12), RIVER_KM = 15;
const median = a => a.sort((x, y) => x - y)[a.length >> 1];
// Middle azimuth of a group, safe across north.
function midAz(pts) { const b = pts[0].az; return norm360(b + median(pts.map(p => diff(p.az, b)))); }

export function findTargets(vs, t, data, seaNames, rangeKm) {
  const { la, lo } = vs, out = [], box = km => { const y = km / 111, x = y / vs.cosLa; return (a, b) => Math.abs(a - la) < y && Math.abs(b - lo) < x; };
  const pk = box(rangeKm);
  data.peaks.forEach((p, i) => {
    if (!pk(p[1], p[2])) return;
    const [d, az] = distBear(la, lo, p[1], p[2]); if (d > rangeKm * 1000 || d < 150) return;
    const [vis, v] = sees(vs, d, az, p[3]);
    out.push({ id: 'p' + i, kind: 'peak', name: p[0], volcano: !!p[4], est: !!p[5], elev: p[3], d, az, v, vis,
      score: v * 172 * 1.6 + p[3] / 400 - d / 40000 + (i < 497 ? 1.2 : 0) });
  });
  data.water.lakes.forEach((w, i) => {
    const R = LAKE_RANGE(w[1]), near = box(R + Math.sqrt(w[1]) * 2), r = w[3]; if (!near(r[0], r[1])) return;
    const ring = [], hidden = []; let best = Infinity;
    for (let k = 0; k < r.length; k += 2) {
      const [d, az] = distBear(la, lo, r[k], r[k + 1]), [vis, v] = sees(vs, d, az, w[2], .0008);
      best = Math.min(best, d); const q = { d, az, v, vis }; ring.push(q); if (!vis) hidden.push(q);
    }
    if (best > R * 1000) return;
    const seen = ring.filter(q => q.vis), use = seen.length > 1 ? seen : hidden.length ? hidden : ring, az = midAz(use);
    out.push({ id: 'l' + i, kind: 'lake', name: w[0], area: w[1], elev: w[2], d: best, az, v: median(use.map(q => q.v)), vis: seen.length > 1, ring,
      score: 2 + Math.log10(w[1] + .1) * 2 - best / 10000 });
  });
  const rv = new Map(), nr = box(RIVER_KM);
  data.water.rivers.forEach(w => {
    const r = w[2], line = []; let any = false;
    for (let k = 0; k < r.length; k += 2) {
      if (!nr(r[k], r[k + 1])) { line.push(null); continue; }
      const [d, az] = distBear(la, lo, r[k], r[k + 1]); if (d > RIVER_KM * 1000 || d < 40) { line.push(null); continue; }
      const [vis, v] = sees(vs, d, az, t.h(r[k], r[k + 1]), .001); line.push({ d, az, v, vis }); any = true;
    }
    if (!any) return;
    const g = rv.get(w[0]) || { lines: [], len: 0 }; g.lines.push(line); g.len += w[1]; rv.set(w[0], g);
  });
  for (const [name, g] of rv) {
    // Small rivers can only be made out close up.
    const lim = Math.min(RIVER_KM, 1.5 + g.len / 10) * 1000; g.lines = g.lines.map(l => l.map(q => q && q.d < lim ? q : null));
    const all = g.lines.flat().filter(Boolean); if (!all.length) continue;
    const seen = all.filter(q => q.vis), use = seen.length > 1 ? seen : all;
    const n = use.reduce((a, b) => b.d < a.d ? b : a);
    // Label the part of the river near its closest visible point.
    const grp = use.filter(q => Math.abs(diff(q.az, n.az)) < 12 && q.d < n.d * 2 + 500);
    out.push({ id: 'r' + name, kind: 'river', name, len: g.len, d: n.d, az: midAz(grp), v: median(grp.map(q => q.v)), vis: seen.length > 1, lines: g.lines,
      score: 1.5 + Math.log10(g.len + 1) - n.d / 5000 });
  }
  const seaSeen = new Set(), runs = seaRuns(vs, seaNames);
  for (const r of runs) { seaSeen.add(r.name); out.push(r); }
  data.water.bays.forEach((b, i) => {
    if (seaSeen.has(b[0])) return;
    const lim = Math.min(45, 12 + Math.sqrt(b[2]) * 2 + (/gulf/i.test(b[0]) ? 25 : 0)), nb = box(lim), pts = [];
    for (let k = 0; k < b[3].length; k += 2) if (nb(b[3][k], b[3][k + 1])) {
      const [d, az] = distBear(la, lo, b[3][k], b[3][k + 1]); if (d > lim * 1000 || d < 40) continue;
      const [vis, v] = sees(vs, d, az, 0, .0008); pts.push({ d, az, v, vis });
    }
    if (!pts.length) return;
    const seen = pts.filter(q => q.vis), use = seen.length ? seen : pts;
    out.push({ id: 'b' + i, kind: 'sea', sub: b[1], name: b[0], d: Math.min(...use.map(q => q.d)), az: midAz(use), v: median(use.map(q => q.v)), vis: !!seen.length,
      score: 2.5 - Math.min(...use.map(q => q.d)) / 12000 });
  });
  return out;
}

// Sectors of the view where open water with a given name can be seen.
export function seaRuns(vs, names) {
  const { D, nd, la, lo } = vs, per = new Map();
  for (let a = 0; a < NA; a += 2) {
    const az = a * 360 / NA; let m = -9; const got = new Map();
    for (let k = 0; k < nd; k++) {
      const i = a * nd + k;
      if (vs.sea[i] === 1 && vs.ang[i] >= m - 1e-6 && D[k] > 150) {
        const p = dest(la, lo, az, D[k]), n = names.at(p[0], p[1]), g = got.get(n);
        if (g) { g.n++; g.top = vs.ang[i]; g.far = D[k]; } else got.set(n, { a, n: 1, near: D[k], low: vs.ang[i], top: vs.ang[i], far: D[k] });
      }
      m = vs.max[i];
    }
    for (const [n, g] of got) if (g.n > 2) (per.get(n) || per.set(n, []).get(n)).push(g);
  }
  const out = [];
  for (const [n, list] of per) {
    const runs = []; let cur = null;
    for (const g of list) { if (cur && g.a - cur[cur.length - 1].a <= 12) cur.push(g); else runs.push(cur = [g]); }
    if (runs.length > 1 && runs[0][0].a + NA - runs[runs.length - 1].at(-1).a <= 12) runs[0] = runs.pop().concat(runs[0]);
    runs.forEach((r, i) => {
      const from = r[0].a * 360 / NA, span = norm360((r.at(-1).a - r[0].a) * 360 / NA); if (span < 2) return;
      const mid = r[r.length >> 1];
      out.push({ id: `s${n}-${i}`, kind: 'sea', sub: 'sea', name: names.names[n][0], alt: names.names[n][1], from, span, cells: r,
        d: Math.min(...r.map(g => g.near)), far: Math.max(...r.map(g => g.far)), az: mid.a * 360 / NA, v: mid.top, vis: true, score: 6 + span / 60 });
    });
  }
  // An island-dotted view splits one sea into many sectors; keep the two widest.
  const seen = {}; return out.sort((a, b) => b.span - a.span).filter(r => (seen[r.name] = (seen[r.name] || 0) + 1) <= 2);
}

// Rotation from device axes to earth axes (east, north, up), W3C order Z-X'-Y''.
// Returns the camera's right, up and forward vectors for a given screen rotation.
export function cameraAxes(alpha, beta, gamma, screenAngle = 0) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD, s = screenAngle * RAD;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g), c = Math.cos(s), n = Math.sin(s);
  const x = [cA * cG - sA * sB * sG, cG * sA + cA * sB * sG, -cB * sG], y = [-cB * sA, cA * cB, sB], z = [cA * sG + cG * sA * sB, sA * sG - cA * cG * sB, cB * cG];
  return { right: x.map((v, i) => c * v - n * y[i]), up: x.map((v, i) => n * v + c * y[i]), fwd: z.map(v => -v), top: y };
}
export const azOf = v => norm360(Math.atan2(v[0], v[1]) / RAD);
// Pinhole projection. v is the tangent of the elevation angle; null when behind the camera.
export function project(cam, az, v, f, cx, cy) {
  const e = Math.sin(az * RAD), n = Math.cos(az * RAD), d = q => q[0] * e + q[1] * n + q[2] * v, z = d(cam.fwd);
  return z < .05 ? null : [cx + f * d(cam.right) / z, cy - f * d(cam.up) / z];
}
