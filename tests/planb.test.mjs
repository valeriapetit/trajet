// TRAJ-40, Plan B: when the trip planner is down, one tap opens the same trip in another app.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, PLAN } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1';
async function open({ down = true, ua, locale } = {}) {
  const ctx = await browser.newContext({ locale, userAgent: ua, timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], state = { down };
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => localStorage.setItem('lastTo', JSON.stringify({ lat: 45.48, lon: -73.58, name: 'Atwater Market' })));
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) return state.down ? r.fulfill({ status: 503, body: 'down' }) : r.fulfill({ json: PLAN });
    return r.abort();
  });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  return { page, ctx, errors, state };
}

test('TRAJ-40: planner down: Plan B offers Google Maps, Apple Maps and Waze with the same trip; a good search hides it', async () => {
  const { page, ctx, errors, state } = await open();
  assert.equal(await page.locator('#planb').isVisible(), false, 'nothing until it is needed');
  await page.locator('#goBtn').click();
  await page.locator('#planb').waitFor();
  assert.match(await page.locator('#msg').innerText(), /Routing failed/);
  assert.match(await page.locator('#planb').innerText(), /Plan B: open this trip in another app/);
  const links = await page.locator('#planb a').evaluateAll(a => a.map(x => [x.textContent, x.href, x.target, x.rel]));
  assert.deepEqual(links.map(l => l[0]), ['Google Maps', 'Apple Maps', 'Waze']);
  assert.match(links[0][1], /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=45\.52000,-73\.56000&destination=45\.48000,-73\.58000&travelmode=transit$/);
  assert.match(links[1][1], /^https:\/\/maps\.apple\.com\/\?saddr=45\.52000,-73\.56000&daddr=45\.48000,-73\.58000&dirflg=r$/);
  assert.match(links[2][1], /^https:\/\/waze\.com\/ul\?ll=45\.48000,-73\.58000&navigate=yes$/);
  for (const l of links) { assert.equal(l[2], '_blank'); assert.match(l[3], /noopener/); assert.match(l[3], /noreferrer/); }
  const small = await page.evaluate(() => [...document.querySelectorAll('#planb a')].filter(e => e.getBoundingClientRect().height < 44).length);
  assert.equal(small, 0, 'tap targets at least 44 px');
  state.down = false;
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().waitFor();
  assert.equal(await page.locator('#planb').isVisible(), false, 'gone once Trajet works again');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-40: on an iPhone, Apple Maps comes first; in French too; and the privacy panel says what Plan B sends', async () => {
  const { page, ctx } = await open({ ua: IPHONE, locale: 'fr-CA' });
  await page.locator('#goBtn').click();
  await page.locator('#planb').waitFor();
  assert.match(await page.locator('#planb').innerText(), /Plan B : ouvre ce trajet dans une autre app/);
  assert.deepEqual(await page.locator('#planb a').allInnerTexts(), ['Plans d’Apple', 'Google Maps', 'Waze']);
  await page.locator('#privacy > summary').click();
  assert.match(await page.locator('#privPlanB').innerText(), /Seulement si tu en touches une, ton départ et ta destination vont à cette app/);
  await page.locator('#langBtn').click();
  assert.match(await page.locator('#privPlanB').innerText(), /Only if you tap one, your start and destination go to that app/);
  await ctx.close();
});
