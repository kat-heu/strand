// YouTube / YouTube Music via the official IFrame Player API.
// The player must stay visible (YouTube API terms); it lives in the Now Playing panel.
// Ads are shown by YouTube as usual — we don't (and can't legitimately) strip them.
import { settings, cacheGet, cacheSet, emit } from '../store.js';
import { segmentsFor, segmentAt, LABELS } from './sponsorblock.js';
import { log } from '../log.js';
import { decodeEntities, coverage } from '../util.js';
import { ytFetch, googleActive } from './google.js';
import { cloudEnabled, currentUser, supabaseBase, supabaseKey, accessToken } from '../cloud.js';
import { norm } from '../util.js';

// Song → YouTube video matches shared by everyone using Strand (table song_matches),
// so each song is only searched once across all users — Google allows ~100 searches a day.
const matchKey = t => (norm(t.artist).split(' ').slice(0, 4).join(' ') + '|' + norm(t.title)).slice(0, 200);
async function sharedGet(t) {
  if (!cloudEnabled() || !currentUser()) return null;
  try {
    const tok = await accessToken();
    const r = await fetch(`${supabaseBase()}/rest/v1/song_matches?select=video_id,score&key=eq.${encodeURIComponent(matchKey(t))}`, { headers: { apikey: supabaseKey(), Authorization: 'Bearer ' + tok } });
    if (!r.ok) return null;
    const [row] = await r.json();
    return row ? { id: row.video_id, score: row.score } : null;
  } catch { return null; }
}
async function sharedPut(t, m) {
  if (!cloudEnabled() || !currentUser()) return;
  try {
    const tok = await accessToken();
    await fetch(`${supabaseBase()}/rest/v1/song_matches?on_conflict=key`, { method: 'POST', headers: { apikey: supabaseKey(), Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ key: matchKey(t), video_id: m.id, score: m.score }) });
  } catch {}
}

let apiReady;
function loadApi() {
  return apiReady ??= new Promise((res, rej) => {
    if (window.YT?.Player) return res(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); res(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiReady = null; rej(new Error('YouTube API failed to load')); };
    document.head.append(s);
  });
}

// Search costs 100 quota units per call (default quota: 10,000/day) — results are cached.
export async function ytSearch(q, max = 5) {
  const d = await ytFetch('search', { part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: max, q });
  return d.items.filter(i => i.id?.videoId).map(i => ({
    videoId: i.id.videoId,
    title: decodeEntities(i.snippet.title),
    channel: decodeEntities(i.snippet.channelTitle),
    thumb: i.snippet.thumbnails?.high?.url || i.snippet.thumbnails?.default?.url,
  }));
}

function isoDur(s = '') {
  const m = s.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 0;
}
// videos.list items → tracks
export function ytVideosToTracks(items) {
  return items.filter(v => v.snippet).map(v => ytToTrack({
    videoId: v.id, title: decodeEntities(v.snippet.title), channel: decodeEntities(v.snippet.videoOwnerChannelTitle || v.snippet.channelTitle || ''),
    thumb: v.snippet.thumbnails?.high?.url || v.snippet.thumbnails?.medium?.url, durationMs: isoDur(v.contentDetails?.duration),
  }));
}

export function ytToTrack(v) {
  // "Artist - Title (Official Video)" is the common pattern; "Artist - Topic" channels are auto-generated.
  let artist = v.channel.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  let title = v.title;
  const m = v.title.match(/^(.+?)\s[-–—]\s(.+)$/);
  if (m) { artist = m[1].trim(); title = m[2].trim(); }
  title = title.replace(/\s*[([](official|lyric|music|audio|video|visuali[sz]er|hd|4k)[^)\]]*[)\]]/gi, '').trim();
  return {
    key: 'yt:' + v.videoId,
    title, artist, album: '',
    artwork: v.thumb || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    durationMs: v.durationMs || 0,
    origin: 'youtube',
    ids: { youtube: v.videoId },
  };
}

export function createYouTube(ctx) {
  let player = null, playerReady = null, loadToken = 0;
  const host = () => document.getElementById('media-yt');

  // SponsorBlock: skip creator-sponsored parts of the current video (not YouTube's ads).
  let sb = { id: null, segs: [], skipped: new Set() }, sbTimer = null;
  function sponsorStart(id) {
    clearInterval(sbTimer); sbTimer = null;
    sb = { id, segs: [], skipped: new Set() };
    if (!settings.sponsorBlock) return;
    segmentsFor(id).then(segs => {
      if (sb.id !== id || !segs.length) return;
      sb.segs = segs;
      log('SponsorBlock', segs.map(s => `${s.category} ${s.start.toFixed(0)}–${s.end.toFixed(0)}s`));
      sbTimer = setInterval(sponsorCheck, 250);
    });
  }
  function sponsorCheck() {
    if (!settings.sponsorBlock || !player?.getPlayerState || player.getPlayerState() !== 1) return;
    const pos = player.getCurrentTime?.() || 0, dur = player.getDuration?.() || 0;
    const s = segmentAt(sb.segs, pos, sb.skipped);
    if (!s) return;
    sb.skipped.add(s.uuid);
    emit('toast', 'Skipped ' + (LABELS[s.category] || 'segment') + ' (SponsorBlock)');
    log('SponsorBlock skipped', { category: s.category, from: Math.round(pos), to: Math.round(s.end) });
    if (dur && s.end >= dur - 1) { clearInterval(sbTimer); sbTimer = null; ctx.onEnded(); }   // runs to the end: next song
    else player.seekTo(s.end, true);
  }

  async function ensure(videoId) {
    if (playerReady) return playerReady;
    const YT = await loadApi();
    const mount = document.createElement('div');
    host().replaceChildren(mount);
    playerReady = new Promise((res, rej) => {
      player = new YT.Player(mount, {
        width: '100%', height: '100%', videoId,
        playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => res(player),
          onStateChange: e => { if (e.data === YT.PlayerState.ENDED) ctx.onEnded(); },
          onError: e => ctx.onError(new Error('YouTube error ' + e.data + (e.data === 150 || e.data === 101 ? ' (embedding disabled for this video)' : ''))),
        },
      });
      setTimeout(() => rej(new Error('YouTube player timed out')), 15000);
    });
    playerReady.catch(() => { playerReady = null; });
    return playerReady;
  }

  async function resolve(t) {
    if (t.ids?.youtube) return { id: t.ids.youtube, score: null };
    const cached = cacheGet('yt', t.key);
    if (cached) return cached;
    const shared = await sharedGet(t);
    if (shared) { cacheSet('yt', t.key, shared); return shared; }
    const want = { title: t.title, artist: t.artist };
    const res = await ytSearch(`${t.artist} ${t.title} audio`, 5);
    let best = null, score = 0;
    for (const v of res) {
      const sc = 0.6 * coverage(want.title, v.title) +
                 0.4 * Math.max(coverage(want.artist, v.channel), coverage(want.artist, v.title)) +
                 (/topic$/i.test(v.channel) ? 0.05 : 0);
      if (sc > score) { score = sc; best = v; }
    }
    if (!best || score < 0.5) throw new Error('no good YouTube match');
    const out = { id: best.videoId, score: Math.min(1, score) };
    cacheSet('yt', t.key, out);
    sharedPut(t, out);
    return out;
  }

  return {
    name: 'youtube',
    label: 'YouTube Music',
    host,
    available: () => true,
    canPlay: t => !!(t.ids?.youtube || settings.youtubeKey || googleActive()),
    // Find the YouTube match ahead of time (cached), so the song starts instantly later.
    prepare: t => { resolve(t).catch(() => {}); },
    async load(t) {
      const my = ++loadToken;
      const { id, score } = await resolve(t);
      const fresh = !playerReady;
      await ensure(id);
      if (my !== loadToken) return { score };
      if (!fresh) player.loadVideoById(id);
      else player.playVideo();
      sponsorStart(id);
      return { score };
    },
    play: () => player?.playVideo(),
    pause: () => player?.pauseVideo(),
    seek: ms => player?.seekTo(ms / 1000, true),
    setVolume: v => player?.setVolume?.(Math.round(v * 100)),
    position: () => (player?.getCurrentTime?.() || 0) * 1000,
    duration: () => (player?.getDuration?.() || 0) * 1000,
    isPlaying: () => player?.getPlayerState?.() === 1,
    stop: () => { loadToken++; clearInterval(sbTimer); sbTimer = null; sb = { id: null, segs: [], skipped: new Set() }; try { player?.stopVideo(); } catch {} },
  };
}
