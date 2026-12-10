import { h, fmt, debounce, b64urlEncode, b64urlDecode, jsonp } from './util.js';
const songs = n => `${n.toLocaleString()} song${n === 1 ? '' : 's'}`;
import { startUpdates, checkForUpdate, currentVersion, androidShell, androidUpdate, APK_URL } from './webupdate.js';
import { logLines, clearLog, log } from './log.js';
import { initLocal, addLocalFiles, removeLocal, localPlaylist, isLiveBlob, isLocalHere, LOCAL_ID, uploadMissing, notUploaded } from './local.js';
import { cloudMusicOn, showCloudCovers } from './cloudmusic.js';
import { initItunes, itunesData, itunesPlaylist, syncItunesXml, syncFromComputer, forgetItunes, desktopItunes, ALL_ID } from './itunes.js';
import { buildMixes, savedMix, smartShuffle } from './mixes.js';
import { freeSearch, audiusTrending, jamendoOn, jamendoPopular } from './providers/freemusic.js';
import { askText, askConfirm, showText } from './ui.js';
import { I, SERVICES } from './icons.js';
import { settings, setSetting, fromConfig, setOwnKey, library, saveLibrary, isLiked, toggleLike, on, emit, clearCaches } from './store.js';
import * as catalog from './catalog.js';
import * as P from './player.js';
import { fetchLyrics, activeIndex } from './lyrics.js';
import { startVisualizer } from './visualizer.js';
import { parseLink, importLink } from './importer.js';
import {
  spotifyLogin, spotifyLogout, spotifyConnected, handleSpotifyCallback, redirectUri,
  spotifyPlaylists, spApi, spToTrack, playlistTotal, isPhone, takeSpotifyWake,
} from './providers/spotify.js';
import { appleConfigured, appleAuthorized, appleAuthorize, appleUnauthorize, appleInit } from './providers/apple.js';
import { ytSearch, ytToTrack } from './providers/youtube.js';
import { googleActive, finishGoogleRedirect } from './providers/google.js';
import { ACCOUNTS, ORDER, anyLinked, remoteCollection, clearRemoteCache, isSavedScPlaylist, removeSoundCloudPlaylist } from './accounts.js';
import * as cloud from './cloud.js';
import { viaRelay, blockedHosts } from './net.js';

// Spotify only allows http://127.0.0.1 loopback redirects — normalise "localhost".
if (location.hostname === 'localhost') {
  location.replace(location.href.replace('//localhost', '//127.0.0.1'));
}

const $ = id => document.getElementById(id);
const main = $('main');

// ---------------------------------------------------------------- toast/menu
let toastT;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3800);
}
on('toast', toast);

const menu = $('menu');
function showMenu(anchor, items, head) {
  menu.replaceChildren(...items.map(it => {
    if (it === '-') return h('hr');
    if (it.group) return h('div', { class: 'sub' }, it.group.map(g => h('button', { onClick: () => { hideMenu(); g.onClick(); } }, g.label)));
    return h('button', { onClick: () => { hideMenu(); it.onClick(); } }, h('span', { html: it.icon || '' }), it.label);
  }));
  menu.hidden = false;
  if (matchMedia('(max-width: 760px)').matches) {
    // Phones: a bottom action sheet instead of a floating menu
    menu.classList.add('sheet'); menu.style.left = menu.style.top = '';
    if (head) menu.prepend(h('div', { class: 'sheet-head' }, head.art ? h('img', { src: head.art, alt: '' }) : null, h('div', {}, h('b', {}, head.title), h('span', {}, head.sub || ''))));
    menu.prepend(h('div', { class: 'sheet-grip' }));
    menu.append(h('button', { class: 'sheet-cancel', onClick: hideMenu }, 'Cancel'));
    document.body.classList.add('menu-open');
    return;
  }
  menu.classList.remove('sheet');
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, top: anchor.y, bottom: anchor.y, right: anchor.x };
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = Math.min(r.right - mw, innerWidth - mw - 8); x = Math.max(8, x);
  let y = r.bottom + 6; if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  menu.style.left = x + 'px'; menu.style.top = y + 'px';
}
function hideMenu() { menu.hidden = true; document.body.classList.remove('menu-open'); }
document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target)) hideMenu(); });

// ---------------------------------------------------------------- helpers
const img = (src, cls = '', alt = '') => src && !(src.startsWith('blob:') && !isLiveBlob(src)) ? h('img', { src, class: cls, alt, width: 300, height: 300, decoding: 'async', loading: 'lazy' }) : h('div', { class: 'ph ' + cls, html: I.disc });
const svcDot = name => h('span', { class: 'svc', style: { background: SERVICES[name]?.color || 'var(--dim)' }, title: SERVICES[name]?.label });

function shareUrl(t) {
  const payload = { t: t.title, a: t.artist, al: t.album, ar: t.artwork, d: t.durationMs, o: t.origin, i: t.ids };
  const base = (settings.shareBase || (location.origin + location.pathname.replace(/[^/]*$/, ''))).replace(/#.*$/, '');
  return base + '#/t/' + b64urlEncode(JSON.stringify(payload));
}
async function copy(text, msg = 'Link copied') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { showText('Copy this link', text, 'Select the link and copy it.'); }
}

function trackMenu(anchor, t) {
  const items = [
    { label: 'Play next', icon: I.queue, onClick: () => { P.playNext(t); toast('Playing next'); } },
    { label: 'Add to queue', icon: I.plus, onClick: () => { P.addToQueue(t); toast('Added to queue'); } },
    { label: isLiked(t) ? 'Remove from Liked' : 'Add to Liked', icon: I.heart, onClick: () => toggleLike(t) },
    '-',
    { label: 'Add to playlist…', icon: I.library, onClick: () => playlistPicker(anchor, t) },
    { label: 'Share smart link', icon: I.share, onClick: () => copy(shareUrl(t)) },
  ];
  if (t.artistId) items.push({ label: 'Go to artist', icon: I.search, onClick: () => go(`#/artist/${t.artistId}`) });
  else items.push({ label: 'Find artist', icon: I.search, onClick: () => go(`#/search/${encodeURIComponent(t.artist)}`) });
  if (t.albumId) items.push({ label: 'Go to album', icon: I.disc.replace(/40/g, '18'), onClick: () => go(`#/album/${t.albumId}`) });
  if (t.ids?.local) items.push('-', { label: 'Remove from My music', icon: I.trash, onClick: async () => { if (await askConfirm(`Remove “${t.title}”?`, { message: 'It’s removed from Strand on all your devices (and from your Strand cloud). The original file on your phone or computer isn’t touched.', okLabel: 'Remove', danger: true })) { await removeLocal(t); toast('Removed'); if (location.hash === '#/playlist/' + LOCAL_ID) route(); } } });
  showMenu(anchor, items, { title: t.title, sub: t.artist, art: t.artwork });
}
function playlistPicker(anchor, t) {
  const add = pl => {
    if (pl.tracks.some(x => x.key === t.key)) return toast('Already in ' + pl.name);
    pl.tracks.push(t); saveLibrary(); toast('Added to ' + pl.name);
  };
  showMenu(anchor, [
    { label: 'New playlist', icon: I.plus, onClick: async () => {
      const name = await askText('New playlist', { value: 'My playlist', okLabel: 'Create' }); if (!name) return;
      const pl = newPlaylist(name, []); add(pl);
    } },
    ...(library.playlists.length ? ['-', { group: library.playlists.map(pl => ({ label: pl.name, onClick: () => add(pl) })) }] : []),
  ]);
}
// Pick music files from this device and add them to "My music" (and your Strand cloud).
function pickLocalFiles() {
  const input = h('input', { type: 'file', multiple: true, accept: 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.aiff', style: { display: 'none' } });
  input.addEventListener('change', async () => {
    const files = [...input.files]; input.remove();
    if (!files.length) return;
    toast(`Adding ${files.length} file${files.length === 1 ? '' : 's'}…`);
    try {
      const r = await addLocalFiles(files, (n, total, name, step) => { if (n && n < total) toast(`${step === 'upload' ? 'Uploading' : 'Adding'} songs… ${n} of ${total}`); });
      toast([r.added && `Added ${songs(r.added)}`, r.uploaded && 'saved to your cloud — they play on all your devices', r.skipped && `${r.skipped} already added`, r.ignored && `${r.ignored} weren’t music files`, r.uploadError && `not uploaded: ${r.uploadError}`].filter(Boolean).join(' · ') || 'Nothing added');
      go('#/playlist/' + LOCAL_ID);
    } catch (e) { toast('Couldn’t add those files: ' + (e?.message || e)); }
  });
  document.body.append(input);
  input.click();
}

function newPlaylist(name, tracks, extra = {}) {
  const pl = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, tracks, created: Date.now(), ...extra };
  library.playlists.unshift(pl); saveLibrary();
  return pl;
}

const touch = matchMedia('(hover: none)');
// Song lists. Long lists (playlists with thousands of songs) are "virtualized":
// only the rows on screen (plus a small buffer) exist in the page, and they are
// swapped as you scroll, so a 5,000-song playlist is as smooth as a 20-song one.
const VIRTUAL_FROM = 120, ROW_H = 56, ROW_BUFFER = 12;
function trackRows(list, { compact = false, showArt = true, numbers = false } = {}) {
  const wrap = h('div', { class: 'tracks' + (compact ? ' compact' : '') });
  const playingKey = () => P.state.track?.key;
  const makeRow = (t, i) => {
    const liked = isLiked(t);
    const like = h('button', { class: 'icon-btn' + (liked ? ' on' : ''), title: 'Like', html: liked ? I.heartFill : I.heart, onClick: e => { e.stopPropagation(); toggleLike(t); const on = isLiked(t); like.className = 'icon-btn' + (on ? ' on' : ''); like.innerHTML = on ? I.heartFill : I.heart; } });
    const more = h('button', { class: 'icon-btn', title: 'More', html: I.more, onClick: e => { e.stopPropagation(); trackMenu(more, t); } });
    const titleEl = h('div', { class: 'title' }, t.explicit ? h('span', { class: 'badge-e' }, 'E') : null, t.title);
    const artistEl = h('div', { class: 'artist' }, t.origin && t.origin !== 'catalog' ? svcDot(t.origin) : null,
      // On touch screens a tap snaps to nearby links, so rows keep artist names as text
      // there (the ⋯ menu still has "Go to artist").
      t.artistId && !touch.matches ? h('a', { href: `#/artist/${t.artistId}`, onClick: e => e.stopPropagation() }, t.artist) : t.artist);
    const row = compact
      ? h('div', { class: 'row', 'data-key': t.key }, img(t.artwork), h('div', { style: { minWidth: 0 } }, titleEl, artistEl), h('div', { class: 'dur' }, fmt(t.durationMs)), more)
      : h('div', { class: 'row', 'data-key': t.key },
          h('div', { class: 'num' }, h('span', {}, numbers ? (t.trackNumber || i + 1) : i + 1), h('button', { html: I.play, title: 'Play', onClick: e => { e.stopPropagation(); P.playQueue(list, i); } })),
          showArt ? img(t.artwork) : h('span'),
          h('div', { style: { minWidth: 0 } }, titleEl, artistEl),
          h('div', { class: 'album' }, t.albumId && !touch.matches ? h('a', { href: `#/album/${t.albumId}`, onClick: e => e.stopPropagation() }, t.album) : t.album),
          h('div', { class: 'dur' }, t.durationMs ? fmt(t.durationMs) : ''),
          h('div', { class: 'acts' }, like, more));
    if (t.key === playingKey()) row.classList.add('playing');
    if (!showArt && !compact) row.classList.add('noart');
    row.addEventListener('dblclick', () => P.playQueue(list, i));
    // Touch screens have no hover/double-click: a single tap plays.
    if (compact || touch.matches) row.addEventListener('click', () => P.playQueue(list, i));
    row.addEventListener('contextmenu', e => { e.preventDefault(); trackMenu({ x: e.clientX, y: e.clientY }, t); });
    return row;
  };

  if (compact || list.length < VIRTUAL_FROM) {
    const frag = document.createDocumentFragment();
    list.forEach((t, i) => frag.append(makeRow(t, i)));
    wrap.append(frag);
    return wrap;
  }

  // ---- virtualized list
  wrap.classList.add('virtual');
  wrap.style.height = list.length * ROW_H + 'px';
  const rendered = new Map(); // index -> row element
  let frame = 0;
  const update = () => {
    frame = 0;
    if (!wrap.isConnected) return;
    const scroller = wrap.closest('.main') || document.scrollingElement;
    const top = wrap.getBoundingClientRect().top - (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top);
    const viewH = scroller.clientHeight || innerHeight;
    const start = Math.max(0, Math.floor(-top / ROW_H) - ROW_BUFFER);
    const end = Math.min(list.length, Math.ceil((viewH - top) / ROW_H) + ROW_BUFFER);
    for (const [i, el] of rendered) if (i < start || i >= end) { el.remove(); rendered.delete(i); }
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      if (rendered.has(i)) continue;
      const el = makeRow(list[i], i);
      el.style.top = i * ROW_H + 'px';
      rendered.set(i, el);
      frag.append(el);
    }
    wrap.append(frag);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const onScroll = () => { if (!wrap.isConnected) { stop(); return; } schedule(); };
  const scrollTarget = main;
  const stop = () => { scrollTarget.removeEventListener('scroll', onScroll); removeEventListener('resize', onScroll); };
  scrollTarget.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll, { passive: true });
  // First paint once the list is in the page.
  let tries = 0;
  const first = () => { if (wrap.isConnected) update(); else if (tries++ < 120) requestAnimationFrame(first); };
  requestAnimationFrame(first);
  wrap.refresh = schedule;
  return wrap;
}
function markPlaying(root = document) {
  const k = P.state.track?.key;
  root.querySelectorAll('.row[data-key]').forEach(r => r.classList.toggle('playing', r.dataset.key === k));
}

const likedArt = (size = 72) => h('div', { class: 'ph liked-art', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, String(size)) });
function card({ href, art, title, sub, round, onPlay, liked }) {
  const c = h('a', { class: 'card' + (round ? ' artist' : ''), href: href || 'javascript:void 0' },
    liked ? likedArt() : img(art), h('div', { class: 't' }, title), h('div', { class: 's' }, sub || ''));
  if (onPlay) c.append(h('button', { class: 'fab', html: I.play, title: 'Play', onClick: e => { e.preventDefault(); e.stopPropagation(); onPlay(); } }));
  return c;
}
const trackCard = (t, list, i) => {
  const c = card({ art: t.artwork, title: t.title, sub: t.artist, onPlay: () => P.playQueue(list, i) });
  c.addEventListener('click', e => { e.preventDefault(); P.playQueue(list, i); });
  c.addEventListener('contextmenu', e => { e.preventDefault(); trackMenu({ x: e.clientX, y: e.clientY }, t); });
  return c;
};

const loading = () => h('div', { class: 'empty' }, h('div', { class: 'spinner' }));
const errorBox = (e, retry) => h('div', { class: 'empty' }, h('h3', {}, 'Something went wrong'), h('div', {}, e?.message || String(e)), retry ? h('button', { class: 'btn', onClick: retry }, 'Try again') : null);

// ---------------------------------------------------------------- views
const views = {};

views.home = async v => {
  const hr = new Date().getHours();
  v.append(h('div', { class: 'eyebrow' }, 'Strand'), h('h1', {}, hr < 5 ? 'Late night listening' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'));
  if (!anyLinked()) {
    v.append(h('div', { class: 'svc-card', style: { marginTop: '22px' } },
      h('header', {}, h('h3', {}, 'Link your music accounts')),
      h('p', {}, 'Connect Spotify, Apple Music, YouTube Music or SoundCloud to see your playlists and likes here and play full-length songs. Until then, songs play as 30-second previews.'),
      h('div', { class: 'inline' }, h('a', { class: 'btn primary small', href: '#/me' }, 'Link accounts'), h('a', { class: 'btn small ghost', href: '#/import' }, 'Import a playlist link'), h('button', { class: 'btn small ghost', onClick: pickLocalFiles }, 'Add your music files'))));
  } else {
    ORDER.filter(k => ACCOUNTS[k].linked()).slice(0, 2).forEach(k =>
      v.append(renderSection(k, ACCOUNTS[k].sections[0], { limit: 6, title: [svcDot(k), `From ${ACCOUNTS[k].label}`], more: `#/me/${k}` })));
  }
  // Made for you (filled in when ready, so Home never waits for it)
  if (library.recent.length + library.liked.length >= 3) {
    const box = h('div', {}), head = h('h2', {}, 'Made for you', h('small', {}, h('a', { href: '#/mixes' }, 'All mixes')));
    v.append(head, box);
    buildMixes().then(ms => {
      if (!ms.length) { head.remove(); box.remove(); return; }
      const g = h('div', { class: 'grid' }); ms.forEach(m => g.append(mixCard(m))); box.replaceChildren(g);
    }).catch(() => { head.remove(); box.remove(); });
  }
  if (library.recent.length) {
    v.append(h('h2', {}, 'Recently played'));
    const g = h('div', { class: 'grid' }); library.recent.slice(0, 12).forEach((t, i, a) => g.append(trackCard(t, a, i))); v.append(g);
  }
  if (library.playlists.length || library.liked.length) {
    v.append(h('h2', {}, 'Your library', h('small', {}, h('a', { href: '#/library' }, 'See all'))));
    v.append(playlistGrid(6));
  }
  // Free full songs (Audius) — filled in when ready
  {
    const head = h('h2', {}, 'Free music trending', h('small', {}, h('a', { href: '#/search' }, 'Search'))), box = h('div', {});
    v.append(head, box);
    Promise.all([audiusTrending(14).catch(() => []), jamendoPopular(8).catch(() => [])]).then(([a, j]) => { const ts = []; for (let i = 0; i < Math.max(a.length, j.length); i++) { if (a[i]) ts.push(a[i]); if (i % 2 === 1 && j[i >> 1]) ts.push(j[i >> 1]); } return ts; }).then(ts => { if (!ts.length) { head.remove(); box.remove(); return; } const g = h('div', { class: 'grid' }); ts.forEach((x, i) => g.append(trackCard(x, ts, i))); box.replaceChildren(g); })
      .catch(() => { head.remove(); box.remove(); });
  }
  const chartsHead = h('h2', {}, 'Most played right now', h('small', {}, settings.country.toUpperCase()));
  v.append(chartsHead);
  const box = h('div', {}, loading()); v.append(box);
  try {
    const t = await catalog.top();
    box.replaceChildren(t.length ? (() => { const g = h('div', { class: 'grid' }); t.slice(0, 18).forEach((x, i) => g.append(trackCard(x, t, i))); return g; })() : h('div', { class: 'empty' }, 'Charts unavailable — try Search.'));
  } catch (e) { log('charts unavailable', e.message); chartsHead.remove(); box.remove(); }   // catalogue unreachable on this network: just leave it out
};

function playlistGrid(limit = Infinity) {
  const g = h('div', { class: 'grid' });
  if (library.liked.length) g.append(card({ href: '#/liked', liked: true, title: 'Liked songs', sub: songs(library.liked.length), onPlay: () => P.playQueue(library.liked, 0) }));
  library.playlists.slice(0, limit).forEach(pl => g.append(card({
    href: `#/playlist/${pl.id}`, art: pl.artwork || pl.tracks[0]?.artwork, title: pl.name,
    sub: `${pl.source ? SERVICES[pl.source]?.label + ' · ' : ''}${songs(pl.tracks.length)}`, onPlay: () => P.playQueue(pl.tracks, 0),
  })));
  return g;
}

let searchTab = 'all';
views.search = async (v, q = '') => {
  const input = h('input', { class: 'input', type: 'search', name: 'q', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Search', placeholder: 'Artists, songs, albums — or paste a link…', value: q, });
  const chips = h('div', { class: 'chips' });
  const results = h('div', {});
  v.append(h('div', { class: 'searchbar' }, h('div', { class: 'wrap' }, h('span', { html: I.search }), input), chips), results);
  const tabs = [['all', 'All'], ['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists'], ['free', 'Free music'], ['youtube', 'YouTube']];
  function drawChips() {
    chips.replaceChildren(...tabs.map(([k, l]) => h('button', { class: 'chip' + (searchTab === k ? ' on' : ''), onClick: () => { searchTab = k; drawChips(); run(input.value); } }, l)));
  }
  drawChips();
  let token = 0;
  async function run(term) {
    term = term.trim();
    const my = ++token;
    history.replaceState(null, '', '#/search' + (term ? '/' + encodeURIComponent(term) : ''));
    if (!term) {
      results.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Search everything'), h('div', {}, 'Paste a link from any service to play or import it.')));
      return;
    }
    const link = parseLink(term);
    if (link) return results.replaceChildren(linkCard(term, link));
    results.replaceChildren(loading());
    try {
      if (searchTab === 'youtube') {
        if (!settings.youtubeKey && !googleActive()) return results.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Sign in with Google to search YouTube'), h('a', { class: 'btn', href: '#/me' }, 'Link YouTube Music')));
        const vids = (await ytSearch(term, 20)).map(x => ytToTrack(x));
        if (my !== token) return;
        return results.replaceChildren(h('h2', {}, 'YouTube'), trackRows(vids));
      }
      if (searchTab === 'free') {
        const free = await freeSearch(term, 30);
        if (my !== token) return;
        return results.replaceChildren(h('h2', {}, 'Free full songs', h('small', {}, jamendoOn() ? 'Audius · Jamendo' : 'Audius')),
          h('p', { class: 'muted', style: { fontSize: '13px', marginTop: '-6px' } }, 'Independent artists who share their music for free. Plays in full inside Strand — keeps going with your phone locked.'),
          free.length ? trackRows(free) : h('div', { class: 'empty' }, 'No free songs found for that.'));
      }
      const freeP = searchTab === 'all' ? freeSearch(term, 6).catch(() => []) : null;
      // Apple's catalogue is the main search. Some networks/phones can't reach it, so
      // fall back to Spotify (if connected), then YouTube, instead of an error.
      let r, via = '';
      try { r = await catalog.search(term); }
      catch (e) {
        log('catalogue search failed — using fallback', e.message);
        let tracks = [];
        if (spotifyConnected()) { try { tracks = ((await spApi(`/search?type=track&limit=10&q=${encodeURIComponent(term)}`))?.tracks?.items || []).map(spToTrack); via = 'Spotify'; } catch {} }
        if (!tracks.length && (settings.youtubeKey || googleActive())) { try { tracks = (await ytSearch(term, 10)).map(x => ytToTrack(x)); via = 'YouTube'; } catch {} }
        if (!tracks.length) { const free = await (freeP || freeSearch(term, 12)).catch(() => []); if (free.length) { tracks = free; via = 'free music'; } }
        if (!tracks.length) throw e;
        r = { tracks, albums: [], artists: [] };
      }
      if (my !== token) return;
      const out = [];
      if (!r.tracks.length) out.push(h('div', { class: 'empty' }, h('h3', {}, 'No results'), h('div', {}, 'Try a different spelling, or the YouTube tab.')));
      if (searchTab === 'all' && r.tracks.length) {
        const topCard = h('div', { class: 'top-card' }, img(r.tracks[0].artwork), h('div', { class: 't' }, r.tracks[0].title), h('div', { class: 'muted' }, 'Song · ' + r.tracks[0].artist),
          h('div', { class: 'inline' }, h('button', { class: 'btn primary', onClick: () => P.playQueue(r.tracks, 0) }, h('span', { html: I.play }), 'Play'),
            r.tracks[0].artistId ? h('a', { class: 'btn ghost', href: `#/artist/${r.tracks[0].artistId}` }, 'Artist') : null));
        out.push(h('div', { class: 'top-result' }, h('div', {}, h('h2', { style: { marginTop: 0 } }, 'Top result'), topCard), h('div', {}, h('h2', { style: { marginTop: 0 } }, 'Songs'), trackRows(r.tracks.slice(0, 5), { compact: true }))));
      }
      if (searchTab === 'songs') out.push(h('h2', {}, 'Songs'), trackRows(r.tracks));
      if ((searchTab === 'all' || searchTab === 'artists') && r.artists.length) {
        const g = h('div', { class: 'grid' }); r.artists.forEach(a => g.append(card({ href: `#/artist/${a.id}`, art: a.artwork, title: a.name, sub: a.genre || 'Artist', round: true })));
        out.push(h('h2', {}, 'Artists'), g);
      }
      if ((searchTab === 'all' || searchTab === 'albums') && r.albums.length) {
        const g = h('div', { class: 'grid' }); r.albums.forEach(a => g.append(card({ href: `#/album/${a.id}`, art: a.artwork, title: a.title, sub: `${a.year} · ${a.artist}` })));
        out.push(h('h2', {}, 'Albums'), g);
      }
      if (via) out.unshift(h('p', { class: 'muted', style: { fontSize: '12.5px', margin: '0 0 6px' } }, `Results from ${via} — the main music catalogue isn’t reachable on this network right now.`));
      results.replaceChildren(...out);
      if (freeP && via !== 'free music') freeP.then(free => { if (my === token && free.length) results.append(h('h2', {}, 'Free full songs', h('small', {}, h('a', { href: 'javascript:void 0', onClick: () => { searchTab = 'free'; drawChips(); run(input.value); } }, 'More'))), trackRows(free.slice(0, 6), { compact: true })); });
    } catch (e) { if (my === token) results.replaceChildren(errorBox(e, () => run(input.value))); }
  }
  input.addEventListener('input', debounce(() => run(input.value), 550));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') run(input.value); });
  if (matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 30);   // no keyboard pop-up on phones
  run(q);
};

function linkCard(url, link) {
  const box = h('div', { class: 'import-box' },
    h('div', { class: 'svc-row' }, h('span', { class: 'svc-tag' }, svcDot(link.service), SERVICES[link.service].label + ' ' + (link.kind || 'link'))),
    h('div', { class: 'mono', style: { wordBreak: 'break-all' } }, url));
  const status = h('div', {});
  const btn = h('button', { class: 'btn primary', onClick: () => runImport(url, status, btn) }, h('span', { html: I.import }), 'Open / import');
  box.append(h('div', { class: 'inline' }, btn), status);
  return box;
}

async function runImport(url, status, btn) {
  if (btn) btn.disabled = true;
  const bar = h('i'); const label = h('div', { class: 'muted' }, 'Reading link…');
  status.replaceChildren(h('div', { class: 'progress-card' }, label, h('div', { class: 'meter' }, bar)));
  try {
    const res = await importLink(url, (n, total) => {
      label.textContent = total ? `Fetched ${n} of ${total} tracks…` : `Fetched ${n} tracks…`;
      if (total) bar.style.setProperty('--w', Math.round(n / total * 100) + '%');
    });
    bar.style.setProperty('--w', '100%');
    if (!res.tracks.length) throw new Error('No playable tracks found in that link');
    if (res.single && res.service === 'youtube' && settings.adFree) {
      status.replaceChildren(h('div', { class: 'progress-card' }, h('div', {}, 'Ad-free mode is on, so Strand doesn’t play from YouTube. Turn it off in Settings → Playback to play YouTube links.'),
        h('div', { class: 'inline' }, h('a', { class: 'btn small', href: '#/settings' }, 'Open Settings'))));
      return;
    }
    if (res.single) {
      P.playQueue(res.tracks, 0);
      status.replaceChildren(h('div', { class: 'progress-card' }, h('div', {}, 'Playing ', h('b', {}, res.tracks[0].title), ' — ', res.tracks[0].artist),
        h('div', { class: 'inline' }, h('button', { class: 'btn small', onClick: e => playlistPicker(e.currentTarget, res.tracks[0]) }, 'Add to playlist'))));
    } else {
      const pl = newPlaylist(res.name || 'Imported playlist', res.tracks, { source: res.service, artwork: res.artwork, url });
      status.replaceChildren(h('div', { class: 'progress-card' },
        h('div', { class: 'inline' }, h('div', { class: 'big-num' }, `${res.tracks.length}/${res.total}`), h('div', { class: 'muted' }, 'tracks imported into ', h('b', {}, pl.name))),
        h('div', { class: 'inline' }, h('a', { class: 'btn primary small', href: `#/playlist/${pl.id}` }, 'Open playlist'), h('button', { class: 'btn small', onClick: () => P.playQueue(pl.tracks, 0) }, 'Play'))));
    }
  } catch (e) {
    status.replaceChildren(h('div', { class: 'progress-card' }, h('div', {}, '⚠️ ', e.message)));
  } finally { if (btn) btn.disabled = false; }
}

views.artist = async (v, id) => {
  v.append(loading());
  const a = await catalog.artist(id);
  v.replaceChildren();
  const hero = h('div', { class: 'hero', style: { '--hero-img': `url("${a.artwork}")` } },
    a.artwork ? h('img', { class: 'hero-art round', src: a.artwork, alt: '' }) : h('div', { class: 'hero-art round ph', html: I.disc }),
    h('div', { class: 'hero-meta' }, h('div', { class: 'eyebrow' }, 'Artist' + (a.genre ? ' · ' + a.genre : '')), h('h1', {}, a.name),
      h('div', { class: 'row-actions', style: { marginTop: '6px' } },
        h('button', { class: 'btn primary', onClick: () => P.playQueue(a.songs, 0) }, h('span', { html: I.play }), 'Play'),
        h('button', { class: 'btn', onClick: () => { P.state.shuffle = true; emit('state'); P.playQueue(a.songs, Math.floor(Math.random() * a.songs.length)); } }, h('span', { html: I.shuffle }), 'Shuffle'))));
  hero.style.setProperty('--hero-img', `url("${a.artwork}")`);
  v.append(hero, h('h2', {}, 'Popular'), trackRows(a.songs.slice(0, 10)));
  const groups = [['Albums', 'Album'], ['Singles & EPs', null]];
  for (const [label, type] of groups) {
    const list = a.albums.filter(x => type ? x.type === type : x.type !== 'Album');
    if (!list.length) continue;
    const g = h('div', { class: 'grid' });
    list.forEach(al => g.append(card({ href: `#/album/${al.id}`, art: al.artwork, title: al.title, sub: `${al.year} · ${al.type}`, onPlay: async () => { const d = await catalog.album(al.id); P.playQueue(d.tracks, 0); } })));
    v.append(h('h2', {}, label), g);
  }
};

views.album = async (v, id) => {
  v.append(loading());
  const a = await catalog.album(id);
  v.replaceChildren();
  const total = a.tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
  const hero = h('div', { class: 'hero' },
    img(a.artwork, 'hero-art'),
    h('div', { class: 'hero-meta' }, h('div', { class: 'eyebrow' }, a.type || 'Album'), h('h1', {}, a.title),
      h('div', { class: 'sub' }, a.artistId ? h('a', { href: `#/artist/${a.artistId}` }, h('b', {}, a.artist)) : a.artist, ' · ' + [a.year, `${a.tracks.length} songs`, `${Math.round(total / 60000)} min`].filter(Boolean).join(' · ')),
      h('div', { class: 'row-actions', style: { marginTop: '6px' } },
        h('button', { class: 'btn primary', onClick: () => P.playQueue(a.tracks, 0) }, h('span', { html: I.play }), 'Play'),
        h('button', { class: 'btn', onClick: () => { newPlaylist(a.title, a.tracks.slice(), { artwork: a.artwork }); toast('Saved to your library'); } }, h('span', { html: I.plus }), 'Save'))));
  hero.style.setProperty('--hero-img', `url("${a.artwork}")`);
  v.append(hero, h('div', { style: { marginTop: '20px' } }, trackRows(a.tracks, { showArt: false, numbers: true })));
  if (a.copyright) v.append(h('p', { class: 'dim', style: { fontSize: '12px', marginTop: '24px' } }, a.copyright));
};

function playlistView(v, pl, { liked = false, readonly = false, mix = '' } = {}) {
  const total = pl.tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
  const art = pl.artwork || pl.tracks[0]?.artwork;
  const hero = h('div', { class: 'hero' },
    liked ? h('div', { class: 'hero-art ph', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, '72') }) : img(art, 'hero-art'),
    h('div', { class: 'hero-meta' }, h('div', { class: 'eyebrow' }, liked ? 'Collection' : mix ? 'Mix · ' + mix : readonly ? 'iTunes library' : (pl.source ? 'Imported from ' + SERVICES[pl.source].label : 'Playlist')), h('h1', {}, pl.name),
      h('div', { class: 'sub' }, `${songs(pl.tracks.length)} · ${Math.round(total / 60000)} min`),
      h('div', { class: 'row-actions', style: { marginTop: '6px' } },
        h('button', { class: 'btn primary', disabled: !pl.tracks.length, onClick: () => P.playQueue(pl.tracks, 0) }, h('span', { html: I.play }), 'Play'),
        h('button', { class: 'btn', disabled: !pl.tracks.length, title: 'Shuffle without the same artist twice in a row', onClick: () => { P.state.shuffle = false; emit('state'); P.playQueue(smartShuffle(pl.tracks), 0); toast('Smart shuffle'); } }, h('span', { html: I.shuffle }), 'Shuffle'),
        pl.id === LOCAL_ID ? h('button', { class: 'btn ghost', onClick: pickLocalFiles }, h('span', { html: I.plus }), 'Add files') : null,
        pl.id === LOCAL_ID && cloudMusicOn() && notUploaded() ? h('button', { class: 'btn ghost', onClick: async e => {
          const b = e.currentTarget; b.disabled = true;
          try { const r = await uploadMissing((n, total) => { b.textContent = `Uploading ${n + 1} of ${total}…`; }); toast(`${songs(r.uploaded)} saved to your cloud`); route(); }
          catch (err) { toast('Upload stopped: ' + err.message); b.disabled = false; b.textContent = 'Save to cloud'; }
        } }, h('span', { html: I.import }), `Save ${notUploaded()} to cloud`) : null,
        readonly ? h('button', { class: 'btn ghost', title: 'Keep a copy in your Strand library, so it shows on your other devices too', onClick: () => { newPlaylist(pl.name, pl.tracks.map(t => ({ ...t, ids: { ...t.ids } })), mix ? {} : { source: 'itunes' }); toast('Saved to your library — it’ll show on your other devices'); } }, h('span', { html: I.plus }), 'Save to library') : null,
        !liked && !readonly && pl.id !== LOCAL_ID ? h('button', { class: 'btn ghost', onClick: async () => { const n = await askText('Rename playlist', { value: pl.name }); if (n) { pl.name = n; saveLibrary(); route(); } } }, 'Rename') : null,
        !liked && !readonly && pl.id !== LOCAL_ID ? h('button', { class: 'btn ghost', onClick: async () => { if (await askConfirm(`Delete “${pl.name}”?`, { message: 'This removes the playlist from Strand only.', okLabel: 'Delete', danger: true })) { library.playlists = library.playlists.filter(x => x !== pl); saveLibrary(); go('#/library'); } } }, h('span', { html: I.trash }), 'Delete') : null)));
  if (art) hero.style.setProperty('--hero-img', `url("${art}")`);
  v.append(hero, h('div', { style: { marginTop: '20px' } }, pl.tracks.length ? trackRows(pl.tracks) : h('div', { class: 'empty' }, 'No songs yet — use “Add to playlist” from any track menu.')));
}
views.playlist = (v, id) => {
  const pl = library.playlists.find(p => p.id === id);
  if (!pl) return v.append(h('div', { class: 'empty' }, h('h3', {}, 'Playlist not found')));
  playlistView(v, pl);
};
views.liked = v => playlistView(v, { name: 'Liked songs', tracks: library.liked }, { liked: true });

// ---------------------------------------------------------------- Mixes (made for you)
function mixCard(m) {
  return card({ href: '#/mix/' + m.id, art: m.artwork, title: m.name, sub: m.sub, onPlay: () => P.playQueue(m.tracks, 0) });
}
views.mixes = async v => {
  v.append(h('div', { class: 'eyebrow' }, 'Made for you'), h('h1', {}, 'Mixes'),
    h('p', { class: 'muted', style: { maxWidth: '640px' } }, 'Fresh every day from what you play, like and keep in your playlists — songs that sit together in your playlists end up together here, with a few new artists mixed in.'));
  const box = h('div', {}, loading()); v.append(box);
  const draw = mixes => {
    if (!mixes.length) return box.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Play and like a few songs first'), h('div', {}, 'Mixes are made from your listening, likes and playlists.')));
    const g = h('div', { class: 'grid' }); mixes.forEach(m => g.append(mixCard(m)));
    box.replaceChildren(g, h('div', { class: 'inline', style: { marginTop: '18px' } }, h('button', { class: 'btn small ghost', onClick: async e => { e.currentTarget.disabled = true; box.replaceChildren(loading()); draw(await buildMixes({ force: true })); } }, 'Make new mixes')));
  };
  try { draw(await buildMixes()); } catch (e) { box.replaceChildren(errorBox(e)); }
};
views.mix = (v, id) => {
  const m = savedMix(id);
  if (!m) return go('#/mixes');
  playlistView(v, { name: m.name, artwork: m.artwork, tracks: m.tracks }, { readonly: true, mix: m.sub });
};
views.itunes = (v, id) => {
  const pl = id && itunesPlaylist(id);
  if (pl) return playlistView(v, pl, { readonly: true });
  v.append(h('div', { class: 'eyebrow' }, 'iTunes'), h('h1', {}, 'iTunes library'));
  v.append(itunesBox(true));
};

// ---------------------------------------------------------------- iTunes sync
async function runItunesSync(how) {
  try {
    let r;
    if (how === 'file') {
      const input = h('input', { type: 'file', accept: '.xml,text/xml,application/xml', style: { display: 'none' } });
      document.body.append(input);
      const file = await new Promise(res => { input.onchange = () => res(input.files[0]); input.click(); });
      input.remove();
      if (!file) return;
      toast('Reading your iTunes library…');
      r = await syncItunesXml(await file.text(), file.name);
    } else {
      toast('Looking for your iTunes library…');
      r = await syncFromComputer({ pick: how === 'pick' });
      if (!r) {
        if (how === 'pick') return;
        toast('Couldn’t find it automatically — choose your library file');
        r = await syncFromComputer({ pick: true });
        if (!r) return;
      }
    }
    toast(`iTunes synced: ${songs(r.songs)}, ${r.playlists} playlist${r.playlists === 1 ? '' : 's'}`);
    renderSide();
    if (/^#\/(library|itunes|settings)/.test(location.hash)) route();
  } catch (e) { toast('iTunes sync failed: ' + (e?.message || e)); }
}
function itunesBox(full = false) {
  const d = itunesData();
  const sync = desktopItunes()
    ? h('button', { class: 'btn small primary', onClick: () => runItunesSync('auto') }, d ? 'Sync now' : 'Sync iTunes library')
    : h('button', { class: 'btn small primary', onClick: () => runItunesSync('file') }, d ? 'Sync again (choose file)' : 'Choose iTunes library file');
  const help = desktopItunes()
    ? 'Strand reads the library file iTunes keeps on this computer and plays your songs straight from their files. Using the Music app? Choose File → Library → Export Library… in it, then “Choose file”.'
    : 'In iTunes or the Music app on your computer choose File → Library → Export Library…, then pick that file here. Songs play from a streaming service on this device; in the desktop app they play from your files.';
  const box = h('section', { class: 'svc-card', id: 'itunes' },
    h('header', {}, h('h3', {}, 'iTunes'), h('span', { class: 'status' }, d ? `${songs(Object.keys(d.tracks).length)} · synced ${new Date(d.syncedAt).toLocaleString()}` : 'Not synced')),
    h('p', {}, help),
    h('div', { class: 'inline' }, sync,
      desktopItunes() ? h('button', { class: 'btn small ghost', onClick: () => runItunesSync('pick') }, 'Choose file') : null,
      d ? h('button', { class: 'btn small ghost', onClick: async () => { if (await askConfirm('Remove the iTunes library from Strand?', { message: 'Only Strand’s copy of the song list is removed — your iTunes library and files aren’t touched.', okLabel: 'Remove', danger: true })) { await forgetItunes(); renderSide(); route(); } } }, 'Remove') : null));
  if (full && d) {
    const g = h('div', { class: 'grid', style: { marginTop: '18px' } });
    g.append(card({ href: '#/itunes/' + ALL_ID, art: null, title: 'All songs', sub: songs(Object.keys(d.tracks).length) }));
    d.playlists.forEach(p => g.append(card({ href: '#/itunes/' + p.id, art: null, title: p.name, sub: songs(p.keys.length) })));
    return h('div', {}, box, g);
  }
  return box;
}

views.library = v => {
  v.append(h('div', { class: 'eyebrow' }, 'Library'), h('h1', {}, 'Your library'),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn', onClick: async () => { const n = await askText('New playlist', { value: 'My playlist', okLabel: 'Create' }); if (n) { const pl = newPlaylist(n, []); go(`#/playlist/${pl.id}`); } } }, h('span', { html: I.plus }), 'New playlist'),
      h('a', { class: 'btn ghost', href: '#/import' }, h('span', { html: I.import }), 'Import'),
      h('button', { class: 'btn ghost', onClick: pickLocalFiles }, h('span', { html: I.plus }), 'Add your music files'),
      !itunesData() ? h('a', { class: 'btn ghost', href: '#/itunes' }, h('span', { html: I.import }), 'Sync iTunes') : null));
  const linked = ORDER.filter(k => ACCOUNTS[k].linked());
  if (!library.playlists.length && !library.liked.length && !linked.length && !itunesData()) {
    v.append(h('div', { class: 'empty' }, h('h3', {}, 'Nothing here yet'), h('div', {}, 'Link Spotify, YouTube Music or SoundCloud in Your music, like songs with the heart, or import a playlist.')));
    return;
  }
  if (library.playlists.length || library.liked.length) v.append(h('h2', {}, 'Made in Strand'), playlistGrid());
  const it = itunesData();
  if (it) {
    const g = h('div', { class: 'grid' });
    g.append(card({ href: '#/itunes/' + ALL_ID, art: null, title: 'All songs', sub: 'iTunes · ' + songs(Object.keys(it.tracks).length) }));
    it.playlists.slice(0, 50).forEach(p => g.append(card({ href: '#/itunes/' + p.id, art: null, title: p.name, sub: 'iTunes · ' + songs(p.keys.length) })));
    v.append(h('h2', {}, h('span', {}, svcDot('itunes'), ' From iTunes'), h('small', {}, h('a', { href: '#/itunes' }, it.playlists.length > 50 ? 'See all' : 'Sync'))), g);
  }
  // Every playlist already in the listener's connected services
  for (const k of linked) {
    v.append(renderSection(k, { ...ACCOUNTS[k].sections[0], load: () => accountPlaylists(k, true) }, { title: [svcDot(k), `From ${ACCOUNTS[k].label}`], more: `#/me/${k}` }));
  }
};

// Playlists from a connected service (cached for 10 minutes, shared by the sidebar
// and Library page so we don't call the service on every redraw).
const accountPlCache = new Map();
function accountPlaylists(k, withActions = false) {
  if (!accountPlCache.has(k)) {
    const p = ACCOUNTS[k].sections[0].load();
    accountPlCache.set(k, p);
    p.catch(() => accountPlCache.delete(k));
    setTimeout(() => accountPlCache.delete(k), 10 * 60000);
  }
  return accountPlCache.get(k).then(items => withActions ? items : items.filter(i => !i.action));
}
function clearAccountPlaylists() { accountPlCache.clear(); }

views.import = async v => {
  const input = h('input', { class: 'input', placeholder: 'https://open.spotify.com/playlist/…  ·  music.apple.com/…  ·  youtube.com/playlist?list=…  ·  soundcloud.com/…/sets/…' });
  const status = h('div', {});
  const btn = h('button', { class: 'btn primary', onClick: () => input.value.trim() && runImport(input.value, status, btn) }, 'Import');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') btn.click(); });
  v.append(h('div', { class: 'eyebrow' }, 'Import'), h('h1', {}, 'Bring your playlists'),
    h('p', { class: 'muted', style: { maxWidth: '640px', marginTop: '12px' } }, 'Paste a playlist, album or track link. Tracks keep their original IDs, so they play from their home service when it’s connected, or get matched to your preferred source otherwise.'),
    h('div', { class: 'import-box', style: { marginTop: '22px' } },
      h('div', { class: 'svc-row' }, ['spotify', 'apple', 'youtube', 'soundcloud'].map(s => h('span', { class: 'svc-tag' }, svcDot(s), SERVICES[s].label,
        h('span', { class: 'dim' }, { spotify: spotifyConnected() ? ' ✓' : ' · connect', apple: appleConfigured() ? ' ✓' : ' · token', youtube: googleActive() || settings.youtubeKey ? ' ✓' : ' · sign in', soundcloud: ' ✓' }[s])))),
      h('div', { class: 'inline' }, input, btn), status));
  if (spotifyConnected()) {
    const box = h('div', {}, loading());
    v.append(h('h2', {}, 'Your Spotify playlists'), box);
    try {
      const pls = await spotifyPlaylists();
      const g = h('div', { class: 'grid' });
      const liked = card({ liked: true, title: 'Liked Songs', sub: 'Spotify' });
      liked.addEventListener('click', e => { e.preventDefault(); scrollTo(0, 0); main.scrollTo({ top: 0, behavior: 'smooth' }); runImport('https://open.spotify.com/collection/tracks', status, btn); });
      g.append(liked);
      pls.forEach(p => {
        const c = card({ art: p.images?.[0]?.url, title: p.name, sub: `${playlistTotal(p)} songs · ${p.owner?.display_name || ''}` });
        c.addEventListener('click', e => { e.preventDefault(); main.scrollTo({ top: 0, behavior: 'smooth' }); runImport(`https://open.spotify.com/playlist/${p.id}`, status, btn); });
        g.append(c);
      });
      box.replaceChildren(g);
    } catch (e) { box.replaceChildren(errorBox(e)); }
  }
};

// ---------------------------------------------------------------- your music (linked accounts)
function accountTile(k) {
  const A = ACCOUNTS[k], linked = A.linked(), prof = linked ? A.profile() : null;
  let action;
  if (linked) {
    action = h('button', { class: 'btn small ghost', onClick: async () => {
      if (!(await askConfirm(`Disconnect ${A.label}?`, { message: 'Your Strand library stays as it is.', okLabel: 'Disconnect', danger: true }))) return;
      try { await A.disconnect(); } catch (e) { toast(e.message); }
      clearRemoteCache(); clearAccountPlaylists(); route();
    } }, 'Disconnect');
  } else if (!A.configured()) {
    // Not set up by the app owner yet: no developer prompts for listeners
    // (keys live in Settings → Developer keys).
    action = h('button', { class: 'btn small ghost', disabled: true, title: 'This service hasn’t been set up in Strand yet' }, 'Not available yet');
  } else {
    action = h('button', { class: 'btn small primary', onClick: async e => {
      const b = e.currentTarget; b.disabled = true;
      try { await A.connect(); clearRemoteCache(); clearAccountPlaylists(); route(); }
      catch (err) { toast(err.message || 'Could not connect'); b.disabled = false; }
    } }, 'Connect');
  }
  return h('div', { class: 'acct' + (linked ? ' linked' : ''), style: { '--svc': SERVICES[k].color } },
    h('div', { class: 'acct-top' },
      prof?.image ? h('img', { class: 'acct-av', src: prof.image, alt: '' }) : h('div', { class: 'acct-av', html: I.headphones }),
      h('div', { class: 'acct-id' },
        h('div', { class: 'acct-name' }, svcDot(k), A.label),
        h('div', { class: 'acct-sub' }, linked ? [prof?.name || 'Connected', prof?.note ? h('span', { class: 'dim' }, ' · ' + prof.note) : null] : A.blurb))),
    !linked ? h('div', { class: 'acct-needs' }, A.needs) : null,
    h('div', { class: 'acct-actions' }, linked ? h('a', { class: 'btn small', href: `#/me/${k}` }, 'Open') : null, action));
}

function warningBanner(k) {
  const w = ACCOUNTS[k].warning();
  if (!w) return null;
  return h('div', { class: 'warn-banner' }, h('span', {}, w.text),
    h('button', { class: 'btn small', onClick: async () => { try { await w.run(); clearRemoteCache(); clearAccountPlaylists(); route(); } catch (e) { toast(e.message); } } }, w.action));
}

async function playHref(href) {
  const m = href.match(/^#\/remote\/([^/]+)\/([^/]+)\/(.+)$/);
  try {
    if (m) {
      toast('Loading…');
      const r = await remoteCollection(m[1], m[2], decodeURIComponent(m[3]));
      if (!r.tracks.length) return toast('That list is empty');
      return P.playQueue(r.tracks, 0);
    }
    const a = href.match(/^#\/album\/(\d+)/);
    if (a) { const d = await catalog.album(a[1]); P.playQueue(d.tracks, 0); }
  } catch (e) { toast(e.message); }
}

const likedTile = () => h('div', { class: 'ph', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, '56') });

function remoteCard(it) {
  if (it.action) {
    const c = card({ title: it.title, sub: it.sub });
    c.classList.add('add-card');
    c.firstChild.replaceWith(h('div', { class: 'ph add-tile', html: I.plus.replace(/18/g, '48') }));
    c.addEventListener('click', async e => {
      e.preventDefault();
      try { if (await it.action()) { clearRemoteCache(); clearAccountPlaylists(); route(); renderSide(); } } catch (err) { toast(err.message); }
    });
    return c;
  }
  const playable = /^#\/(remote|album)\//.test(it.href);
  const c = card({ href: it.href, art: it.art, title: it.title, sub: it.sub, round: it.round, onPlay: playable ? () => playHref(it.href) : null });
  if (it.liked) c.firstChild.replaceWith(likedTile());
  return c;
}

function renderSection(k, sec, { limit = Infinity, title, more } = {}) {
  const box = h('section', { class: 'me-sec' });
  const href = more || (typeof sec.href === 'function' ? sec.href() : sec.href);
  box.append(h('h2', {}, h('span', {}, title || sec.title), href ? h('small', {}, h('a', { href }, 'See all')) : null));
  const body = h('div', {}, loading());
  box.append(body);
  sec.load().then(items => {
    if (!items?.length) return body.replaceChildren(h('div', { class: 'dim sec-note' }, 'Nothing here yet.'));
    if (sec.type === 'grid') {
      const g = h('div', { class: 'grid' });
      items.slice(0, limit).forEach(it => g.append(remoteCard(it)));
      body.replaceChildren(g);
    } else body.replaceChildren(trackRows(items.slice(0, limit === Infinity ? 50 : limit)));
  }).catch(e => {
    const w = ACCOUNTS[k].warning();
    body.replaceChildren(h('div', { class: 'sec-note' }, h('span', { class: 'muted' }, e.message || 'Couldn’t load this'),
      (e.code === 'reauth' || w) && w ? h('button', { class: 'btn small', onClick: async () => { try { await w.run(); clearRemoteCache(); clearAccountPlaylists(); route(); } catch (er) { toast(er.message); } } }, w.action) : null));
  });
  return box;
}

views.me = (v, k) => {
  if (k && ACCOUNTS[k]) {
    const A = ACCOUNTS[k];
    if (!A.linked()) { go('#/me'); return; }
    const prof = A.profile() || {};
    const hero = h('div', { class: 'hero' },
      prof.image ? h('img', { class: 'hero-art round', src: prof.image, alt: '' }) : h('div', { class: 'hero-art round ph', style: { color: SERVICES[k].color }, html: I.headphones.replace(/20/g, '72') }),
      h('div', { class: 'hero-meta' }, h('div', { class: 'eyebrow' }, A.label), h('h1', {}, prof.name || A.label),
        h('div', { class: 'sub' }, prof.note || ''),
        h('div', { class: 'row-actions', style: { marginTop: '6px' } },
          h('a', { class: 'btn ghost', href: '#/me' }, 'All accounts'),
          h('button', { class: 'btn ghost', onClick: () => { clearRemoteCache(); clearAccountPlaylists(); route(); } }, 'Refresh'))));
    if (prof.image) hero.style.setProperty('--hero-img', `url("${prof.image}")`);
    v.append(hero);
    const w = warningBanner(k); if (w) v.append(w);
    A.sections.forEach(sec => v.append(renderSection(k, sec, { limit: sec.type === 'tracks' ? 10 : Infinity })));
    return;
  }
  v.append(h('div', { class: 'eyebrow' }, 'Your music'), h('h1', {}, 'All your music, one place'),
    h('p', { class: 'muted', style: { maxWidth: '640px', marginTop: '12px' } }, 'Link the services you use. Your playlists, likes and listening history show up here, and everything plays from the best source you have.'),
    h('div', { class: 'acct-grid' }, ORDER.map(accountTile)));
  const linked = ORDER.filter(x => ACCOUNTS[x].linked());
  if (!linked.length) {
    v.append(h('div', { class: 'empty' }, h('h3', {}, 'No accounts linked yet'), h('div', {}, 'Connect one above. You can link as many as you like.')));
    return;
  }
  for (const x of linked) {
    const A = ACCOUNTS[x];
    const w = warningBanner(x); if (w) v.append(w);
    v.append(renderSection(x, A.sections[0], { limit: 6, title: [svcDot(x), `${A.label} · ${A.sections[0].title}`], more: `#/me/${x}` }));
  }
};

views.remote = async (v, arg) => {
  const [svc, kind, ...rest] = (arg || '').split('/');
  const id = rest.join('/');
  const label = h('div', { class: 'muted' }, 'Loading from ' + (SERVICES[svc]?.label || svc) + '…');
  v.append(h('div', { class: 'empty' }, h('div', { class: 'spinner' }), label));
  let res;
  try {
    res = await remoteCollection(svc, kind, id, (n, total) => { label.textContent = total ? `Loaded ${n} of ${total} songs…` : `Loaded ${n} songs…`; });
  } catch (e) {
    const w = ACCOUNTS[svc]?.warning();
    v.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, 'Couldn’t load this'), h('div', { style: { maxWidth: '520px' } }, e.message),
      e.openUrl ? h('a', { class: 'btn', href: e.openUrl, target: '_blank', rel: 'noopener' }, 'Open in ' + (SERVICES[svc]?.label || 'app')) : null,
      w ? h('button', { class: 'btn', onClick: async () => { try { await w.run(); clearRemoteCache(); clearAccountPlaylists(); route(); } catch (er) { toast(er.message); } } }, w.action) : null));
    return;
  }
  v.replaceChildren();
  const tracks = res.tracks;
  const total = tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
  const art = res.artwork || tracks[0]?.artwork;
  const liked = kind === 'liked';
  const kinds = { playlist: 'Playlist', libplaylist: 'Library playlist', album: 'Album', libalbum: 'Album', liked: 'Liked', top: 'Top tracks', recent: 'History', libsongs: 'Library', url: 'Profile' };
  const hero = h('div', { class: 'hero' },
    liked ? h('div', { class: 'hero-art ph', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, '72') }) : img(art, 'hero-art'),
    h('div', { class: 'hero-meta' },
      h('div', { class: 'eyebrow' }, svcDot(svc), `${SERVICES[svc].label} · ${kinds[kind] || ''}`),
      h('h1', {}, res.name || 'Untitled'),
      h('div', { class: 'sub' }, `${tracks.length} songs${total ? ` · ${Math.round(total / 60000)} min` : ''}`),
      h('div', { class: 'row-actions', style: { marginTop: '6px' } },
        h('button', { class: 'btn primary', disabled: !tracks.length, onClick: () => P.playQueue(tracks, 0) }, h('span', { html: I.play }), 'Play'),
        h('button', { class: 'btn', disabled: !tracks.length, onClick: () => { P.state.shuffle = true; emit('state'); P.playQueue(tracks, Math.floor(Math.random() * tracks.length)); } }, h('span', { html: I.shuffle }), 'Shuffle'),
        h('button', { class: 'btn ghost', disabled: !tracks.length, onClick: () => { const pl = newPlaylist(res.name || 'Saved playlist', tracks.slice(), { source: svc, artwork: art }); toast('Saved to your Strand library'); go(`#/playlist/${pl.id}`); } }, h('span', { html: I.plus }), 'Save to library'),
        h('button', { class: 'btn ghost', onClick: () => { clearRemoteCache(); clearAccountPlaylists(); route(); } }, 'Refresh'),
        svc === 'soundcloud' && isSavedScPlaylist(id) ? h('button', { class: 'btn ghost', onClick: async () => {
          if (await askConfirm(`Remove “${res.name}” from your SoundCloud page?`, { message: 'It stays on SoundCloud. This only removes it from Strand.', okLabel: 'Remove' })) { removeSoundCloudPlaylist(id); go('#/me/soundcloud'); }
        } }, h('span', { html: I.trash }), 'Remove') : null)));
  if (art) hero.style.setProperty('--hero-img', `url("${art}")`);
  v.append(hero, h('div', { style: { marginTop: '20px' } }, tracks.length ? trackRows(tracks) : h('div', { class: 'empty' }, 'This list is empty.')));
};

// ---------------------------------------------------------------- Strand accounts
function authScreen(mode = 'signin', note = '') {
  document.body.classList.add('auth-mode');
  const err = h('div', { class: 'auth-err', role: 'alert' });
  const info = h('div', { class: 'auth-info' }, note);
  const name = h('input', { class: 'input', placeholder: 'Your name, e.g. Kat…', autocomplete: 'name', name: 'name' });
  const email = h('input', { class: 'input', type: 'email', placeholder: 'you@example.com', autocomplete: 'email', name: 'email', spellcheck: 'false', autocapitalize: 'off' });
  const pass = h('input', { class: 'input', type: 'password', placeholder: mode === 'signup' ? 'Password (at least 6 characters)' : 'Password', autocomplete: mode === 'signup' ? 'new-password' : 'current-password' });
  const submit = h('button', { class: 'btn primary auth-submit', type: 'submit' }, mode === 'signup' ? 'Create account' : 'Sign in');
  const form = h('form', { class: 'auth-form', onSubmit: async e => {
    e.preventDefault(); err.textContent = ''; info.textContent = '';
    if (!email.value.trim() || !pass.value) { err.textContent = 'Enter your email and password.'; return; }
    if (mode === 'signup' && pass.value.length < 6) { err.textContent = 'Use at least 6 characters for your password.'; return; }
    submit.disabled = true; submit.textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';
    try {
      if (mode === 'signup') {
        const r = await cloud.signUp(email.value.trim(), pass.value, name.value.trim());
        if (!r.signedIn) { authScreen('signin', `Almost there! We sent a confirmation link to ${email.value.trim()}. Open it, then sign in here.`); return; }
      } else await cloud.signIn(email.value.trim(), pass.value);
    } catch (ex) { err.textContent = ex.message; submit.disabled = false; submit.textContent = mode === 'signup' ? 'Create account' : 'Sign in'; }
  } },
    mode === 'signup' ? name : null, email, pass, err, submit);
  const social = h('div', { class: 'auth-social' });
  cloud.enabledProviders().then(list => {
    if (!list.length) return;
    social.append(h('div', { class: 'auth-or' }, h('span', {}, 'or continue with')),
      h('div', { class: 'auth-providers' }, list.map(pv => h('button', { class: 'btn auth-provider', type: 'button', onClick: async e => {
        const b = e.currentTarget; err.textContent = ''; b.disabled = true;
        info.textContent = window.strandDesktop || /Electron\//.test(navigator.userAgent) ? `Finish signing in with ${cloud.PROVIDER_LABELS[pv]} in your browser…` : '';
        try { await cloud.signInWithProvider(pv); }
        catch (ex) { err.textContent = ex.message; info.textContent = ''; b.disabled = false; }
      } }, cloud.PROVIDER_LABELS[pv]))));
  });
  const forgot = mode === 'signin' ? h('button', { class: 'auth-link', type: 'button', onClick: async () => {
    if (!email.value.trim()) { err.textContent = 'Type your email above first, then click “Forgot password?”.'; email.focus(); return; }
    try { await cloud.sendPasswordReset(email.value.trim()); info.textContent = `If an account exists for ${email.value.trim()}, a reset link is on its way.`; }
    catch (ex) { err.textContent = ex.message; }
  } }, 'Forgot password?') : null;
  const swap = h('div', { class: 'auth-swap' }, mode === 'signup' ? 'Already have an account? ' : 'New to Strand? ',
    h('button', { class: 'auth-link', type: 'button', onClick: () => authScreen(mode === 'signup' ? 'signin' : 'signup') }, mode === 'signup' ? 'Sign in' : 'Create an account'));
  const screen = h('div', { class: 'auth-screen' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'auth-brand', html: document.querySelector('.brand svg').outerHTML + '<span>Strand</span>' }),
      h('h1', {}, mode === 'signup' ? 'Create your account' : 'Welcome back'),
      h('p', { class: 'muted' }, mode === 'signup' ? 'Your playlists, likes and linked services, on every device.' : 'Sign in to get your music.'),
      info, form, social, forgot, swap));
  document.querySelector('.auth-screen')?.remove();
  document.body.append(screen);
  setTimeout(() => (mode === 'signup' ? name : email).focus(), 30);
}

function resetPasswordScreen(accessToken) {
  document.body.classList.add('auth-mode');
  const err = h('div', { class: 'auth-err' });
  const pass = h('input', { class: 'input', type: 'password', placeholder: 'New password (at least 6 characters)', autocomplete: 'new-password' });
  const btn = h('button', { class: 'btn primary auth-submit', type: 'submit' }, 'Save new password');
  document.body.append(h('div', { class: 'auth-screen' }, h('div', { class: 'auth-card' },
    h('h1', {}, 'Choose a new password'),
    h('form', { class: 'auth-form', onSubmit: async e => {
      e.preventDefault();
      if (pass.value.length < 6) { err.textContent = 'Use at least 6 characters.'; return; }
      btn.disabled = true;
      try { await cloud.setNewPassword(accessToken, pass.value); history.replaceState(null, '', location.pathname); document.querySelector('.auth-screen').remove(); authScreen('signin', 'Password changed. Sign in with your new password.'); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    } }, pass, err, btn))));
}

function accountCard() {
  const u = cloud.currentUser();
  if (!u) return null;
  const syncLine = h('div', { class: 'status' });
  const showSync = st => {
    const txt = { idle: 'Sync starting…', syncing: 'Syncing…', saving: 'Saving…', synced: 'Library synced', error: 'Sync problem: ' + (st.message || '') }[st.state] || st.state;
    syncLine.replaceChildren(h('span', { class: 'dot on', style: { background: st.state === 'error' ? '#ff4d5e' : st.state === 'synced' ? 'var(--good)' : 'var(--muted)', color: 'var(--good)' } }), txt);
  };
  showSync(cloud.getSyncState());
  const off = on('sync', showSync);
  const obs = new MutationObserver(() => { if (!document.body.contains(syncLine)) { off(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true, subtree: true });
  return h('section', { class: 'svc-card' },
    h('header', {}, h('div', { class: 'acct-av', style: { '--svc': 'var(--accent)' } }, (cloud.displayName(u)[0] || '?').toUpperCase()), h('h3', {}, cloud.displayName(u)), syncLine),
    h('p', {}, `Signed in as ${u.email}. Your playlists, likes and playback settings are saved to your account. Linked services (Spotify, SoundCloud…) are linked per device.`),
    h('div', { class: 'inline' },
      h('button', { class: 'btn small', onClick: async () => { const n = await askText('Your name', { value: cloud.displayName(u) === u.email ? '' : cloud.displayName(u) }); if (n) { try { await cloud.updateName(n); toast('Name updated'); route(); renderSide(); } catch (e) { toast(e.message); } } } }, 'Change name'),
      h('button', { class: 'btn small', onClick: () => cloud.syncNow().catch(e => toast(e.message)) }, 'Sync now'),
      h('button', { class: 'btn small ghost', onClick: async () => { if (await askConfirm('Sign out of Strand?', { okLabel: 'Sign out' })) cloud.signOut(); } }, 'Sign out'),
      h('button', { class: 'btn small ghost', onClick: async () => {
        if (await askConfirm('Delete your Strand account?', { message: 'This permanently deletes your account and synced library. Your Spotify and other service accounts are not affected.', okLabel: 'Delete account', danger: true }))
          cloud.deleteAccount().catch(e => toast(e.message));
      } }, 'Delete account')));
}

views.settings = v => {
  v.append(h('div', { class: 'eyebrow' }, 'Settings'), h('h1', {}, 'Settings'));
  const s = h('div', { class: 'settings', style: { marginTop: '24px' } });
  v.append(s);
  const acct = accountCard(); if (acct) s.append(acct);
  const field = (label, key, opts = {}) => {
    const inp = h(opts.multiline ? 'textarea' : 'input', { class: 'input', placeholder: opts.placeholder || '', type: opts.secret ? 'password' : 'text', rows: 3, spellcheck: false });
    inp.value = settings[key] || '';
    inp.addEventListener('change', () => { setOwnKey(key, inp.value.trim()); inp.value = settings[key] || ''; toast('Saved'); opts.onChange?.(); });
    return h('div', { class: 'field' }, h('label', {}, label, fromConfig(key) ? h('span', { class: 'dim' }, ' — set in config.js') : null), inp);
  };
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', style: { textDecoration: 'underline' } }, text);
  const copyBtn = (text, msg) => h('button', { class: 'btn small ghost', onClick: () => copy(text, msg) }, 'Copy');

  // Accounts
  s.append(h('section', { class: 'svc-card' },
    h('header', {}, h('h3', {}, 'Linked accounts'), h('a', { class: 'btn small', href: '#/me' }, 'Open Your music')),
    h('div', { class: 'acct-grid compact' }, ORDER.map(accountTile))));

  // Version & updates (desktop app)
  if (window.strandDesktop) {
    const D = window.strandDesktop;
    const ver = h('span', {}, '…');
    const stat = h('div', { class: 'status' }, '…');
    const btn = h('button', { class: 'btn small', onClick: async () => { btn.disabled = true; try { show(await D.checkForUpdates()); } finally { btn.disabled = false; } } }, 'Check for updates');
    const install = h('button', { class: 'btn small primary', hidden: true, onClick: () => D.installUpdate() }, 'Restart to update');
    const show = st => {
      if (!st) return;
      const txt = {
        idle: 'Waiting to check for updates',
        dev: 'Development build — updates are off',
        checking: 'Checking for updates…',
        latest: 'You have the latest version',
        downloading: `Downloading ${st.version || 'update'}… ${st.percent ? st.percent + '%' : ''}`,
        ready: `Version ${st.version} is ready to install`,
        error: `Couldn’t update: ${st.message || 'unknown error'}`,
      }[st.state] || st.state;
      const ok = st.state === 'latest' || st.state === 'ready';
      stat.replaceChildren(h('span', { class: 'dot on', style: { background: st.state === 'error' ? '#ff4d5e' : ok ? 'var(--good)' : 'var(--muted)', color: st.state === 'error' ? '#ff4d5e' : 'var(--good)' } }), txt);
      install.hidden = st.state !== 'ready';
    };
    D.getVersion().then(v => { ver.textContent = 'Strand ' + v; });
    D.getUpdateStatus().then(show);
    const off = D.onUpdateStatus(show);
    const obs = new MutationObserver(() => { if (!document.body.contains(stat)) { off(); obs.disconnect(); } });
    obs.observe(document.body, { childList: true, subtree: true });
    s.append(h('section', { class: 'svc-card' },
      h('header', {}, h('h3', {}, ver), stat),
      h('p', {}, 'Strand updates itself from GitHub: it checks when it opens and every 4 hours, downloads in the background, and installs when you restart.'),
      h('div', { class: 'inline' }, btn, install, h('button', { class: 'btn small ghost', onClick: () => D.openUpdateLog() }, 'Open update log'))));
  }

  // Web / phone version: show which version is running and allow a manual check
  if (!window.strandDesktop) {
    const stat = h('div', { class: 'status' }, currentVersion() ? 'Version ' + currentVersion().slice(0, 7) : 'Updates automatically');
    const btn = h('button', { class: 'btn small', onClick: async () => {
      btn.disabled = true; btn.textContent = 'Checking…';
      const r = await checkForUpdate({ manual: true });
      btn.disabled = false; btn.textContent = 'Check for updates';
      if (r === 'latest') toast('You have the latest version'); else if (r === 'offline') toast('Couldn’t check — are you online?');
    } }, 'Check for updates');
    const diag = h('div', { class: 'diag' });
    const run = h('button', { class: 'btn small ghost', onClick: () => connectionCheck(diag, run) }, 'Check connections');
    s.append(h('section', { class: 'svc-card', id: 'web-version' },
      h('header', {}, h('h3', {}, 'Strand'), stat),
      h('p', {}, 'Strand updates itself on iPhone, Android and the web: it checks for a new version whenever you open it and loads it straight away (or after your song, if music is playing). “Check for updates” does it right now.'),
      h('div', { class: 'inline' }, btn, run), diag,
      androidShell() ? h('div', { class: 'android-app' },
        h('p', {}, androidUpdate()
          ? 'A new version of the Android app is out. Download it and open the file to update (your music and settings stay).'
          : 'Android app: up to date. Strand itself updates automatically; if the app ever needs a new download, you’ll see a button here.'),
        androidUpdate() ? h('a', { class: 'btn small primary', href: APK_URL }, 'Download Android app') : null) : null));
  }

  // My music in the cloud
  {
    const mine = localPlaylist()?.tracks || [];
    const inCloud = mine.filter(t => t.ids.cloud).length;
    s.append(h('section', { class: 'svc-card', id: 'cloud-music' },
      h('header', {}, h('h3', {}, 'My music'), h('span', { class: 'status' }, cloudMusicOn() ? `${songs(inCloud)} in your cloud` : 'Sign in to Strand to use your cloud')),
      h('p', {}, 'Songs you add with “Add your music files” are saved to your private Strand cloud, so they play inside Strand on every device you sign in on — your phone, computer and the web.'),
      h('div', { class: 'inline' },
        h('button', { class: 'btn small primary', onClick: pickLocalFiles }, 'Add your music files'),
        h('a', { class: 'btn small ghost', href: '#/playlist/' + LOCAL_ID }, 'Open My music'))));
  }

  // iTunes
  s.append(itunesBox());

  // Playback log (for diagnosing playback problems)
  {
    const pre = h('pre', { class: 'playlog selectable' }, logLines().slice(-60).join('\n') || 'Nothing logged yet — play a song, then come back here.');
    s.append(h('section', { class: 'svc-card', id: 'playlog' },
      h('header', {}, h('h3', {}, 'Playback log'), h('span', { class: 'status' }, 'Song names and devices only')),
      h('p', {}, 'If a song won’t play, try it once, then copy this and send it over.'),
      pre,
      h('div', { class: 'inline' },
        h('button', { class: 'btn small', onClick: () => copy(logLines().join('\n'), 'Log copied') }, 'Copy log'),
        h('button', { class: 'btn small ghost', onClick: () => { clearLog(); pre.textContent = 'Cleared.'; } }, 'Clear'))));
  }

  // iPhone / iPad: install as a Home Screen app through a profile
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iOS && !window.strandDesktop) {
    s.append(h('section', { class: 'svc-card', id: 'ios' },
      h('header', {}, h('h3', {}, 'Install on iPhone'), navigator.standalone ? h('span', { class: 'status' }, h('span', { class: 'dot on' }), 'Installed') : null),
      h('p', {}, 'Adds Strand to your Home Screen as a full-screen app. It only adds the icon — no other settings change.'),
      h('ol', { class: 'steps' },
        h('li', {}, 'Tap ', h('b', {}, 'Download profile'), ' (in Safari), then ', h('b', {}, 'Allow'), '.'),
        h('li', {}, 'Open the Settings app → ', h('b', {}, 'Profile Downloaded'), ' → ', h('b', {}, 'Install'), ' and enter your passcode.'),
        h('li', {}, 'Strand appears on your Home Screen. To remove it: Settings → General → VPN & Device Management → Strand.')),
      h('div', { class: 'inline' }, h('a', { class: 'btn small primary', href: 'strand.mobileconfig' }, 'Download profile'))));
  }

  // Playback
  const pref = h('select', { class: 'input', onChange: e => { setSetting('preferred', e.target.value); toast('Saved'); } },
    [['auto', 'Automatic (plays in Strand via YouTube first)'], ['spotify', 'Spotify first'], ['apple', 'Apple Music first'], ['youtube', 'YouTube first'], ['preview', 'Previews only']].map(([k, l]) => h('option', { value: k, selected: settings.preferred === k }, l)));
  const country = h('input', { class: 'input', value: settings.country, maxlength: 2, style: { maxWidth: '90px', textTransform: 'uppercase' } });
  country.addEventListener('change', () => { setSetting('country', country.value.trim().toLowerCase() || 'us'); toast('Saved'); });
  s.append(h('section', { class: 'svc-card' },
    h('header', {}, h('h3', {}, 'Playback')),
    h('div', { class: 'field' }, h('label', {}, 'Preferred source. If a song isn’t available there, Strand tries the next one.'), pref),
    h('label', { class: 'field check-row', style: { display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' } },
      h('input', { type: 'checkbox', id: 'ad-free', checked: !!settings.adFree, style: { marginTop: '3px' }, onChange: e => { setSetting('adFree', e.target.checked); toast(e.target.checked ? 'Ad-free mode on' : 'Ad-free mode off'); } }),
      h('span', {}, h('b', {}, 'Ad-free mode'), h('br'), h('span', { class: 'dim' }, 'Never play from YouTube (its player shows ads). Songs play from your own music, free music (Audius, Jamendo) and Spotify on the Windows app; anything else plays as a 30-second preview.'))),
    h('label', { class: 'field check-row', style: { display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' } },
      h('input', { type: 'checkbox', id: 'sponsorblock', checked: !!settings.sponsorBlock, style: { marginTop: '3px' }, onChange: e => { setSetting('sponsorBlock', e.target.checked); toast(e.target.checked ? 'SponsorBlock on' : 'SponsorBlock off'); } }),
      h('span', {}, h('b', {}, 'Skip sponsored parts (SponsorBlock)'), h('br'), h('span', { class: 'dim' }, 'In YouTube videos, jumps over creators’ sponsor reads, self-promotion, subscribe reminders and non-music parts, using SponsorBlock’s community list. It doesn’t remove YouTube’s own ads.'))),
    h('div', { class: 'field' }, h('label', {}, 'Store region (two-letter country code, e.g. us, gb, ae)'), country),
    field('Public web address for share links (leave blank to use this one)', 'shareBase', { placeholder: 'https://strand.example.com/' }),
    h('div', { class: 'inline' },
      h('button', { class: 'btn ghost small', onClick: () => { clearCaches(); clearRemoteCache(); clearAccountPlaylists(); toast('Caches cleared'); } }, 'Clear caches'),
      h('button', { class: 'btn ghost small', onClick: () => { const blob = new Blob([JSON.stringify(library, null, 2)], { type: 'application/json' }); h('a', { href: URL.createObjectURL(blob), download: 'strand-library.json' }).click(); } }, 'Export library'))));

  // Developer keys
  const dev = h('section', { class: 'svc-card', id: 'dev' },
    h('header', {}, h('h3', {}, 'Developer keys'), h('span', { class: 'status' }, 'For the app owner')),
    h('p', {}, 'Put these in ', h('code', {}, 'public/config.js'), ' once and every listener just sees Connect buttons. Anything entered here only applies to this device.'));
  const block = (title, ok, steps, ...fields) => h('details', { class: 'dev-block', open: !ok },
    h('summary', {}, h('span', { class: 'dot' + (ok ? ' on' : ''), style: { background: ok ? 'var(--good)' : 'var(--dim)', color: 'var(--good)' } }), title, h('span', { class: 'dim' }, ok ? ' · set' : ' · not set')),
    h('ol', {}, steps.map(x => h('li', {}, x))), ...fields);
  dev.append(
    block('Spotify Client ID', !!settings.spotifyClientId, [
      ['Create an app at ', link('https://developer.spotify.com/dashboard', 'developer.spotify.com/dashboard'), ' and tick “Web API” and “Web Playback SDK”.'],
      ['Add this Redirect URI: ', h('code', {}, redirectUri()), ' ', copyBtn(redirectUri(), 'Redirect URI copied'), ' (and your web address if you put Strand online).'],
      ['Your Spotify account (the app owner) needs Premium. In development mode, add each listener’s Spotify email under “User Management” (up to 5 people); apply for extended quota to open it to everyone.'],
    ], field('Client ID', 'spotifyClientId', { placeholder: 'e.g. 1a2b3c4d5e6f…', onChange: () => route() })),
    block('Google Client ID (YouTube sign-in)', !!settings.googleClientId, [
      ['In ', link('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'Google Cloud'), ', enable “YouTube Data API v3”.'],
      ['Set up the OAuth consent screen (External) and add the scope ', h('code', {}, 'youtube.readonly'), '. While it’s in Testing, add listeners as test users.'],
      ['Credentials → Create OAuth client ID → “Web application”. Under Authorized JavaScript origins add ', h('code', {}, location.origin), ' ', copyBtn(location.origin, 'Origin copied'), '.'],
    ], field('OAuth Client ID', 'googleClientId', { placeholder: '1234-abc.apps.googleusercontent.com', onChange: () => route() })),
    block('YouTube API key (optional)', !!settings.youtubeKey, [
      ['Lets people who haven’t signed in with Google still play songs through YouTube. Create it in the same Google Cloud project and restrict it to your web address.'],
    ], field('API key', 'youtubeKey', { secret: true, placeholder: 'AIza…', onChange: () => route() })),
    block('Apple Music developer token', !!settings.appleDevToken, [
      ['In Apple Developer → Certificates, IDs & Profiles → Keys, create a key with MusicKit enabled and download the .p8 file.'],
      ['Run ', h('code', {}, 'node tools/apple-token.js AuthKey_XXXX.p8 KEY_ID TEAM_ID'), ' in the project folder (tokens last up to 6 months).'],
    ], field('Developer token (JWT)', 'appleDevToken', { multiline: true, placeholder: 'eyJhbGciOiJFUzI1NiIs…', onChange: () => location.reload() })),
  );
  s.append(dev);
};

views.t = (v, payload) => {
  let d;
  try { d = JSON.parse(b64urlDecode(payload)); } catch { return v.append(h('div', { class: 'empty' }, h('h3', {}, 'Invalid link'))); }
  const t = { key: d.i?.itunes ? 'it:' + d.i.itunes : 'sh:' + payload.slice(0, 24), title: d.t, artist: d.a, album: d.al, artwork: d.ar, durationMs: d.d, origin: d.o || 'catalog', ids: d.i || {} };
  const q = encodeURIComponent(`${t.artist} ${t.title}`);
  const cc = settings.country || 'us';
  const spId = (t.ids.spotify || '').split(':').pop();
  const links = [
    ['spotify', spId ? `https://open.spotify.com/track/${spId}` : `https://open.spotify.com/search/${q}`],
    ['apple', t.ids.apple ? `https://music.apple.com/${cc}/song/${t.ids.apple}` : `https://music.apple.com/${cc}/search?term=${q}`],
    ['youtube', t.ids.youtube ? `https://music.youtube.com/watch?v=${t.ids.youtube}` : `https://music.youtube.com/search?q=${q}`],
    ['soundcloud', t.ids.soundcloud && t.ids.soundcloud.includes('soundcloud.com/') && !t.ids.soundcloud.includes('api.') ? t.ids.soundcloud : `https://soundcloud.com/search?q=${q}`],
  ];
  v.append(h('div', { class: 'share-page' },
    img(t.artwork), h('div', { class: 'eyebrow' }, 'Shared with Strand'), h('h1', {}, t.title), h('div', { class: 'muted', style: { fontSize: '16px' } }, t.artist + (t.album ? ' · ' + t.album : '')),
    h('div', { class: 'inline', style: { justifyContent: 'center' } },
      h('button', { class: 'btn primary', onClick: () => P.playQueue([t], 0) }, h('span', { html: I.play }), 'Play here'),
      h('button', { class: 'btn', onClick: () => { toggleLike(t); toast(isLiked(t) ? 'Added to Liked' : 'Removed'); } }, h('span', { html: I.heart }), 'Like')),
    h('div', { class: 'open-in' }, links.map(([k, href]) => h('a', { href, target: '_blank', rel: 'noopener' }, h('span', {}, svcDot(k), 'Open in ' + SERVICES[k].label), h('span', {}, '↗'))))));
};

// ---------------------------------------------------------------- connection check
// Shows which music services this device can reach, so playback problems can be
// pinned down from a screenshot.
async function connectionCheck(box, btn) {
  btn.disabled = true;
  const timed = (p, ms = 10000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);
  const tests = [
    ['Apple catalogue', async () => { const r = await fetch('https://itunes.apple.com/search?term=khalid&entity=song&limit=1'); if (!r.ok) throw new Error('HTTP ' + r.status); await r.json(); return 'ok'; }],
    ['Apple catalogue (backup route)', async () => { await jsonp('https://itunes.apple.com/search?term=khalid&entity=song&limit=1'); return 'ok'; }],
    ['Deezer previews', async () => { const d = await jsonp('https://api.deezer.com/search?q=khalid&limit=1&output=jsonp'); if (d?.error) throw new Error(d.error.message || 'error'); return 'ok'; }],
    ['Backup route (relay)', async () => { const d = await jsonp(viaRelay('https://itunes.apple.com/search?term=khalid&entity=song&limit=1')); if (!d?.results) throw new Error('no answer'); const b = blockedHosts(); return b.length ? 'ok — in use here for ' + b.join(', ') : 'ok (not needed on this network)'; }],
    ['Lyrics (LRCLIB)', async () => { const r = await fetch('https://lrclib.net/api/search?q=khalid'); if (!r.ok) throw new Error('HTTP ' + r.status); return 'ok'; }],
    ['Spotify', async () => { if (!spotifyConnected()) throw new Error('not connected on this device'); const me = await spApi('/me'); return 'connected as ' + (me.display_name || me.id); }],
    ['Spotify app (for full songs)', async () => { if (!spotifyConnected()) throw new Error('connect Spotify first'); const d = (await spApi('/me/player/devices'))?.devices || []; return d.length ? d.map(x => x.name).join(', ') : 'no Spotify app open right now (Strand opens it when you press play)'; }],
    ['Screen', async () => {
      const cs = getComputedStyle(document.documentElement), probe = h('div', { style: { position: 'fixed', bottom: '0', height: '1px', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' } });
      document.body.append(probe); const ps = getComputedStyle(probe); const box = probe.getBoundingClientRect(); probe.remove();
      return `${innerWidth}×${innerHeight} · screen ${screen.width}×${screen.height} · view ${Math.round(visualViewport?.height || 0)} · doc ${document.documentElement.clientHeight} · fixed-bottom ${Math.round(box.bottom)} · safe ${ps.paddingTop}/${ps.paddingBottom} · ${navigator.standalone ? 'home-screen app' : 'browser'}`;
    }],
    ['YouTube', async () => { if (settings.youtubeKey || googleActive()) return 'ready'; throw new Error('not set up (needs a YouTube API key or Google sign-in)'); }],
  ];
  box.replaceChildren(...tests.map(([name]) => h('div', { class: 'diag-row', 'data-name': name }, h('span', { class: 'dot' }), h('b', {}, name), h('span', { class: 'dim' }, 'checking…'))));
  await Promise.all(tests.map(async ([name, fn], i) => {
    const row = box.children[i];
    try { const msg = await timed(fn()); row.children[0].style.background = 'var(--good)'; row.children[2].textContent = msg; }
    catch (e) { row.children[0].style.background = '#ff4d5e'; row.children[2].textContent = e?.message || String(e); }
  }));
  btn.disabled = false;
}

// ---------------------------------------------------------------- router
let routeToken = 0;
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
async function route() {
  const my = ++routeToken;
  const [name = 'home', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const arg = rest.length ? decodeURIComponent(rest.join('/')) : undefined;
  const fn = views[name] || views.home;
  hideMenu();
  document.querySelectorAll('#nav a, #tabbar a').forEach(a => a.classList.toggle('on', a.dataset.nav === name || (name === '' && a.dataset.nav === 'home')));
  closeSheet();
  document.querySelectorAll('#side-playlists a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === location.hash));
  const v = h('div', { class: 'view v-' + (views[name] ? name : 'home') });
  main.replaceChildren(v);
  main.scrollTop = 0;
  setTopbar(name, arg, v);
  try { await fn(v, arg); }
  catch (e) { if (my === routeToken) v.replaceChildren(errorBox(e, route)); console.error(e); }
  if (my === routeToken) { markPlaying(main); setTopbar(name, arg, v); }
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------- phone top bar
// A compact bar that shows the page title once the big title scrolls away,
// with a back button on pages you drill into (albums, artists, playlists…).
const TAB_ROOTS = ['', 'home', 'search', 'me', 'library', 'settings'];
let navDepth = 0;
window.addEventListener('hashchange', () => { navDepth++; });
function setTopbar(name, arg, v) {
  const root = TAB_ROOTS.includes(name) && !(name === 'me' && arg);
  const back = $('mtop-back');
  back.hidden = root;
  $('mtop-title').textContent = v.querySelector('h1')?.textContent || '';
  document.body.classList.toggle('has-back', !root);
  document.body.className = document.body.className.replace(/\bpg-\S+/g, '').trim() + ' pg-' + (name || 'home');
  topbarScroll();
}
function topbarScroll() {
  const h1 = main.querySelector('.view h1');
  const solid = h1 ? h1.getBoundingClientRect().bottom < $('mtop').getBoundingClientRect().bottom + 4 : main.scrollTop > 40;
  $('mtop').classList.toggle('solid', solid);
}
$('mtop-back').innerHTML = I.chevronLeft;
$('mtop-back').onclick = () => { if (navDepth > 1 && history.length > 1) history.back(); else go('#/'); };
main.addEventListener('scroll', topbarScroll, { passive: true });

// ---------------------------------------------------------------- sidebar
function renderTabbar() {
  const items = [['home', 'Home', I.home], ['search', 'Search', I.search], ['me', 'Your music', I.headphones], ['library', 'Library', I.library], ['settings', 'Settings', I.settings]];
  $('tabbar').replaceChildren(...items.map(([k, l, ic]) => h('a', { href: '#/' + (k === 'home' ? '' : k), 'data-nav': k }, h('span', { html: ic.replace(/width="20" height="20"/, 'width="22" height="22"') }), l)));
}
function renderNav() {
  const items = [['home', 'Home', I.home], ['me', 'Your music', I.headphones], ['search', 'Search', I.search], ['mixes', 'Mixes', I.shuffle], ['library', 'Library', I.library], ['import', 'Import', I.import], ['settings', 'Settings', I.settings]];
  $('nav').replaceChildren(...items.map(([k, l, ic]) => h('a', { href: '#/' + (k === 'home' ? '' : k), 'data-nav': k, title: l }, h('span', { html: ic, style: { display: 'contents' } }), h('span', {}, l))));
}
function renderSide() {
  const box = $('side-playlists');
  const items = [];
  if (library.liked.length) items.push(h('a', { href: '#/liked', title: 'Liked songs' }, h('div', { class: 'ph', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, '14') }), h('span', { class: 'name' }, 'Liked songs')));
  library.playlists.forEach(pl => items.push(h('a', { href: `#/playlist/${pl.id}`, title: pl.name }, img(pl.artwork || pl.tracks[0]?.artwork), h('span', { class: 'name' }, pl.name))));
  const groups = ORDER.filter(k => ACCOUNTS[k].linked()).map(k => {
    const g = h('div', { class: 'side-group' });
    accountPlaylists(k).then(list => {
      if (!list.length) return;
      g.append(h('div', { class: 'side-sub' }, svcDot(k), ACCOUNTS[k].label),
        ...list.map(it => h('a', { href: it.href, title: it.title },
          it.liked ? h('div', { class: 'ph', style: { background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', color: '#140a07' }, html: I.heartFill.replace(/18/g, '14') }) : img(it.art),
          h('span', { class: 'name' }, it.title))));
      g.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === location.hash));
    }).catch(() => {});
    return g;
  });
  box.replaceChildren(...(items.length || groups.length ? [...items, ...groups] : [h('div', { class: 'side-empty' }, 'Import or create a playlist')]));
  const me = cloud.currentUser();
  const chip = me ? h('a', { class: 'me-chip', href: '#/settings', title: 'Your Strand account' },
    h('span', { class: 'me-av' }, (cloud.displayName(me)[0] || '?').toUpperCase()), h('span', { class: 'me-name' }, cloud.displayName(me))) : null;
  const st = ORDER.map(k => [k, ACCOUNTS[k].linked()]);
  $('conn').replaceChildren(chip || '', ...st.map(([k, ok]) => h('a', { href: ok ? `#/me/${k}` : '#/me', title: SERVICES[k].label + (ok ? ' linked' : ' not linked') },
    h('span', { class: 'dot' + (ok ? ' on' : ''), style: { background: ok ? SERVICES[k].color : 'var(--dim)', color: SERVICES[k].color } }), h('span', {}, SERVICES[k].label))));
}
on('library', () => { renderSide(); });
on('auth', () => { clearAccountPlaylists(); renderSide(); if (/^#\/(me|settings|import)?(\/|$)/.test(location.hash || '#/')) route(); });
on('settings', () => renderSide());

// ---------------------------------------------------------------- player bar
const btnPlay = $('btn-play'), seekEl = $('seek'), vol = $('volume');
$('btn-prev').innerHTML = I.prev; $('btn-next').innerHTML = I.next;
$('btn-shuffle').innerHTML = I.shuffle; $('btn-repeat').innerHTML = I.repeat;
$('btn-stage').innerHTML = I.expand; $('btn-panel').innerHTML = I.queue; $('stage-close').innerHTML = I.close;
btnPlay.onclick = P.toggle;
$('btn-prev').onclick = P.prev; $('btn-next').onclick = () => P.next();
$('btn-shuffle').onclick = P.toggleShuffle; $('btn-repeat').onclick = P.cycleRepeat;
$('bar-like').onclick = () => { if (P.state.track) { toggleLike(P.state.track); drawBar(); } };
$('btn-panel').onclick = () => {
  if (matchMedia('(max-width: 1180px)').matches) document.body.classList.toggle('panel-open');
  else document.body.classList.toggle('panel-off');
};
// ---------------------------------------------------------------- phone player sheet
const phoneLayout = matchMedia('(max-width: 760px)');
function openSheet() { if (phoneLayout.matches && P.state.track) { document.body.classList.add('np-open'); $('panel').scrollTop = 0; } }
function closeSheet() { document.body.classList.remove('np-open'); }
$('bar').addEventListener('click', e => { if (phoneLayout.matches && !e.target.closest('button, a, input')) openSheet(); });
$('np-close').innerHTML = I.chevronDown;
$('np-close').onclick = closeSheet;
$('np-prev').innerHTML = I.prev; $('np-next').innerHTML = I.next; $('np-shuffle').innerHTML = I.shuffle; $('np-repeat').innerHTML = I.repeat;
$('np-play').onclick = P.toggle; $('np-prev').onclick = P.prev; $('np-next').onclick = () => P.next();
$('np-shuffle').onclick = P.toggleShuffle; $('np-repeat').onclick = P.cycleRepeat;
const npSeek = $('np-seek');
let npSeeking = false;
npSeek.addEventListener('input', () => { npSeeking = true; setRange(npSeek, npSeek.value / 10); $('np-pos').textContent = fmt(npSeek.value / 1000 * P.state.duration); });
npSeek.addEventListener('change', () => { P.seek(npSeek.value / 1000 * P.state.duration); npSeeking = false; });
// Swipe down on the artwork/header to close
{
  let y0 = null;
  $('panel').addEventListener('touchstart', e => { y0 = $('panel').scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
  $('panel').addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) closeSheet(); y0 = null; }, { passive: true });
}

let seeking = false;
seekEl.addEventListener('input', () => { seeking = true; setRange(seekEl, seekEl.value / 10); $('t-pos').textContent = fmt(seekEl.value / 1000 * P.state.duration); });
seekEl.addEventListener('change', () => { P.seek(seekEl.value / 1000 * P.state.duration); seeking = false; });
vol.value = Math.round(settings.volume * 100); setRange(vol, vol.value);
let lastVol = settings.volume || 0.8;
vol.addEventListener('input', () => { P.setVolume(vol.value / 100); setRange(vol, vol.value); drawMute(); });
$('btn-mute').onclick = () => {
  if (settings.volume > 0) { lastVol = settings.volume; P.setVolume(0); } else P.setVolume(lastVol || 0.8);
  vol.value = Math.round(settings.volume * 100); setRange(vol, vol.value); drawMute();
};
function drawMute() { const b = $('btn-mute'); b.innerHTML = settings.volume > 0 ? I.volume : I.mute; b.title = settings.volume > 0 ? 'Mute' : 'Unmute'; b.setAttribute('aria-label', b.title); }
drawMute();
function setRange(el, pct) { el.style.setProperty('--v', pct + '%'); }

function sourcePill(el) {
  const { provider, score, loading } = P.state;
  el.replaceChildren();
  if (loading) return;                       // no "Finding source…" — the play button shows it's loading
  if (!provider) return;
  el.append(h('span', { class: 'dot', style: { background: SERVICES[provider].color } }), SERVICES[provider].label + (score != null ? ` · ${Math.round(score * 100)}% match` : ''));
}

function drawBar() {
  const t = P.state.track;
  $('bar-art').src = t?.artwork || '';
  document.body.classList.toggle('has-track', !!t);
  $('panel').style.setProperty('--np-img', t?.artwork ? `url("${t.artwork}")` : 'none');
  $('bar-title').textContent = t ? t.title : 'Pick something to play';
  $('bar-artist').replaceChildren(t ? (t.artistId ? h('a', { href: `#/artist/${t.artistId}` }, t.artist) : t.artist) : '');
  $('bar-like').innerHTML = t && isLiked(t) ? I.heartFill : I.heart;
  $('bar-like').classList.toggle('on', !!(t && isLiked(t)));
  $('bar-like').setAttribute('aria-pressed', String(!!(t && isLiked(t))));
  $('bar-like').style.visibility = t ? 'visible' : 'hidden';
  btnPlay.innerHTML = P.state.playing ? I.pause : I.play;
  btnPlay.classList.toggle('loading', P.state.loading);
  $('btn-shuffle').classList.toggle('on', P.state.shuffle);
  const rp = $('btn-repeat'); rp.classList.toggle('on', P.state.repeat !== 'off'); rp.classList.toggle('one', P.state.repeat === 'one');
  rp.style.position = 'relative'; rp.title = 'Repeat: ' + P.state.repeat;
  sourcePill($('bar-source'));
  $('np-play').innerHTML = P.state.playing ? I.pause : I.play;
  for (const b of [btnPlay, $('np-play')]) b.setAttribute('aria-label', P.state.playing ? 'Pause' : 'Play');
  $('np-play').classList.toggle('loading', P.state.loading);
  $('np-shuffle').classList.toggle('on', P.state.shuffle);
  for (const id of ['np-shuffle', 'btn-shuffle']) $(id)?.setAttribute('aria-pressed', String(!!P.state.shuffle));
  for (const id of ['np-repeat', 'btn-repeat']) $(id)?.setAttribute('aria-label', 'Repeat: ' + P.state.repeat);
  $('np-repeat').classList.toggle('on', P.state.repeat !== 'off'); $('np-repeat').classList.toggle('one', P.state.repeat === 'one'); $('np-repeat').style.position = 'relative';
  document.title = t ? `${t.title} · ${t.artist} — Strand` : 'Strand';
  $('stage').classList.toggle('playing', P.state.playing);
}
function drawTime() {
  const { position, duration } = P.state;
  if (!seeking) {
    const pct = duration ? Math.min(100, position / duration * 100) : 0;
    seekEl.value = pct * 10; setRange(seekEl, pct);
    $('t-pos').textContent = fmt(position);
  }
  $('t-dur').textContent = fmt(duration);
  const pct = duration ? Math.min(100, position / duration * 100) : 0;
  $('bar-line').style.setProperty('--v', pct + '%');
  if (!npSeeking && document.body.classList.contains('np-open')) {
    npSeek.value = pct * 10; setRange(npSeek, pct);
    $('np-pos').textContent = fmt(position); $('np-dur').textContent = fmt(duration);
  }
  panelLyrics.update(position);
  if (!$('stage').hidden) stageLyrics.update(position);
}

// ---------------------------------------------------------------- now playing panel
function drawPanel() {
  const t = P.state.track, prov = P.state.provider || P.state.trying;
  const media = $('np-media');
  media.classList.toggle('video', prov === 'youtube');
  media.classList.toggle('sc', prov === 'soundcloud');
  $('np-art').src = t?.artwork || '';
  $('np-art').style.visibility = t?.artwork ? 'visible' : 'hidden';
  $('np-empty').hidden = !!t;
  $('np-title').textContent = t?.title || '';
  $('np-artist').replaceChildren(t ? (t.artistId ? h('a', { href: `#/artist/${t.artistId}` }, t.artist) : t.artist) : '');
  const src = $('np-source'); src.replaceChildren();
  if (t) {
    const pill = h('span', { class: 'src-pill' }); sourcePill(pill); src.append(pill);
    if (P.state.error) src.append(h('div', { class: 'dim', style: { fontSize: '12px', width: '100%' } }, P.state.error));
    // Phones: say plainly whether this source keeps playing when you leave Strand.
    if (isPhone() && P.state.provider) {
      const bg = P.BACKGROUND[P.state.provider];
      const note = bg === true ? 'Keeps playing when you lock the phone or switch apps'
        : bg === 'external' ? 'Playing in the Spotify app — keeps going when locked'
        : P.state.provider === 'youtube' ? 'Pauses when you lock the phone or leave Strand (YouTube’s rules)'
        : P.state.provider === 'soundcloud' ? 'May pause when you lock the phone (SoundCloud’s player)'
        : 'May pause when you leave Strand';
      src.append(h('div', { class: 'bg-note' + (bg === true || bg === 'external' ? ' ok' : ''), style: { fontSize: '12px', width: '100%' } }, note));
    }
    src.append(h('button', { class: 'src-pill', onClick: () => copy(shareUrl(t)) }, h('span', { html: I.link }), 'Share'));
  }
}
let panelTab = 'lyrics';
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  panelTab = b.dataset.tab;
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  drawPanelBody();
});
const panelBody = $('panel-body');
const lyricsHost = h('div', {});
const queueHost = h('div', {});
function drawPanelBody() {
  panelBody.replaceChildren(panelTab === 'lyrics' ? lyricsHost : queueHost);
  if (panelTab === 'queue') drawQueue();
}
function drawQueue() {
  const { queue, index } = P.state;
  const item = (t, i) => h('div', { class: 'q-item' + (i === index ? ' cur' : ''), role: 'button', tabindex: 0, 'aria-label': `Play ${t.title} by ${t.artist}`, onClick: () => P.playAt(i), onKeydown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); P.playAt(i); } } },
    img(t.artwork), h('div', { style: { minWidth: 0 } }, h('div', { class: 't' }, t.title), h('div', { class: 's' }, t.origin && t.origin !== 'catalog' ? svcDot(t.origin) : null, t.artist)),
    i !== index ? h('button', { class: 'icon-btn', title: 'Remove', html: I.close, onClick: e => { e.stopPropagation(); P.removeFromQueue(i); } }) : h('span'));
  if (!queue.length) return queueHost.replaceChildren(h('div', { class: 'empty' }, 'Your queue is empty'));
  queueHost.replaceChildren(
    h('div', { class: 'q-label' }, 'Now playing'), index >= 0 ? item(queue[index], index) : null,
    h('div', { class: 'q-label' }, `Next up · ${Math.max(0, queue.length - index - 1)}`),
    ...queue.slice(index + 1, index + 101).map((t, k) => item(t, index + 1 + k)));
}

// ---------------------------------------------------------------- lyrics component
function lyricsView(root, scroller, { big = false } = {}) {
  let track = null, data = null, els = [], last = -2, userScroll = 0;
  scroller.addEventListener('wheel', () => { userScroll = Date.now(); }, { passive: true });
  scroller.addEventListener('touchmove', () => { userScroll = Date.now(); }, { passive: true });
  const offsetCtl = () => {
    const lab = h('span', {}, (settings.lyricsOffset >= 0 ? '+' : '') + (settings.lyricsOffset / 1000).toFixed(2) + 's');
    const adj = d => { setSetting('lyricsOffset', settings.lyricsOffset + d); lab.textContent = (settings.lyricsOffset >= 0 ? '+' : '') + (settings.lyricsOffset / 1000).toFixed(2) + 's'; };
    return h('div', { class: 'offset', title: 'Lyrics timing offset' }, h('button', { onClick: () => adj(-250) }, '−'), lab, h('button', { onClick: () => adj(250) }, '+'));
  };
  async function set(t) {
    track = t; data = null; els = []; last = -2;
    if (!t) return root.replaceChildren(h('div', { class: 'empty' }, 'Play something to see lyrics'));
    root.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'spinner' })));
    let d;
    try { d = await fetchLyrics(t); } catch { d = null; }
    if (track !== t) return;
    data = d; render();
  }
  function render() {
    const wrap = h('div', { class: 'lyrics' });
    if (!data || (!data.lines && !data.plain)) {
      wrap.append(h('div', { class: 'empty' }, data?.instrumental ? '♪ Instrumental' : 'No lyrics found for this song'));
      return root.replaceChildren(wrap);
    }
    wrap.append(h('div', { class: 'lyrics-head' }, h('span', {}, (data.lines ? 'Synced · ' : 'Unsynced · ') + data.source), data.lines ? offsetCtl() : null));
    if (data.lines) {
      els = data.lines.map(l => {
        const e = h('div', { class: 'line' + (l.text ? '' : ' gap') }, l.text || '• • •');
        e.onclick = () => P.seek(Math.max(0, l.t - settings.lyricsOffset));
        wrap.append(e); return e;
      });
    } else wrap.append(h('div', { class: 'plain' }, data.plain));
    root.replaceChildren(wrap);
    last = -2;
  }
  function update(pos) {
    if (!data?.lines || !els.length) return;
    const ms = pos + settings.lyricsOffset;
    const lines = data.lines;
    const i = activeIndex(lines, ms);
    if (i !== last) {
      els.forEach((e, k) => { e.classList.toggle('active', k === i); e.classList.toggle('past', k < i); if (k !== i) e.style.removeProperty('--p'); });
      last = i;
      if (i >= 0 && Date.now() - userScroll > 3000 && scroller.offsetParent !== null) {
        const e = els[i];
        const top = e.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - scroller.clientHeight * (big ? 0.4 : 0.32);
        scroller.scrollTo({ top, behavior: 'smooth' });
      }
    }
    if (i >= 0) {
      const L = lines[i];
      let p;
      if (L.words?.length) {
        const total = L.words.reduce((s, w) => s + w.text.length, 0) || 1;
        let done = 0;
        for (let k = 0; k < L.words.length; k++) {
          const w = L.words[k], nt = L.words[k + 1]?.t ?? L.end;
          if (ms >= nt) done += w.text.length;
          else if (ms >= w.t) { done += w.text.length * (ms - w.t) / Math.max(1, nt - w.t); break; }
          else break;
        }
        p = done / total;
      } else {
        const dur = Math.min(L.end - L.t, Math.max(1200, L.text.length * 75));
        p = (ms - L.t) / Math.max(1, dur);
      }
      els[i].style.setProperty('--p', Math.max(0, Math.min(1, p)) * 100 + '%');
    }
  }
  return { set, update };
}
const panelLyrics = lyricsView(lyricsHost, panelBody);
const stageLyricsHost = $('stage-lyrics');
const stageLyrics = lyricsView(stageLyricsHost, stageLyricsHost, { big: true });

// ---------------------------------------------------------------- stage
let stopViz = null;
function openStage() {
  $('stage').hidden = false;
  drawStage();
  stopViz = startVisualizer($('stage-viz'), { mode: 'radial', anchor: $('stage-art') });
  stageLyrics.set(P.state.track);
}
function closeStage() { $('stage').hidden = true; stopViz?.(); stopViz = null; }
function drawStage() {
  const t = P.state.track;
  $('stage-art').src = t?.artwork || '';
  $('stage-bg').style.setProperty('--stage-img', t?.artwork ? `url("${t.artwork}")` : 'none');
  $('stage-title').textContent = t?.title || 'Nothing playing';
  $('stage-artist').textContent = t?.artist || '';
  const tools = $('stage-tools'); tools.replaceChildren();
  const pill = h('span', { class: 'src-pill' }); sourcePill(pill); tools.append(pill);
  if (P.state.provider && P.state.provider !== 'preview') tools.append(h('span', { class: 'src-pill', title: 'Protected streams don’t expose audio data to apps' }, 'Visualizer: simulated'));
}
$('btn-stage').onclick = () => ($('stage').hidden ? openStage() : closeStage());
$('stage-close').onclick = closeStage;

// ---------------------------------------------------------------- events
let lastKey = null;
on('track', () => {
  drawBar(); drawPanel(); markPlaying(main);
  const t = P.state.track;
  if (t?.key !== lastKey) {
    lastKey = t?.key;
    panelLyrics.set(t);
    if (!$('stage').hidden) stageLyrics.set(t);
  }
  if (!$('stage').hidden) drawStage();
  if (panelTab === 'queue') drawQueue();
});
on('state', drawBar);
on('trying', drawPanel);
on('time', drawTime);
on('queue', () => { if (panelTab === 'queue') drawQueue(); });
on('library', () => { drawBar(); });

document.addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (e.key === ' ') { e.preventDefault(); P.toggle(); }
  else if (e.key === 'ArrowRight' && e.shiftKey) P.next();
  else if (e.key === 'ArrowLeft' && e.shiftKey) P.prev();
  else if (e.key === 'ArrowRight') P.seek(P.state.position + 5000);
  else if (e.key === 'ArrowLeft') P.seek(Math.max(0, P.state.position - 5000));
  else if (e.key.toLowerCase() === 'l') ($('stage').hidden ? openStage() : closeStage());
  else if (e.key === '/') { e.preventDefault(); go('#/search'); }
  else if (e.key === 'Escape') { hideMenu(); closeSheet(); if (!$('stage').hidden) closeStage(); document.body.classList.remove('panel-open'); }
});

// ---------------------------------------------------------------- boot
startUpdates(() => P.state.playing);





(async function boot() {
  // Back from Google's sign-in page (phones)?
  const g = await finishGoogleRedirect().catch(e => ({ error: e.message }));
  if (g?.error) setTimeout(() => toast(g.error), 600);
  else if (g?.ok) setTimeout(() => toast('YouTube connected'), 600);
  // Strand accounts: when configured, you must sign in before using the app.
  if (cloud.cloudEnabled()) {
    try { if (await cloud.finishProviderRedirect()) return; } catch (e) { return authScreen('signin', e.message); }
    const rec = cloud.recoveryFromHash();
    if (rec) return resetPasswordScreen(rec);
    if (!cloud.currentUser()) return authScreen(localStorage.getItem('strand:hasAccount') ? 'signin' : 'signup');
    localStorage.setItem('strand:hasAccount', '1');
    cloud.startSync();
    on('remote-update', () => { renderSide(); route(); });
  }
  await initLocal();
  await initItunes();
  // Covers for your cloud songs on devices that don't have the files.
  const coverAll = () => showCloudCovers([...library.playlists.flatMap(p => p.tracks), ...library.liked, ...library.recent], t => isLocalHere(t) && isLiveBlob(t.artwork)).then(n => { if (n) { renderSide(); if (/^#\/(playlist|library|liked)/.test(location.hash)) route(); } });
  setTimeout(coverAll, 300);
  on('remote-update', coverAll);
  // Desktop app: keep the iTunes library current (re-read it quietly at start).
  if (desktopItunes() && itunesData()?.from && itunesData().from !== 'file') setTimeout(() => syncFromComputer().then(r => { if (r) renderSide(); }).catch(() => {}), 4000);
  renderNav(); renderTabbar(); renderSide(); drawBar(); drawPanel(); drawPanelBody(); panelLyrics.set(null);
  try {
    const me = await handleSpotifyCallback();
    if (me) toast(`Spotify connected as ${me.display_name || me.id}`);
  } catch (e) { toast(e.message); }
  appleInit();
  route();
})();

// expose for debugging in devtools
window.strand = { player: P, catalog, library, settings, spApi, cloud };
