// Ad-free mode: YouTube is never used; the switch is in Settings and survives a reload.
const { chromium } = require('playwright');
const path = require('path');
const results = []; const check = (n, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', n, info]);
(async () => {
  const { start } = require(path.join(__dirname, '..', 'server.js')); await start(5181);
  const b = await chromium.launch(); const ctx = await b.newContext();
  await ctx.route(u => u.pathname === '/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "export default { supabaseUrl: '', supabaseKey: '', youtubeKey: 'k', googleClientId: '', spotifyClientId: '' };" }));
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:5181/'); await p.waitForTimeout(1200);
  const song = { key: 'sp:1', title: 'Song', artist: 'Artist', origin: 'spotify', ids: { spotify: '1' }, previewUrl: 'https://x.test/p.m4a', durationMs: 200000 };
  const order = () => p.evaluate(async t => (await import('/js/player.js')).sourceOrder(t), song);
  const before = await order();
  check('Normally YouTube is used for Spotify songs', before.includes('youtube'), JSON.stringify(before));
  await p.evaluate(() => { location.hash = '#/settings'; }); await p.waitForTimeout(800);
  await p.check('#ad-free'); await p.waitForTimeout(300);
  const after = await order();
  check('Ad-free mode: YouTube is never used, preview still available', !after.includes('youtube') && after.includes('preview'), JSON.stringify(after));
  await p.reload(); await p.waitForTimeout(1200);
  await p.evaluate(() => { location.hash = '#/settings'; }); await p.waitForTimeout(800);
  check('The switch stays on after reopening', await p.isChecked('#ad-free') && !(await order()).includes('youtube'));
  check('No JavaScript errors', !errs.length, errs.join(' | '));
  await b.close();
  const failed = results.filter(r => r[0] === 'FAIL').length;
  for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : '');
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('CRASH [ad-free]', e.message); process.exit(1); });
