// TRAJ-41: expert mode, its own tab: your bus or metro from above on a pixel map from OpenStreetMap.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, PLAN, at } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

/* Google polyline, as the trip planner sends it */
function enc(pts, precision = 6) {
  const f = 10 ** precision; let out = '', pa = 0, po = 0;
  const one = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lon] of pts) { const a = Math.round(lat * f), o = Math.round(lon * f); out += one(a - pa) + one(o - po); pa = a; po = o; }
  return out;
}
const PL = (pts, precision = 6) => ({ points: enc(pts, precision), precision, length: pts.length });
const P = { START: [45.5270, -73.5490], PAP: [45.5238, -73.5524], BEA: [45.5191, -73.5560], BER: [45.5153, -73.5610],
  S1: [45.5101, -73.5675], S2: [45.5000, -73.5700], S3: [45.4900, -73.5760], LG: [45.4826, -73.5797], END: [45.4806, -73.5770] };
const place = (name, k) => ({ name, lat: P[k][0], lon: P[k][1] });
function planXp() {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  Object.assign(L[0], { from: place('START', 'START'), to: place('Papineau', 'PAP'), legGeometry: PL([P.START, P.PAP]) });
  Object.assign(L[1], { from: place('Papineau', 'PAP'), to: place('Berri-UQAM', 'BER'), legGeometry: PL([P.PAP, P.BEA, P.BER]),
    intermediateStops: [{ ...place('Beaudry', 'BEA'), arrival: at(13.4), departure: at(13.6) }] });
  Object.assign(L[2], { from: place('Berri-UQAM', 'BER'), to: place('Berri-UQAM', 'BER'), legGeometry: PL([P.BER, P.BER]) });
  Object.assign(L[3], { from: place('Berri-UQAM', 'BER'), to: place('Lionel-Groulx', 'LG'), legGeometry: PL([P.BER, P.S1, P.S2, P.S3, P.LG]),
    intermediateStops: [{ ...place('Place-des-Arts', 'S1'), arrival: at(23), departure: at(23.5) }, { ...place('Peel', 'S2'), arrival: at(25), departure: at(25.5) }, { ...place('Atwater', 'S3'), arrival: at(27.5), departure: at(28) }] });
  Object.assign(L[4], { from: place('Lionel-Groulx', 'LG'), to: place('END', 'END'), legGeometry: PL([P.LG, P.END]) });
  return p;
}
/* a street and a building near Beaudry, so the map has something to draw */
const OVERPASS = { elements: [
  { type: 'way', id: 1, tags: { highway: 'primary', name: 'Rue Saint-Denis' }, geometry: [{ lat: 45.530, lon: -73.5575 }, { lat: 45.510, lon: -73.5575 }] },
  { type: 'way', id: 2, tags: { building: 'yes' }, geometry: [{ lat: 45.5188, lon: -73.5570 }, { lat: 45.5188, lon: -73.5560 }, { lat: 45.5180, lon: -73.5560 }, { lat: 45.5180, lon: -73.5570 }, { lat: 45.5188, lon: -73.5570 }] },
  { type: 'way', id: 3, tags: { leisure: 'park' }, geometry: [{ lat: 45.5250, lon: -73.5510 }, { lat: 45.5250, lon: -73.5495 }, { lat: 45.5240, lon: -73.5495 }, { lat: 45.5250, lon: -73.5510 }] }] };
const ME = { latitude: 45.5271, longitude: -73.5493 };

async function open({ locale = 'en-US', geo = true, hash = '', nearSegs = null, seen = {} } = {}) {
  const ctx = await browser.newContext({ locale, timezoneId: 'America/Toronto', ...(geo ? { geolocation: ME, permissions: ['geolocation'] } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  seen.map = []; seen.near = []; seen.trip = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });   // 7:50
  await page.addInitScript(() => {
    localStorage.setItem('lastTo', JSON.stringify({ lat: 45.4806, lon: -73.5770, name: 'Atwater Market' }));
    const g = navigator.geolocation; window.__geoCalls = 0; window.__geoWatch = 0;
    for (const k of ['getCurrentPosition', 'watchPosition']) { const f = g[k].bind(g); g[k] = (...a) => { window.__geoCalls++; if (k === 'watchPosition') window.__geoWatch++; return f(...a); }; }
  });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) return r.fulfill({ json: planXp() });
    if (/\/api\/v\d+\/map\/trips/.test(u)) { seen.near.push(u); return nearSegs ? r.fulfill({ json: nearSegs() }) : r.fulfill({ status: 500 }); }
    if (/\/api\/v\d+\/trip\?/.test(u)) { seen.trip.push(u); return r.fulfill({ status: 404 }); }
    if (u.includes('overpass-api.de')) { const b = decodeURIComponent((r.request().postData() || '').replace(/\+/g, ' ')); if (b.includes('"building"')) seen.map.push(b); return r.fulfill({ json: b.includes('"building"') ? OVERPASS : { elements: [] } }); }
    return r.abort();
  });
  await page.goto(base + hash);
  return { page, ctx, errors };
}
async function search(page) {
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().waitFor();
}
async function startTrip(page) {
  await search(page);
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
}
const goTo = async (p, hhmm) => { await p.clock.fastForward(new Date(`2026-12-15T${hhmm}:00-05:00`) - await p.evaluate(() => Date.now())); };
const hud = p => p.locator('#xpHud').innerText();
/* how many canvas pixels have exactly this colour */
const pixels = (page, hex) => page.evaluate(h => {
  const c = document.getElementById('xpCv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) < 3 && Math.abs(d[i + 1] - g) < 3 && Math.abs(d[i + 2] - b) < 3) n++;
  return n;
}, hex);

test('expert mode is its own tab: the planner hides, the map shows, and back again', async () => {
  const { page, ctx, errors } = await open();
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  assert.equal(await page.locator('#tabPlan').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#expert').isVisible(), false);
  await page.locator('#tabXp').click();
  assert.equal(await page.locator('#expert').isVisible(), true);
  assert.equal(await page.locator('#goBtn').isVisible(), false);
  assert.equal(await page.locator('#tabXp').getAttribute('aria-selected'), 'true');
  assert.match(page.url(), /#expert$/);
  assert.match(await hud(page), /Follow your bus or metro from above/);
  assert.match(await hud(page), /Find buses and metros near me/);
  for (const id of ['#tabPlan', '#tabXp'])
    assert.ok((await page.locator(id).boundingBox()).height >= 44, `${id} is at least 44 px tall`);
  assert.equal(await page.locator('.xpmap').isVisible(), false, 'no empty map: the choices come first');
  await page.locator('#tabPlan').click();
  assert.equal(await page.locator('#goBtn').isVisible(), true);
  assert.equal(await page.locator('#expert').isVisible(), false);
  assert.doesNotMatch(page.url(), /#expert/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a link ending in #expert opens straight on the expert tab', async () => {
  const { page, ctx, errors } = await open({ hash: '#expert' });
  assert.equal(await page.locator('#expert').isVisible(), true);
  assert.equal(await page.locator('#goBtn').isVisible(), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('following a started trip: no typing, the metro moves along its line by the timetable, and it says so', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen });
  await startTrip(page);
  await goTo(page, '08:13');
  await page.locator('#tabXp').click();
  const t = await hud(page);
  assert.match(t, /1\s*→ Angrignon/);
  assert.match(t, /Next stop: Beaudry · now/);
  assert.match(t, /Get off at Berri-UQAM · 0?8:15( AM)? \(in 2 min\)/);
  assert.match(t, /Then: /);
  assert.match(t, /Position estimated from the timetable, not GPS/);
  assert.equal(await page.locator('.xpmap').isVisible(), true);
  for (const id of ['#xpIn', '#xpOut', '#xpMe'])
    assert.ok((await page.locator(id).boundingBox()).height >= 44, `${id} is at least 44 px tall`);
  assert.match(await page.locator('#xpSrc').innerText(), /OpenStreetMap/);
  const s = await page.evaluate(() => window.__trajetXp.state());
  assert.equal(s.onboard, true);
  assert.ok(s.veh.lat < 45.5238 && s.veh.lat > 45.5191, `between Papineau and Beaudry (${s.veh.lat})`);
  // later it has moved on toward Berri-UQAM
  await goTo(page, '08:14');
  await page.evaluate(() => window.__trajetXp.draw());
  const s2 = await page.evaluate(() => window.__trajetXp.state());
  assert.ok(s2.veh.lat < 45.5191 && s2.veh.lat > 45.5153, `between Beaudry and Berri-UQAM (${s2.veh.lat})`);
  // the map square comes from OpenStreetMap, rounded: never the exact spot
  await page.waitForFunction(() => window.__trajetXp.tiles().some(t => t.endsWith(':ok')));
  await page.evaluate(() => window.__trajetXp.draw());
  assert.ok(seen.map.some(b => b.includes('(45.52,-73.56,45.53,-73.55)')), 'MAP:'+seen.map.join('\n')+' TILES:'+await page.evaluate(() => window.__trajetXp.tiles().join(' ')));
  assert.ok(seen.map.every(b => !b.includes('45.5271')), 'no exact point is sent');
  assert.ok(await pixels(page, '#00a650') > 10, 'line 1 is drawn in green');
  assert.ok(await pixels(page, '#525866') > 10, 'the main street is drawn');
  assert.ok(await pixels(page, '#20242d') > 5, 'the building roof is drawn');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('before the metro: walk to the station, then when it leaves; at the end, "You\'re there."', async () => {
  const { page, ctx, errors } = await open();
  await startTrip(page);
  await goTo(page, '08:05');
  await page.locator('#tabXp').click();
  const t = await hud(page);
  assert.match(t, /Now: walk to Papineau/);
  assert.match(t, /Your metro leaves from Papineau at 0?8:12( AM)? · in 7 min/);
  await goTo(page, '08:24');
  await page.evaluate(() => window.__trajetXp.draw());
  assert.match(await hud(page), /2\s*→ Côte-Vertu/);
  assert.match(await hud(page), /Next stop: Peel/);
  await goTo(page, '08:45');
  await page.evaluate(() => window.__trajetXp.draw());
  assert.match(await hud(page), /You're there\./);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no trip started: "What did you take?" offers the lines from your search, one tap to follow', async () => {
  const { page, ctx, errors } = await open();
  await search(page);
  await page.locator('#tabXp').click();
  assert.match(await hud(page), /What did you take\?/);
  assert.equal(await page.locator('.xpo').count(), 2);
  await page.locator('.xpo', { hasText: 'Côte-Vertu' }).click();
  const t = await hud(page);
  assert.match(t, /2\s*→ Côte-Vertu/);
  assert.match(t, /Your metro leaves from Berri-UQAM at 0?8:21/);
  assert.match(t, /Stop following/);
  await page.reload();
  assert.match(await hud(page), /2\s*→ Côte-Vertu/, 'still followed after reopening');
  await page.locator('[data-xp="stop"]').click();
  assert.match(await hud(page), /Follow your bus or metro from above/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('location is read only after a tap, and "near me" sends only a rounded box around you', async () => {
  const seen = {};
  const nearSegs = () => {
    const now = NOW.getTime() - 10 * 60000, iso = m => new Date(now + m * 60000).toISOString();
    const A = [45.5262, -73.5500], B = [45.5290, -73.5470], C = [45.5320, -73.5440];
    return [
      { trips: [{ tripId: 'T55', routeShortName: '55', headsign: 'Saint-Laurent nord' }], routeColor: '#009ee0', mode: 'BUS', realTime: true,
        from: { name: 'Saint-Laurent / Ontario', lat: A[0], lon: A[1] }, to: { name: 'Saint-Laurent / Sherbrooke', lat: B[0], lon: B[1] }, departure: iso(-1), arrival: iso(2), polyline: enc([A, B], 5) },
      { trips: [{ tripId: 'T55', routeShortName: '55', headsign: 'Saint-Laurent nord' }], routeColor: '#009ee0', mode: 'BUS', realTime: true,
        from: { name: 'Saint-Laurent / Sherbrooke', lat: B[0], lon: B[1] }, to: { name: 'Saint-Laurent / Prince-Arthur', lat: C[0], lon: C[1] }, departure: iso(2.5), arrival: iso(5), polyline: enc([B, C], 5) },
      { trips: [{ tripId: 'T24', routeShortName: '24', headsign: 'Est' }], routeColor: '009ee0', mode: 'BUS', realTime: false,
        from: { name: 'Far', lat: 45.540, lon: -73.540 }, to: { name: 'Farther', lat: 45.542, lon: -73.538 }, departure: iso(1), arrival: iso(4), polyline: '' }];
  };
  const { page, ctx, errors } = await open({ hash: '#expert', seen, nearSegs });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__geoWatch), 0, 'opening the tab follows no location');
  await page.locator('[data-xp="near"]').click();
  await page.locator('.xpo').first().waitFor();
  assert.ok(await page.evaluate(() => window.__geoWatch) >= 1, 'location is followed after the tap');
  assert.equal(seen.near.length, 1);
  assert.match(seen.near[0], /min=45\.515,-73\.563&max=45\.535,-73\.537/);
  assert.doesNotMatch(seen.near[0], /45\.527|73\.549/);
  assert.match(await hud(page), /Near you right now/);
  const first = await page.locator('.xpo').first().innerText();
  assert.match(first, /55/);
  assert.match(first, /Saint-Laurent nord/);
  await page.locator('.xpo').first().click();
  await page.waitForFunction(() => window.__trajetXp.state()?.onboard);
  const t = await hud(page);
  assert.match(t, /55\s*→ Saint-Laurent nord/);
  assert.match(t, /Next stop: Saint-Laurent \/ Sherbrooke/);
  assert.match(t, /Position estimated from live times, not GPS/);
  const s = await page.evaluate(() => window.__trajetXp.state());
  assert.ok(s.veh.lat > 45.5262 && s.veh.lat < 45.5290, `the bus is on its path (${s.veh.lat})`);
  assert.equal(seen.trip.length > 0, true, 'asks the planner for the whole trip');
  // leaving the tab stops reading location
  await page.locator('#tabPlan').click();
  assert.equal(await page.evaluate(() => window.__trajetXp.state() !== null), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('en français: the tab, the panel and the map notice', async () => {
  const { page, ctx, errors } = await open({ locale: 'fr-CA' });
  await startTrip(page);
  await goTo(page, '08:13');
  await page.locator('#tabXp').click();
  assert.equal(await page.locator('#tabPlan').innerText(), 'Planifier');
  const t = await hud(page);
  assert.match(t, /Prochain arrêt : Beaudry · maintenant/);
  assert.match(t, /Descends à Berri-UQAM · 8 h 15/);
  assert.match(t, /Position estimée selon l’horaire, pas le GPS/);
  assert.equal(await page.locator('#xpMe').getAttribute('aria-label'), 'Me montrer sur la carte');
  assert.deepEqual(await page.evaluate(() => window.__trajetI18nMiss), []);
  await page.locator('#langBtn').click();
  assert.match(await hud(page), /Next stop: Beaudry/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
