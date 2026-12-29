import { matchSkyline } from './match.js';
onmessage = e => { try { postMessage(matchSkyline(e.data)); } catch (x) { postMessage({ ok: false, error: String(x) }); } };
