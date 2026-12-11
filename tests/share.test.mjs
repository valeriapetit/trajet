// KAN-32: share a route as a link, and open a shared link.  Run:  npm test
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
  server = http.createServer(async (req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html', 'utf8')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(path = '', { geo = true } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', ...(geo ? { geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] } : {}) });
  const page = await ctx.newPage();
  const errors = [], plans = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date(NOW.getTime() - 10 * 60000));
  await page.addInitScript(() => { window.__shared = []; navigator.share = d => { window.__shared.push(d); return Promise.resolve(); }; });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { plans.push(new URL(u).searchParams); return r.fulfill({ json: PLAN }); }
    return r.abort();
  });
  await page.goto(base + path);
  return { page, ctx, errors, plans };
}

test('KAN-32: no share button before a search; after one, it shares a link to the destination, never "My location"', async () => {
  const { page, ctx, errors } = await open();
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  assert.equal(await page.locator('#shareBtn').isHidden(), true);
  await page.evaluate(() => { localStorage.setItem('lastTo', JSON.stringify({ lat: 45.48, lon: -73.58, name: 'Atwater Market' })); });
  await page.reload();
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().waitFor();
  await page.locator('#shareBtn').click();
  const [d] = await page.evaluate(() => window.__shared);
  const u = new URL(d.url);
  assert.equal(u.searchParams.get('to'), '45.48000,-73.58000,Atwater Market');
  assert.equal(u.searchParams.has('from'), false, 'your own location stays private');
  assert.match(d.text, /How to get to Atwater Market/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-32: opening a shared link with a start plans that exact trip and cleans the address bar', async () => {
  const q = new URLSearchParams({ to: '45.48,-73.58,Atwater Market', from: '45.5306,-73.6189,Parc' });
  const { page, ctx, errors, plans } = await open('?' + q);
  await page.locator('.trip').first().waitFor();
  assert.equal(plans[0].get('fromPlace'), '45.5306,-73.6189');
  assert.equal(plans[0].get('toPlace'), '45.48,-73.58');
  assert.equal(await page.locator('#to').inputValue(), 'Atwater Market');
  assert.equal(await page.locator('#from').inputValue(), 'Parc');
  assert.equal(new URL(page.url()).search, '');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-32: a shared link without a start uses where you are; a stop comes along', async () => {
  const q = new URLSearchParams({ to: '45.48,-73.58,Atwater Market', stop: '45.539,-73.614,Jean-Talon', stay: '30' });
  const { page, ctx, plans } = await open('?' + q);
  await page.waitForFunction(() => document.getElementById('goBtn').disabled === false && document.getElementById('msg').textContent && !/Opening/.test(document.getElementById('msg').textContent));
  assert.ok(plans.length >= 1);
  assert.equal(plans[0].get('fromPlace'), '45.52,-73.56');
  assert.equal(plans[0].get('toPlace'), '45.539,-73.614');
  assert.equal(await page.locator('#stop').inputValue(), 'Jean-Talon');
  assert.equal(await page.locator('.stay .chip.on').innerText(), '30 min');
  await ctx.close();
});

test('KAN-32: a link to a place outside the served area is ignored', async () => {
  const { page, ctx, plans } = await open('?' + new URLSearchParams({ to: '48.85,2.35,Paris' }));
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#to').inputValue(), '');
  assert.equal(plans.length, 0);
  await ctx.close();
});
