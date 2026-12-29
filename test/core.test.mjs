import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import zlib from 'node:zlib';
import * as C from '../core.js';
const J = f => JSON.parse(fs.readFileSync(new URL('../' + f, import.meta.url)));
function png(k) { // minimal decoder for 8-bit RGB
  const b = fs.readFileSync(new URL(`../tiles/${k}.png`, import.meta.url)), id = []; assert.equal(b[25], 2);
  for (let p = 8; p < b.length;) { const n = b.readUInt32BE(p); if (b.toString('latin1', p + 4, p + 8) === 'IDAT') id.push(b.subarray(p + 8, p + 8 + n)); p += 12 + n; }
  const r = zlib.inflateSync(Buffer.concat(id)), o = new Uint8Array(256 * 256 * 4), w = 768; let pr = new Uint8Array(w);
  for (let y = 0, p = 0; y < 256; y++) { const f = r[p++], c = new Uint8Array(w);
    for (let i = 0; i < w; i++) { const a = i > 2 ? c[i - 3] : 0, u = pr[i], l = i > 2 ? pr[i - 3] : 0, q = a + u - l, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - l);
      c[i] = r[p++] + [0, a, u, a + u >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : l][f]; }
    for (let x = 0; x < 256; x++) for (let j = 0; j < 3; j++) o[(y * 256 + x) * 4 + j] = c[x * 3 + j]; pr = c; }
  return C.decode(o);
}
const data = { peaks: J('data/peaks.json'), water: J('data/water.json') }, sea = new C.SeaNames(J('data/seas.json')), ter = new C.Terrain(J('tiles/index.json'), png);
async function look(la, lo, eye = 2) { await ter.load(la, lo, 150); const vs = C.viewshed(ter, la, lo, eye, 150); return C.findTargets(vs, ter, data, sea, 100); }
const seen = (t, n) => t.find(x => x.name === n && x.vis), near = (a, b, e) => assert.ok(Math.abs(C.diff(a, b)) < e, `${a} vs ${b}`);

test('upright phone looks where the compass says', () => {
  for (const h of [0, 90, 215]) { const c = C.cameraAxes(360 - h, 90, 0); near(C.azOf(c.fwd), h, .01); assert.ok(c.up[2] > .999); }
  const l = C.cameraAxes(0, 0, -90, 90); near(C.azOf(l.fwd), 90, .01); assert.ok(l.up[2] > .999, 'landscape, screen up is up'); // top edge north, screen facing west
  const p = C.project(C.cameraAxes(0, 90, 0), 10, .1, 1000, 500, 500); assert.ok(p[0] > 500 && p[1] < 500);
  near(C.azOf(C.cameraAxes(0, 100, 0).fwd), 0, .01); assert.ok(C.cameraAxes(0, 100, 0).fwd[2] > 0, 'tilting back looks up');
});
test('distance and bearing', () => { const [d, b] = C.distBear(14, 121, ...C.dest(14, 121, 63, 40000)); assert.ok(Math.abs(d - 40000) < 1); near(b, 63, .01); });
test('Legazpi: Mayon and Albay Gulf', async () => { const t = await look(13.142, 123.752), m = seen(t, 'Mayon'); assert.ok(m); near(m.az, 330, 2); assert.ok(m.v > .15); assert.ok(seen(t, 'Albay Gulf')); });
test('Tagaytay: Taal Lake', async () => { const l = seen(await look(14.095, 120.9415), 'Taal Lake'); assert.ok(l); assert.ok(Math.abs(C.diff(l.az, 170)) < 60, l.az); });
test('Manila Bay from the seawall, no ocean through Bataan', async () => { const t = await look(14.5725, 120.983), b = seen(t, 'Manila Bay'); assert.ok(b); near(b.az, 260, 40); });
test('Baler faces the Philippine Sea, part of the Pacific', async () => { const s = seen(await look(15.76, 121.568), 'Philippine Sea'); assert.equal(s?.alt, 'Pacific Ocean'); near(s.az, 90, 60); });
test('Zambales coast faces the West Philippine Sea', async () => { const s = seen(await look(15.33, 119.965), 'West Philippine Sea'); assert.ok(s); near(s.az, 270, 60); });
test('Marawi: Lake Lanao; Cardona: Laguna de Bay', async () => { assert.ok(seen(await look(7.996, 124.283), 'Lake Lanao')); assert.ok(seen(await look(14.486, 121.228), 'Laguna de Bay')); });
test('Davao: Mount Apo', async () => { const a = seen(await look(7.065, 125.615), 'Mount Apo'); assert.ok(a); near(a.az, 257, 2); });
test('Cagayan de Oro bridge: the river', async () => assert.ok(seen(await look(8.4790, 124.6410, 8), 'Cagayan de Oro River') || seen(await look(8.4790, 124.6410, 8), 'Cagayan River')));
test('a peak behind a higher ridge is hidden', async () => { const t = await look(14.5725, 120.983); assert.ok(t.some(x => x.kind === 'peak' && !x.vis)); });
test('no open sea inland: Laguna shore, Makati, Baguio', async () => { for (const p of [[14.486, 121.228], [14.556, 121.024], [16.41, 120.6]]) { await ter.load(...p, 150); ter.h(...p); assert.equal(ter.sea, false); } assert.ok(!(await look(14.486, 121.228)).some(x => x.sub === 'sea' && x.vis && x.d < 5000)); });
