// Accessibility: button names follow state, keyboard in the queue, search field settings.
const { chromium, devices } = require('playwright');
const path = require('path'); const fs = require('fs');
const results = []; const check = (n, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', n, info]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function wav(sec = 3, rate = 8000) {
  const n = sec * rate, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}
(async () => {
  const { start } = require(path.join(__dirname, '..', 'server.js')); await start(5171);
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'public', 'config.js'), 'utf8').replace(/supabase(Url|Key): '[^']*'/g, "supabase$1: ''").replace(/youtubeKey: '[^']*'/, "youtubeKey: ''");
  await ctx.route(u => u.pathname === '/config.js', r => r.fulfill({ contentType: 'text/javascript', body: cfg }));
  await ctx.route(/itunes\.apple|rss\.apple|lrclib/, r => r.fulfill({ contentType: 'application/json', body: '{"results":[]}' }));
  await ctx.route(/fonts\.g|deezer/, r => r.abort());
  let jamCid = null;
  await ctx.route('https://api.jamendo.com/**', r => {
    const u = new URL(r.request().url()); jamCid = u.searchParams.get('client_id');
    if (u.pathname.startsWith('/v3.0/tracks/file') || u.pathname.endsWith('.mp3')) return r.fulfill({ contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: wav() });
    r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ headers: { status: 'success' }, results: [{ id: '777', name: 'Open Road', artist_name: 'Free Band', album_name: 'CC', album_image: '', duration: 3, audio: 'https://api.jamendo.com/v3.0/tracks/file/?id=777' }] }) });
  });
  const calls = [];
  const T = (id, title, name, extra = {}) => ({ id, title, user: { name, handle: name }, artwork: { '480x480': '' }, duration: 3, genre: 'Electronic', is_streamable: true, ...extra });
  await ctx.route('https://api.audius.co/**', r => {
    const u = new URL(r.request().url()); calls.push(u.pathname + ' app=' + u.searchParams.get('app_name'));
    const J = d => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(d) });
    if (u.pathname === '/v1/tracks/trending') return J({ data: [T('a1', 'Sunrise Loop', 'Kora'), T('a2', 'Night Market', 'Lumen'), T('a3', 'Paid Song', 'X', { stream_conditions: { usdc_purchase: {} } })] });
    if (u.pathname === '/v1/tracks/search') return J({ data: [T('a9', 'Glass Hours (free remix)', 'Kora')] });
    if (/\/stream$/.test(u.pathname)) return r.fulfill({ contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: wav() });
    return J({ data: [] });
  });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:5171/'); await sleep(2000);
  const lab = id => p.getAttribute('#' + id, 'aria-label');
  check('Play button is named "Play" when stopped', await lab('btn-play') === 'Play', await lab('btn-play'));
  await p.locator('.card', { hasText: 'Sunrise Loop' }).click(); await sleep(2000);
  check('…and "Pause" while playing', await lab('btn-play') === 'Pause' && await lab('np-play') === 'Pause', await lab('btn-play'));
  await p.click('#btn-shuffle'); await sleep(200);
  check('Shuffle announces on/off (aria-pressed)', await p.getAttribute('#btn-shuffle', 'aria-pressed') === 'true');
  await p.click('#btn-repeat'); await sleep(200);
  check('Repeat announces its mode', /^Repeat: (all|one|on)/.test(await lab('btn-repeat') || ''), await lab('btn-repeat'));
  await p.click('#bar-like'); await sleep(200);
  check('Like announces liked (aria-pressed)', await p.getAttribute('#bar-like', 'aria-pressed') === 'true');
  // queue: add the other trending song, then use the keyboard
  await p.evaluate(() => strand.player.state.queue.length);
  await p.locator('.card', { hasText: 'Night Market' }).click(); await sleep(1500);
  await p.evaluate(() => { const P = strand.player; const t = P.state.queue[P.state.index]; P.addToQueue ? P.addToQueue({ ...t, key: t.key + ':x', title: 'Queued Song' }) : null; });
  const ql = await p.evaluate(() => strand.player.state.queue.length);
  const before = await p.evaluate(() => strand.player.state.index);
  await p.click('#panel [data-tab="queue"]'); await sleep(400);
  const other = p.locator('.q-item:not(.cur)').first();
  if (await other.count()) {
    await other.locator('button').focus(); await p.keyboard.press('Enter'); await sleep(500);
    const after = await p.evaluate(() => ({ i: strand.player.state.index, n: strand.player.state.queue.length }));
    check('Enter on a queue song’s Remove button removes it (doesn’t play it)', after.n === ql - 1 && after.i === before, JSON.stringify({ ql, before, after }));
    const it = p.locator('.q-item:not(.cur)').first();
    if (await it.count()) { const title = await it.locator('.t').textContent(); await it.focus(); await p.keyboard.press('Enter'); await sleep(1200);
      check('Enter on a queue song plays it', await p.evaluate(() => strand.player.state.track?.title) === title, title); }
  } else check('Queue shows other songs', false, 'queue length ' + ql);
  await p.evaluate(() => { location.hash = '#/search'; }); await sleep(800);
  const sp = await p.evaluate(() => { const i = document.querySelector('.searchbar input'); return { attr: i.getAttribute('spellcheck'), on: i.spellcheck, label: i.getAttribute('aria-label'), focused: document.activeElement === i }; });
  check('Search field: spellcheck off, labelled, focused on desktop', sp.attr === 'false' && sp.on === false && sp.label === 'Search' && sp.focused, JSON.stringify(sp));
  check('No JavaScript errors', !errs.length, errs.join(' | '));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : '');
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await b.close(); process.exit(failed ? 1 : 0);
})().catch(e => { for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : ''); console.error('CRASH [a11y]', e.message.slice(0, 800)); process.exit(1); });
