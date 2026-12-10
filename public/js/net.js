// Networks that block some music services (UAE mobile networks have blocked
// supabase.co, and Apple's catalogue / Deezer have failed the same way on phones).
// When a service can't be reached directly, Strand asks for it through its relay on
// netlify.app (CONFIG.supabaseRelay). Only these hosts go through the relay; it is
// not an open proxy. A blocked host is remembered on this device for a day, then
// tried directly again.
import CONFIG from '../config.js';
import { jsonp } from './util.js';

const RELAY = (CONFIG.supabaseRelay || '').replace(/\/+$/, '');
const HOSTS = {
  'itunes.apple.com': 'itunes',
  'rss.applemarketingtools.com': 'applerss',
  'api.deezer.com': 'deezer',
  'lrclib.net': 'lrclib',
  'sponsor.ajay.app': 'sponsorblock',
  'audio-ssl.itunes.apple.com': 'itpreview',
  'cdnt-preview.dzcdn.net': 'dzpreview',
  'e-cdns-images.dzcdn.net': 'dzimages',
  'cdn-images.dzcdn.net': 'dzimages2',
  ...Object.fromEntries([1, 2, 3, 4, 5].map(n => [`is${n}-ssl.mzstatic.com`, `mz${n}`])),
  ...Object.fromEntries([...'0123456789abcdef'].map(c => [`cdns-preview-${c}.dzcdn.net`, `dzp${c}`])),
};
const KEY = 'strand:blockedHosts';
const DAY = 864e5;
let blocked = {};
try { blocked = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
const hostOf = u => { try { return new URL(u).host; } catch { return ''; } };
export const canRelay = u => !!(RELAY && HOSTS[hostOf(u)]);
export const isBlocked = u => { const t = blocked[hostOf(u)]; return !!t && Date.now() - t < DAY; };
export function markBlocked(u) {
  const h = hostOf(u); if (!HOSTS[h] || isBlocked(u)) return;
  blocked[h] = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(blocked)); } catch {}
  console.info('[strand] using the relay for', h);
}
export function viaRelay(u) {
  if (!canRelay(u)) return u;
  const x = new URL(u);
  return `${RELAY}/x/${HOSTS[x.host]}${x.pathname}${x.search}`;
}
// The address to use now: the relay if this host is known to be blocked here.
export const best = u => (canRelay(u) && isBlocked(u) ? viaRelay(u) : u);
export const blockedHosts = () => Object.keys(blocked).filter(h => Date.now() - blocked[h] < DAY);

// fetch(): direct first; if the connection fails (not an HTTP error), once more via the relay.
export async function netFetch(u, opts) {
  if (canRelay(u) && isBlocked(u)) return fetch(viaRelay(u), opts);
  try { return await fetch(u, opts); }
  catch (e) {
    if (!canRelay(u)) throw e;
    const r = await fetch(viaRelay(u), opts);
    if (!r.ok) throw e;              // the relay can't help either: report the original failure
    markBlocked(u);
    return r;
  }
}
// JSONP (script tag): same idea. A silently dropped connection only shows up as a
// timeout, so the direct try is kept short when the relay can take over.
export async function netJsonp(u, timeout = 12000) {
  if (canRelay(u) && isBlocked(u)) return jsonp(viaRelay(u), timeout);
  try { return await jsonp(u, canRelay(u) ? Math.min(timeout, 7000) : timeout); }
  catch (e) {
    if (!canRelay(u)) throw e;
    const d = await jsonp(viaRelay(u), timeout);
    markBlocked(u);
    return d;
  }
}

// Pictures (cover art) that fail to load: retry them through the relay.
if (typeof document !== 'undefined') {
  document.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.relayed || !canRelay(img.src)) return;
    img.dataset.relayed = '1';
    img.src = viaRelay(img.src);
  }, true);
}
