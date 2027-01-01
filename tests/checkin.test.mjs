// TRAJ-48: check-ins at each change of transport, re-syncing the trip from where you are.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, at as atISO, planXp, go } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

/* the same trip with every time from leg `from` on moved by `min` minutes (a late metro) */
function late(min, from = 1) {
  const p = planXp(), it = p.itineraries[0], sh = t => new Date(+new Date(t) + min * 60000).toISOString();
  it.legs.forEach((l, j) => { if (j >= from) { l.startTime = sh(l.startTime); l.endTime = sh(l.endTime); l.realTime = true; } });
  it.endTime = sh(it.endTime);
  return p;
}
/* another way: no T1, a bus T9 instead, arriving `end` min after 8:00 */
function other(end) {
  const p = planXp(), it = p.itineraries[0], L = it.legs;
  Object.assign(L[1], { mode: 'BUS', routeShortName: '55', routeColor: '009ee0', headsign: 'Sud', tripId: 'T9' });
  L[3].tripId = 'T8';
  const sh = (end - 40) * 60000;
  for (const l of L.slice(1)) { l.startTime = new Date(+new Date(l.startTime) + sh).toISOString(); l.endTime = new Date(+new Date(l.endTime) + sh).toISOString(); }
  it.endTime = atISO(end);
  return p;
}

async function follow({ next, geo = { latitude: 45.5265, longitude: -73.5495, accuracy: 10 }, allow = true } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', geolocation: geo, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], plans = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });   // 7:50: leave by 7:59
  await page.addInitScript(() => {
    localStorage.setItem('lastTo', JSON.stringify({ lat: 45.4806, lon: -73.5770, name: 'Atwater Market' }));
    const g = navigator.geolocation; window.__geo = { one: 0, watch: 0 };
    for (const k of ['getCurrentPosition', 'watchPosition']) { const f = g[k].bind(g); g[k] = (...a) => { window.__geo[k === 'watchPosition' ? 'watch' : 'one']++; return f(...a); }; }
  });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { plans.push(u); return r.fulfill({ json: plans.length === 1 ? planXp() : (typeof next === 'function' ? next(plans.length) : next || planXp()) }); }
    return r.abort();
  });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await go(page);
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
  if (!allow) await ctx.clearPermissions();
  return { page, ctx, errors, plans };
}
const card = p => p.locator('#ride');
const clock = async (p, hhmm) => { await p.clock.fastForward(new Date(`2026-12-15T${hhmm}:00-05:00`) - await p.evaluate(() => Date.now())); };
const saved = p => p.evaluate(() => JSON.parse(localStorage.getItem('ride')));

test('TRAJ-48: on track: at each change Trajet checks quietly and moves the times; nothing else is said', async () => {
  const { page, ctx, errors, plans } = await follow({ next: late(3) });
  assert.equal(plans.length, 1, 'no check right after starting: you just planned it');
  assert.match(await card(page).innerText(), /estimate from the timetable/);
  await clock(page, '07:58');   // 2 min before leaving
  await page.waitForFunction(() => /on track/.test(document.getElementById('ride').innerText));
  assert.equal(plans.length, 2);
  assert.match(plans[1], /fromPlace=45\.5265%2C-73\.5495/, 'asked from where you are');
  const t = await card(page).innerText();
  assert.match(t, /✓ on track · 0?7:58(?: [AP]M)?/);
  assert.match(t, /Leave by 0?8:02(?: [AP]M)?/, 'the metro is 3 min late: leave 3 min later');
  assert.doesNotMatch(t, /You’d miss|Faster from here/);
  const r = await saved(page);
  assert.equal(r.legs[1].startTime, atISO(15), 'the metro takes its new time');
  assert.equal(r.end, +new Date(atISO(43)), 'arrival moves too');
  assert.match(await card(page).locator('.rsteps li.k-arr').innerText(), /0?8:43(?: [AP]M)?/, 'the steps show the new times');
  const c = page.locator('#out .trip.chosen');
  assert.match(await c.innerText(), /Leave by 0?8:02(?: [AP]M)?[\s\S]*arrive 0?8:43/, 'the followed card in the list matches');
  assert.equal(await page.locator('#out .trip.chosen').count(), 1, 'still marked as the one you follow');
  await clock(page, '07:59');
  assert.equal(plans.length, 2, 'once per change');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-52: you might miss the next metro: after a second reading, Trajet keeps your plan and asks; "Show new route" switches', async () => {
  const { page, ctx, plans, errors } = await follow({ next: other(47) });
  await clock(page, '07:58');
  await page.waitForFunction(n => window.__geo.one >= 1, null);
  await page.waitForTimeout(300);
  assert.equal(plans.length, 2);
  assert.equal(await card(page).locator('.rwarn').count(), 0, 'one reading is not enough to say you would miss it');
  await page.clock.fastForward(20000);   // a second, fresh reading 20 s later
  await card(page).locator('.rwarn').waitFor();
  assert.equal(plans.length, 3, 'asked again from the second reading');
  assert.match(await card(page).locator('.rwarn').innerText(), /You might miss the metro 1 at 0?8:12(?: [AP]M)?\./);
  assert.equal((await saved(page)).legs[1].tripId, 'T1', 'the timeline is not swapped on its own');
  await card(page).getByRole('button', { name: 'Show new route' }).click();
  await page.waitForFunction(() => /T9/.test(localStorage.getItem('ride') || ''));
  assert.match(await page.locator('#msg').innerText(), /You’d miss the metro 1 at 0?8:12(?: [AP]M)?: new route from here, following it \(arrive 0?8:47(?: [AP]M)?\)/);
  assert.match(await card(page).innerText(), /55/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-52: "I’m on it" keeps the plan and stops asking about that metro', async () => {
  const { page, ctx, plans, errors } = await follow({ next: other(47) });
  await clock(page, '07:58');
  await page.waitForFunction(() => window.__geo.one >= 1); await page.waitForTimeout(300);
  await page.clock.fastForward(20000);
  await card(page).locator('.rwarn').waitFor();
  const btn = card(page).getByRole('button', { name: 'I’m on it' });
  assert.ok((await btn.boundingBox()).height >= 44);
  await btn.click();
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  const r = await saved(page);
  assert.equal(r.legs[1].tripId, 'T1', 'still your plan');
  assert.ok(r.keep.includes(1), 'that metro is remembered as made');
  const n = plans.length;
  await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('ride')); r.chk = -1; localStorage.setItem('ride', JSON.stringify(r)); });
  await page.reload(); await page.waitForTimeout(500);
  await clock(page, '07:59'); await page.waitForTimeout(300);
  assert.equal(plans.length, n, 'no new check about the metro you said you are on');
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-52: the second reading says you are on time after all: the times are re-synced, nothing is asked', async () => {
  const { page, ctx, plans } = await follow({ next: n => n === 2 ? other(47) : late(1) });
  await clock(page, '07:58');
  await page.waitForFunction(() => window.__geo.one >= 1); await page.waitForTimeout(300);
  await page.clock.fastForward(20000);
  await page.waitForFunction(() => /on track/.test(document.getElementById('ride').innerText));
  assert.equal(plans.length, 3);
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  assert.equal((await saved(page)).legs[1].tripId, 'T1');
  await ctx.close();
});

test('TRAJ-52: a new route that arrives within 3 min of your plan is not worth a question', async () => {
  const { page, ctx, plans } = await follow({ next: other(42) });
  await clock(page, '07:58');
  await page.waitForFunction(() => window.__geo.one >= 1); await page.waitForTimeout(300);
  await page.clock.fastForward(20000); await page.waitForTimeout(300);
  assert.equal(plans.length, 2, 'no second reading needed');
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  assert.equal((await saved(page)).legs[1].tripId, 'T1');
  await ctx.close();
});

test('TRAJ-48/52: a way 3+ min faster opened up: Trajet asks first, then takes it and says so', async () => {
  /* bus T9 at the same time as your metro, then metro T8 straight away: there at 8:34, not 8:40 */
  const both = () => {
    const p = planXp(), f = structuredClone(p.itineraries[0]), L = f.legs;
    Object.assign(L[1], { mode: 'BUS', routeShortName: '55', routeColor: '009ee0', headsign: 'Sud', tripId: 'T9' });
    Object.assign(L[3], { tripId: 'T8', startTime: atISO(15), endTime: atISO(24) });
    Object.assign(L[4], { startTime: atISO(24), endTime: atISO(34) });
    f.legs = [L[0], L[1], L[3], L[4]]; f.endTime = atISO(34);
    p.itineraries.push(f); return p;
  };
  const { page, ctx } = await follow({ next: both });
  await clock(page, '07:58');
  await card(page).locator('.rwarn').waitFor();
  assert.match(await card(page).locator('.rwarn').innerText(), /A faster way from here arrives 0?8:34(?: [AP]M)?, not 0?8:40(?: [AP]M)?\./);
  assert.equal((await saved(page)).legs[1].tripId, 'T1');
  await card(page).getByRole('button', { name: 'Show new route' }).click();
  await page.waitForFunction(() => /T9/.test(localStorage.getItem('ride') || ''));
  assert.match(await page.locator('#msg').innerText(), /Faster from here: following the new route \(arrive 0?8:34(?: [AP]M)?, not 0?8:40(?: [AP]M)?\)/);
  await ctx.close();
});

/* the same two metros from Papineau, `min` minutes earlier (other trains of the same lines) */
function sooner(min) {
  const p = planXp(), it = p.itineraries[0], sh = t => new Date(+new Date(t) - min * 60000).toISOString();
  it.legs = it.legs.slice(1);
  it.legs.forEach(l => { l.startTime = sh(l.startTime); l.endTime = sh(l.endTime); });
  it.legs[0].tripId = 'T1b'; it.legs[2].tripId = 'T2b';
  it.startTime = it.legs[0].startTime; it.endTime = sh(it.endTime);
  return p;
}
const PAP = { latitude: 45.5238, longitude: -73.5524, accuracy: 10 };

test('TRAJ-53: at Papineau early, an earlier metro of the same line: the timeline moves to it, said in one line, no question', async () => {
  const { page, ctx, plans, errors } = await follow({ next: sooner(5), geo: PAP });
  await clock(page, '08:04');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ride') || '{}').legs?.[1]?.tripId === 'T1b');
  assert.match(plans[1], /fromPlace=45\.5238%2C-73\.5524/, 'asked from the stop you reached');
  const r = await saved(page);
  assert.equal(r.legs[1].startTime, atISO(7), 'metro 1 at 8:07, not 8:12');
  assert.equal(r.legs[3].tripId, 'T2b', 'the next metro moves too');
  assert.equal(r.end, +new Date(atISO(35)));
  assert.match(await page.locator('#msg').innerText(), /Earlier metro 1 at 0?8:07(?: [AP]M)? \(not 0?8:12(?: [AP]M)?\): arrive 0?8:35/);
  assert.match(await card(page).locator('.rnote').innerText(), /Earlier metro 1 at 0?8:07/);
  assert.match(await card(page).locator('.rsteps li.k-arr').innerText(), /0?8:35/, 'the steps show the new times');
  assert.equal(await card(page).locator('.rwarn').count(), 0, 'no question: same route');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-53: early, a different route 3+ min faster opens up: the plan stays and Trajet asks', async () => {
  const { page, ctx, errors, plans } = await follow({ next: other(30), geo: PAP });
  await clock(page, '08:04');
  await card(page).locator('.rwarn').waitFor();
  assert.match(await card(page).locator('.rwarn').innerText(), /You’re early: a faster way from here arrives 0?8:30(?: [AP]M)?, not 0?8:40/);
  assert.equal((await saved(page)).legs[1].tripId, 'T1');
  const n = plans.length;
  await card(page).getByRole('button', { name: 'Show new route' }).click();
  await page.waitForFunction(() => /new route/i.test(document.getElementById('msg').textContent) || !document.querySelector('#ride .rwarn'));
  await page.waitForTimeout(500);
  assert.ok(plans.length > n, 'a new route is searched');
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-53: "✓ Done" on the walk: one reading, and an earlier metro of the same line is found', async () => {
  const { page, ctx, plans } = await follow({ next: sooner(4), geo: { latitude: 45.50, longitude: -73.60, accuracy: 10 } });
  await clock(page, '08:02');
  await page.waitForTimeout(300);
  const n = plans.length;
  await card(page).locator('[data-ride="done"]').click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ride') || '{}').legs?.[1]?.tripId === 'T1b');
  assert.equal(plans.length, n + 1);
  assert.match(plans.at(-1), /fromPlace=45\.5%2C-73\.6/, 'from where you are (a precise reading)');
  await ctx.close();
});

test('TRAJ-48: a vague fix (underground) never sets off a false "you would miss it"', async () => {
  const { page, ctx, plans } = await follow({ next: other(47), geo: { latitude: 45.5265, longitude: -73.5495, accuracy: 600 } });
  await clock(page, '08:16');   // getting off at Berri-UQAM, after the check before leaving
  assert.equal(plans.length, 1, 'no planner call with a vague fix');
  const r = await saved(page);
  assert.equal(r.legs[1].tripId, 'T1', 'still the same trip');
  await ctx.close();
});

test('TRAJ-52: underground, the location can\'t be read at a transfer: no guess, the plan stays, and Trajet asks once', async () => {
  const { page, ctx, plans, errors } = await follow({ next: other(47), geo: { latitude: 45.5265, longitude: -73.5495, accuracy: 600 } });
  await clock(page, '08:16');   // off at Berri-UQAM, metro 2 at 8:21 next
  await card(page).locator('.rwarn').waitFor();
  assert.match(await card(page).locator('.rwarn').innerText(), /No location down here\. Catching the metro 2 at 0?8:21(?: [AP]M)?\?/);
  assert.equal(plans.length, 1, 'no planner call from a vague fix');
  assert.equal((await saved(page)).legs[1].tripId, 'T1', 'the plan stays');
  await card(page).getByRole('button', { name: 'I’m on it' }).click();
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  assert.ok((await saved(page)).keep.includes(3));
  await clock(page, '08:20'); await page.waitForTimeout(300);
  assert.equal(await card(page).locator('.rwarn').count(), 0, 'asked once');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('TRAJ-52: underground, not answered: the question goes away once that metro has left and arrived', async () => {
  const { page, ctx } = await follow({ next: other(47), geo: { latitude: 45.5265, longitude: -73.5495, accuracy: 600 } });
  await clock(page, '08:16');
  await card(page).locator('.rwarn').waitFor();
  await clock(page, '08:31'); await page.waitForTimeout(300);
  assert.equal(await card(page).locator('.rwarn').count(), 0);
  await ctx.close();
});

test('TRAJ-48: without location, the times are still re-synced before you leave, from the trip\'s start; later changes are skipped', async () => {
  const { page, ctx, plans } = await follow({ next: late(2), allow: false });
  await clock(page, '07:58');
  await page.waitForFunction(() => /on track/.test(document.getElementById('ride').innerText));
  assert.match(plans[1], /fromPlace=45\.527%2C-73\.549/, 'from the trip\'s start');
  assert.match(await card(page).innerText(), /Leave by 0?8:01(?: [AP]M)?/);
  await clock(page, '08:17');
  assert.equal(plans.length, 2, 'no location: no check on the way');
  await page.waitForTimeout(300);
  assert.equal(await card(page).locator('.rwarn').count(), 0, 'location never allowed: no question at each transfer');
  await ctx.close();
});

test('TRAJ-48: closed during a change? The check happens as soon as you reopen Trajet', async () => {
  const { page, ctx, plans } = await follow({ next: late(1) });
  await clock(page, '07:58');
  await page.waitForFunction(() => /on track/.test(document.getElementById('ride').innerText));
  await page.goto('about:blank');   // Trajet closed while you get off at Berri-UQAM
  await clock(page, '08:16');
  const n = plans.length;
  await page.goto(base);
  await page.waitForFunction(() => /on track · 0?8:1\d/.test(document.getElementById('ride').innerText));
  assert.match(await card(page).innerText(), /✓ on track · 0?8:1\d(?: [AP]M)?/);
  assert.equal(plans.length, n + 1, 'one check on reopening, for the latest change only');
  await ctx.close();
});

test('battery: a followed trip never leaves GPS running; one reading at each change, and when you come back to Trajet', async () => {
  const { page, ctx } = await follow({ next: late(0) });
  const geo = () => page.evaluate(() => window.__geo);
  const g0 = await geo();
  await clock(page, '07:56');   // 6 minutes of following, no change due yet (the first is at 7:57)
  assert.deepEqual(await geo(), g0, 'no reading between changes');
  await clock(page, '07:58');   // the check-in before leaving
  await page.waitForFunction(() => /on track/.test(document.getElementById('ride').innerText));
  const g1 = await geo();
  assert.equal(g1.one, g0.one + 1, 'one reading for the check-in');
  await clock(page, '08:05');
  assert.equal((await geo()).one, g1.one, 'nothing while you walk');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // you look at Trajet again
  await page.waitForTimeout(300);
  assert.equal((await geo()).one, g1.one + 1, 'one reading when you come back');
  assert.equal((await geo()).watch, 0, 'never followed continuously');
  await ctx.close();
});
