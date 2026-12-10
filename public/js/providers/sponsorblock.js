// SponsorBlock (https://sponsor.ajay.app): community-submitted time ranges inside YouTube
// videos — creators' own sponsor reads, self-promotion, "like and subscribe" requests and
// the non-music parts of music videos. Strand's YouTube player jumps over them with its
// normal seek.
//
// This does NOT touch YouTube's own advertisements: those are run by YouTube's player
// and are shown as usual.
//
// Privacy: only the first 4 characters of the video ID's SHA-256 hash are sent
// (SponsorBlock's k-anonymity endpoint); the matching video is picked out here.
import { netFetch } from '../net.js';

const API = 'https://sponsor.ajay.app/api/skipSegments/';
export const CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'music_offtopic'];
export const LABELS = { sponsor: 'sponsor segment', selfpromo: 'self-promotion', interaction: 'subscribe reminder', music_offtopic: 'non-music part' };
const cache = new Map();             // videoId → Promise<segments>

async function hashPrefix(id) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return [...new Uint8Array(buf)].slice(0, 2).map(b => b.toString(16).padStart(2, '0')).join('');
}

// → [{ start, end, category, uuid }] in seconds, sorted; [] when there are none or the lookup fails.
export function segmentsFor(videoId) {
  if (!videoId) return Promise.resolve([]);
  if (!cache.has(videoId)) {
    cache.set(videoId, (async () => {
      const q = new URLSearchParams({ categories: JSON.stringify(CATEGORIES), actionTypes: JSON.stringify(['skip']) });
      const r = await netFetch(API + (await hashPrefix(videoId)) + '?' + q);
      if (r.status === 404) return [];
      if (!r.ok) throw new Error('SponsorBlock ' + r.status);
      const hit = (await r.json()).find(v => v.videoID === videoId);
      return (hit?.segments || [])
        .filter(s => s.actionType === 'skip' && CATEGORIES.includes(s.category) && s.segment?.[1] > s.segment?.[0])
        .map(s => ({ start: +s.segment[0], end: +s.segment[1], category: s.category, uuid: s.UUID }))
        .sort((a, b) => a.start - b.start);
    })().catch(() => { cache.delete(videoId); return []; }));
  }
  return cache.get(videoId);
}

// The segment to skip at `pos` (seconds), if any: inside it, not within its last 0.2
// second, and not skipped already during this play.
export function segmentAt(segments, pos, skipped) {
  return segments.find(s => pos >= s.start && pos < s.end - 0.2 && !skipped.has(s.uuid)) || null;
}
