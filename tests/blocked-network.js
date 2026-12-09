// Networks that block supabase.co (as UAE mobile networks have): Strand signs in and
// syncs through the relay instead, and remembers it. When supabase.co works, the relay
// isn't used.
const { chromium, devices } = require('playwright');
const path = require('path');
const results = []; const check = (n, ok, info = '') => results.push([ok ? 'PASS' : 'FAIL', n, info]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIRECT = 'https://sb.test', RELAY = 'https://relay.test', BASE = 'http://127.0.0.1:5176/';
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }, body: body === undefined ? '' : JSON.stringify(body) });
const user = { id: 'u1', email: 'kat@example.com', user_metadata: { name: 'Kat' } };
function supabase(hits) {
  return route => {
    const req = route.request(), u = new URL(req.url());
    hits.push(u.pathname);
    if (req.method() === 'OPTIONS') return json(route, 204);
    if (u.pathname === '/auth/v1/health') return json(route, 200, { name: 'GoTrue' });
    if (u.pathname === '/auth/v1/settings') return json(route, 200, { external: { email: true } });
    if (u.pathname === '/auth/v1/token') {
      const b = JSON.parse(req.postData() || '{}');
      if (b.password !== 'secret123') return json(route, 400, { error_description: 'Invalid login credentials' });
      return json(route, 200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, user });
    }
    if (u.pathname === '/rest/v1/user_data') return json(route, req.method() === 'GET' ? 200 : 201, []);
    return json(route, 404, {});
  };
}
async function run(blocked) {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'] });
  const direct = [], relay = [];
  await ctx.route(DIRECT + '/**', blocked ? r => { direct.push('x'); return r.abort('namenotresolved'); } : supabase(direct));
  await ctx.route(RELAY + '/**', supabase(relay));
  await ctx.route(RELAY + '/x/**', r => r.fulfill({ status: 404, body: '' }));   // music-service part of the relay: not this test (routes added later win)
  await ctx.route(u => u.pathname === '/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default { supabaseUrl: '${DIRECT}', supabaseKey: 'pk', supabaseRelay: '${RELAY}', spotifyClientId: '', googleClientId: '', youtubeKey: '', appleDevToken: '' };` }));
  await ctx.route(/itunes\.apple|rss\.apple|lrclib|audius|jamendo|deezer|fonts\.g/, r => r.abort());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '#/'); await sleep(1500);
  await p.getByText('Sign in', { exact: true }).last().click().catch(() => {}); await sleep(300);
  await p.fill('.auth-form input[type=email]', 'kat@example.com');
  await p.fill('.auth-form input[type=password]', 'secret123');
  await p.click('.auth-submit'); await sleep(2500);
  const out = {
    signedIn: !(await p.locator('.auth-screen').count()),
    err: await p.locator('.auth-err').textContent().catch(() => ''),
    route: await p.evaluate(() => localStorage.getItem('strand:route')),
    direct: direct.length, relay: relay.length,
  };
  await p.reload(); await sleep(1500);
  out.afterReload = { signedIn: !(await p.locator('.auth-screen').count()), route: await p.evaluate(() => localStorage.getItem('strand:route')) };
  out.errs = errs;
  await b.close();
  return out;
}
(async () => {
  const { start } = require(path.join(__dirname, '..', 'server.js')); await start(5176);
  const blocked = await run(true);
  check('supabase.co blocked: sign-in still works (through the relay)', blocked.signedIn && blocked.relay > 0, JSON.stringify(blocked));
  check('…and the phone remembers to use the relay', blocked.route === '"relay"' && blocked.afterReload.signedIn && blocked.afterReload.route === '"relay"', JSON.stringify(blocked.afterReload));
  const ok = await run(false);
  check('supabase.co reachable: goes direct, relay not used', ok.signedIn && ok.relay === 0 && ok.direct > 0, JSON.stringify(ok));
  check('No JavaScript errors', !blocked.errs.length && !ok.errs.length, [...blocked.errs, ...ok.errs].join(' | '));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  for (const r of results) console.log(r[0], '-', r[1], r[0] === 'FAIL' ? '→ ' + r[2] : '');
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('CRASH [blocked-network]', e.message.slice(0, 800)); process.exit(1); });
