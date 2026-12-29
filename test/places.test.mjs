import test from 'node:test'; import assert from 'node:assert/strict'; import { Places } from '../places.js'; import { J } from './scene.mjs';
const p = new Places(J('data/places.json'), { peaks: J('data/peaks.json') }), top = q => p.search(q)[0], close = (r, la, lo) => assert.ok(r && Math.hypot(r.la - la, r.lo - lo) < .06, JSON.stringify(r));
test('towns, common spellings and provinces', () => { close(top('tagaytay'), 14.1, 120.94); close(top('Legaspi City'), 13.14, 123.74); close(top('Baguio'), 16.41, 120.59); close(top('sagada mountain province'), 17.08, 120.9); close(top('Sta. Cruz Laguna'), 14.28, 121.42); });
test('landmarks and peaks', () => { close(top('mines view park'), 16.42, 120.63); close(top('Fort Santiago'), 14.595, 120.97); close(top('mt apo'), 6.99, 125.27); close(top('picnic grove tagaytay') || top('tagaytay picnic grove'), 14.12, 120.99); });
test('barangay with its town', () => { const r = top('rawis legazpi'); assert.match(r.where, /Legazpi/); });
test('names a GPS position', () => assert.match(p.describe(14.1, 120.939), /Tagaytay/));
test('nonsense finds nothing', () => assert.equal(p.search('zzqxy').length, 0));
