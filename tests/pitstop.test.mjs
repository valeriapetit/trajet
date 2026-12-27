// KAN-30: one optional stop on the way (a station to go through, or an errand of 15 min, 30 min or 1 h).
// The router is mocked: one reply for "to the stop", another for "from the stop".  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, at, go as goAgain, reveal } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html', 'utf8')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const EARLY = new Date(NOW.getTime() - 10 * 60000);              // 7:50: everything is still catchable
const STOP = { type: 'STOP', name: 'Jean-Talon', lat: 45.5390, lon: -73.6140 };
const walk = (a, b, from, to) => ({ mode: 'WALK', startTime: at(a), endTime: at(b), duration: (b - a) * 60, distance: (b - a) * 75, from: { name: from }, to: { name: to } });
/* to the stop: metro 2, arriving at Jean-Talon at 8:22 */
const TO_STOP = { itineraries: [{ startTime: at(2), endTime: at(22), duration: 20 * 60, transfers: 0, legs: [
  walk(2, 8, 'START', 'Mont-Royal'),
  { mode: 'SUBWAY', routeShortName: '2', routeColor: 'f58025', headsign: 'Côte-Vertu', startTime: at(10), endTime: at(20), duration: 600, from: { name: 'Mont-Royal' }, to: { name: 'Jean-Talon' }, intermediateStops: [{}, {}] },
  walk(20, 22, 'Jean-Talon', 'END')] }] };
/* from the stop: bus 55, one at 8:27 and the next one at 9:07 */
const bus = (s) => ({ startTime: at(s - 2), endTime: at(s + 23), duration: 25 * 60, transfers: 0, legs: [
  walk(s - 2, s, 'START', 'Saint-Laurent / Jean-Talon'),
  { mode: 'BUS', routeShortName: '55', headsign: 'Sud', startTime: at(s), endTime: at(s + 18), duration: 18 * 60, from: { name: 'Saint-Laurent / Jean-Talon' }, to: { name: 'Saint-Laurent / Mont-Royal' }, intermediateStops: [{}, {}, {}] },
  walk(s + 18, s + 23, 'Saint-Laurent / Mont-Royal', 'END')] });
const FROM_STOP = { itineraries: [bus(27), bus(67)] };

async function open({ now = EARLY } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], plans = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.addInitScript(to => localStorage.setItem('lastTo', JSON.stringify(to)), { lat: 45.4800, lon: -73.5800, name: 'Atwater Market' });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) {
      const q = new URL(u).searchParams; plans.push(q);
      const toStop = q.get('toPlace') === `${STOP.lat},${STOP.lon}`, fromStop = q.get('fromPlace') === `${STOP.lat},${STOP.lon}`;
      return r.fulfill({ json: toStop ? TO_STOP : fromStop ? FROM_STOP : { itineraries: [bus(27)] } });
    }
    if (/\/api\/v1\/geocode/.test(u)) return r.fulfill({ json: [STOP] });
    return r.abort();
  });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  return { page, ctx, errors, plans };
}
async function addStop(page) {
  await (await reveal(page, '#addStop')).click();
  await page.locator('#stop').fill('Jean-Talon');
  await page.locator('#sugg li[data-i]').first().click();
  /* picking a place searches right away (no Find button): let that search finish */
  await page.waitForTimeout(150); await page.waitForFunction(() => !document.getElementById('goBtn').disabled);
}
/* the stop and its "how long" chips are on the search screen: from the results, go back first */
const back = async page => { if (await page.locator('#backBtn').isVisible()) await page.locator('#backBtn').click(); };
const go = async page => { await goAgain(page); await page.locator('.trip').first().waitFor(); };

test('KAN-30: no stop by default; "+ Add a stop" opens one box with "Pass through" chosen', async () => {
  const { page, ctx, errors } = await open();
  assert.equal(await page.locator('#stopRow').isHidden(), true);
  assert.equal(await page.locator('#addStop').innerText(), '＋ Add a stop');
  await (await reveal(page, '#addStop')).click();
  assert.equal(await page.locator('#stopRow').isVisible(), true);
  assert.equal(await page.locator('#addStop').isHidden(), true);
  assert.deepEqual(await page.locator('.stay .chip').allInnerTexts(), ['Pass through', '15 min', '30 min', '1 h']);
  assert.equal(await page.locator('.stay .chip.on').innerText(), 'Pass through');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-30: pass through a station: two plans joined into one trip, the station is a step', async () => {
  const { page, ctx, errors, plans } = await open();
  await addStop(page); plans.length = 0;
  await go(page);
  assert.equal(plans.length, 2);
  assert.equal(plans[0].get('toPlace'), `${STOP.lat},${STOP.lon}`);
  assert.equal(plans[1].get('fromPlace'), `${STOP.lat},${STOP.lon}`);
  assert.equal(plans[1].get('toPlace'), '45.48,-73.58');
  assert.ok(new Date(plans[1].get('time')) >= new Date(at(22)), 'second plan starts once you reach the stop');
  const card = page.locator('.trip').first();
  assert.match(await card.innerText(), /📍 via/);
  assert.match(await card.innerText(), /arrive 0?8:50/);          // the 8:27 bus
  await card.click();
  const steps = await card.locator('.steps').innerText();
  assert.match(steps, /Pass through Jean-Talon/);
  assert.ok(steps.indexOf('Jean-Talon') < steps.indexOf('55'), 'the stop comes between the two parts');
  assert.match(steps, /Arrive Atwater Market/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-30: an errand of 30 min waits for the stay before the next bus', async () => {
  const { page, ctx, errors, plans } = await open();
  await addStop(page);
  await go(page);
  plans.length = 0;
  await back(page);
  await page.locator('.stay .chip', { hasText: '30 min' }).click();    // re-plans by itself
  await page.waitForFunction(() => document.querySelector('.trip')?.innerText.includes('🛍'));
  assert.ok(new Date(plans[1].get('time')) >= new Date(at(52)), 'second plan starts after the 30 min stay');
  const card = page.locator('.trip').first();
  assert.match(await card.innerText(), /🛍 30 min/);
  assert.match(await card.innerText(), /arrive 0?9:30/);          // 8:27 is too soon after a 30 min stop: the 9:07 bus
  assert.equal(await card.locator('.route .rp').count(), 1, 'the stay is drawn on the route line');
  await card.click();
  const steps = await card.locator('.steps').innerText();
  assert.match(steps, /Stop at Jean-Talon · 30 min/);
  assert.match(steps, /Head off again at 0?8:52/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-30: ✕ removes the stop and re-plans a normal trip; the stop is not saved', async () => {
  const { page, ctx, errors, plans } = await open();
  await addStop(page);
  await go(page);
  plans.length = 0;
  await back(page);
  await page.locator('#noStop').click();
  await page.waitForFunction(() => !document.querySelector('.trip')?.innerText.includes('via'));
  assert.equal(plans.length, 1);
  assert.equal(await page.locator('#stopRow').evaluate(e => e.hidden), true);
  assert.equal(await page.locator('#addStop').evaluate(e => e.hidden), false, 'back in the options');
  await back(page);
  await addStop(page);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  assert.equal(await page.locator('#stopRow').isHidden(), true, 'a new visit starts without a stop');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-30: a stop typed but not picked asks you to pick it', async () => {
  const { page, ctx, plans } = await open();
  await (await reveal(page, '#addStop')).click();
  await page.locator('#stop').fill('Jean');
  plans.length = 0;
  await goAgain(page);
  assert.match(await page.locator('#msg').innerText(), /Pick your stop from the suggestions/);
  assert.equal(plans.length, 0);
  await ctx.close();
});

test('KAN-30: "Arrive by" plans backwards: from the stop first, then to the stop before the stay', async () => {
  const { page, ctx, errors, plans } = await open();
  await addStop(page);
  await page.locator('.stay .chip', { hasText: '15 min' }).click();
  await (await reveal(page, '#mode')).selectOption('arr');
  await (await reveal(page, '#time')).fill('2026-12-15T09:40');
  plans.length = 0;
  await go(page);
  assert.equal(plans[0].get('fromPlace'), `${STOP.lat},${STOP.lon}`);
  assert.equal(plans[0].get('arriveBy'), 'true');
  assert.equal(plans[1].get('toPlace'), `${STOP.lat},${STOP.lon}`);
  assert.ok(new Date(plans[1].get('time')) <= new Date(at(63 - 15)), 'reach the stop 15 min before the last bus you can take');
  assert.match(await page.locator('.trip').first().innerText(), /🛍 15 min/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-30: Reset removes the stop too', async () => {
  const { page, ctx } = await open();
  await addStop(page);
  await (await reveal(page, '#resetBtn')).click();
  assert.equal(await page.locator('#stopRow').isHidden(), true);
  assert.equal(await page.locator('#stop').inputValue(), '');
  await ctx.close();
});

test('KAN-30: with an errand stop, "where to stand" is about the exit, not a transfer', async () => {
  const { page, ctx } = await open();
  await addStop(page);
  await page.locator('.stay .chip', { hasText: '30 min' }).click();
  await go(page);
  await page.locator('.trip').first().click();
  const steps = await page.locator('.trip').first().locator('.steps').innerText();
  assert.doesNotMatch(steps, /transfer to 55/);
  await ctx.close();
});

test('KAN-30: "I missed it" after reaching the stop plans straight to the destination; before it, keeps the stop', async () => {
  for (const [min, keeps] of [[15, true], [30, false]]) {
    const { page, ctx, plans } = await open();
    await addStop(page);
    await page.locator('.stay .chip', { hasText: '30 min' }).click();
    await go(page);
    await page.locator('.trip').first().click();
    await page.locator('[data-start="0"]').click();
    await page.clock.setFixedTime(new Date(at(min)));   // the stop starts at 8:22
    plans.length = 0;
    await page.locator('[data-ride="reroute"]').click();
    await page.waitForFunction(() => document.getElementById('goBtn').disabled === false && !/Finding/.test(document.getElementById('msg').textContent));
    assert.equal(plans[0].get('toPlace') === `${STOP.lat},${STOP.lon}`, keeps, `at +${min} min`);
    assert.equal(await page.locator('#stopRow').evaluate(e => e.hidden), !keeps);
    await ctx.close();
  }
});
