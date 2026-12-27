// KAN-34: focus view — full screen, one step at a time; the next step appears only when it's close.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, PLAN, at, go } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html', 'utf8')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function startFocus() {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date(NOW.getTime() - 10 * 60000));          // 7:50, before leaving
  await page.addInitScript(() => localStorage.setItem('lastTo', JSON.stringify({ lat: 45.48, lon: -73.58, name: 'Atwater Market' })));
  await page.route('**/*', r => { const u = r.request().url(); if (u.startsWith(base)) return r.continue(); if (/\/plan/.test(u)) return r.fulfill({ json: PLAN }); return r.abort(); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await go(page);
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
  await page.locator('[data-ride="focus"]').click();
  return { page, ctx, errors };
}
const at2 = async (page, t) => { await page.clock.setFixedTime(new Date(t)); await page.evaluate(() => drawFocus()); };

test('KAN-34: focus view opens full screen with one instruction and how long it lasts', async () => {
  const { page, ctx, errors } = await startFocus();
  assert.equal(await page.locator('#focus').isVisible(), true);
  const t = await page.locator('#focusBody').innerText();
  assert.match(t, /Atwater Market/);
  assert.match(t, /Get ready to leave/);
  assert.match(t, /Leave in 9 min/);
  assert.doesNotMatch(t, /Up next/i, 'the next step stays hidden until it is close');
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('focus')).fontFamily).then(f => /Jost/.test(f)), true, 'Daylight Bauhaus: Jost, like the app');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-34: the next step shows up only in the last 2 minutes', async () => {
  const { page, ctx } = await startFocus();
  await at2(page, at(4));                                 // walking to Papineau, 6 min left
  let t = await page.locator('#focusBody').innerText();
  assert.match(t, /Walk to Papineau/);
  assert.doesNotMatch(t, /Up next/i);
  await at2(page, at(9));                                 // 1 min before the walk ends
  t = await page.locator('#focusBody').innerText();
  assert.match(t, /Up next/i);
  assert.match(t, /Ride 1/);
  await ctx.close();
});

test('KAN-34: Exit focus (or Escape) goes back to the normal view; the trip keeps going', async () => {
  const { page, ctx } = await startFocus();
  await page.locator('#focusX').click();
  assert.equal(await page.locator('#focus').isHidden(), true);
  assert.equal(await page.locator('#ride').isVisible(), true);
  await page.locator('[data-ride="focus"]').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#focus').isHidden(), true);
  await ctx.close();
});
