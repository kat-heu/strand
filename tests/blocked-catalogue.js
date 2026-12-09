// Networks that block Apple's catalogue / Deezer: search, charts and previews go
// through the relay instead (and the phone remembers). If the relay can't help
// either, nothing is remembered and the normal fallbacks apply.
const { chromium, devices } = require('playwright');
const path = require('path');
const results = []; const check = (n, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', n, info]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RELAY = 'https://relay.test', BASE = 'http://127.0.0.1:5177/';
const song = { wrapperType: 'track', kind: 'song', trackId: 501, trackName: 'Relay Song', artistName: 'Blocked Band', collectionName: 'Detour', artistId: 9, collectionId: 7, artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg', previewUrl: 'https://audio-ssl.itunes.apple.com/p/song.m4a', trackTimeMillis: 3000 };
function wav(sec = 3, rate = 8000) {
  const n = sec * rate, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}
async function run(relayWorks) {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['Pixel 7'] });
  const relayHits = [];
  await ctx.route(u => u.pathname === '/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default { supabaseUrl: '', supabaseKey: '', supabaseRelay: '${RELAY}', spotifyClientId: '', googleClientId: '', youtubeKey: '', appleDevToken: '' };` }));
  // the network blocks these outright
  await ctx.route(/itunes\.apple\.com|rss\.applemarketingtools|deezer\.com|dzcdn|mzstatic|lrclib/, r => r.abort('connectionrefused'));
  await ctx.route(/audius|jamendo|fonts\.g/, r => r.abort());
  await ctx.route(RELAY + '/**', r => {
    const u = new URL(r.request().url()); relayHits.push(u.pathname);
    if (!relayWorks) return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (u.pathname.startsWith('/x/itunes/')) {
      const d = JSON.stringify({ resultCount: 1, results: [song] }), cb = u.searchParams.get('callback');
      return r.fulfill({ contentType: cb ? 'text/javascript' : 'application/json', headers: cors, body: cb ? `${cb}(${d});` : d });
    }
    if (u.pathname.startsWith('/x/itpreview/')) return r.fulfill({ contentType: 'audio/wav', headers: cors, body: wav() });
    if (u.pathname.startsWith('/x/mz1/')) return r.fulfill({ contentType: 'image/svg+xml', headers: cors, body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' });
    return r.fulfill({ status: 404, body: '' });
  });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '#/search'); await sleep(1200);
  await p.locator('.searchbar input').fill('relay song'); await sleep(4500);
  const out = {
    found: await p.locator('.row', { hasText: 'Relay Song' }).count(),
    remembered: await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('strand:blockedHosts') || '{}'))),
    relayHits: [...new Set(relayHits.map(x => x.split('/').slice(0, 3).join('/')))],
  };
  if (out.found) {
    await p.locator('.row', { hasText: 'Relay Song' }).first().tap(); await sleep(3000);
    out.play = await p.evaluate(async () => { const E = await import('/js/engine.js'); return { prov: strand.player.state.provider, playing: strand.player.state.playing, src: E.el.src.slice(0, 60), d: E.describe() }; });
    out.artRelayed = await p.evaluate(() => [...document.images].some(i => i.src.startsWith('https://relay.test/x/mz1/') && i.naturalWidth > 0));
  }
  out.relayHits = [...new Set(relayHits.map(x => x.split('/').slice(0, 3).join('/')))];
  out.errs = errs;
  await b.close();
  return out;
}
(async () => {
  const { start } = require(path.join(__dirname, '..', 'server.js')); await start(5177);
  const a = await run(true);
  check('Apple’s catalogue blocked: search still finds songs (through the relay)', a.found > 0, JSON.stringify(a));
  check('…and the phone remembers to use the relay for it', a.remembered.includes('itunes.apple.com'), JSON.stringify(a.remembered));
  check('…previews play through the relay', a.play?.prov === 'preview' && a.play?.playing && a.relayHits.includes('/x/itpreview'), JSON.stringify(a));
  check('…cover art loads through the relay', a.artRelayed, JSON.stringify(a.relayHits));
  const n = await run(false);
  check('Relay can’t help: nothing remembered, no crash', !n.remembered.length && !n.errs.length, JSON.stringify(n));
  check('No JavaScript errors', !a.errs.length, a.errs.join(' | '));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : '');
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : ''); console.error('CRASH [blocked-catalogue]', e.message.slice(0, 800)); process.exit(1); });
