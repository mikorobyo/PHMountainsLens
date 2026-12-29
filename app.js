import * as C from './core.js';
import { Votes } from './match.js';
import { Places } from './places.js';
const $ = i => document.getElementById(i), cv = $('view'), g = cv.getContext('2d'), video = $('video'), { RAD, NA } = C;
const COLOR = { peak: '#ffffff', lake: '#5fd4ff', river: '#5ff0d0', sea: '#3f9dff' };
const INK = { peak: '#0d2529', lake: '#00263a', river: '#00302a', sea: '#ffffff' };
const PRESETS = [['Tagaytay ridge', 'Taal Lake', 14.0950, 120.9415, 165], ['Manila Baywalk', 'Bataan across the bay', 14.5725, 120.9830, 265], ['Legazpi Boulevard', 'Mayon and Albay Gulf', 13.1420, 123.7520, 330],
  ['Davao waterfront', 'Mount Apo', 7.0650, 125.6150, 257], ['Tops, Cebu City', 'Mactan and Bohol', 10.3780, 123.8710, 130], ['Baler beach', 'Pacific Ocean', 15.7600, 121.5680, 90],
  ['Cardona, Rizal', 'Laguna de Bay', 14.4860, 121.2280, 130], ['Marawi lakeshore', 'Lake Lanao', 7.9960, 124.2830, 165]];

const DEF = { peak: true, lake: true, river: true, sea: true, hidden: false, outline: true, auto: true, range: 100, eye: 2, fov: 64 };
let set = { ...DEF }; try { Object.assign(set, JSON.parse(localStorage.phmLens || '{}')); } catch { /* storage blocked */ }
const save = () => { try { localStorage.phmLens = JSON.stringify(set); } catch { /* storage blocked */ } };

let data, terrain, seaNames, vs, sky, tex, targets = [], pos = null, posName = '', posAcc = 0, camOn = false, stream = null, W = 0, H = 0, dpr = 1, watch = null, job = 0;
// View state. Manual: yaw and pitch. Sensors: rel (orientation) plus off (compass offset).
const view = { yaw: 170, pitch: 0, zoom: 1 };
const sen = { on: false, abs: null, rel: null, off: null, comp: null, dPitch: 0, locked: false, mode: 'compass', acc: null, n: 0 };
let hits = [], shown = new Set(), dirty = true;

// ---------- data
async function tile(k) {
  const r = await fetch(`tiles/${k}.png`); if (!r.ok) throw Error('Terrain download failed');
  const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bm, 0, 0); bm.close?.();
  return C.decode(x.getImageData(0, 0, 256, 256).data);
}
const json = async u => { const r = await fetch(u); if (!r.ok) throw Error('Download failed: ' + u); return r.json(); };
let places = null; // loads after the terrain, because only search and place names need it
const placesReady = () => placesReady.p ||= json('data/places.json').then(async j => { await ready; places = new Places(j, data); placeText(); return places; }).catch(e => { placesReady.p = null; throw e; });
const ready = (async () => {
  const [ix, peaks, water, seas] = await Promise.all(['tiles/index.json', 'data/peaks.json', 'data/water.json', 'data/seas.json'].map(json));
  terrain = new C.Terrain(ix, tile); data = { peaks, water }; seaNames = new C.SeaNames(seas);
})();
ready.catch(() => {});

async function goTo(la, lo, name, { yaw, acc } = {}) {
  if (!C.inBounds(la, lo)) { say('That spot is outside the Philippines, which is all this prototype covers.', 6000); return false; }
  const my = ++job;
  try {
    say('Loading terrain…'); await ready;
    await terrain.load(la, lo, 150, n => my === job && say(`Loading terrain… ${n}`));
    if (my !== job) return true;
    pos = [la, lo]; posName = name; posAcc = acc || 0; compute(); votes = new Votes();
    if (yaw != null) { view.yaw = yaw; view.pitch = 0; }
    say(''); placeText(); placesReady().catch(() => {}); return true;
  } catch (e) { if (my === job) say('Could not load terrain. Check your connection and try again.', 8000); return false; }
}
function compute() {
  vs = C.viewshed(terrain, pos[0], pos[1], set.eye, 150); sky = C.skyline(vs); retarget(); paintTexture(); dirty = true; placeText();
}
function retarget() { targets = C.findTargets(vs, terrain, data, seaNames, set.range); dirty = true; }
function placeText() {
  const at = posName === 'My location' && places && pos ? places.describe(...pos) : ''; $('placeName').textContent = at ? `Near ${at}` : posName;
  $('placeSub').textContent = vs ? `${Math.round(vs.h0 - set.eye)} m elevation${posAcc ? `, GPS ±${Math.round(posAcc)} m` : ''}` : '';
}

// ---------- drawn landscape (used without the camera). Vertical axis is the tangent of elevation.
const T0 = .55, T1 = -.35, TH = 900, TW = NA * 2;
function paintTexture() {
  tex ||= document.createElement('canvas'); tex.width = TW; tex.height = TH; const x = tex.getContext('2d'), y = v => (T0 - v) / (T0 - T1) * TH;
  x.clearRect(0, 0, TW, TH);
  for (let a = 0; a < NA; a++) {
    let m = T1; const nx = (a + 1) % NA;
    for (let k = 0; k < vs.nd; k++) {
      const i = a * vs.nd + k, v = vs.max[i]; if (v <= m) continue;
      const D = vs.D[k], t = 1 - Math.exp(-D / 38000), s = vs.sea[i];
      // light from the west: compare with the neighbouring direction
      const l = s ? 0 : Math.max(-14, Math.min(14, (vs.max[nx * vs.nd + k] - v) * 2600 / (1 + D / 15000)));
      const c = s ? [[18, 96, 128], [120, 178, 200]] : [[52, 98, 62], [150, 180, 196]], q = j => c[0][j] + (c[1][j] - c[0][j]) * t + l | 0;
      x.fillStyle = `rgb(${q(0)},${q(1)},${q(2)})`; const b = y(m) + 1, h = y(v); x.fillRect(a * 2, h, 2, Math.max(1, b - h)); m = v;
    }
  }
}

// ---------- sensors
function onOrient(e) {
  if (e.alpha == null && e.beta == null) return;
  const abs = e.type === 'deviceorientationabsolute';
  if (abs) { sen.abs = e.alpha; if (!sen.relSeen) sen.rel = e; } else { sen.rel = e; sen.relSeen = true; }
  sen.on = true; if (e.type === 'deviceorientation' || !sen.relSeen) sample(e, abs);
  dirty = true;
}
function sample(e) {
  const d = pos ? C.declination(...pos) : -2.3; let off = null;
  if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassAccuracy >= 0) { // iOS
    const c = C.cameraAxes(e.alpha, e.beta, e.gamma); sen.acc = e.webkitCompassAccuracy;
    // The heading describes the phone's top edge, so it is unreliable once that edge points at the sky.
    if (Math.hypot(c.top[0], c.top[1]) > .35 || sen.comp == null && e.beta < 90) off = e.webkitCompassHeading - C.azOf(c.top) + d;
  } else if (sen.abs != null) off = (e.alpha - sen.abs) + d;
  else if (e.absolute) off = d;
  if (off == null) return;
  if (sen.comp == null) sen.comp = off; else sen.comp += C.diff(off, sen.comp) * (++sen.n < 40 ? .15 : .03);
  if (!sen.locked) sen.off = sen.comp;
}
async function startSensors() {
  const D = window.DeviceOrientationEvent; if (!D) return false;
  if (D.requestPermission) { try { if (await D.requestPermission() !== 'granted') return false; } catch { return false; } }
  addEventListener('deviceorientation', onOrient); addEventListener('deviceorientationabsolute', onOrient); return true;
}
let cam = null;
function camera() {
  if (sen.on && sen.rel) {
    const r = sen.rel, c = C.cameraAxes(r.alpha || 0, r.beta || 0, r.gamma || 0, screen.orientation?.angle ?? window.orientation ?? 0);
    if (cam) for (const k of ['right', 'up', 'fwd']) { const o = cam[k], n = c[k], w = Math.hypot(...n.map((v, i) => v - o[i])) > .15 ? .7 : .3; c[k] = n.map((v, i) => o[i] + (v - o[i]) * w); const l = Math.hypot(...c[k]); c[k] = c[k].map(v => v / l); }
    cam = c; return cam;
  }
  return cam = null;
}
const heading = () => cam ? C.norm360(C.azOf(cam.fwd) + (sen.off || 0)) : C.norm360(view.yaw);

// ---------- drawing
function focal() {
  if (camOn && video.videoWidth) {
    const vw = video.videoWidth, vh = video.videoHeight; return Math.max(vw, vh) / 2 / Math.tan(set.fov * RAD / 2) * Math.max(W / vw, H / vh);
  }
  return Math.max(W, H) / 2 / Math.tan(set.fov * RAD / 2) * view.zoom;
}
// One projection for everything: tilts and rolls with the camera, or a level view when drawing the landscape.
function projector() {
  const f = focal();
  if (cam && camOn) { const o = sen.off || 0; return (az, v) => C.project(cam, az - o, v + sen.dPitch, f, W / 2, H / 2); }
  const y = heading(), p = cam ? Math.max(-.5, Math.min(.5, Math.tan(Math.asin(Math.max(-.9, Math.min(.9, cam.fwd[2])))))) - sen.dPitch : view.pitch;
  return (az, v) => { const d = C.diff(az, y) * RAD; if (Math.abs(d) > 1.4) return null; const c = Math.cos(d); return [W / 2 + f * Math.tan(d), H * .5 + f * (p - v / c)]; };
}
function resize() { dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; dirty = true; }

function landscape(P) {
  const s = g.createLinearGradient(0, 0, 0, H * .62); s.addColorStop(0, '#6db3d6'); s.addColorStop(1, '#e4eff0'); g.fillStyle = s; g.fillRect(0, 0, W, H);
  if (!tex) return;
  const yaw = heading(), f = focal(), st = 3;
  for (let x = 0; x < W; x += st) {
    const d = Math.atan((x + st / 2 - W / 2) / f), az = C.norm360(yaw + d / RAD), top = P(az, T0), bot = P(az, T1); if (!top) continue;
    const u = Math.min(TW - 1, az / 360 * TW | 0); g.drawImage(tex, u, 0, 1, TH, x, top[1], st, bot[1] - top[1]);
    if (bot[1] < H) { g.fillStyle = '#34623e'; g.fillRect(x, bot[1] - 1, st, H - bot[1] + 1); }
  }
}
function path(pts, P, ok) {
  let pen = false; g.beginPath();
  for (const q of pts) { const p = q && ok(q) ? P(q.az, q.v) : null; if (!p || Math.abs(p[0]) > 5 * W || Math.abs(p[1]) > 5 * H) { pen = false; continue; } pen ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); pen = true; }
}
function outline(P) {
  const pts = [], h = heading(); for (let i = -300; i <= 300; i++) { const a = ((Math.round(h * 4) + i) % NA + NA) % NA; pts.push({ az: a / 4, v: sky[a] }); }
  path(pts, P, () => true); g.lineJoin = 'round'; g.strokeStyle = '#0008'; g.lineWidth = 4; g.stroke(); g.strokeStyle = '#ffd23f'; g.lineWidth = 2; g.stroke();
}
function water(list, P) {
  for (const t of list) {
    if (!t.vis || !(t.lines || t.ring)) continue; g.strokeStyle = COLOR[t.kind]; g.lineWidth = t.kind === 'river' ? 2.5 : 2; g.lineJoin = 'round';
    for (const l of t.lines || [t.ring]) { path(l, P, q => q.vis); g.stroke(); }
  }
}
const allowed = () => targets.filter(t => set[t.kind] && (t.vis || set.hidden));
const km = d => d < 950 ? `${Math.round(d / 50) * 50} m` : d < 9950 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 1000)} km`;
const sub = t => t.kind === 'peak' ? `${t.elev.toLocaleString('en')} m, ${km(t.d)}` : t.alt ? t.alt : km(t.d);

function labels(P) {
  const c = [], hd = heading(); hits = [];
  for (const t of allowed()) {
    let az = t.az, v = t.v;
    if (t.span != null && t.span > 20) { // wide water: keep the label inside the view
      const m = t.from + t.span / 2, half = t.span / 2 - 4; az = C.norm360(m + Math.max(-half, Math.min(half, C.diff(hd, m))));
      v = t.cells.reduce((a, b) => Math.abs(C.diff(b.a / 4, az)) < Math.abs(C.diff(a.a / 4, az)) ? b : a).top;
    }
    const p = P(az, v); if (!p || p[0] < 4 || p[0] > W - 4 || p[1] < 0 || p[1] > H) continue;
    c.push({ t, x: p[0], y: p[1], s: t.score + (shown.has(t.id) ? 1 : 0) - (t.vis ? 0 : 6) });
  }
  c.sort((a, b) => b.s - a.s); const boxes = [], now = new Set(), top = 74, bottom = H - 84; let n = 0; const count = { peak: 0, lake: 0, river: 0, sea: 0 }, max = { peak: W < 600 ? 9 : 16, lake: 4, river: 4, sea: 4 };
  const draw = [];
  for (const q of c) {
    const { t } = q; if (count[t.kind] >= max[t.kind]) continue;
    g.font = '600 14px system-ui,sans-serif'; const nm = t.name.length > 28 ? t.name.slice(0, 27) + '…' : t.name, w1 = g.measureText(nm).width; g.font = '13px system-ui,sans-serif'; const s2 = sub(t) + (t.vis ? '' : ', hidden');
    const w = Math.max(w1, g.measureText(s2).width) + 16, h = 40, x = Math.max(6, Math.min(W - w - 6, q.x - w / 2)), up = t.kind === 'peak'; let ok = null;
    for (let r = 0; r < 6 && !ok; r++) {
      const y = up ? Math.min(q.y, bottom) - 30 - h - r * 46 : Math.max(q.y, top) + 16 + r * 46; if (y < top || y + h > bottom) continue;
      if (!boxes.some(b => x < b.x + b.w + 5 && x + w + 5 > b.x && y < b.y + b.h + 4 && y + h + 4 > b.y)) ok = { x, y, w, h };
    }
    if (!ok) continue; boxes.push(ok); count[t.kind]++; n++; now.add(t.id); draw.push({ ...q, ...{ b: ok, nm, s2, up } }); hits.push({ ...ok, t });
  }
  for (const q of draw) { // leader lines first, so no line crosses a label
    const y = q.up ? q.b.y + q.b.h : q.b.y; g.strokeStyle = '#0009'; g.lineWidth = 3; g.beginPath(); g.moveTo(q.x, y); g.lineTo(q.x, q.y); g.stroke();
    g.strokeStyle = COLOR[q.t.kind]; g.lineWidth = 1.5; g.stroke(); g.fillStyle = COLOR[q.t.kind]; g.beginPath(); g.arc(q.x, q.y, 3.5, 0, 7); g.fill();
  }
  for (const { t, b, nm, s2 } of draw) {
    g.globalAlpha = t.vis ? .95 : .6; g.fillStyle = COLOR[t.kind]; g.beginPath(); g.roundRect ? g.roundRect(b.x, b.y, b.w, b.h, 7) : g.rect(b.x, b.y, b.w, b.h); g.fill(); g.globalAlpha = 1;
    g.fillStyle = INK[t.kind]; g.font = '600 14px system-ui,sans-serif'; g.fillText(nm, b.x + 8, b.y + 17); g.font = '13px system-ui,sans-serif'; g.fillText(s2, b.x + 8, b.y + 33);
  }
  shown = now;
}
const DIR = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], dir = a => DIR[Math.round(a / 45) % 8];
function frame() {
  requestAnimationFrame(frame); if (!dirty) return; dirty = false;
  const before = cam?.fwd; camera(); if (cam && before && Math.hypot(...cam.fwd.map((v, i) => v - before[i])) > 1e-4) dirty = true; // keep easing
  g.setTransform(dpr, 0, 0, dpr, 0, 0); const P = projector();
  if (camOn) g.clearRect(0, 0, W, H); else landscape(P);
  if (!vs) return;
  if (camOn && set.outline) outline(P);
  water(allowed(), P); if ($('start').hidden) labels(P);
  const h = Math.round(heading()) % 360; $('headingT').textContent = `${h}° ${dir(h)}`; $('mode').textContent = cam ? { compass: 'Compass', match: 'Skyline matched', hand: 'Set by hand' }[sen.mode] : 'Drawn view';
}

// ---------- hints
let hintT; function say(s, ms) { clearTimeout(hintT); $('hint').textContent = s; $('hint').hidden = !s; if (ms) hintT = setTimeout(() => $('hint').hidden = true, ms); }

// ---------- camera and location
async function openCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    video.srcObject = stream; video.hidden = false; await video.play(); camOn = true; tries = 0; if (sen.mode === 'hand') $('bAlign').hidden = false;
  } catch { camOn = false; closeCamera(); }
  $('bCam').setAttribute('aria-pressed', camOn); dirty = true; return camOn;
}
function closeCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; video.hidden = true; camOn = false; $('bAlign').hidden = true; $('bCam').setAttribute('aria-pressed', false); dirty = true; }
document.addEventListener('visibilitychange', () => { if (!document.hidden && camOn) openCamera(); });
// Joins a request already in progress, so the browser is never asked twice at once.
let asking = null, cancel = () => {};
const gps = () => asking ||= locate().finally(() => asking = null);
function locate() {
  return new Promise(res => {
    cancel = () => res('');
    if (!navigator.geolocation) return res('unavailable'); if (watch != null) navigator.geolocation.clearWatch(watch); let first = true;
    watch = navigator.geolocation.watchPosition(async p => {
      const { latitude: a, longitude: b, accuracy: acc } = p.coords;
      if (!first && pos && C.distBear(...pos, a, b)[0] < Math.max(40, acc * .5)) return;
      const f = first; first = false; const ok = await goTo(a, b, 'My location', { acc }); if (f) res(ok ? '' : 'outside'); if (!ok) stopGps();
    }, e => { if (first) { res(e.code === 1 ? 'denied' : 'failed'); stopGps(); } }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
  });
}
function stopGps() { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; cancel(); }

const HELP = {
  denied: 'Location is blocked, so the browser will not ask again. In Chrome, tap the icon to the left of the web address, open Permissions, and allow Location. Also check that Location is on in your phone settings, and allowed for Chrome.',
  failed: 'No location fix. Check that Location is on in your phone settings, or try outdoors.', unavailable: 'This browser cannot share your location.',
  dismissed: 'The location request was closed. Tap Start or Use GPS to be asked again.', outside: 'You are outside the Philippines, which is all this prototype covers. Choose a viewpoint below.' };
const permission = async () => { try { return await navigator.permissions.query({ name: 'geolocation' }); } catch { return null; } };
// The browser reports "denied" both when blocked and when the prompt was just closed.
async function why(e) { return HELP[e === 'denied' && (await permission())?.state === 'prompt' ? 'dismissed' : e] || HELP.failed; }
const showLoc = s => { $('err').textContent = $('locErr').textContent = s; };
async function askOnLoad() {
  const p = await permission();
  if (p) p.onchange = async () => { if (p.state === 'granted' && watch == null) { showLoc(''); const e = await gps(); if (e) showLoc(await why(e)); else if ($('places').open) $('places').close(); } };
  const e = await gps(); if (e) showLoc(await why(e));
}
function enter() { $('start').hidden = true; $('bar').hidden = $('tools').hidden = false; dirty = true; }
$('go').onclick = async () => {
  $('err').textContent = ''; $('go').disabled = true;
  const s = startSensors(); // must be called directly from the tap on iOS
  const loc = watch != null && posName === 'My location' ? Promise.resolve('') : gps(); // not after the camera: a waiting camera prompt would hold it up
  const [okS, okC] = await Promise.all([s, openCamera()]); enter(); if (posName !== 'My location') say('Finding your location…');
  const g1 = await loc; $('go').disabled = false;
  if (g1) { closeIfNoSensors(); say(''); showLoc(await why(g1)); return $('places').showModal(); }
  if (!okS || !sen.on) { closeIfNoSensors(); return say('No motion sensors here. Drag to look around.', 7000); }
  if (sen.off == null) return say('No compass reading. Drag until the outline matches the skyline.', 9000);
  say(okC ? set.auto ? 'Turn slowly along the skyline to line the labels up.' : 'Drag to line the yellow outline up with the real skyline.' : 'Camera unavailable, so this shows a drawn landscape.', 9000);
};
// A live camera behind a view that cannot follow the phone would be misleading.
function closeIfNoSensors() { if (!sen.on) closeCamera(); }
$('browse').onclick = () => { enter(); $('places').showModal(); };
$('bCam').onclick = async () => {
  if (camOn) return closeCamera();
  const ok = sen.on || await startSensors().then(() => new Promise(r => setTimeout(() => r(sen.on), 700)));
  if (!ok) return say('This device has no motion sensors, so labels cannot follow the camera.', 6000);
  if (!await openCamera()) say('The camera is blocked or missing. Check the site permissions in your browser.', 7000);
};
// From a hand alignment, start matching again around what the person set.
$('bAlign').onclick = () => { sen.mode = 'compass'; votes = new Votes(); set.auto = true; save(); $('bAlign').hidden = true; dirty = true; say('Turn slowly along the skyline.', 6000); };
$('bReset').onclick = () => { sen.locked = false; sen.off = sen.comp; sen.dPitch = 0; sen.mode = 'compass'; votes = new Votes(); $('bAlign').hidden = true; dirty = true; $('settings').close(); say('Using the compass again.', 3000); };

// ---------- skyline matching, in a worker so the view stays smooth
let votes = new Votes(), worker = null, busy = false, lastFwd = null, lastT = 0, tries = 0, shot = null;
function lookForSkyline() {
  const now = performance.now(), fwd = cam?.fwd, speed = fwd && lastFwd ? Math.hypot(...fwd.map((v, i) => v - lastFwd[i])) / C.RAD / Math.max(.05, (now - lastT) / 1000) : 99; lastFwd = fwd; lastT = now;
  if (!set.auto || !camOn || !fwd || !vs || busy || sen.mode === 'hand' || sen.off == null || speed > 12 || Math.abs(fwd[2]) > .5 || !video.videoWidth || document.hidden) return;
  if (!worker) { try { worker = new Worker('match-worker.js', { type: 'module' }); } catch { set.auto = false; return; } worker.onerror = () => { set.auto = false; busy = false; }; }
  const k = 640 / Math.max(video.videoWidth, video.videoHeight), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
  shot ||= document.createElement('canvas'); shot.width = w; shot.height = h; const x = shot.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0, w, h);
  const rgba = x.getImageData(0, 0, w, h).data, az = C.azOf(fwd), my = votes; busy = true;
  worker.onmessage = e => {
    busy = false; const r = e.data; if (r.error || my !== votes || sen.mode === 'hand') return; const a = votes.add(r, az); tries++;
    if (!a) { if (sen.mode === 'compass' && tries === 6) say(r.flat ? 'The skyline here is too flat to match. Drag to line it up.' : 'Turn slowly along the skyline to match it, or drag to line it up.', 7000); return; }
    if (Math.abs(a.zoom - 1) > .03) { set.fov = Math.max(40, Math.min(90, 2 * Math.atan(Math.tan(set.fov * RAD / 2) / a.zoom) / RAD)); syncSet(); save(); }
    if (sen.mode !== 'match') say('Matched to the skyline.', 2500);
    sen.off = a.off; sen.dPitch = a.dPitch; sen.locked = true; sen.mode = 'match'; votes = new Votes(); dirty = true;
  };
  // Wide search until matched. Afterwards only small corrections for sensor drift.
  worker.postMessage({ rgba, w, h, sky, cam: { fwd: cam.fwd, right: cam.right, up: cam.up }, off: sen.off, f: 320 / Math.tan(set.fov * RAD / 2), range: sen.mode === 'match' ? 6 : 25 }, [rgba.buffer]);
}
setInterval(lookForSkyline, 600);

// ---------- touch: drag to look around or align, pinch to zoom or match the lens, tap a label
const ptr = new Map(); let moved = 0, pinch = 0;
cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) moved = 0; pinch = 0; };
cv.onpointermove = e => {
  const o = ptr.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch); pinch = d; return; }
  if (moved < 6) return; const f = focal(), a = dx / f / RAD;
  if (cam) { sen.off = (sen.off || 0) - a; sen.dPitch -= dy / f; sen.locked = true; sen.mode = 'hand'; votes = new Votes(); $('bAlign').hidden = !camOn; } else { view.yaw -= a; view.pitch = Math.max(-.4, Math.min(.5, view.pitch + dy / f)); }
  dirty = true;
};
cv.onpointerup = cv.onpointercancel = e => {
  ptr.delete(e.pointerId); pinch = 0; if (e.type !== 'pointerup' || moved > 8) return;
  const h = hits.find(b => e.clientX > b.x - 4 && e.clientX < b.x + b.w + 4 && e.clientY > b.y - 4 && e.clientY < b.y + b.h + 4); if (h) card(h.t);
};
function zoom(k) { if (camOn) { set.fov = Math.max(40, Math.min(90, set.fov / k)); syncSet(); save(); } else view.zoom = Math.max(.7, Math.min(8, view.zoom * k)); dirty = true; }
cv.onwheel = e => { e.preventDefault(); zoom(Math.exp(-e.deltaY / 500)); };
addEventListener('keydown', e => { if (cam || document.querySelector('dialog[open]')) return; const k = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (k) { view.yaw += k / view.zoom; dirty = true; } });

// ---------- panels
const KIND = t => t.kind === 'peak' ? t.volcano ? 'Volcano' : 'Mountain' : t.kind === 'sea' ? { bay: /gulf/i.test(t.name) ? 'Gulf' : 'Bay', strait: 'Strait' }[t.sub] || (/gulf/i.test(t.name) ? 'Gulf' : /bay/i.test(t.name) ? 'Bay' : /strait/i.test(t.name) ? 'Strait' : 'Sea') : t.kind[0].toUpperCase() + t.kind.slice(1);
function card(t) {
  const d = $('card'); d.querySelector('h2').textContent = t.name;
  $('cardSub').textContent = KIND(t) + (t.alt === 'Pacific Ocean' ? ', part of the Pacific Ocean' : t.alt ? `, part of the ${t.alt}` : '') + (t.vis ? '' : '. Hidden behind terrain from here');
  const rows = [['Distance', km(t.d) + (t.kind === 'peak' ? '' : ' to the nearest point')], ['Direction', `${Math.round(t.az)}° ${dir(t.az)}`]];
  if (t.elev != null) rows.unshift([t.kind === 'lake' ? 'Water level' : 'Elevation', `${t.elev.toLocaleString('en')} m${t.est ? ' (from terrain data)' : ''}`]);
  if (t.area) rows.push(['Area', `${t.area < 10 ? t.area : Math.round(t.area)} km²`]); if (t.len) rows.push(['Mapped length', `${Math.round(t.len)} km`]);
  d.querySelector('dl').replaceChildren(...rows.flatMap(([a, b]) => { const x = document.createElement('dt'), y = document.createElement('dd'); x.textContent = a; y.textContent = b; return [x, y]; })); d.showModal();
}
function row(name, small, color, fn) {
  const b = document.createElement('button'), n = document.createElement('span'), s = document.createElement('small'); n.textContent = name; s.textContent = small;
  if (color) { const i = document.createElement('i'); i.style.background = color; if (color === '#ffffff') i.style.boxShadow = '0 0 0 2px #0d2529 inset'; b.append(i); } b.append(n, s); b.onclick = fn; return b;
}
$('bList').onclick = () => {
  const l = allowed().sort((a, b) => a.d - b.d), el = $('items');
  if (l.length) el.replaceChildren(...l.map(t => row(t.name, `${km(t.d)}, ${dir(t.az)}${t.vis ? '' : ', hidden'}`, COLOR[t.kind], () => { $('list').close(); if (!cam) { view.yaw = t.az; view.pitch = 0; dirty = true; } card(t); })));
  else el.textContent = vs ? 'Nothing named is in view from here. Turn on hidden things in Settings.' : 'Choose a place first.';
  $('list').showModal();
};
const COORD = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/;
$('presets').append(...PRESETS.map(p => row(p[0], p[1], '', () => { $('places').close(); stopGps(); goTo(p[2], p[3], p[0], { yaw: p[4] }); })));
$('place').onclick = () => { $('q').value = ''; search(); $('places').showModal(); };
$('gps').onclick = async () => { showLoc('Finding your location…'); const e = await gps(); showLoc(e ? await why(e) : ''); if (!e) $('places').close(); };
// Face whatever stands out most, since a place has no direction of its own.
async function goPlace(p) {
  $('places').close(); stopGps(); if (!await goTo(p.la, p.lo, p.name)) return;
  const t = targets.filter(t => t.vis && t.kind === 'peak').sort((a, b) => b.score - a.score)[0] || targets.find(t => t.vis); if (t) { view.yaw = t.az; view.pitch = 0; dirty = true; }
  if (cam) say(`Labels are for ${p.name}. If you are elsewhere, pick a closer place.`, 6000);
}
async function search() {
  const q = $('q').value.trim(), el = $('found'); $('suggest').hidden = !!q; if (!q) return el.replaceChildren();
  if (!places) { el.textContent = 'Loading places…'; try { await placesReady(); } catch { el.textContent = 'Could not load the place list. Check your connection and try again.'; return; } if ($('q').value.trim() !== q) return; }
  const l = places.search(q);
  if (l.length) el.replaceChildren(...l.map(p => row(p.name, p.where ? `${p.kind}, ${p.where}` : p.kind, '', () => goPlace(p)))); else el.textContent = 'No match. Try the town name, or a nearby landmark.';
}
$('q').oninput = search; $('searchForm').onsubmit = e => { e.preventDefault(); $('found').querySelector('button')?.click(); };
$('bSet').onclick = () => { syncSet(); $('settings').showModal(); };
function syncSet() {
  for (const k of ['peak', 'lake', 'river', 'sea', 'hidden', 'outline', 'auto']) $(k).checked = set[k];
  for (const k of ['range', 'eye', 'fov']) $(k).value = set[k]; $('rangeO').textContent = `${set.range} km`; $('eyeO').textContent = `${set.eye} m`; $('fovO').textContent = `${Math.round(set.fov)}°`;
}
for (const k of ['peak', 'lake', 'river', 'sea', 'hidden', 'outline', 'auto']) $(k).onchange = e => { set[k] = e.target.checked; save(); dirty = true; if (k === 'auto') votes = new Votes(); };
for (const k of ['range', 'eye', 'fov']) { $(k).oninput = e => { set[k] = +e.target.value; syncSet(); dirty = true; }; $(k).onchange = () => { save(); if (vs && k !== 'fov') k === 'eye' ? compute() : retarget(); }; }

// ---------- boot
addEventListener('resize', resize); resize(); syncSet(); requestAnimationFrame(frame);
const at = COORD.exec(new URLSearchParams(location.search).get('at') || '');
if (at) { enter(); goTo(+at[1], +at[2], `${at[1]}, ${at[2]}`, { yaw: +(new URLSearchParams(location.search).get('yaw') || 0) }); }
else { goTo(PRESETS[2][2], PRESETS[2][3], PRESETS[2][0], { yaw: PRESETS[2][4] }); askOnLoad(); } // a real view behind the start screen while the browser asks for location
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
