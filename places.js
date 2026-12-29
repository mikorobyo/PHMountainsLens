// Offline place search over towns, barangays, landmarks, peaks and lakes.
import { distBear } from './core.js';
export const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/\bmt\b/g, 'mount').replace(/\bsta\b/g, 'santa').replace(/\bsto\b/g, 'santo').replace(/\bbrgy\b/g, 'barangay').replace(/z/g, 's'); // Legaspi and Legazpi
export class Places {
  constructor(j, data) {
    this.towns = j.towns; const T = i => j.towns[i][0], town = t => t[1] ? `${t[0]}, ${t[1]}` : t[0]; this.near = [];
    const L = this.list = [], add = (name, kind, where, la, lo, w, ctx = where) => L.push({ name, kind, where, la, lo, w, n: ' ' + fold(name), c: ' ' + fold(ctx) });
    for (const t of j.towns) add(t[0], t[5] ? 'City' : 'Town', t[1], t[2], t[3], (t[5] ? 6 : 5) + Math.log10(t[4] + 10) / 4, t[1] + (t[5] ? ' city' : ''));
    for (const m of j.marks) add(m[0], j.kinds[m[1]], 'near ' + T(m[2]), m[3], m[4], 3.5, town(j.towns[m[2]]) + ' ' + j.kinds[m[1]]);
    data.peaks.forEach((p, i) => add(p[0], p[4] ? 'Volcano' : 'Mountain top', this.townAt(p[1], p[2]), p[1], p[2], i < 497 ? 3.4 : 2.5));
    for (const b of j.brgy) add(b[0], 'Barangay or district', town(j.towns[b[1]]), b[2], b[3], 1, town(j.towns[b[1]]) + ' barangay');
    this.areas = L.filter(p => p.kind === 'City' || p.kind === 'Town' || p.kind.startsWith('Barangay'));
  }
  nearest(list, la, lo) { const c = Math.cos(la * Math.PI / 180); let b, m = 1e9; for (const p of list) { const d = (p[2] ?? p.la) - la, e = ((p[3] ?? p.lo) - lo) * c, q = d * d + e * e; if (q < m) { m = q; b = p; } } return b; }
  townAt(la, lo) { return 'near ' + this.nearest(this.towns, la, lo)[0]; }
  // "Rawis, Legazpi, Albay" for a GPS position, or empty when far from anywhere named.
  describe(la, lo) { const p = this.nearest(this.areas, la, lo); return p && distBear(la, lo, p.la, p.lo)[0] < 8000 ? p.where ? `${p.name}, ${p.where.split(', ')[0]}` : p.name : ''; }
  search(q, max = 30) {
    const f = fold(q), w = f.split(' ').filter(Boolean); if (!w.length || f.length < 2) return [];
    const out = [];
    for (const p of this.list) {
      let s = p.w, inName = 0, ok = true;
      for (const t of w) { if (p.n.includes(' ' + t)) inName++; else if (!p.c.includes(' ' + t)) { ok = false; break; } }
      if (!ok || !inName) continue;
      if (p.n === ' ' + f) s += 6; else if (p.n.startsWith(' ' + f)) s += 3; else if (p.n.startsWith(' ' + w[0])) s += 1.5;
      out.push([s + inName / w.length * 3 - p.n.length / 60, p]);
    }
    return out.sort((a, b) => b[0] - a[0]).slice(0, max).map(x => x[1]);
  }
}
