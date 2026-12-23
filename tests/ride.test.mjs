// "On your way": progress along a started trip, the end-of-trip question, reroute and confetti.  Run:  npm test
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

async function startTrip({ reducedMotion = 'no-preference', plan = PLAN } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', reducedMotion, geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], plans = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });   // 7:50, before "leave by"
  await page.addInitScript(() => localStorage.setItem('lastTo', JSON.stringify({ lat: 45.48, lon: -73.58, name: 'Atwater Market' })));
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { plans.push(u); return r.fulfill({ json: plan }); }
    return r.abort();
  });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
  return { page, ctx, errors, plans };
}
const card = p => p.locator('#ride');
const at = async (p, hhmm) => { await p.clock.fastForward(new Date(`2026-12-15T${hhmm}:00-05:00`) - await p.evaluate(() => Date.now())); };

test('starting a trip shows the card with "leave by" before you go', async () => {
  const { page, ctx, errors } = await startTrip();
  assert.equal(await card(page).isVisible(), true);
  const t = await card(page).innerText();
  assert.match(t, /On your way/);
  assert.match(t, /estimate/i);
  assert.match(t, /Leave by 7:59|Leave by 07:59|Now: Walk to/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('highlights the current part of the trip as time passes', async () => {
  const { page, ctx } = await startTrip();
  await at(page, '08:05');
  assert.match(await card(page).innerText(), /Now: Walk to Papineau/);
  assert.equal(await card(page).locator('.rstrip b.on').evaluate(e => [...e.parentNode.children].indexOf(e)), 0);
  await at(page, '08:13');
  assert.match(await card(page).innerText(), /Now: Ride 1 → Angrignon · get off at Berri-UQAM/);
  assert.match(await card(page).innerText(), /Next: Transfer to 2 at Berri-UQAM/);
  assert.equal(await card(page).locator('.rstrip b.on').evaluate(e => [...e.parentNode.children].indexOf(e)), 1);
  assert.equal(await card(page).locator('.rstrip b.done').count(), 1);
  await at(page, '08:25');
  assert.match(await card(page).innerText(), /Now: Ride 2 → Côte-Vertu/);
  await ctx.close();
});

test('the trip survives closing and reopening the app', async () => {
  const { page, ctx } = await startTrip();
  await at(page, '08:13');
  await page.reload();
  assert.match(await card(page).innerText(), /Now: Ride 1/);
  await ctx.close();
});

test('at the end it asks; "yes" throws confetti and congratulates', async () => {
  const { page, ctx, errors } = await startTrip();
  await at(page, '08:41');
  assert.match(await card(page).innerText(), /Did you make it\?/);
  await page.locator('[data-ride="yes"]').click();
  assert.equal(await page.locator('#confetti').count(), 1, 'confetti on screen');
  assert.match(await card(page).innerText(), /Congrats, you made it on time, I hope\./);
  await page.clock.runFor(4000);
  assert.equal(await page.locator('#confetti').count(), 0, 'confetti cleans itself up');
  await page.locator('#ride [data-ride="close"]').last().click();
  assert.equal(await card(page).isHidden(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('ride')), 'null');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('with reduced motion there is no confetti, only the message', async () => {
  const { page, ctx } = await startTrip({ reducedMotion: 'reduce' });
  await at(page, '08:41');
  await page.locator('[data-ride="yes"]').click();
  assert.equal(await page.locator('#confetti').count(), 0);
  assert.match(await card(page).innerText(), /Congrats, you made it on time, I hope\./);
  await ctx.close();
});

test('"not yet" offers a reroute, which plans again from where you are now', async () => {
  const { page, ctx, plans } = await startTrip();
  await at(page, '08:41');
  await page.locator('[data-ride="no"]').click();
  assert.match(await card(page).innerText(), /Reroute from here/);
  const before = plans.length;
  await page.locator('[data-ride="reroute"]').click();
  await page.waitForFunction(n => document.querySelectorAll('.trip').length && true, before);
  await page.waitForTimeout(200);
  assert.equal(plans.length, before + 1, 'asked the router again');
  const u = new URL(plans.at(-1));
  assert.equal(u.searchParams.get('fromPlace'), '45.52,-73.56');
  assert.equal(u.searchParams.has('time'), false, 'leaves now');
  assert.equal(await card(page).isHidden(), true);
  await ctx.close();
});

test('tapping "Start this trip" does not fold the trip', async () => {
  const { page, ctx } = await startTrip();
  assert.equal(await page.locator('.trip').first().locator('.steps').isVisible(), true);
  await ctx.close();
});

test('KAN-23: "I missed it" during the trip plans a new route from here, leaving now', async () => {
  const { page, ctx, plans, errors } = await startTrip();
  await at(page, '08:13');
  const btn = card(page).locator('.missed');
  assert.match(await btn.innerText(), /I missed it/);
  const before = plans.length;
  await btn.click();
  await page.waitForTimeout(500);
  assert.ok(plans.length > before, 'planned again');
  assert.equal(await card(page).isVisible(), false, 'old trip closed');
  assert.equal(await page.locator('#mode').inputValue(), 'now');
  const q = new URL(plans.at(-1)).searchParams;
  assert.match(q.get('fromPlace') || '', /45\.52/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-23: no "I missed it" once the trip is over (the end question offers a reroute instead)', async () => {
  const { page, ctx } = await startTrip();
  await at(page, '08:50');
  assert.equal(await card(page).locator('.missed').count(), 0);
  await ctx.close();
});

/* Valéria (13 Dec): "Make followed route move to the top" */
function twoTrips() {
  const p = structuredClone(PLAN), a = p.itineraries[0], b = structuredClone(a);
  const later = t => new Date(Date.parse(t) + 10 * 60000).toISOString();
  b.startTime = later(b.startTime); b.endTime = later(b.endTime);
  b.legs = b.legs.map(l => ({ ...l, startTime: later(l.startTime), endTime: later(l.endTime) }));
  b.legs[1] = { ...b.legs[1], routeShortName: '1', headsign: 'Angrignon' };
  p.itineraries.push(b);
  return p;
}
async function openTwo(reducedMotion) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', reducedMotion, geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });
  await page.addInitScript(() => localStorage.setItem('lastTo', JSON.stringify({ lat: 45.48, lon: -73.58, name: 'Atwater Market' })));
  await page.route('**/*', r => { const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) return r.fulfill({ json: twoTrips() });
    return r.abort(); });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await page.locator('#goBtn').click();
  await page.locator('.trip').nth(1).waitFor();
  return { page, ctx, errors };
}
test('the trip you follow moves to the top of the list, still marked, with its steps open', async () => {
  const { page, ctx, errors } = await openTwo('no-preference');
  const second = page.locator('.trip').nth(1);
  assert.match(await second.innerText(), /8:22|08:22/);
  await second.click();
  await page.locator('[data-start="1"]').click();
  const first = page.locator('.trip').first();
  assert.match(await first.getAttribute('class'), /\bchosen\b/);
  assert.match(await first.innerText(), /✓ Following this trip/);
  assert.match(await first.innerText(), /8:22|08:22/);
  assert.equal(await first.locator('.steps').isHidden(), false, 'its steps stay open');
  assert.equal(await page.locator('.trip.chosen').count(), 1);
  assert.match(await page.locator('.trip').nth(1).getAttribute('class'), /\bbest\b/, 'the fastest one keeps its outline');
  assert.ok(await page.evaluate(() => document.getAnimations().some(a => a.effect?.target?.classList?.contains('chosen'))), 'it glides up');
  // stays on top after reopening the app
  await page.reload();
  await page.locator('#goBtn').click();
  await page.locator('.trip').nth(1).waitFor();
  assert.match(await page.locator('.trip').first().getAttribute('class'), /\bchosen\b/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('with reduced motion, the followed trip jumps to the top without moving', async () => {
  const { page, ctx, errors } = await openTwo('reduce');
  await page.locator('.trip').nth(1).click();
  await page.locator('[data-start="1"]').click();
  assert.match(await page.locator('.trip').first().getAttribute('class'), /\bchosen\b/);
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.classList?.contains('trip')).length), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('following the extra departure: no "another departure time" note above it', async () => {
  const { page, ctx, errors } = await openTwo('reduce');
  const hasAlt = await page.locator('.altnote').count();
  await page.locator('.trip').nth(1).click();
  await page.locator('[data-start="1"]').click();
  if (hasAlt) assert.equal(await page.locator('.altnote').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-46: the trip you follow stays on screen after you leave, through the list refreshes, until you arrive', async () => {
  const { page, ctx, errors } = await startTrip();
  for (const hhmm of ['08:05', '08:20', '08:35']) {
    await page.clock.fastForward(new Date(`2026-12-15T${hhmm}:00-05:00`) - await page.evaluate(() => Date.now()));
    await page.clock.fastForward(31000);   // the list refreshes every 30 s
    assert.equal(await card(page).isVisible(), true, `the trip panel is still there at ${hhmm}`);
    assert.equal(await page.locator('#out .trip.chosen').count(), 1, `the followed card is still in the list at ${hhmm}`);
    assert.doesNotMatch(await page.locator('#out .trip.chosen').innerText(), /Too late to catch/, `not "too late" at ${hhmm}: you're on it`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-46: with a later departure of the same route in the list, the one you follow is not swapped out for it', async () => {
  const plan = structuredClone(PLAN), it = plan.itineraries[0], sh = t => t && new Date(Date.parse(t) + 30 * 60000).toISOString();
  const later = structuredClone(it);
  for (const k of ['startTime', 'endTime']) later[k] = sh(later[k]);
  for (const l of later.legs) { l.startTime = sh(l.startTime); l.endTime = sh(l.endTime); }
  plan.itineraries.push(later);
  const { page, ctx, errors } = await startTrip({ plan });
  const mine = await page.locator('#out .trip.chosen').innerText();
  await page.clock.fastForward(new Date('2026-12-15T08:20:00-05:00') - await page.evaluate(() => Date.now()));
  await page.clock.fastForward(31000);
  assert.equal(await page.locator('#out .trip.chosen').count(), 1, 'still in the list');
  assert.match(await page.locator('#out .trip.chosen').innerText(), new RegExp(mine.match(/\d\d:\d\d/)[0]), 'the same departure, not the later one');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* TRAJ-16: a fun fact bubble on the metro, never in the way */
test('TRAJ-16: one fun fact on the metro (about the station you go to), hidden after 10 s, once per trip', async () => {
  const { page, ctx, errors } = await startTrip();
  await at(page, '08:11');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#ride .rfact').count(), 0, 'not before you board');
  await at(page, '08:12');
  await page.locator('#ride .rfact').waitFor({ timeout: 20000 });
  assert.match(await page.locator('#ride .rfact').innerText(), /Berri-UQAM is where the green, orange and yellow lines meet[\s\S]*Fun fact · turn off/);
  await page.clock.fastForward(11000);
  await page.locator('#ride .rfact').waitFor({ state: 'detached', timeout: 5000 });
  await at(page, '08:23');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#ride .rfact').count(), 0, 'one per trip');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('TRAJ-16: no fact in the last 2 minutes before you get off; × closes it; "turn off" sticks', async () => {
  let { page, ctx } = await startTrip();
  await at(page, '08:14');                       // the green line ends at 8:15
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#ride .rfact').count(), 0);
  await at(page, '08:22');                       // orange line to Lionel-Groulx, off at 8:30
  await page.locator('#ride .rfact').waitFor({ timeout: 20000 });
  assert.match(await page.locator('#ride .rfact').innerText(), /Lionel-Groulx/);
  await page.locator('#ride .rfact .x').click();
  assert.equal(await page.locator('#ride .rfact').count(), 0, '× closes it');
  await ctx.close();
  ({ page, ctx } = await startTrip());
  await at(page, '08:12');
  await page.locator('#ride .rfact').waitFor({ timeout: 20000 });
  await page.locator('#ride [data-ride="factoff"]').click();
  assert.equal(await page.locator('#ride .rfact').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('facts')), '"off"');
  await ctx.close();
});
