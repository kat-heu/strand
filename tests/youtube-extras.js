// YouTube extras inside the existing player:
//  - SponsorBlock skips creator-sponsored parts (never YouTube's own ads), can be turned off,
//    sends only a 4-character hash prefix, and a segment that runs to the end moves on.
//  - Every common YouTube link form plays directly; a single video still plays when
//    YouTube's data service isn't available; ad-free mode explains instead of failing.
//  - Coming back to Strand carries on a song that stopped in the background — but not
//    one you paused yourself.
const { chromium } = require('playwright');
const path = require('path');
const crypto = require('crypto');
const results = []; const check = (n, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', n, info]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Stand-in for YouTube's player: time runs while "playing"; seekTo moves it.
const MOCK_YT = `window.YT = { PlayerState:{ENDED:0,PLAYING:1,PAUSED:2}, Player: class {
  constructor(el,o){ this.o=o; this.vid=o.videoId; this.pos=0; this.last=performance.now(); this.st=1; this.seeks=[]; const d=document.createElement('div'); el.replaceWith(d); window.__yt=this; setTimeout(()=>o.events.onReady({target:this}),20); }
  _t(){ const n=performance.now(); if(this.st===1) this.pos+=(n-this.last)/1000*(window.__ytSpeed||1); this.last=n; }
  loadVideoById(id){ this._t(); this.vid=id; this.pos=0; this.st=1; window.__ytLoads=(window.__ytLoads||[]).concat(id); }
  playVideo(){ this._t(); this.st=1; } pauseVideo(){ this._t(); this.st=2; } stopVideo(){ this._t(); this.st=5; }
  seekTo(s){ this._t(); this.seeks.push(s); this.pos=s; } getCurrentTime(){ this._t(); return this.pos; } getDuration(){ return 60; }
  getPlayerState(){ this._t(); return this.st; } setVolume(){} }};
setTimeout(()=>window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(),10);`;
const VID = 'dQw4w9WgXcQ', VID2 = 'aaaaaaaaaaa';
const prefix = id => crypto.createHash('sha256').update(id).digest('hex').slice(0, 4);
const SEGMENTS = {
  [VID]: [{ segment: [2, 6], category: 'sponsor', actionType: 'skip', UUID: 's1' }, { segment: [8, 9], category: 'music_offtopic', actionType: 'skip', UUID: 's2' }, { segment: [10, 12], category: 'intro', actionType: 'skip', UUID: 's3' }],
  [VID2]: [{ segment: [1, 60], category: 'outro', actionType: 'skip', UUID: 'o1' }, { segment: [2, 60], category: 'selfpromo', actionType: 'skip', UUID: 'o2' }],
};
(async () => {
  const { start } = require(path.join(__dirname, '..', 'server.js')); await start(5183);
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const sbRequests = []; let videosApi = true;
  const mk = async (cfgKey = "youtubeKey: 'k'") => {
    const ctx = await b.newContext();
    await ctx.route(u => u.pathname === '/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default { supabaseUrl: '', supabaseKey: '', ${cfgKey}, googleClientId: '', spotifyClientId: '' };` }));
    await ctx.route('https://www.youtube.com/iframe_api', r => r.fulfill({ contentType: 'text/javascript', body: MOCK_YT }));
    await ctx.route('https://sponsor.ajay.app/**', r => {
      const u = new URL(r.request().url()); sbRequests.push(u.pathname + u.search);
      const pre = u.pathname.split('/').pop();
      const hits = Object.entries(SEGMENTS).filter(([id]) => prefix(id) === pre).map(([videoID, segments]) => ({ videoID, segments }));
      return hits.length ? r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(hits) }) : r.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Not Found' });
    });
    await ctx.route('https://www.googleapis.com/youtube/v3/videos**', r => {
      if (!videosApi) return r.fulfill({ status: 403, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: { message: 'quota' } }) });
      const id = new URL(r.request().url()).searchParams.get('id');
      r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ items: id.split(',').map(i => ({ id: i, snippet: { title: 'Nova Lane - Glass Hours (Official Video)', channelTitle: 'Nova Lane', thumbnails: {} }, contentDetails: { duration: 'PT1M' } })) }) });
    });
    await ctx.route('https://www.youtube.com/oembed**', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ title: 'Oembed Title', author_name: 'Oembed Channel' }) }));
    await ctx.route(/itunes\.apple|rss\.apple|lrclib|deezer|audius|jamendo|fonts\.g|i\.ytimg/, r => r.abort());
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    p.toasts = []; await p.exposeFunction('__toast', m => p.toasts.push(m));
    await p.goto('http://127.0.0.1:5183/'); await sleep(1000);
    await p.evaluate(async () => { const s = await import('/js/store.js'); s.on('toast', m => window.__toast(m)); });
    return { ctx, p };
  };
  const ytTrack = id => ({ key: 'yt:' + id, title: 'Video', artist: 'Channel', origin: 'youtube', ids: { youtube: id }, durationMs: 60000 });
  const all = [];

  // ---- SponsorBlock ----
  let { ctx, p } = await mk(); all.push(p);
  await p.evaluate(t => { window.__ytSpeed = 2; strand.player.playQueue([t], 0); }, ytTrack(VID)); await sleep(6000);
  let yt = await p.evaluate(() => ({ seeks: window.__yt.seeks, pos: window.__yt.pos }));
  check('SponsorBlock skips the sponsor segment (2s → 6s)', yt.seeks.includes(6), JSON.stringify(yt));
  check('…and the non-music part of a music video (8s → 9s)', yt.seeks.includes(9), JSON.stringify(yt));
  check('…but not categories that are off (intro)', !yt.seeks.includes(12), JSON.stringify(yt));
  check('Says what it skipped, as SponsorBlock', p.toasts.some(m => /Skipped sponsor segment \(SponsorBlock\)/.test(m)) && p.toasts.some(m => /non-music part/.test(m)), JSON.stringify(p.toasts));
  check('Only a 4-character hash prefix is sent, never the video ID', sbRequests.length > 0 && sbRequests.every(u => !u.includes(VID) && /\/api\/skipSegments\/[0-9a-f]{4}\?/.test(u)), JSON.stringify(sbRequests));
  const after = await p.evaluate(() => window.__yt.seeks.length);
  await p.evaluate(() => strand.player.seek(3000)); await sleep(800);
  check('Seeking back into a skipped part on purpose isn’t skipped again', await p.evaluate(n => window.__yt.seeks.length === n + 1, after), await p.evaluate(() => JSON.stringify(window.__yt.seeks)));
  // a segment running to the end moves on to the next song
  await p.evaluate(([a, c]) => { window.__ytSpeed = 1; strand.player.playQueue([a, c], 0); }, [ytTrack(VID2), ytTrack(VID)]); await sleep(3200);
  let st = await p.evaluate(() => ({ title: strand.player.state.track?.key, index: strand.player.state.index }));
  check('A sponsored part running to the end of the video goes to the next song', st.index === 1, JSON.stringify(st));
  // turned off in Settings
  await p.evaluate(() => { location.hash = '#/settings'; }); await sleep(700);
  check('SponsorBlock switch in Settings → Playback, on by default, says it doesn’t remove YouTube’s ads', await p.isChecked('#sponsorblock') && /doesn’t remove YouTube’s own ads/.test(await p.textContent('body')));
  await p.uncheck('#sponsorblock'); await sleep(200);
  await p.evaluate(t => { window.__ytSpeed = 2; strand.player.playQueue([t], 0); window.__yt.seeks = []; }, ytTrack(VID)); await sleep(6000);
  check('With it off, nothing is skipped', await p.evaluate(() => window.__yt.seeks.length === 0 && window.__yt.pos > 9), await p.evaluate(() => JSON.stringify({ seeks: window.__yt.seeks, pos: window.__yt.pos })));
  await ctx.close();

  // ---- links ----
  ({ ctx, p } = await mk()); all.push(p);
  const forms = {
    'youtube.com/watch?v=': `https://www.youtube.com/watch?v=${VID}&t=42s`,
    'youtu.be/': `https://youtu.be/${VID}?si=abc`,
    'music.youtube.com': `https://music.youtube.com/watch?v=${VID}&feature=share`,
    'm.youtube.com': `https://m.youtube.com/watch?v=${VID}`,
    'shorts': `https://youtube.com/shorts/${VID}?feature=share`,
    'live': `https://www.youtube.com/live/${VID}`,
    'embed': `https://www.youtube-nocookie.com/embed/${VID}`,
  };
  const parsed = await p.evaluate(async f => { const m = await import('/js/importer.js'); return Object.fromEntries(Object.entries(f).map(([k, u]) => [k, m.parseLink(u)])); }, forms);
  for (const [k, v] of Object.entries(parsed)) check(`Link form ${k} is recognised as a video`, v?.service === 'youtube' && v.kind === 'video' && v.id === VID, JSON.stringify(v));
  const notVideo = await p.evaluate(async () => { const m = await import('/js/importer.js'); return [m.parseLink('https://www.youtube.com/watch?v=short'), m.parseLink('https://www.youtube.com/playlist?list=PL123')]; });
  check('Bad video IDs are rejected; playlists stay playlists', notVideo[0] === null && notVideo[1]?.kind === 'playlist', JSON.stringify(notVideo));
  // paste into search → plays in the existing player
  await p.evaluate(() => { location.hash = '#/search'; }); await sleep(600);
  await p.fill('.searchbar input', forms.shorts); await sleep(900);
  await p.locator('button', { hasText: 'Open / import' }).click(); await sleep(2500);
  st = await p.evaluate(() => ({ prov: strand.player.state.provider, key: strand.player.state.track?.key, title: strand.player.state.track?.title }));
  check('A pasted Shorts link plays in the existing player', st.prov === 'youtube' && st.key === 'yt:' + VID, JSON.stringify(st));
  check('…using the existing player bar (no second player)', await p.evaluate(() => document.querySelectorAll('#media-yt iframe, #media-yt > div').length <= 1 && !!document.getElementById('btn-play')));
  // without YouTube's data service (quota used up)
  videosApi = false;
  await p.fill('.searchbar input', ''); await sleep(200);
  await p.fill('.searchbar input', `https://youtu.be/${VID2}`); await sleep(900);
  await p.locator('button', { hasText: 'Open / import' }).click(); await sleep(2500);
  st = await p.evaluate(() => ({ prov: strand.player.state.provider, key: strand.player.state.track?.key, title: strand.player.state.track?.title, artist: strand.player.state.track?.artist }));
  check('A single video still plays when YouTube’s data service is unavailable (title from oEmbed)', st.prov === 'youtube' && st.key === 'yt:' + VID2 && st.title === 'Oembed Title', JSON.stringify(st));
  videosApi = true;
  // ad-free mode
  await p.evaluate(async () => (await import('/js/store.js')).setSetting('adFree', true));
  await p.fill('.searchbar input', ''); await sleep(200);
  await p.fill('.searchbar input', forms['youtu.be/']); await sleep(900);
  await p.locator('button', { hasText: 'Open / import' }).click(); await sleep(1500);
  check('Ad-free mode: a YouTube link explains instead of failing', /Ad-free mode is on/.test(await p.textContent('#main')), (await p.textContent('#main')).slice(0, 300));
  await p.evaluate(async () => (await import('/js/store.js')).setSetting('adFree', false));
  await ctx.close();

  // ---- coming back after the phone was locked ----
  ({ ctx, p } = await mk()); all.push(p);
  const hide = h => p.evaluate(h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  await p.evaluate(t => { window.__ytSpeed = 1; strand.player.playQueue([t], 0); }, ytTrack('bbbbbbbbbbb')); await sleep(1500);
  await hide(true); await p.evaluate(() => window.__yt.pauseVideo()); await sleep(500);          // YouTube stops in the background
  await hide(false); await sleep(1800);
  check('Coming back: a song YouTube stopped in the background carries on', await p.evaluate(() => window.__yt.getPlayerState() === 1 && strand.player.state.playing), await p.evaluate(() => JSON.stringify({ st: window.__yt.getPlayerState(), playing: strand.player.state.playing })));
  check('…and says so', p.toasts.some(m => /Carried on/.test(m)), JSON.stringify(p.toasts));
  await p.evaluate(() => strand.player.toggle()); await sleep(400);                                 // you pause it yourself
  await hide(true); await sleep(300); await hide(false); await sleep(1500);
  check('A song you paused yourself stays paused', await p.evaluate(() => window.__yt.getPlayerState() === 2 && !strand.player.state.playing));
  await ctx.close();

  check('No JavaScript errors', all.every(x => !x.errs.length), all.flatMap(x => x.errs).join(' | '));
  await b.close();
  const failed = results.filter(r => r[0] === 'FAIL').length;
  for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : '');
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : ''); console.error('CRASH [youtube-extras]', e.message.slice(0, 800)); process.exit(1); });
