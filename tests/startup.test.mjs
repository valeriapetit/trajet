// Startup with saved state: whatever Trajet finds on the phone, it opens without an error.  Run:  npm test
// (Dec 27 crash reports, alpha 0.98: a saved trip was drawn before the rest of the script had run.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, planXp, go } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TYPES = { js: 'text/javascript', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', woff2: 'font/woff2' };
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname.slice(1), ext = p.split('.').pop();
    if (p && TYPES[ext]) { try { return res.writeHead(200, { 'content-type': TYPES[ext] }).end(await readFile(ROOT + p)); } catch { return res.writeHead(404).end(); } }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ channel: 'chromium' });
});
after(async () => { await browser?.close(); server?.close(); });

/* follow a trip once, keep what Trajet saved, then open Trajet fresh with it in many situations */
let saved;
async function context({ locale = 'en-US', notify = 'granted', time = NOW.getTime() - 10 * 60000 } = {}) {
  const ctx = await browser.newContext({ locale, timezoneId: 'America/Toronto', geolocation: { latitude: 45.527, longitude: -73.549 }, permissions: ['geolocation', ...(notify === 'granted' ? ['notifications'] : [])] });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(time) });
  await page.addInitScript(notify => {
    if (notify === 'denied' || notify === 'default') Object.defineProperty(Notification, 'permission', { get: () => notify });
    PushManager.prototype.getSubscription = async () => null;
  }, notify);
  await page.route('**/*', r => { const u = r.request().url(); if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) return r.fulfill({ json: planXp() }); return r.abort(); });
  return { page, ctx, errors };
}
async function seed() {
  const { page, ctx } = await context();
  await page.addInitScript(() => localStorage.setItem('lastTo', JSON.stringify({ lat: 45.4806, lon: -73.5770, name: 'Atwater Market' })));
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await go(page);
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
  saved = await page.evaluate(() => ({ ...localStorage }));
  await ctx.close();
}

const CASES = [];
for (const min of [-10, 3, 15, 35, 90]) for (const notify of ['granted', 'default', 'denied']) CASES.push({ min, notify });
CASES.push({ min: -10, notify: 'granted', alerts: true }, { min: -10, notify: 'granted', locale: 'fr-CA' }, { min: 3, notify: 'granted', hash: '#expert' },
  { min: 3, notify: 'granted', focus: true }, { min: -10, notify: 'granted', facts: 'off' }, { min: 3, notify: 'granted', note: true });

test(`a saved followed trip, opened in ${CASES.length} situations (before leaving, on the way, after arriving; alerts allowed, not asked, blocked or on; French; expert; focus): no error, and the app works after`, async () => {
  await seed();
  for (const c of CASES) {
    const { page, ctx, errors } = await context({ locale: c.locale, notify: c.notify, time: NOW.getTime() + c.min * 60000 });
    await page.addInitScript(([s, c]) => {
      if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      const r = JSON.parse(localStorage.getItem('ride'));
      if (c.alerts) r.alerts = true;
      if (c.note) r.note = { t: 'A faster way: test', at: Date.now() };
      localStorage.setItem('ride', JSON.stringify(r));
      if (c.facts) localStorage.setItem('facts', JSON.stringify(c.facts));
    }, [saved, c]);
    await page.goto(base + (c.hash || ''));
    await page.waitForTimeout(500);
    const label = JSON.stringify(c);
    assert.deepEqual(errors, [], `${label}: no error on opening`);
    if (c.focus && await page.locator('[data-ride="focus"]').isVisible()) await page.locator('[data-ride="focus"]').click();
    await page.clock.runFor(16000);   // the 15 s refresh
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(errors, [], `${label}: no error on the next refresh`);
    assert.equal(await page.locator('#crash').isVisible(), false, `${label}: no crash card`);
    await ctx.close();
  }
});
