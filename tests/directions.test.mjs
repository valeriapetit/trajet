// Walking directions, transfer effort, rush-hour hint and "where to stand" tips,
// checked against a mocked router reply (no network).  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  // "?gh=1" serves the page with the in-app sender switched off, to test the GitHub fallback
  server = http.createServer(async (req, res) => {
    let html = await readFile(ROOT + 'index.html', 'utf8');
    if (req.url.includes('gh=1')) html = html.replace(/jotform:'\d+'/, "jotform:''");
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

import { NOW, PLAN, go, reveal } from './fixture.mjs';

async function openTrip({ tips = null, app = false, plan = PLAN, now = NOW, touch = false, overpass = null, overpassCalls = [], toPlace = { lat: 45.48, lon: -73.58, name: 'Atwater Market' }, nominatim = null, nominatimCalls = [], mirror = null, init = null, query = '', refuseProfile = false, locale = 'en-US' } = {}) {
  const ctx = await browser.newContext({ locale, hasTouch: touch, timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], planUrls = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.addInitScript(([to, tips]) => {
    localStorage.setItem('lastTo', JSON.stringify(to));
    if (tips) localStorage.setItem('stand', JSON.stringify(tips));
  }, [toPlace, tips]);
  if (init) await page.addInitScript(init);
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { planUrls.push(u); if (refuseProfile && u.includes('pedestrianProfile')) return r.fulfill({ status: 400, body: 'bad request' }); return r.fulfill({ json: plan }); }
    if (overpass && u.includes('overpass-api.de')) { overpassCalls.push(r.request().postData() || ''); return typeof overpass === 'function' ? overpass(r) : r.fulfill({ json: overpass }); }
    if (mirror && u.includes('overpass.private.coffee')) return mirror(r);
    if (nominatim && u.includes('nominatim.openstreetmap.org')) { nominatimCalls.push({ u, t: Date.now(), ref: r.request().headers().referer || '' }); return r.fulfill({ json: nominatim(new URL(u)) }); }
    return r.abort();
  });
  await page.addInitScript(() => { window.__posts = []; window.__trajetPost = (u, o) => { window.__posts.push([u, o.body.toString()]); return Promise.resolve(); }; });
  await page.goto((app ? base : base + '?gh=1') + (query ? (app ? '?' : '&') + query : ''));
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await go(page);
  await page.locator('.trip').first().waitFor();
  await page.locator('.trip').first().click();          // open the steps
  return { page, ctx, errors, planUrls };
}
const stepsText = p => p.locator('.trip').first().locator('.steps').innerText();

test('asks the router for detailed transfers', async () => {
  const { ctx, planUrls } = await openTrip();
  assert.equal(new URL(planUrls[0]).searchParams.get('detailedTransfers'), 'true');
  await ctx.close();
});

test('walking directions: turns, street names, merged "continue", stairs down', async () => {
  const { page, ctx, errors } = await openTrip();
  const t = await stepsText(page);
  assert.match(t, /Head along Rue Ontario Est/);
  assert.equal((t.match(/ (on|along) Rue Ontario Est/g) || []).length, 1, 'continue on the same street is merged');
  assert.match(t, /350 m/);
  assert.match(t, /[Tt]urn left onto Avenue Papineau/);
  assert.match(t, /Stairs down/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('metro exit: says when you reach the street and which street', async () => {
  const { page, ctx } = await openTrip();
  const t = await stepsText(page);
  assert.match(t, /Exit to the street onto Rue Atwater/);
  assert.match(t, /[Tt]urn right onto Rue Atwater/);
  assert.doesNotMatch(t, /Keep left/, 'a 4 m wiggle is dropped');
  assert.match(t, /[Tt]urn left onto Rue Notre-Dame Ouest/);
  await ctx.close();
});

test('transfer effort uses the real walking time and counts level changes', async () => {
  const { page, ctx } = await openTrip();
  const tag = page.locator('.trip').first().locator('.xfer');
  assert.equal(await tag.count(), 1);
  assert.match(await tag.innerText(), /Long transfer · 5 min · 2 level changes/);
  await ctx.close();
});

test('rush hour hint on weekday-morning metro legs, worded as typical not live', async () => {
  const { page, ctx } = await openTrip();
  const busy = page.locator('.trip').first().locator('.busy');
  assert.equal(await busy.count(), 2);
  assert.match(await busy.first().getAttribute('title'), /Not live/);
  await ctx.close();
});

test('where to stand: offers to save a tip, saves it, then shows it with exit or transfer context', async () => {
  const { page, ctx, errors } = await openTrip();
  const sel = page.locator('.trip').first().locator('select[data-stand]');
  assert.equal(await sel.count(), 2, 'one per metro ride');
  assert.match(await stepsText(page), /to transfer to 2/);
  assert.match(await stepsText(page), /for the exit at Lionel-Groulx/);
  await sel.first().selectOption('back');
  await page.locator('.trip').first().locator('.stand b').first().waitFor();
  assert.match(await stepsText(page), /Stand:\s+Back of the train/);
  assert.match(await stepsText(page), /your tip/);
  assert.equal(await page.locator('.trip').first().locator('.steps').isVisible(), true, 'trip stays open');
  assert.match(await stepsText(page), /Send it to Trajet so everyone gets it\?/, 'asks to send the tip right after saving');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stand')));
  assert.deepEqual(Object.keys(saved), ['berri uqam|1|angrignon|transfer 2']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('share opens the stand-tip form pre-filled; change removes the tip', async () => {
  const { page, ctx } = await openTrip({ tips: { 'lionel groulx|2|cote vertu|exit': { pos: 'front' } } });
  const opened = [];
  await page.exposeFunction('__open', u => opened.push(u));
  await page.evaluate(() => { window.open = u => { window.__open(u); return null; }; });
  assert.match(await stepsText(page), /Stand:\s+Front of the train/);
  await page.locator('[data-share]').click(); await page.waitForTimeout(50);
  const u = new URL(opened[0]);
  assert.equal(u.searchParams.get('template'), 'stand_tip.yml');
  assert.equal(u.searchParams.get('station'), 'lionel groulx');
  assert.equal(u.searchParams.get('position'), 'Front of the train');
  assert.match(u.searchParams.get('version'), /^alpha \d+\.\d+$/);
  await page.locator('[data-unstand]').click();
  assert.equal(await page.locator('.trip').first().locator('select[data-stand]').count(), 2);
  await ctx.close();
});

test('sending a saved tip opens the pre-filled form once, then it reads "sent"', async () => {
  const { page, ctx } = await openTrip({ tips: { 'lionel groulx|2|cote vertu|exit': { pos: 'mid' } } });
  const opened = [];
  await page.exposeFunction('__open', u => opened.push(u));
  await page.evaluate(() => { window.open = u => { window.__open(u); return null; }; });
  await page.locator('.sendtip [data-share]').click(); await page.waitForTimeout(50);
  assert.equal(opened.length, 1);
  assert.equal(new URL(opened[0]).searchParams.get('template'), 'stand_tip.yml');
  assert.equal(await page.locator('.sendtip').count(), 0, 'prompt goes away');
  assert.match(await stepsText(page), /your tip, sent/);
  await ctx.close();
});

test('"not now" hides the prompt but keeps a small send link', async () => {
  const { page, ctx } = await openTrip({ tips: { 'lionel groulx|2|cote vertu|exit': { pos: 'mid' } } });
  await page.locator('[data-nosend]').click();
  assert.equal(await page.locator('.sendtip').count(), 0);
  assert.equal(await page.locator('.stand [data-share]').count(), 1);
  assert.doesNotMatch(await stepsText(page), /your tip, sent/);
  await ctx.close();
});

test('with the in-app sender, "Send tip" sends the tip without opening anything', async () => {
  const { page, ctx, errors } = await openTrip({ tips: { 'lionel groulx|2|cote vertu|exit': { pos: 'mid' } }, app: true });
  const opened = [];
  await page.exposeFunction('__open', u => opened.push(u));
  await page.evaluate(() => { window.open = u => { window.__open(u); return null; }; });
  await page.locator('.sendtip [data-share]').click();
  await page.waitForFunction(() => window.__posts.length === 1);
  const [url, body] = (await page.evaluate(() => window.__posts))[0];
  assert.equal(url, 'https://submit.jotform.com/submit/263438657017059/');
  const b = new URLSearchParams(body);
  assert.equal(b.get('q2_textbox0'), 'Stand tip');
  assert.match(b.get('q3_textarea1'), /lionel groulx · line 2 → cote vertu[\s\S]*Stand: Middle/);
  assert.match(b.get('q4_textbox2'), /^alpha \d+\.\d+$/);
  assert.deepEqual(opened, []);
  await page.waitForFunction(() => !document.querySelector('.sendtip'));
  assert.match(await stepsText(page), /your tip, sent/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

const BEFORE = new Date(new Date(NOW).getTime() - 10 * 60000);   // 7:50, when the transit trips are still catchable
const walkLeg = (dur) => ({ duration: dur, startTime: '2026-12-15T13:00:00Z', endTime: new Date(Date.parse('2026-12-15T13:00:00Z') + dur * 1000).toISOString(),
  legs: [{ mode: 'WALK', duration: dur, distance: dur * 1.3, startTime: '2026-12-15T13:00:00Z', endTime: new Date(Date.parse('2026-12-15T13:00:00Z') + dur * 1000).toISOString(), from: { name: 'Start', lat: 45.52, lon: -73.56 }, to: { name: 'Atwater Market', lat: 45.48, lon: -73.58 } }] });

test('"Or just walk it" line: an estimate when the router gives no walking option', async () => {
  const { page, ctx, errors } = await openTrip();
  const t = await page.locator('.walkjoke').innerText();
  assert.match(t, /or just walk it · .+\s*about \d+ (min|h)/);
  assert.equal(await page.locator('.walkjoke').count(), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('"Or just walk it" uses the router\'s walking time and doesn\'t add a second walking card', async () => {
  const { page, ctx } = await openTrip({ plan: { ...PLAN, direct: [walkLeg(2 * 3600 + 5 * 60)] }, now: BEFORE });
  assert.match(await page.locator('.walkjoke').innerText(), /or just walk it · bring snacks\s*2 h 5 min/);
  assert.equal(await page.locator('.trip:has-text("Walk the whole way")').count(), 0);
  await ctx.close();
});

test('when walking is actually fastest, its card stays and there is no joke', async () => {
  const { page, ctx } = await openTrip({ plan: { ...PLAN, direct: [walkLeg(5 * 60)] }, now: BEFORE });
  assert.equal(await page.locator('.walkjoke').count(), 0);
  assert.equal(await page.locator('.trip').first().locator('text=Walk the whole way').count(), 1);
  await ctx.close();
});

/* Stress test batch 1 (Mont-Royal → Parc La Fontaine, Jarry → Parc Jarry): a slower bus was labelled "Fastest"
   because the walk kept the search's start time and turned "too late" 30 s later. */
test('walking that arrives first is "Fastest", even when the search is a few minutes old', async () => {
  const w = walkLeg(20 * 60);                                   // stamped 13:00 by the router, search now 13:05
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, direct: [w] }, now: new Date(Date.parse(NOW) + 5 * 60000) });
  const first = page.locator('.trip').first();
  assert.match(await first.innerText(), /Walk the whole way/);
  assert.match(await first.locator('.tag').innerText(), /Fastest/i);
  assert.doesNotMatch(await first.getAttribute('class'), /gone/);
  assert.equal(await page.locator('.walkjoke').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Valéria, 12 Dec 2026: walking is "Fastest" "only if truly faster", not when merely close to the bus */
for (const [label, dt, walkFirst] of [['20 s later', 20, false], ['at the same time', 0, false], ['1 min earlier', -60, true]]) {
  test(`walking that arrives ${label} than the bus ${walkFirst ? 'is' : 'is not'} "Fastest"`, async () => {
    const end = Date.parse(PLAN.itineraries[0].endTime);
    const w = walkLeg(Math.round((end - Date.parse('2026-12-15T13:00:00Z')) / 1000) + dt);
    const { page, ctx } = await openTrip({ plan: { ...PLAN, direct: [w] }, now: BEFORE });
    const first = await page.locator('.trip').first().innerText();
    assert.equal(/Walk the whole way/.test(first), walkFirst, first);
    await ctx.close();
  });
}

test('"Or just walk it" opens to show the walking steps', async () => {
  const w = walkLeg(2 * 3600 + 5 * 60);
  w.legs[0].steps = PLAN.itineraries[0].legs[0].steps;
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, direct: [w] }, now: BEFORE });
  const j = page.locator('details.walkjoke');
  assert.equal(await j.locator('.steps').isVisible(), false);
  await j.locator('summary').click();
  assert.equal(await j.locator('.steps').isVisible(), true);
  assert.match(await j.locator('.steps').innerText(), /Rue Ontario Est/);
  assert.match(await j.locator('.steps').innerText(), /Arrive/);
  await page.evaluate(() => reRender());
  assert.equal(await page.locator('details.walkjoke').evaluate(d => d.open), true, 'stays open when the list refreshes');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Stress test batch 2, V3: picking a new destination while old results show brought up the crash prompt
   (typing clears the destination; the next refresh read its name) */
test('typing a new destination while results show does not break the refresh', async () => {
  const { page, ctx, errors } = await openTrip();
  await page.locator('#backBtn').click();
  await page.locator('#to').fill('Jean-T');
  await page.evaluate(() => reRender());
  await page.waitForTimeout(300);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator('#crash').isVisible(), false);
  assert.match(await page.locator('.trip').first().locator('.k-arr').innerText(), /Arrive Atwater Market/);
  await ctx.close();
});

/* Stress test batch 2, R1: "Leave 01:56" then "01:58 Walk 2 min" read like the walk starts at 01:58 */
test('the first walk after "Leave" shows no second time', async () => {
  const { page, ctx } = await openTrip();
  const rows = page.locator('.trip').first().locator('.steps > li');
  assert.match(await rows.nth(0).innerText(), /Leave/);
  assert.equal((await rows.nth(1).locator('.t').innerText()).trim(), '');
  assert.notEqual((await rows.nth(2).locator('.t').innerText()).trim(), '', 'later rows keep their times');
  await ctx.close();
});

/* Stress test batch 2, V3: "Start walking to Rue de Saint-Vallier" gave no direction */
test('a first step without a usable path still says which street to head toward (no compass word, Valéria 13 Dec)', async () => {
  const p = walkPlan([st('DEPART', '', 15, [at2(0, 0), at2(0, 0)]), st('LEFT', 'Rue de Saint-Vallier', 200, [at2(15, 0), at2(15, -200)])]);
  p.itineraries[0].legs[0].legGeometry = encodePl([at2(0, 0), at2(15, 0), at2(15, -200)]);
  const { page, ctx, errors } = await openTrip({ plan: p });
  const first = await page.locator('.trip').first().locator('ol.dir').first().locator('li').first().innerText();
  assert.match(first, /^Head toward Rue de Saint-Vallier/, first);
  assert.doesNotMatch(first, /north|south|east|west/, first);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Google polyline encoding, to build router-style paths for the tests */
function encodePl(pts, precision = 6) {
  const f = 10 ** precision; let out = '', plat = 0, plon = 0;
  const enc = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lon] of pts) { const a = Math.round(lat * f), o = Math.round(lon * f); out += enc(a - plat) + enc(o - plon); plat = a; plon = o; }
  return { points: out, precision, length: pts.length };
}
const BERRI = [45.5150, -73.5610];
const mPerLon = 111320 * Math.cos(BERRI[0] * Math.PI / 180);
/* line 1 arrives at Berri-UQAM heading west; the transfer's first stairs are `ahead` metres along the train (negative = behind) */
function planWithStairs(ahead) {
  const p = structuredClone(PLAN), legs = p.itineraries[0].legs;
  legs[1].from = { name: 'Papineau', lat: BERRI[0], lon: BERRI[1] + 400 / mPerLon };
  legs[1].to = { name: 'Berri-UQAM', lat: BERRI[0], lon: BERRI[1] };
  legs[1].intermediateStops = [{}];
  const E = [BERRI[0], BERRI[1] - ahead / mPerLon];
  legs[2].steps[1].polyline = encodePl([E, [E[0] + 0.0001, E[1]]]);
  return p;
}

test('where to stand from the map: stairs ahead of the train → front, behind → back, near the middle → middle', async () => {
  for (const [ahead, want] of [[60, 'Front of the train'], [-60, 'Back of the train'], [5, 'Middle'], [30, 'Front half']]) {
    const { page, ctx, errors } = await openTrip({ plan: planWithStairs(ahead) });
    const t = await stepsText(page);
    assert.match(t, new RegExp(`Stand:\\s+${want}[\\s\\S]*estimate from the map`), `${ahead} m → ${want}`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('where to stand from the map: no estimate when the map has no stairs or the numbers make no sense', async () => {
  for (const ahead of [null, 400]) {
    const p = ahead == null ? PLAN : planWithStairs(ahead);
    const { page, ctx } = await openTrip({ plan: p });
    assert.doesNotMatch(await stepsText(page), /estimate from the map/);
    await ctx.close();
  }
});

test('a saved tip beats the map estimate, and "Wrong? Fix it" saves a correction', async () => {
  const { page, ctx } = await openTrip({ plan: planWithStairs(60) });
  const sel = page.locator('.stand.est select[data-stand]').first();
  await sel.selectOption('back');
  const t = await stepsText(page);
  assert.match(t, /Stand:\s+Back of the train[\s\S]*your tip/);
  assert.equal((t.match(/estimate from the map/g) || []).length, 0);
  await ctx.close();
});

test('KAN-19: walking steps give a compass heading at the start and a distance on every step', async () => {
  const p = structuredClone(PLAN);
  p.itineraries[0].legs[0].steps[0].polyline = encodePl([[45.5300, -73.5600], [45.5318, -73.5600]]);  // 200 m north
  p.itineraries[0].legs[4].steps.push({ ...p.itineraries[0].legs[4].steps[4], relativeDirection: 'RIGHT', streetName: 'Avenue Atwater', distance: 1260 });
  const { page, ctx } = await openTrip({ plan: p });
  const t = await stepsText(page);
  assert.match(t, /Head along\s+Rue Ontario Est/);
  assert.match(t, /[Tt]urn left onto\s+Avenue Papineau\s+240 m/);
  assert.match(t, /From Rue Notre-Dame Ouest, turn right onto\s+Avenue Atwater\s+1\.3 km/);
  await ctx.close();
});

test('KAN-20: Reset clears the trip and starts over', async () => {
  const { page, ctx } = await openTrip();
  await (await reveal(page, '#resetBtn')).click();
  assert.equal(await page.locator('.trip').count(), 0);
  assert.equal(await page.locator('#to').inputValue(), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('lastTo')), 'null');
  assert.equal(await page.locator('#mode').inputValue(), 'now');
  assert.match(await page.locator('#msg').innerText(), /Where to\?|Tap the target/);
  await ctx.close();
});

test('KAN-21: pulling down from the top re-checks the routes (installed app)', async () => {
  const { page, ctx, planUrls, errors } = await openTrip({ touch: true });
  await page.evaluate(() => { window.__trajetPTR = true; scrollTo(0, 0); });
  const before = planUrls.length;
  const pull = dy => page.evaluate(dy => {
    const t = document.querySelector('h1'), mk = y => new Touch({ identifier: 1, target: t, clientX: 100, clientY: y });
    t.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], bubbles: true }));
    t.dispatchEvent(new TouchEvent('touchmove', { touches: [mk(100 + dy)], bubbles: true }));
    window.__ptrText = document.getElementById('ptr').textContent;
    t.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
    return window.__ptrText;
  }, dy);
  assert.match(await pull(40), /Pull to refresh/);
  await page.waitForTimeout(100);
  assert.equal(planUrls.length, before, 'a short pull does nothing');
  assert.match(await pull(120), /Release to refresh/);
  await page.waitForTimeout(300);
  assert.ok(planUrls.length > before, 'routes re-checked');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-26: each walking step has a drawn arrow matching the turn', async () => {
  const { page, ctx } = await openTrip();
  const steps = page.locator('.trip').first().locator('.dir li');
  const kinds = await steps.evaluateAll(ls => ls.map(l => [l.querySelector('.ta')?.className || '', l.innerText.trim()]));
  const left = kinds.find(([, t]) => /[Tt]urn left/.test(t));
  assert.ok(left && /ta-left/.test(left[0]) && left[0], JSON.stringify(kinds));
  const down = kinds.find(([, t]) => /Stairs down/.test(t));
  assert.ok(down && /ta-down/.test(down[0]), JSON.stringify(kinds));
  assert.ok(kinds.every(([c]) => c.includes('ta')), 'every step has an arrow');
  assert.equal(await steps.first().locator('svg path').count(), 1);
  await ctx.close();
});

/* the fixture trip, moved later by `min` minutes (another departure of the same route) */
function shifted(min, it = PLAN.itineraries[0]) {
  const c = structuredClone(it), mv = t => t && new Date(new Date(t).getTime() + min * 60000).toISOString();
  c.startTime = mv(c.startTime); c.endTime = mv(c.endTime);
  for (const l of c.legs) { l.startTime = mv(l.startTime); l.endTime = mv(l.endTime); }
  return c;
}

test('KAN-29: one real route is shown once, plus its next departure with a note in between', async () => {
  const plan = { ...structuredClone(PLAN), itineraries: [shifted(0), shifted(6), shifted(12), shifted(18)] };
  const { page, ctx } = await openTrip({ plan, now: BEFORE });
  assert.equal(await page.locator('.trip').count(), 2);
  const html = await page.locator('#out').innerHTML();
  assert.ok(html.indexOf('class="altnote"') > html.indexOf('data-i="0"') && html.indexOf('class="altnote"') < html.indexOf('data-i="1"'), 'note sits between the two');
  assert.match(await page.locator('.altnote').innerText(), /No other reasonable route\. Here's another departure time instead\./);
  await ctx.close();
});

test('KAN-29: two real routes: each shown once, no note', async () => {
  const other = shifted(3);
  other.legs.find(l => l.routeShortName === '2').routeShortName = '5';
  const plan = { ...structuredClone(PLAN), itineraries: [shifted(0), other, shifted(6), shifted(9, other)] };
  const { page, ctx } = await openTrip({ plan, now: BEFORE });
  assert.equal(await page.locator('.trip').count(), 2);
  assert.equal(await page.locator('.altnote').count(), 0);
  await ctx.close();
});

function withAgencies(names) {
  const p = structuredClone(PLAN);
  p.itineraries[0].legs.filter(l => l.mode !== 'WALK').forEach((l, i) => { l.agencyName = names[i % names.length]; });
  return p;
}

test('KAN-25: each route links to the official fare page of its agency', async () => {
  const cases = [
    [['Société de transport de Montréal'], 'STM', 'https://www.stm.info/en/fares'],
    [['exo'], 'exo', 'https://exo.quebec/en/fares/metropolitan-fares'],
    [['Réseau express métropolitain'], 'ARTM', 'https://www.artm.quebec/en/fare-schedule/'],
    [['Société de transport de Montréal', 'exo'], 'ARTM', 'https://www.artm.quebec/en/fare-schedule/'],   // mixed: regional fares
  ];
  for (const [agencies, name, url] of cases) {
    const { page, ctx } = await openTrip({ plan: withAgencies(agencies), now: BEFORE });
    const a = page.locator('.trip').first().locator('a.fare');
    assert.equal(await a.innerText(), name === 'STM' ? '🎫 $3.75 · STM' : `🎫 Fares · ${name}`, agencies.join('+'));
    assert.equal(await a.getAttribute('href'), url);
    assert.equal(await a.getAttribute('target'), '_blank');
    if (name !== 'STM') assert.equal(await page.locator('.trip').first().innerText().then(t => /\$\d/.test(t)), false, 'no price unless certain');
    await ctx.close();
  }
});

test('in French, each fare link goes to the agency\'s French page', async () => {
  const cases = [
    [['Société de transport de Montréal'], 'STM', 'https://www.stm.info/fr/tarifs'],
    [['exo'], 'exo', 'https://exo.quebec/fr/titres-tarifs/tarifs'],
    [['Réseau express métropolitain'], 'ARTM', 'https://www.artm.quebec/grille-tarifaire/'],
    [['Société de transport de Montréal', 'exo'], 'ARTM', 'https://www.artm.quebec/grille-tarifaire/'],
  ];
  for (const [agencies, name, url] of cases) {
    const { page, ctx } = await openTrip({ plan: withAgencies(agencies), now: BEFORE, locale: 'fr-CA' });
    const a = page.locator('.trip').first().locator('a.fare');
    assert.equal(await a.innerText(), name === 'STM' ? '🎫 3,75 $ · STM' : `🎫 Tarifs · ${name}`, agencies.join('+'));
    assert.equal(await a.getAttribute('href'), url, agencies.join('+'));
    await ctx.close();
  }
});

test('TRAJ-25: an STM trip in Montreal shows its one fare ($3.75, transfers included); not to Laval or Longueuil, nor past 120 min', async () => {
  const stm = withAgencies(['Société de transport de Montréal']);
  let { page, ctx } = await openTrip({ plan: stm, now: BEFORE });
  const a = page.locator('.trip').first().locator('a.fare');
  assert.equal(await a.innerText(), '🎫 $3.75 · STM');
  assert.match(await a.getAttribute('title'), /zone A[\s\S]*120 min[\s\S]*Reduced fare \$2\.75/);
  await ctx.close();
  const laval = structuredClone(stm); laval.itineraries[0].legs.filter(l => l.mode !== 'WALK').at(-1).to.name = 'Montmorency';
  ({ page, ctx } = await openTrip({ plan: laval, now: BEFORE }));
  assert.equal(await page.locator('.trip').first().locator('a.fare').innerText(), '🎫 Fares · STM', 'zone B: no price');
  await ctx.close();
  const long = structuredClone(stm); const T = long.itineraries[0].legs.filter(l => l.mode !== 'WALK');
  const late = new Date(Date.parse(T[0].startTime) + 125 * 60000).toISOString(); T.at(-1).startTime = late;
  ({ page, ctx } = await openTrip({ plan: long, now: BEFORE }));
  assert.equal(await page.locator('.trip').first().locator('a.fare').innerText(), '🎫 Fares · STM', 'over 120 min: no price');
  await ctx.close();
});

/* KAN-38: turns measured on the map, not taken blindly from the router */
const O = [45.5300, -73.5600], mLon = 111320 * Math.cos(O[0] * Math.PI / 180), mLat = 110540;
const at2 = (n, e) => [O[0] + n / mLat, O[1] + e / mLon];   // metres north / east of O
const walkPlan = steps => { const p = structuredClone(PLAN); p.itineraries[0].legs[0].steps = steps; return p; };
const st = (d, street, dist, pts) => ({ ...PLAN.itineraries[0].legs[0].steps[0], relativeDirection: d, streetName: street, distance: dist, polyline: encodePl(pts) });

test('KAN-38: a turn the map shows as right says right, even if the router says left', async () => {
  const p = walkPlan([st('DEPART', 'Rue A', 200, [at2(0, 0), at2(200, 0)]), st('LEFT', 'Rue B', 150, [at2(200, 0), at2(200, 150)])]);
  const { page, ctx, errors } = await openTrip({ plan: p });
  const t = await stepsText(page);
  assert.match(t, /Head along\s+Rue A/);
  assert.match(t, /[Tt]urn right onto\s+Rue B/);
  assert.doesNotMatch(t, /[Tt]urn left onto\s+Rue B/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-38: a real turn hidden in a "continue" step is shown, and a straight "turn" is a continue', async () => {
  const p = walkPlan([
    st('DEPART', 'Rue A', 200, [at2(0, 0), at2(200, 0)]),
    st('CONTINUE', '', 120, [at2(200, 0), at2(200, -120)]),          // router: continue · map: turns left (west)
    st('RIGHT', 'Rue C', 100, [at2(200, -120), at2(200, -220)])]);   // router: right · map: straight on
  const { page, ctx } = await openTrip({ plan: p });
  const t = await stepsText(page);
  assert.match(t, /[Tt]urn left onto Rue C\s+220 m/, 'the unnamed start of Rue C is part of Rue C');
  await ctx.close();
});

test('KAN-38: the first arrow points the compass way you set off', async () => {
  const p = walkPlan([st('DEPART', 'Rue A', 200, [at2(0, 0), at2(141, 141)]), st('RIGHT', 'Rue B', 100, [at2(141, 141), at2(70, 212)])]);
  const { page, ctx } = await openTrip({ plan: p });
  const rot = await page.locator('.trip').first().locator('ol.dir svg').first().getAttribute('style');
  assert.match(rot || '', /rotate\(4[4-6]deg\)/);
  assert.match(await stepsText(page), /Head along\s+Rue A[\s\S]*[Tt]urn right onto\s+Rue B/);
  await ctx.close();
});

test('KAN-38: her Villa-Maria walk: every step says "continue" and has no path of its own, the turns come from the walk\'s path', async () => {
  const p = walkPlan([
    { ...st('CONTINUE', '', 300, []), polyline: { points: '', precision: 6, length: 0 } },
    { ...st('CONTINUE', 'Rue de Terrebonne', 170, []), polyline: { points: '', precision: 6, length: 0 } },
    { ...st('CONTINUE', 'Chemin de la Côte-Saint-Luc', 270, []), polyline: { points: '', precision: 6, length: 0 } },
    { ...st('CONTINUE', 'Boulevard Décarie', 270, []), polyline: { points: '', precision: 6, length: 0 } }]);
  p.itineraries[0].legs[0].legGeometry = encodePl([at2(0, 0), at2(150, 0), at2(300, 0), at2(300, -170), at2(570, -170), at2(570, -440)]);
  const { page, ctx, errors } = await openTrip({ plan: p });
  const t = await stepsText(page);
  assert.match(t, /Head toward Rue de Terrebonne\s+300 m/, 'batch 9: says which street you walk toward');
  assert.match(t, /[Tt]urn left onto Rue de Terrebonne\s+170 m/);
  assert.match(t, /From Chemin de la Côte-Saint-Luc, turn left onto Boulevard Décarie\s+270 m/, 'no "continue to" on the last step (Valéria, batch 7)');
  assert.match(t, /[Tt]urn left onto\s+Rue de Terrebonne/);
  assert.match(t, /[Tt]urn right onto\s+Chemin de la Côte-Saint-Luc/);
  assert.match(t, /[Tt]urn left onto\s+Boulevard Décarie/);
  assert.doesNotMatch(t, /Continue/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* KAN-26: metro exit names looked up on OpenStreetMap at the point where the walk reaches the street */
const EXIT = [45.4826, -73.5800];
function planWithExit() {
  const p = structuredClone(PLAN), w = p.itineraries[0].legs[4];
  w.steps[1].polyline = encodePl([[EXIT[0] - 0.0002, EXIT[1]], EXIT]);
  return p;
}
test('KAN-26: the metro exit gets its name from OpenStreetMap, asked once and remembered', async () => {
  const calls = [];
  const overpass = { elements: [
    { type: 'node', lat: EXIT[0] + 0.0004, lon: EXIT[1], tags: { railway: 'subway_entrance', name: 'Far away exit' } },
    { type: 'node', lat: EXIT[0] + 0.00005, lon: EXIT[1], tags: { railway: 'subway_entrance', name: 'Édicule Atwater' } }] };
  const { page, ctx, errors } = await openTrip({ plan: planWithExit(), overpass, overpassCalls: calls });
  await page.locator('.exn:not([hidden])').first().waitFor();
  const t = await stepsText(page);
  assert.match(t, /Exit to the street onto\s+Rue Atwater\s+Exit: Édicule Atwater/);
  assert.ok(calls.length >= 1);
  const q = decodeURIComponent(calls[0].replace(/\+/g, ' '));
  assert.match(q, /subway_entrance/);
  assert.match(q, /45\.4826/, 'only the exit point is sent');
  assert.doesNotMatch(q, /45\.52|73\.56\b/, 'never the phone\'s location');
  const n = calls.length;
  await go(page); await page.waitForTimeout(300);
  assert.equal(calls.length, n, 'remembered on the phone');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('KAN-26: no exit line when OpenStreetMap only knows the station name, or is unreachable', async () => {
  const overpass = { elements: [{ type: 'node', lat: EXIT[0], lon: EXIT[1], tags: { railway: 'subway_entrance', name: 'Lionel-Groulx' } }] };
  for (const o of [overpass, null]) {
    const { page, ctx, errors } = await openTrip({ plan: planWithExit(), overpass: o });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.exn:not([hidden])').count(), 0);
    assert.match(await stepsText(page), /Exit to the street onto\s+Rue Atwater/);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('KAN-39: a noisy walk reads like a person would say it: only the real street changes', async () => {
  const p = walkPlan([
    st('DEPART', 'Rue A', 150, [at2(0, 0), at2(150, 0)]),
    st('LEFT', '', 8, [at2(150, 0), at2(150, -8)]),                  // crossing the street
    st('RIGHT', 'Rue A', 150, [at2(150, -8), at2(300, -8)]),         // back on Rue A
    st('SLIGHTLY_RIGHT', 'Rue A', 100, [at2(300, -8), at2(394, 26)]), // gentle bend, same street
    st('LEFT', 'Rue B', 200, [at2(394, 26), at2(394, -174)]),         // real left
    st('RIGHT', '', 12, [at2(394, -174), at2(406, -174)]),            // micro jog
    st('LEFT', 'Rue B', 100, [at2(406, -174), at2(406, -274)]),
    st('RIGHT', 'Rue C', 150, [at2(406, -274), at2(556, -274)])]);    // real right
  const { page, ctx, errors } = await openTrip({ plan: p });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  assert.equal(items.length, 3, items.join(' | '));
  assert.match(items[0], /^Head along Rue A toward Rue B\s/);
  assert.match(items[1], /^From Rue A, turn left onto Rue B\s/);
  assert.match(items[2], /^From Rue B, turn right onto Rue C\s/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Valéria's test case: Station Laurier → 5333 Avenue Casgrain, a walk that zigzagged through
   sidewalk and crossing jogs (rebuilt from her list: west, then north and west like a staircase) */
test('KAN-39: the Laurier → Casgrain walk reads as a few real street changes, not a zigzag', async () => {
  const pts = [[0, 0], [0, -70], [30, -70], [30, -85], [125, -85], [125, -140], [133, -140], [133, -230], [173, -230], [173, -290], [333, -290], [333, -300], [373, -300], [373, -480], [389, -480]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Rue Chapais'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est'], ['RIGHT', 'Rue Saint-Denis'], ['LEFT', 'Avenue Laurier Est'],
    ['RIGHT', ''], ['LEFT', ''], ['RIGHT', ''], ['LEFT', 'Rue Boucher'], ['RIGHT', 'Avenue Henri-Julien'], ['LEFT', ''], ['RIGHT', 'Avenue Casgrain']];
  const steps = names.map(([d, n], k) => { const a = at2(...pts[k]), b = at2(...pts[k + 1]);
    return st(d, n, Math.round(Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])), [a, b]); });
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  const text = items.join(' | ');
  assert.ok(items.length <= 6, `${items.length} lines: ${text}`);
  assert.equal((text.match(/Avenue Laurier Est/g) || []).length <= 2, true, 'Laurier is one line (plus a "From")');
  assert.doesNotMatch(text, /Chapais|Saint-Denis|Boucher|more small turns|Keep (left|right)/);
  assert.match(text, /[Tt]urn right onto Rue Rivard/);
  assert.match(text, /[Tt]urn left onto Avenue Laurier Est/);
  assert.match(text, /Avenue Henri-Julien/);
  assert.match(text, /[Tt]urn right onto Avenue Casgrain/, 'Google: the last turn is RIGHT onto Casgrain (16 m), not folded away');
  assert.deepEqual(errors, []);
  console.log('# Laurier → Casgrain:', text.replace(/\n/g, ' '));
  await ctx.close();
});

/* Google's route 2 for the same trip (checked by a browser helper on 0.39): Laurier 260 m, right onto
   Henri-Julien 280 m, left onto Maguire 190 m, right onto Casgrain 16 m, address on the right.
   The router sends Henri-Julien's first 280 m and Maguire with no name: the phone asks OpenStreetMap. */
test('KAN-39: unnamed stretches get their street name from OpenStreetMap; the end says which side the address is on', async () => {
  const P = [[0, 0], [0, -70], [140, -70], [140, -330], [420, -330], [475, -330], [475, -510], [491, -510]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est'], ['RIGHT', ''], ['CONTINUE', 'Avenue Henri-Julien'], ['LEFT', ''], ['RIGHT', 'Avenue Casgrain']];
  const steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  const DEST = at2(491, -495);                                   // 15 m east of the end: on the right, walking north
  const plan = walkPlan(steps), L = plan.itineraries[0].legs;
  plan.itineraries[0].legs = [{ ...L[0], to: { name: '5333 Avenue Casgrain', lat: DEST[0], lon: DEST[1] } }];
  const way = (name, a, b) => ({ type: 'way', tags: { highway: 'residential', name }, geometry: [a, b].map(([la, lo]) => ({ lat: la, lon: lo })) });
  const overpass = { elements: [
    way('Avenue Henri-Julien', at2(100, -330), at2(600, -330)),
    way('Avenue Maguire', at2(475, -200), at2(475, -700)),
    way('Rue Gilford', at2(280, -200), at2(280, -500))] };   // crosses the middle of the Henri-Julien stretch: wrong way, ignored
  const calls = [];
  const { page, ctx, errors } = await openTrip({ plan, overpass, overpassCalls: calls });
  await page.locator('.trip').first().locator('.steps:has-text("Maguire")').waitFor({ state: 'attached' });
  await page.locator('.trip').first().locator('.steps').evaluate(e => { e.hidden = false; });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  const text = items.join(' | ');
  assert.match(text, /From Avenue Laurier Est, turn right onto Avenue Henri-Julien\s+340 m/, text);
  assert.equal((text.match(/Henri-Julien/g) || []).length, 2, 'one Henri-Julien line (+ the "From" after it), not a repeat: ' + text);
  assert.match(text, /From Avenue Henri-Julien, turn left onto Avenue Maguire\s+180 m/);
  assert.match(text, /[Tt]urn right onto Avenue Casgrain/);
  assert.match(items[items.length - 1], /5333 Avenue Casgrain is on your right/);
  assert.doesNotMatch(text, /Gilford/);
  await page.setViewportSize({ width: 390, height: 844 });
  const fit = await page.locator('ol.dir').first().evaluate(e => e.scrollWidth <= e.clientWidth + 1);
  assert.ok(fit, 'on a phone, the distances stay inside the card');
  assert.ok(!decodeURIComponent(calls.join('')).includes('45.52,'), 'never the phone\'s own location');
  const asked = () => calls.filter(c => decodeURIComponent(c).includes('highway')).length, n = asked();
  assert.equal(n, 1, 'all unnamed stretches asked in one request');
  await go(page); await page.waitForTimeout(400);
  assert.equal(asked(), n, 'street names remembered on the phone, not asked again');
  assert.deepEqual(errors, []);
  console.log('# Google route 2:', text.replace(/\n/g, ' '));
  await ctx.close();
});

/* Valéria's check (a): Trajet walked out of Laurier station on Saint-Joseph, then up Rivard right past the
   Laurier exit. Google starts on Laurier. If the street walk passes another exit of the same station
   further along, the directions start there. */
test('KAN-39: leaves the metro by the exit nearest the destination, not one end of the station then back past the other', async () => {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  const STN = at2(70, -40);
  L[3].to = { ...L[3].to, name: 'Laurier', lat: STN[0], lon: STN[1] };
  const P = [[0, 0], [0, -70], [140, -70], [140, -330], [420, -330]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est'], ['RIGHT', 'Avenue Henri-Julien']];
  L[4].steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  L[4].steps.slice(0, 2).forEach(x => { x.fromLevel = -1; x.toLevel = -1; });   // say the router's first stretch was indoors
  const ent = (pt, tags) => ({ type: 'node', lat: pt[0], lon: pt[1], tags: { railway: 'subway_entrance', ...tags } });
  const overpass = { elements: [ent(at2(3, 3), { name: 'Saint-Joseph' }), ent(at2(150, -60), { name: 'Laurier Est' })] };
  const calls = [];
  const { page, ctx, errors } = await openTrip({ plan: p, overpass, overpassCalls: calls });
  const trip = page.locator('.trip').first();
  await trip.locator('.steps:has-text("Exit: Laurier Est")').waitFor({ state: 'attached' });
  const items = await trip.locator('.k-walk').last().locator('ol.dir li').allInnerTexts();
  const text = items.join(' | ');
  assert.match(items[0], /Exit to the street onto Avenue Laurier Est/, text);
  assert.match(items[0], /Exit: Laurier Est/);
  assert.match(items[1], /Head along Avenue Laurier Est( toward [^\n]+)?\s+260 m/, text);
  assert.doesNotMatch(text, /Saint-Joseph|Rivard/);
  assert.doesNotMatch(text, /RÉSO/, 'the skipped stretch before the nearer exit does not count as underground');
  assert.ok(calls.some(c => decodeURIComponent(c).includes('around:300')), 'asked for the station\'s exits');
  assert.deepEqual(errors, []);
  console.log('# Laurier exit:', text.replace(/\n/g, ' '));
  await ctx.close();
});

test('the nearest-exit rule leaves a walk alone when no other exit is along the way', async () => {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  const STN = at2(70, -40);
  L[3].to = { ...L[3].to, name: 'Laurier', lat: STN[0], lon: STN[1] };
  const P = [[0, 0], [0, -70], [140, -70], [140, -330]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est']];
  L[4].steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  const overpass = { elements: [{ type: 'node', lat: at2(3, 3)[0], lon: at2(3, 3)[1], tags: { railway: 'subway_entrance', name: 'Saint-Joseph' } },
    { type: 'node', lat: at2(-120, 60)[0], lon: at2(-120, 60)[1], tags: { railway: 'subway_entrance', name: 'Sud' } }] };
  const { page, ctx, errors } = await openTrip({ plan: p, overpass });
  await page.waitForTimeout(500);
  const text = (await page.locator('.trip').first().locator('.k-walk').last().locator('ol.dir li').allInnerTexts()).join(' | ');
  assert.match(text, /Boulevard Saint-Joseph Est/, text);
  assert.match(text, /Rue Rivard/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Stress test batch 3: street names, exits and elevators went missing live. Overpass turns away
   requests sent at the same time (429); Trajet sent up to 5 at once and never retried. */
test('OpenStreetMap lookups go one at a time, and a busy answer is retried', async () => {
  const P = [[0, 0], [0, -70], [140, -70], [140, -330], [420, -330], [475, -330], [475, -510], [491, -510]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est'], ['RIGHT', ''], ['CONTINUE', 'Avenue Henri-Julien'], ['LEFT', ''], ['RIGHT', 'Avenue Casgrain']];
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  L[4].steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  L[1].from = { ...L[1].from, lat: 45.5236, lon: -73.5524 };
  const way = (name, a, b) => ({ type: 'way', tags: { highway: 'residential', name }, geometry: [a, b].map(([la, lo]) => ({ lat: la, lon: lo })) });
  const json = { elements: [way('Avenue Henri-Julien', at2(100, -330), at2(600, -330)), way('Avenue Maguire', at2(475, -200), at2(475, -700))] };
  let inflight = 0, most = 0, n = 0;
  const overpass = async r => {
    inflight++; most = Math.max(most, inflight); const k = n++;
    await new Promise(f => setTimeout(f, 150)); inflight--;
    return k === 0 ? r.fulfill({ status: 429, body: 'busy' }) : r.fulfill({ json });
  };
  const { page, ctx, errors } = await openTrip({ plan: p, overpass });
  await page.locator('.trip').first().locator('.steps:has-text("Avenue Maguire")').waitFor({ state: 'attached', timeout: 15000 });
  assert.equal(most, 1, 'never two Overpass requests at once');
  assert.ok(n >= 3, `several lookups, one after the other (${n})`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Stress test batch 3 (X1, H1): "on your left" when the place was on the right. The walk ended with a
   diagonal crossing to the far sidewalk, which the last few metres measured as the way you walk. */
test('which side: measured on the street, not on a final crossing', async () => {
  const steps = [st('DEPART', 'Rue Durocher', 150, [at2(0, 0), at2(150, 0)]), st('RIGHT', '', 14, [at2(150, 0), at2(160, 10)])];
  const D = at2(170, 12);                                       // east of the street: on the right walking north
  const plan = walkPlan(steps), L = plan.itineraries[0].legs;
  plan.itineraries[0].legs = [{ ...L[0], to: { name: '419 Rue Saint-Roch', lat: D[0], lon: D[1] } }];
  const { page, ctx, errors } = await openTrip({ plan });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  const text = items.join(' | ');
  assert.doesNotMatch(text, /on your left/, text);
  assert.match(text, /419 Rue Saint-Roch is on your right/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('which side: nothing said when the place is straight ahead', async () => {
  const steps = [st('DEPART', 'Rue A', 150, [at2(0, 0), at2(150, 0)])];
  const D = at2(170, 2);
  const plan = walkPlan(steps), L = plan.itineraries[0].legs;
  plan.itineraries[0].legs = [{ ...L[0], to: { name: 'Ahead', lat: D[0], lon: D[1] } }];
  const { page, ctx } = await openTrip({ plan });
  assert.equal(await page.locator('.trip').first().locator('li.dside').count(), 0);
  await ctx.close();
});

/* Stress test batch 3 (D2, Centre Bell): a confusing stack of stair lines, and no word about the underground city */
test('flights of stairs the same way are one line; a long underground walk gets a RÉSO warning', async () => {
  const lv = (x, a, b) => ({ ...x, fromLevel: a, toLevel: b });
  const steps = [lv(st('DEPART', 'Rue de la Montagne', 50, [at2(0, 0), at2(50, 0)]), 0, 0),
    lv(st('STAIRS', '', 10, [at2(50, 0), at2(55, 0)]), 0, -1), lv(st('STAIRS', '', 10, [at2(55, 0), at2(60, 0)]), -1, -2), lv(st('STAIRS', '', 10, [at2(60, 0), at2(65, 0)]), -2, -3),
    lv(st('CONTINUE', 'Couloir', 220, [at2(65, 0), at2(285, 0)]), -3, -3)];
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  const text = items.join(' | ');
  assert.equal((text.match(/Stairs down/g) || []).length, 1, text);
  assert.match(text, /Stairs down · 3 levels/);
  assert.match(items[0], /About 220 m of this walk is indoors, in the underground city \(RÉSO\)/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Stress test batch 3 (C2, item 8, R2): ALL CAPS stop names, "1 min walk (0 m)" when you start at the stop,
   and "includes 2 min to reach the stop" reading oddly */
test('stop names in ALL CAPS read like a sign; starting at the stop says so; the buffer is "to spare"', async () => {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  L[0].from.name = 'STATION PAPINEAU'; L[1].from.name = 'STATION PAPINEAU'; L[0].to.name = 'STATION PAPINEAU';
  L[0].duration = 20; L[0].distance = 3;
  const { page, ctx, errors } = await openTrip({ plan: p });
  const card = await page.locator('.trip').first().innerText();
  assert.doesNotMatch(card, /STATION PAPINEAU/);
  assert.match(card, /Start at Station Papineau \+ \d+ min buffer/, card);
  assert.doesNotMatch(card, /\(0 m\)/);
  assert.match(await stepsText(page), /Leave \(with \d+ min to spare at the platform\)/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Stress test batch 4 (live 0.49): "Turn left · 180 m" was still unnamed on Rue Maguire. Its sidewalk is mapped
   separately, so the router sends it as short unnamed pieces (sidewalk, crossing, sidewalk), each under 40 m. */
test('a sidewalk sent as short unnamed pieces is joined, then named from the street alongside', async () => {
  const P = [[0, 0], [0, -70], [140, -70], [140, -330]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est']];
  const steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  for (let k = 0; k < 8; k++) steps.push(st(k ? 'CONTINUE' : 'RIGHT', '', 35, [at2(140 + 35 * k, -338), at2(175 + 35 * k, -338)]));   // Henri-Julien's sidewalk, 8 m off
  for (let k = 0; k < 6; k++) steps.push(st(k ? 'CONTINUE' : 'LEFT', '', 30, [at2(420 + (k % 2 ? 3 : 0), -338 - 30 * k), at2(420, -368 - 30 * k)]));  // Maguire's, with crossings
  steps.push(st('RIGHT', 'Avenue Casgrain', 16, [at2(420, -518), at2(436, -518)]));
  const way = (name, a, b) => ({ type: 'way', tags: { highway: 'residential', name }, geometry: [a, b].map(([la, lo]) => ({ lat: la, lon: lo })) });
  const overpass = { elements: [way('Avenue Henri-Julien', at2(100, -330), at2(600, -330)), way('Rue Maguire', at2(428, -200), at2(428, -700))] };
  const calls = [];
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps), overpass, overpassCalls: calls });
  await page.locator('.trip').first().locator('.steps:has-text("Rue Maguire")').waitFor({ state: 'attached' });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  const text = items.join(' | ');
  assert.match(text, /From Avenue Laurier Est, turn right onto Avenue Henri-Julien\s+280 m/, text);
  assert.match(text, /From Avenue Henri-Julien, turn left onto Rue Maguire\s+180 m/, text);
  assert.match(text, /From Rue Maguire, turn right onto Avenue Casgrain/, text);
  assert.ok(decodeURIComponent(calls.find(c => c.includes('highway')) || '').includes('way[highway][name](around:25,'));
  assert.deepEqual(errors, []);
  console.log('# sidewalk pieces:', text.replace(/\n/g, ' '));
  await ctx.close();
});

/* Valéria (batch 4): never a bare "Turn left": with no name, "onto the next street" */
test('a turn with no street name found says "onto the next street"', async () => {
  const p = walkPlan([st('DEPART', 'Rue A', 200, [at2(0, 0), at2(200, 0)]), st('LEFT', '', 120, [at2(200, 0), at2(200, -120)])]);
  const { page, ctx } = await openTrip({ plan: p });
  const items = await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();
  assert.match(items[1], /^From Rue A, turn left onto the next street/, items.join(' | '));
  await ctx.close();
});

/* Stress test batch 4: walks that end through private or ticketed grounds, and a "Stairs 85 m" step */
const wayEl = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.map(([la, lo]) => ({ lat: la, lon: lo })) });
const lastWalk = (steps, dest) => { const plan = walkPlan(steps), L = plan.itineraries[0].legs; plan.itineraries[0].legs = [{ ...L[0], to: { name: dest[2], lat: dest[0], lon: dest[1] } }]; return plan; };
const dirItems = async page => page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts();

test('a walk to a place stops on the sidewalk, not through a private lot, a driveway or a straight line into the block', async () => {
  const D = at2(150, 45);
  const steps = [{ ...st('DEPART', 'Rue Saint-Roch', 150, [at2(0, 0), at2(150, 0)]), osmWay: 101 },
    { ...st('RIGHT', '', 25, [at2(150, 0), at2(150, 25)]), osmWay: 202 },          // driveway
    { ...st('CONTINUE', '', 71, [at2(150, 25), at2(150, 45)]), osmWay: 0 }];         // straight line, no path
  const overpass = { elements: [wayEl(101, { highway: 'footway', footway: 'sidewalk' }, [at2(0, 0), at2(150, 0)]), wayEl(202, { highway: 'service', service: 'driveway' }, [at2(150, 0), at2(150, 25)])] };
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...D, '400 Rue Saint-Roch']), overpass });
  await page.locator('.trip').first().locator('.steps:has-text("private lot")').waitFor({ state: 'attached' });
  const items = await dirItems(page), text = items.join(' | ');
  assert.equal(items.filter(t => /turn|Head|Continue/i.test(t)).length, 1, 'only the sidewalk line: ' + text);
  assert.match(text, /set back from the street: the way in crosses a private lot or driveway, so the directions stop on the sidewalk/);
  assert.match(items[items.length - 1], /400 Rue Saint-Roch is on your right/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('ticketed or customers-only grounds: the walk stops where they start, with a warning', async () => {
  const steps = [{ ...st('DEPART', 'Boulevard Pie-IX', 200, [at2(0, 0), at2(200, 0)]), osmWay: 301 },
    { ...st('LEFT', '', 300, [at2(200, 0), at2(200, -300)]), osmWay: 402 },
    { ...st('RIGHT', 'Chemin de ceinture', 170, [at2(200, -300), at2(370, -300)]), osmWay: 403 }];
  const overpass = { elements: [wayEl(301, { highway: 'primary' }, [at2(0, 0), at2(200, 0)]), wayEl(402, { highway: 'footway', access: 'customers' }, [at2(200, 0), at2(200, -300)]),
    wayEl(403, { highway: 'service', ownership: 'private' }, [at2(200, -300), at2(370, -300)])] };
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...at2(400, -350), 'Jardin botanique']), overpass });
  await page.locator('.trip').first().locator('.steps:has-text("Ticketed")').waitFor({ state: 'attached' });
  const text = (await dirItems(page)).join(' | ');
  assert.match(text, /Ticketed or customers-only grounds start here \(the last 470 m\)\. Use the public entrance\./, text);
  assert.doesNotMatch(text, /Chemin de ceinture/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a "Stairs" step says how long the stairs really are', async () => {
  const steps = [st('DEPART', 'Rue A', 100, [at2(0, 0), at2(100, 0)]), { ...st('STAIRS', '', 119, [at2(100, 0), at2(219, 0)]), osmWay: 501 }, st('CONTINUE', 'Rue B', 100, [at2(219, 0), at2(319, 0)])];
  const overpass = { elements: [wayEl(501, { highway: 'steps' }, [at2(127, 0), at2(135, 0)])] };
  const { page, ctx } = await openTrip({ plan: walkPlan(steps), overpass });
  await page.locator('.trip').first().locator('.steps:has-text("of stairs")').waitFor({ state: 'attached' });
  assert.match((await dirItems(page)).join(' | '), /Path with about 10 m of stairs\s+120 m/);
  await ctx.close();
});

test('two "Stairs" steps in a row are one line (Gare Lachine)', async () => {
  const steps = [st('DEPART', 'Rue A', 100, [at2(0, 0), at2(100, 0)]), st('STAIRS', '', 90, [at2(100, 0), at2(190, 0)]), st('STAIRS', '', 30, [at2(190, 0), at2(220, 0)]), st('LEFT', 'Rue Sir-George-Simpson', 100, [at2(220, 0), at2(220, -100)])];
  const { page, ctx } = await openTrip({ plan: walkPlan(steps) });
  const text = (await dirItems(page)).join(' | ');
  assert.equal((text.match(/Stairs/g) || []).length, 1, text);
  assert.match(text, /Stairs\s+120 m/);
  await ctx.close();
});

test('a private path in the middle of a walk gets a warning', async () => {
  const steps = [{ ...st('DEPART', 'Rue A', 100, [at2(0, 0), at2(100, 0)]), osmWay: 601 }, { ...st('CONTINUE', '', 80, [at2(100, 0), at2(180, 0)]), osmWay: 602 }, { ...st('CONTINUE', 'Rue B', 100, [at2(180, 0), at2(280, 0)]), osmWay: 603 }];
  const overpass = { elements: [wayEl(601, { highway: 'residential' }, [at2(0, 0), at2(100, 0)]), wayEl(602, { highway: 'footway', access: 'private' }, [at2(100, 0), at2(180, 0)]), wayEl(603, { highway: 'residential' }, [at2(180, 0), at2(280, 0)])] };
  const calls = [];
  const { page, ctx } = await openTrip({ plan: walkPlan(steps), overpass, overpassCalls: calls });
  await page.locator('.trip').first().locator('.steps:has-text("private or customers-only path")').waitFor({ state: 'attached' });
  assert.ok(calls.some(c => decodeURIComponent(c).includes('way(id:601,602,603)')), 'asks for the walk\'s paths by ID, in one request');
  await ctx.close();
});

test('elevators: ♿ next to metro stations that OpenStreetMap marks wheelchair=yes, asked once for the whole search', async () => {
  const p = structuredClone(PLAN), L = p.itineraries[0].legs;
  const PAP = [45.5236, -73.5524], BER = [45.5152, -73.5612];
  L[1].from = { name: 'Papineau', lat: PAP[0], lon: PAP[1] }; L[1].to = { name: 'Berri-UQAM', lat: BER[0], lon: BER[1] };
  const calls = [];
  const overpass = { elements: [
    { type: 'node', lat: PAP[0] + 0.0003, lon: PAP[1], tags: { railway: 'station', name: 'Papineau', wheelchair: 'no' } },
    { type: 'node', lat: BER[0] + 0.0002, lon: BER[1], tags: { railway: 'station', name: 'Berri-UQAM', wheelchair: 'yes' } }] };
  const { page, ctx, errors } = await openTrip({ plan: p, overpass, overpassCalls: calls });
  await page.locator('.stn .acc').first().waitFor({ state: 'attached' });
  const ride = page.locator('.trip').first().locator('.k-ride').first();
  assert.equal(await ride.locator('.stn:has-text("Berri-UQAM") .acc').count(), 1);
  assert.equal(await ride.locator('.stn:has-text("Papineau") .acc').count(), 0);
  assert.equal(await ride.locator('.acc').getAttribute('aria-label'), 'elevator, step-free access');
  const n = calls.length;
  await go(page); await page.waitForTimeout(400);
  assert.equal(await page.locator('.stn .acc').count() > 0, true, 'still shown after a new search');
  assert.equal(calls.length, n, 'remembered on the phone, not asked again');
  assert.ok(!decodeURIComponent(calls[0]).includes('45.52,'), 'never the phone\'s own location');
  assert.ok(calls.every(c => !decodeURIComponent(c).includes('out tags 40')), 'asks for coordinates too ("out tags" drops them)');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* stress test batch 5 (Valéria): a landmark destination links its official website, to check admission prices */
const museum = { lat: 45.48, lon: -73.58, name: 'Musée des beaux-arts', osm: 'W4321' };
const siteReply = website => route => {
  const q = decodeURIComponent(route.request().postData() || '');
  return route.fulfill({ json: { elements: q.includes('way(id:4321)') ? [{ type: 'way', id: 4321, tags: { name: 'Musée', website } }] : [] } });
};
test('a landmark destination links its official website next to "Arrive"', async () => {
  const calls = [];
  const { page, ctx, errors } = await openTrip({ toPlace: museum, overpass: siteReply('https://www.mbam.qc.ca/fr/'), overpassCalls: calls });
  const a = page.locator('.trip').first().locator('a.tosite');
  await a.waitFor();
  assert.equal(await a.getAttribute('href'), 'https://www.mbam.qc.ca/fr/');
  assert.match(await a.innerText(), /Website · mbam\.qc\.ca/);
  assert.equal(await a.getAttribute('target'), '_blank');
  assert.match(await a.getAttribute('rel'), /noopener/);
  assert.ok(calls.some(c => decodeURIComponent(c).includes('way(id:4321)')), 'only the place ID is asked');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('no website link for social-media pages, bad addresses, or plain addresses', async () => {
  for (const w of ['https://www.facebook.com/somemuseum', 'javascript:alert(1)', 'https://user:pw@evil.example.com']) {
    const { page, ctx } = await openTrip({ toPlace: museum, overpass: siteReply(w) });
    await page.waitForTimeout(400);
    assert.equal(await page.locator('a.tosite').count(), 0, w);
    await ctx.close();
  }
  const calls = [];
  const { page, ctx } = await openTrip({ overpass: siteReply('https://example.com'), overpassCalls: calls });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('a.tosite').count(), 0);
  const site = /^\[out:json\]\[timeout:15\];(node|way|relation)\(id:\d+\);out tags;$/;
  assert.ok(!calls.some(c => site.test(new URLSearchParams(c).get('data') || '')), 'no website lookup without a place ID');
  await ctx.close();
});

/* Valéria said yes: if Overpass can't name a stretch (busy or nothing found), Nominatim is asked, one request a
   second, and only if its street runs the same way as the walk (a corner must not give the cross street). */
test('unnamed stretches fall back to Nominatim, one request a second, never the cross street', async () => {
  const P = [[0, 0], [0, -70], [140, -70], [140, -330], [420, -330], [475, -330], [475, -510], [491, -510]];
  const names = [['DEPART', 'Boulevard Saint-Joseph Est'], ['RIGHT', 'Rue Rivard'], ['LEFT', 'Avenue Laurier Est'], ['RIGHT', ''], ['CONTINUE', 'Avenue Henri-Julien'], ['LEFT', ''], ['RIGHT', 'Avenue Casgrain']];
  const steps = names.map(([d, n], k) => st(d, n, Math.round(Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1])), [at2(...P[k]), at2(...P[k + 1])]));
  const line = (a, b) => ({ type: 'LineString', coordinates: [a, b].map(([la, lo]) => [lo, la]) });
  const near = (u, q) => Math.abs(+u.searchParams.get('lat') - q[0]) < 2e-4 && Math.abs(+u.searchParams.get('lon') - q[1]) < 2e-4;
  const calls = [];
  const nominatim = u => near(u, at2(280, -330))
    ? { category: 'highway', type: 'residential', name: 'Avenue Henri-Julien', geojson: line(at2(100, -330), at2(600, -330)) }
    : { category: 'highway', type: 'residential', name: 'Rue Gilford', geojson: line(at2(300, -420), at2(700, -420)) };  // crosses Maguire: refused
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps), overpass: r => r.fulfill({ status: 500, body: '' }), nominatim, nominatimCalls: calls });
  await page.locator('.trip').first().locator('.steps:has-text("Henri-Julien")').waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  const text = (await page.locator('.trip').first().locator('ol.dir').first().locator('li').allInnerTexts()).join(' | ');
  assert.match(text, /turn right onto Avenue Henri-Julien/, text);
  assert.doesNotMatch(text, /Gilford/, 'the cross street at a corner is never used');
  assert.equal(calls.length, 2, calls.map(c => c.u).join(' '));
  assert.ok(calls[1].t - calls[0].t >= 1000, `one request a second (${calls[1].t - calls[0].t} ms)`);
  for (const c of calls) {
    const u = new URL(c.u);
    assert.equal(u.searchParams.get('zoom'), '17');
    assert.ok(!u.searchParams.get('lat').startsWith('45.52'), 'never the phone\'s own location');
    assert.ok(c.ref.startsWith('http'), 'the page is named in the Referer, as the usage policy asks');
  }
  await go(page); await page.waitForTimeout(1500);
  assert.equal(calls.length, 2, 'answers kept on the phone, not asked again');
  assert.match(await page.locator('body').textContent(), /same map point goes to Nominatim/, 'the privacy section says so');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* stress test batch 6 */
test('Jardin botanique: past the first customers-only path, untagged garden paths are cut too', async () => {
  const steps = [{ ...st('DEPART', 'Boulevard Pie-IX', 300, [at2(0, 0), at2(300, 0)]), osmWay: 701 },
    { ...st('RIGHT', '', 120, [at2(300, 0), at2(300, 120)]), osmWay: 702 },        // garden entrance path: customers
    { ...st('LEFT', '', 400, [at2(300, 120), at2(700, 120)]), osmWay: 703 },       // garden path, no tags
    { ...st('RIGHT', '', 250, [at2(700, 120), at2(700, 370)]), osmWay: 704 }];     // garden path, no tags
  const overpass = { elements: [wayEl(701, { highway: 'footway', footway: 'sidewalk' }, [at2(0, 0), at2(300, 0)]),
    wayEl(702, { highway: 'footway', access: 'customers' }, [at2(300, 0), at2(300, 120)]),
    wayEl(703, { highway: 'footway' }, [at2(300, 120), at2(700, 120)]), wayEl(704, { highway: 'path' }, [at2(700, 120), at2(700, 370)])] };
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...at2(710, 380), 'Jardin botanique de Montréal']), overpass });
  await page.locator('.trip').first().locator('.steps:has-text("Ticketed")').waitFor({ state: 'attached' });
  const items = await dirItems(page), text = items.join(' | ');
  assert.match(text, /Ticketed or customers-only grounds start here \(the last 770 m\)/, text);
  assert.equal(items.filter(t => /turn|Head|Continue|Off the/i.test(t)).length, 1, 'only the Pie-IX sidewalk: ' + text);
  assert.doesNotMatch(text, /on your (left|right)/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('5333 Casgrain: a cut straight line at the end gives no "private lot" warning', async () => {
  const steps = [{ ...st('DEPART', 'Avenue Casgrain', 150, [at2(0, 0), at2(150, 0)]), osmWay: 801 },
    { ...st('CONTINUE', '', 30, [at2(150, 0), at2(150, 30)]), osmWay: 0 }];
  const overpass = { elements: [wayEl(801, { highway: 'footway', footway: 'sidewalk' }, [at2(0, 0), at2(150, 0)])] };
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...at2(150, 30), '5333 Avenue Casgrain']), overpass });
  await page.waitForTimeout(800);
  const text = (await dirItems(page)).join(' | ');
  assert.doesNotMatch(text, /private lot|Ticketed/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a street name is used only if that street runs along the whole stretch (Drolet, Pierre-De Coubertin)', async () => {
  const steps = [st('DEPART', 'Rue Rivard', 100, [at2(0, 0), at2(100, 0)]),
    st('LEFT', '', 220, [at2(100, 0), at2(100, -220)]),                 // really Rue Boucher, unnamed by the router
    st('RIGHT', 'Avenue Henri-Julien', 100, [at2(100, -220), at2(200, -220)])];
  const way = (name, a, b) => ({ type: 'way', tags: { highway: 'residential', name }, geometry: [a, b].map(([la, lo]) => ({ lat: la, lon: lo })) });
  // a short street 15 m off the middle of the stretch, same direction, but only 60 m long: must not name it
  const overpass = { elements: [way('Rue Drolet', at2(115, -80), at2(115, -140))] };
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps), overpass });
  await page.waitForTimeout(800);
  const text = (await dirItems(page)).join(' | ');
  assert.doesNotMatch(text, /Drolet/, text);
  assert.deepEqual(await page.evaluate(() => window.__trajetNamed), []);
  await ctx.close();
  // the same stretch along a street that runs its whole length is named, and the naming is logged
  const o2 = { elements: [way('Rue Boucher', at2(108, 50), at2(108, -400))] };
  const r = await openTrip({ plan: walkPlan(steps), overpass: o2 });
  await r.page.locator('.trip').first().locator('.steps:has-text("Boucher")').waitFor({ state: 'attached' });
  assert.match((await dirItems(r.page)).join(' | '), /turn left onto Rue Boucher/);
  assert.deepEqual(await r.page.evaluate(() => window.__trajetNamed), [{ street: 'Rue Boucher', m: 220, by: 'overpass' }]);
  const dbg = await r.page.evaluate(() => window.__trajetWalkDebug());
  assert.ok(Array.isArray(dbg) && dbg.flat().some(w => w.steps?.length), 'testers can copy the raw steps');
  assert.deepEqual(errors, []);
  await r.ctx.close();
});

/* stress test batch 6: a place picked from the suggestions ends at its entrance (Jardin botanique, Carrefour Angrignon) */
const garden = { lat: 45.5600, lon: -73.5650, name: 'Jardin botanique de Montréal', osm: 'R5555' };
const doorsReply = (nodes, tags = {}) => route => {
  const q = new URLSearchParams(route.request().postData() || '').get('data') || '';
  if (!q.includes('relation(id:5555)')) return route.fulfill({ json: { elements: [] } });
  return route.fulfill({ json: { elements: [{ type: 'relation', id: 5555, tags: { name: 'Jardin botanique', ...tags } }, ...nodes.map((n, i) => ({ type: 'node', id: 90 + i, ...n }))] } });
};
test('a landmark trip ends at its main entrance, and says entry is ticketed', async () => {
  const nodes = [{ lat: 45.5560, lon: -73.5630, tags: { entrance: 'main', 'addr:housenumber': '4101', 'addr:street': 'Rue Sherbrooke Est' } },
    { lat: 45.5590, lon: -73.5600, tags: { entrance: 'yes' } },                       // nearer to you, but not the main one
    { lat: 45.5585, lon: -73.5610, tags: { entrance: 'service', access: 'private' } }];
  const calls = [];
  const { page, ctx, errors, planUrls } = await openTrip({ toPlace: garden, overpass: doorsReply(nodes, { fee: 'yes' }), overpassCalls: calls });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.556,-73.563', 'routed to the main entrance');
  const arrive = await page.locator('.trip').first().locator('li.k-arr').innerText();
  assert.match(arrive, /Jardin botanique de Montréal · main entrance, 4101 Rue Sherbrooke Est/);
  assert.match(arrive, /Entry is ticketed/);
  assert.ok(calls.some(c => new URLSearchParams(c).get('data').includes('relation(id:5555)')), 'only the place ID is asked');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('with no main entrance, the nearest public entrance to you; private and service doors never', async () => {
  const mall = { ...garden, name: 'Carrefour Angrignon' };
  const nodes = [{ lat: 45.5640, lon: -73.5700, tags: { entrance: 'yes' } },
    { lat: 45.5570, lon: -73.5620, tags: { entrance: 'yes' } },
    { lat: 45.5590, lon: -73.5590, tags: { entrance: 'service' } }];        // nearest to you, but a service door
  const { page, ctx, planUrls } = await openTrip({ toPlace: mall, overpass: doorsReply(nodes) });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.557,-73.562');
  const arrive = await page.locator('.trip').first().locator('li.k-arr').innerText();
  assert.match(arrive, /nearest entrance/);
  assert.doesNotMatch(arrive, /ticketed/);
  await ctx.close();
});
test('if OpenStreetMap does not answer, the trip goes to the place itself, without waiting long', async () => {
  const t0 = Date.now();
  const { ctx, planUrls } = await openTrip({ toPlace: garden, overpass: r => r.fulfill({ status: 500, body: '' }) });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.56,-73.565');
  assert.ok(Date.now() - t0 < 8000);
  await ctx.close();
});

/* Valéria (batch 6): "Allow user to report inaccurate transfer time": one tap, details filled in */
test('one tap under a transfer reports that it took longer, with the trip details filled in', async () => {
  const { page, ctx, errors } = await openTrip({ app: true });
  const ask = page.locator('.trip').first().locator('.xask').first();
  assert.match(await ask.innerText(), /Transfer time off\?\s*Took longer\s*Took less/);
  await ask.getByRole('button', { name: 'Took longer' }).click();
  await ask.locator('text=Thanks, noted').waitFor();
  const posts = await page.evaluate(() => window.__posts);
  assert.equal(posts.length, 1);
  const f = new URLSearchParams(posts[0][1]);
  assert.equal(f.get('q2_textbox0'), 'Transfer time');
  const m = f.get('q3_textarea1');
  assert.match(m, /^Transfer from \S+ at .+ to \S+ at .+: Trajet showed \d+ min/, m);
  assert.match(m, /Rider says: it took longer\./);
  assert.equal(f.get('q5_textarea3'), '', 'no device info');
  assert.doesNotMatch(m, /45\.\d|-73\./, 'no map points');
  assert.equal(await page.locator('.trip').first().locator('.steps').isHidden(), false, 'the steps stay open');
  await page.evaluate(() => reRender());
  assert.match(await page.locator('.trip').first().locator('.xask').first().innerText(), /Thanks, noted/, 'still thanked after a refresh');
  assert.equal((await page.evaluate(() => window.__posts)).length, 1, 'sent once');
  assert.match(await page.locator('#privReports').textContent(), /Took longer \/ Took less/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* stress test batch 7: both public Overpass servers were failing, so names and entrances silently went missing */
test('when Overpass answers "runtime error", a backup server is asked, and the failure is not kept', async () => {
  const nodes = [{ lat: 45.5560, lon: -73.5630, tags: { entrance: 'main' } }];
  const broken = r => r.fulfill({ json: { version: 0.6, remark: 'runtime error: open64: 2 No such file or directory /osm3s_osm_base', elements: [] } });
  const { page, ctx, errors, planUrls } = await openTrip({ toPlace: garden, overpass: broken, mirror: doorsReply(nodes, { fee: 'yes' }) });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.556,-73.563', 'the backup server found the main entrance');
  assert.match(await page.locator('.trip').first().locator('li.k-arr').innerText(), /main entrance[\s\S]*Entry is ticketed/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // all servers failing: the trip still works, and nothing is kept as "no entrance"
  const r = await openTrip({ toPlace: garden, overpass: broken, mirror: broken });
  assert.equal(new URL(r.planUrls[0]).searchParams.get('toPlace'), '45.56,-73.565');
  assert.equal(await r.page.evaluate(() => localStorage.getItem('doors')), null);
  await r.ctx.close();
});
test('answers kept during the outage are dropped once, so entrances are looked up again', async () => {
  const nodes = [{ lat: 45.5560, lon: -73.5630, tags: { entrance: 'main' } }];
  const init = () => { if (!localStorage.getItem('opv')) localStorage.setItem('doors', JSON.stringify({ R5555: { e: [], fee: false, t: Date.now() } })); };
  const { ctx, planUrls } = await openTrip({ toPlace: garden, overpass: doorsReply(nodes), init });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.556,-73.563');
  await ctx.close();
});
test('a "Stairs" line is only the stairs, not the paths after them (Parc → 419 Saint-Roch)', async () => {
  const steps = [{ ...st('DEPART', 'Rue Durocher', 47, [at2(0, 0), at2(47, 0)]), osmWay: 1328226852 },
    { ...st('STAIRS', '', 8, [at2(47, 0), at2(55, 0)]), osmWay: 1327932158 },
    { ...st('CONTINUE', '', 37, [at2(55, 0), at2(92, 0)]), osmWay: 708113207 },
    { ...st('CONTINUE', '', 47, [at2(92, 0), at2(139, 0)]), osmWay: 0 }];
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...at2(139, 0), '419 Rue Saint-Roch']) });
  const text = (await dirItems(page)).join(' | ');
  assert.doesNotMatch(text, /Stairs[^|]*\d{2} m/, text);
  assert.match(text, /Stairs/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the last walking line has no ", continue to <place>" (Valéria, batch 7)', async () => {
  const { page, ctx } = await openTrip();
  const t = await stepsText(page);
  assert.doesNotMatch(t, /continue to/i, t);
  await ctx.close();
});

/* stress test batch 8 */
test('a server that fails is skipped for a while; the one that answered is asked first; ?debug=1 shows the attempts', async () => {
  const main = [], back = [];
  const nodes = [{ lat: 45.5560, lon: -73.5630, tags: { entrance: 'main' } }];
  const { page, ctx, planUrls } = await openTrip({ toPlace: garden, query: 'debug=1',
    overpass: r => { main.push(1); return r.fulfill({ status: 503, body: 'upstream connect error' }); },
    mirror: r => { back.push(1); return doorsReply(nodes)(r); } });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.556,-73.563');
  await page.waitForTimeout(500);
  const before = main.length;
  await go(page); await page.waitForTimeout(800);
  assert.equal(main.length, before, 'the failing server is not asked again right away');
  const log = await page.locator('#opdebug').innerText();
  assert.match(log, /overpass-api\.de entrances \d+ ms HTTP 503/);
  assert.match(log, /overpass\.private\.coffee entrances \d+ ms ok/);
  await ctx.close();
});
test('entrances: no area lookup; a place mapped as one point gets the main entrance near it', async () => {
  const calls = [];
  const mall = { lat: 45.4475, lon: -73.6030, name: 'Carrefour Angrignon', osm: 'N777' };
  const reply = route => { const q = new URLSearchParams(route.request().postData() || '').get('data') || ''; calls.push(q);
    return route.fulfill({ json: { elements: q.includes('node(id:777)') ? [{ type: 'node', id: 777, tags: { shop: 'mall' } }, { type: 'node', id: 12479316470, lat: 45.4469, lon: -73.6041, tags: { entrance: 'main', 'addr:housenumber': '7077', 'addr:street': 'Boulevard Newman' } }] : [] } }); };
  const { page, ctx, planUrls } = await openTrip({ toPlace: mall, overpass: reply });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.4469,-73.6041');
  assert.match(await page.locator('.trip').first().locator('li.k-arr').innerText(), /main entrance, 7077 Boulevard Newman/);
  assert.ok(!calls.some(q => q.includes('map_to_area')));
  await ctx.close();
  const c2 = [];
  const r2 = await openTrip({ toPlace: garden, overpass: doorsReply([]), overpassCalls: c2 });
  assert.ok(c2.some(q => { const d = new URLSearchParams(q).get('data') || ''; return d.includes('relation(id:5555)') && d.includes('around.w:15') && !d.includes('map_to_area'); }));
  await r2.ctx.close();
});
test('a short named crossing does not name the long sidewalk after it (Laurier → Casgrain)', async () => {
  const steps = [{ ...st('DEPART', 'Avenue Laurier Est', 12, [at2(0, 0), at2(12, 0)]), osmWay: 970044158 },
    { ...st('CONTINUE', '', 170, [at2(12, 0), at2(182, 0)]), osmWay: 970044155 },
    { ...st('LEFT', 'Avenue Maguire', 180, [at2(182, 0), at2(182, -180)]), osmWay: 1 }];
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = await dirItems(page);
  assert.doesNotMatch(items[0], /Laurier/, items.join(' | '));
  assert.match(items[0], /180 m/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // and once the path tags are known, a crosswalk keeps no name at all
  const o = { elements: [wayEl(970044158, { highway: 'footway', footway: 'crossing' }, [at2(0, 0), at2(12, 0)]), wayEl(970044155, { highway: 'footway', footway: 'sidewalk' }, [at2(12, 0), at2(182, 0)])] };
  const steps2 = [{ ...st('DEPART', 'Avenue Laurier Est', 30, [at2(0, 0), at2(30, 0)]), osmWay: 970044158 }, ...steps.slice(1)];
  const r = await openTrip({ plan: walkPlan(steps2), overpass: o });
  await r.page.waitForTimeout(800);
  assert.doesNotMatch((await dirItems(r.page)).join(' | '), /Laurier/);
  await r.ctx.close();
});
test('nothing is folded into a "Stairs" line (8 m of steps, then 3 m and 34 m of path)', async () => {
  const steps = [st('DEPART', 'Rue Durocher', 47, [at2(0, 0), at2(47, 0)]), st('STAIRS', '', 8, [at2(47, 0), at2(55, 0)]),
    st('CONTINUE', '', 3, [at2(55, 0), at2(58, 0)]), st('CONTINUE', '', 34, [at2(58, 0), at2(92, 0)])];
  const { page, ctx } = await openTrip({ plan: walkPlan(steps) });
  const items = await dirItems(page), stairs = items.find(t => /Stairs/.test(t));
  assert.doesNotMatch(stairs, /\d+ m/, items.join(' | '));
  await ctx.close();
});

/* Valéria: "Yes, add the switch" (step-free) */
const sfOn = () => localStorage.setItem('set', JSON.stringify({ walk: 'normal', bus: 2, rail: 5, sf: true }));
test('Step-free: off by default; on, the trip planner is asked for step-free walking, and it is remembered', async () => {
  const { page, ctx, planUrls } = await openTrip();
  assert.equal(new URL(planUrls[0]).searchParams.get('pedestrianProfile'), null);
  const b = await reveal(page, '#stepFree');
  assert.equal(await b.getAttribute('aria-pressed'), 'false');
  await b.click();
  await page.waitForTimeout(600);
  assert.equal(await b.getAttribute('aria-pressed'), 'true');
  assert.equal(new URL(planUrls[planUrls.length - 1]).searchParams.get('pedestrianProfile'), 'WHEELCHAIR', 'the trip is asked again, step-free');
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('set'))).sf, true);
  assert.match(await page.locator('body').textContent(), /that you want step-free walking/, 'the privacy section says so');
  await ctx.close();
});
test('Step-free: each walk says what is not step-free (stairs without a handrail, rough sidewalk)', async () => {
  const steps = [{ ...st('DEPART', 'Avenue Ogilvy', 300, [at2(0, 0), at2(300, 0)]), osmWay: 1325474068 },
    { ...st('STAIRS', '', 8, [at2(300, 0), at2(308, 0)]), osmWay: 1327932158 },
    { ...st('CONTINUE', 'Rue Durocher', 47, [at2(308, 0), at2(355, 0)]), osmWay: 1328226852 }];
  const overpass = { elements: [wayEl(1325474068, { highway: 'footway', footway: 'sidewalk', wheelchair: 'bad', 'surface:condition': 'bad' }, [at2(0, 0), at2(300, 0)]),
    wayEl(1327932158, { highway: 'steps', handrail: 'no', wheelchair: 'no' }, [at2(300, 0), at2(308, 0)]),
    wayEl(1328226852, { highway: 'residential' }, [at2(308, 0), at2(355, 0)])] };
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps), overpass, init: sfOn });
  await page.locator('.trip').first().locator('.steps:has-text("Not step-free")').waitFor({ state: 'attached' });
  const text = (await dirItems(page)).join(' | ');
  assert.match(text, /Not step-free: stairs with no handrail, about 300 m of rough or uneven sidewalk\./, text);
  assert.deepEqual(errors, []);
  await ctx.close();
  const r = await openTrip({ plan: walkPlan(steps), overpass });
  await r.page.waitForTimeout(800);
  assert.doesNotMatch((await dirItems(r.page)).join(' | '), /step-free/i, 'no warnings when Step-free is off');
  await r.ctx.close();
});
test('Step-free: if the trip planner refuses step-free walking, the trip is still found', async () => {
  const { page, ctx, errors, planUrls } = await openTrip({ init: sfOn, refuseProfile: true });
  assert.ok(planUrls.some(u => u.includes('pedestrianProfile')) && planUrls.some(u => !u.includes('pedestrianProfile')));
  assert.ok(await page.locator('.trip').count() > 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* batch 8 recheck: entrances and names stayed wrong on 0.60 because older answers were still saved on the phone */
test('answers saved by 0.58–0.60 are dropped once; ?debug=1 shows saved answers and each walk\'s steps', async () => {
  const nodes = [{ lat: 45.5560, lon: -73.5630, tags: { entrance: 'main' } }];
  const init = () => { if (localStorage.getItem('opv') !== '3') { localStorage.setItem('opv', '2'); localStorage.setItem('doors', JSON.stringify({ R5555: { e: [], fee: false, t: Date.now() } })); } };
  const { page, ctx, planUrls } = await openTrip({ toPlace: garden, overpass: doorsReply(nodes), init, query: 'debug=1' });
  assert.equal(new URL(planUrls[0]).searchParams.get('toPlace'), '45.556,-73.563', 'looked up again, not the saved "no entrance"');
  await go(page); await page.locator('.trip').first().waitFor(); await page.waitForTimeout(500);
  const log = await page.locator('#opdebug').innerText();
  assert.match(log, /alpha 0\.\d+ · debug/);
  assert.match(log, /saved on phone entrances 0 ms 1 entrance\(s\)/, log);
  assert.match(log, /Walks on screen[\s\S]*Walk to [\s\S]*⇒ /, log);
  await ctx.close();
});

/* step-free live test: the planner took the profile but Trajet's trips didn't change, without a word */
test('Step-free: asks with routed transfers first; if refused, the status line says the usual routes are shown', async () => {
  const ok = await openTrip({ init: sfOn });
  const u = new URL(ok.planUrls[0]).searchParams;
  assert.equal(u.get('pedestrianProfile'), 'WHEELCHAIR');
  assert.equal(u.get('useRoutedTransfers'), 'true');
  assert.match(await ok.page.locator('#msg').innerText(), /♿ step-free/);
  assert.doesNotMatch(await ok.page.locator('#msg').innerText(), /unavailable/);
  await ok.ctx.close();
  const no = await openTrip({ init: sfOn, refuseProfile: true });
  assert.match(await no.page.locator('#msg').innerText(), /step-free routes unavailable right now, usual routes shown/);
  await no.ctx.close();
});
test('after a failed map lookup, refreshing the list does not ask the servers again for a minute', async () => {
  const calls = [];
  const steps = [st('DEPART', 'Rue Rivard', 100, [at2(0, 0), at2(100, 0)]), st('LEFT', '', 220, [at2(100, 0), at2(100, -220)])];
  const { page, ctx } = await openTrip({ plan: walkPlan(steps), overpass: r => { calls.push(1); return r.fulfill({ status: 500, body: '' }); } });
  await page.waitForTimeout(1500);
  const n = calls.length;
  assert.ok(n > 0);
  await page.evaluate(() => reRender()); await page.evaluate(() => reRender()); await page.waitForTimeout(800);
  assert.equal(calls.length, n, 'no new lookups while the servers are failing');
  await ctx.close();
});

/* batch 9, metro exit survey from Henri-Bourassa */
const shiftIt = (it, min, patch = {}) => { const mv = t => new Date(Date.parse(t) + min * 60000).toISOString();
  return { ...it, startTime: mv(it.startTime), endTime: mv(it.endTime), legs: it.legs.map((l, i) => ({ ...l, startTime: mv(l.startTime), endTime: mv(l.endTime), ...(patch[i] || {}) })) }; };
test('a connection with 0 min to spare is not suggested first (Laurier → Montréal-Nord, bus 48)', async () => {
  const it = PLAN.itineraries[0];
  const risky = { ...it, legs: it.legs.map((l, i) => i === 3 ? { ...l, startTime: '2026-12-15T13:20:00.000Z' } : l) };
  const keep = i => ({ startTime: it.legs[i].startTime, endTime: it.legs[i].endTime });
  const safe = shiftIt(it, 5, { 0: keep(0), 1: keep(1), 2: keep(2), 3: { routeShortName: '5' } }); // 6 min to change
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [risky, safe], direct: [] }, now: BEFORE });
  const first = await page.locator('.trip').first().innerText();
  assert.match(first, /arrive 08:45 AM/, 'the safe option, 5 min later, comes first: ' + first);
  assert.match(await page.locator('.trip').nth(1).innerText(), /arrive 08:40 AM/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('next to a 6 min walk, rides that arrive later and "too late" options are dropped (HB → D\'Auteuil); kept with Step-free', async () => {
  const { page, ctx } = await openTrip({ plan: { ...PLAN, direct: [walkLeg(6 * 60)] }, now: BEFORE });
  assert.equal(await page.locator('.trip').count(), 1);
  assert.match(await page.locator('.trip').first().innerText(), /Walk the whole way/);
  await ctx.close();
  const late = await openTrip({ plan: { ...PLAN, direct: [walkLeg(6 * 60)] }, now: new Date(Date.parse(NOW) + 20 * 60000) });
  assert.doesNotMatch(await late.page.locator('#out').innerText(), /Too late/i);
  await late.ctx.close();
  const sf = await openTrip({ plan: { ...PLAN, direct: [walkLeg(6 * 60)] }, now: BEFORE, init: sfOn });
  assert.equal(await sf.page.locator('.trip').count(), 2, 'with Step-free on, the ride stays');
  await sf.ctx.close();
});
test('going to the station itself: no short walk "to Station Lionel-Groulx" after getting off', async () => {
  const it = PLAN.itineraries[0], legs = it.legs.slice();
  legs[4] = { ...legs[4], distance: 15, duration: 20, to: { ...legs[4].to, name: 'Station Lionel-Groulx' }, steps: [st('DEPART', '', 15, [at2(0, 0), at2(15, 0)])] };
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [{ ...it, legs }], direct: [] }, now: BEFORE, toPlace: { lat: 45.4829, lon: -73.5795, name: 'Station Lionel-Groulx' } });
  const t = await stepsText(page);
  assert.doesNotMatch(t, /Walk \d+ min[^\n]*to\s+Station Lionel-Groulx/, t);
  assert.match(t, /Arrive/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('wording: "Off the train", "Go straight onto" a new street, one line for an unnamed start then the same street', async () => {
  const steps = [st('DEPART', '', 110, [at2(0, 0), at2(0, 110)]),                       // unnamed, east
    st('CONTINUE', 'Rue Lajeunesse', 360, [at2(0, 110), at2(0, 470)]),                  // same way, named
    st('CONTINUE', 'Boulevard Saint-Michel', 200, [at2(0, 470), at2(0, 670)])];          // straight on, new street
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = await dirItems(page), text = items.join(' | ');
  assert.match(items[0], /^Head along Rue Lajeunesse toward Boulevard Saint-Michel\s+470 m/, text);
  assert.match(text, /From Rue Lajeunesse, go straight onto Boulevard Saint-Michel/);
  assert.doesNotMatch(text, /Continue onto/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* batch 10 (alpha 0.65) */
test('a short crosswalk at a corner starts the next stretch, so the turn is kept (Honoré-Beaugrand → Saint-Émile)', async () => {
  // 30 m north, a 14 m crosswalk east, then 200 m north-east: glued to the first piece, the crosswalk bent it to ~25°
  // and the north-east stretch (60°) looked like "the same way", so the whole walk became one line
  const d = 60 * Math.PI / 180, E = [30 + 200 * Math.cos(d), 14 + 200 * Math.sin(d)];
  const steps = [st('DEPART', '', 30, [at2(0, 0), at2(30, 0)]), st('CONTINUE', '', 14, [at2(30, 0), at2(30, 14)]), st('CONTINUE', '', 200, [at2(30, 14), at2(...E)])];
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = (await dirItems(page)).filter(t => /m$/.test(t.trim())), text = items.join(' | ');
  assert.ok(items.length >= 2, 'the walk is not one line: ' + (await dirItems(page)).join(' | '));
  assert.match(items[0], /\b30 m/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('the last stretch is kept when nothing private or paid is on the way (step totals match the walk)', async () => {
  const steps = [{ ...st('DEPART', 'Rue A', 150, [at2(0, 0), at2(150, 0)]), osmWay: 701 }, { ...st('RIGHT', '', 60, [at2(150, 0), at2(150, 60)]), osmWay: 0 }];
  const overpass = { elements: [wayEl(701, { highway: 'residential', name: 'Rue A' }, [at2(0, 0), at2(150, 0)])] };
  const { page, ctx, errors } = await openTrip({ plan: lastWalk(steps, [...at2(150, 62), '3255 Rue Saint-Émile']), overpass });
  await page.waitForTimeout(800);
  const text = (await dirItems(page)).join(' | ');
  const sum = [...text.matchAll(/(\d+) m\b/g)].reduce((t, m) => t + +m[1], 0);
  assert.ok(sum >= 200, `steps add up to the 210 m walk (${sum} m): ${text}`);
  assert.doesNotMatch(text, /set back from the street/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('a transfer inside one station says "Follow the signs to" the next line, no street (Berri-UQAM 1 → 2)', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const t = await stepsText(page);
  assert.match(t, /Follow the signs to 2 toward Côte-Vertu/, t);
  assert.doesNotMatch(t, /Off the train, head/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('a transfer with under half the time you want (1 min, want 5) is not suggested first, unless it saves over 10 min', async () => {
  const it = PLAN.itineraries[0];
  const keep = i => ({ startTime: it.legs[i].startTime, endTime: it.legs[i].endTime });
  const safe = m => shiftIt(it, m, { 0: keep(0), 1: keep(1), 2: keep(2), 3: { routeShortName: '5' } });
  const a = await openTrip({ plan: { ...PLAN, itineraries: [it, safe(5)], direct: [] }, now: BEFORE });
  assert.match(await a.page.locator('.trip').first().innerText(), /arrive 08:45 AM/, 'safe, 5 min later, first');
  await a.ctx.close();
  const b = await openTrip({ plan: { ...PLAN, itineraries: [it, safe(15)], direct: [] }, now: BEFORE });
  assert.match(await b.page.locator('.trip').first().innerText(), /arrive 08:40 AM/, '15 min earlier stays first');
  assert.deepEqual(b.errors, []);
  await b.ctx.close();
});
test('?debug=1 also lists street-name lookups (Nominatim)', async () => {
  const steps = [st('DEPART', '', 220, [at2(0, 0), at2(220, 0)])];
  const nominatim = () => ({ category: 'highway', type: 'residential', name: 'Rue Test', geojson: { type: 'LineString', coordinates: [at2(-50, 0), at2(300, 0)].map(([la, lo]) => [lo, la]) } });
  const { page, ctx } = await openTrip({ plan: walkPlan(steps), overpass: r => r.fulfill({ status: 500, body: '' }), nominatim, query: 'debug=1' });
  await page.locator('#opdebug:has-text("nominatim")').waitFor({ state: 'attached', timeout: 15000 });
  assert.match(await page.locator('#opdebug').textContent(), /nominatim street name \d+ ms ok \(Rue Test\)/);
  await ctx.close();
});

/* batch 11 (alpha 0.66) */
const hbPlan = () => {
  const d = a => a * Math.PI / 180, go = (p, deg, m) => [p[0] + m * Math.cos(d(deg)), p[1] + m * Math.sin(d(deg))];
  const A = [0, 0], B = go(A, 113, 12), C = go(B, 23, 390), D = go(C, 113, 45);
  const p = walkPlan([{ ...st('CONTINUE', '', 21, [at2(...A), at2(...A)]) }, { ...st('RIGHT', '', 42, []), polyline: '' },
    { ...st('CONTINUE', '', 348, []), polyline: '' }, { ...st('RIGHT', 'Rue Saint-Émile', 45, []), polyline: '' }]);
  p.itineraries[0].legs[0].legGeometry = encodePl([at2(...A), at2(...B), at2(...C), at2(...D)]);
  return p;
};
test('a start that turns onto the sidewalk inside its first step says the turn the map shows (HB → Saint-Émile: left, not right)', async () => {
  const { page, ctx, errors } = await openTrip({ plan: hbPlan() });
  const items = await dirItems(page), text = items.join(' | ');
  assert.match(text, /turn left onto the next street\s+400 m/i, text);
  assert.doesNotMatch(text, /turn right onto the next street/i, text);
  assert.match(text, /turn right onto Rue Saint-Émile/i, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('while the map servers rest, unnamed stretches still get their name from Nominatim', async () => {
  const plan = walkPlan([{ ...st('DEPART', 'Rue A', 100, [at2(0, 0), at2(100, 0)]), osmWay: 901 }]), calls = [], ops = [];
  const nominatim = () => ({ category: 'highway', type: 'residential', name: 'Rue Sherbrooke Est', geojson: { type: 'LineString', coordinates: [at2(-50, 0), at2(300, 0)].map(([la, lo]) => [lo, la]) } });
  const { page, ctx, errors } = await openTrip({ plan, overpass: r => r.fulfill({ status: 500, body: '' }), nominatim, nominatimCalls: calls, overpassCalls: ops });
  await page.waitForTimeout(1500);
  assert.ok(ops.length > 0, 'the first trip asked the map servers, which failed: they rest for a minute');
  const n0 = calls.length;
  plan.itineraries[0].legs[0].steps = [st('DEPART', '', 220, [at2(0, 0), at2(220, 0)])];
  await go(page);
  await page.locator('.trip').first().waitFor(); await page.locator('.trip').first().click();
  await page.locator('.trip').first().locator('.steps:has-text("Sherbrooke")').waitFor({ state: 'attached', timeout: 15000 });
  assert.ok(calls.length > n0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('Lionel-Groulx, 2 toward Côte-Vertu → 1 toward Angrignon: cross the platform, no "Tight" warning', async () => {
  const it = structuredClone(PLAN.itineraries[0]), L = it.legs;
  L[1] = { ...L[1], routeShortName: '2', routeColor: 'f58025', headsign: 'Côte-Vertu', to: { name: 'Lionel-Groulx' } };
  L[2] = { ...L[2], from: { name: 'Lionel-Groulx' }, to: { name: 'Lionel-Groulx' } };
  L[3] = { ...L[3], routeShortName: '1', routeColor: '00a650', headsign: 'Angrignon', from: { name: 'Lionel-Groulx' }, to: { name: 'Angrignon' }, startTime: L[2].endTime };
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [it], direct: [] }, now: BEFORE });
  const t = await stepsText(page);
  assert.match(t, /Cross the platform to 1 toward Angrignon/, t);
  assert.doesNotMatch(await page.locator('.trip').first().innerText(), /Tight/);
  await ctx.close();
  // the other direction is a level change: still "Follow the signs", and a tight time still warns
  L[3] = { ...L[3], headsign: 'Honoré-Beaugrand' };
  const b = await openTrip({ plan: { ...PLAN, itineraries: [it], direct: [] }, now: BEFORE });
  assert.match(await stepsText(b.page), /Follow the signs to 1 toward Honoré-Beaugrand/);
  assert.match(await b.page.locator('.trip').first().innerText(), /Tight/);
  assert.deepEqual([...errors, ...b.errors], []);
  await b.ctx.close();
});

/* batch 12 (alpha 0.67) */
test('Nominatim names a long stretch even when it answers with a short piece of the street (Sherbrooke Est, 378 m)', async () => {
  const steps = [st('DEPART', '', 380, [at2(0, 0), at2(380, 0)])], calls = [];
  // each answer is the 80 m piece of the street around the point asked
  const nominatim = u => { const n = (+u.searchParams.get('lat') - O[0]) * mLat;
    return { category: 'highway', type: 'primary', name: 'Rue Sherbrooke Est', geojson: { type: 'LineString', coordinates: [at2(n - 40, 8), at2(n + 40, 8)].map(([la, lo]) => [lo, la]) } }; };
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps), overpass: r => r.fulfill({ status: 500, body: '' }), nominatim, nominatimCalls: calls });
  await page.locator('.trip').first().locator('.steps:has-text("Sherbrooke")').waitFor({ state: 'attached', timeout: 15000 });
  assert.equal(calls.length, 3, 'the middle, then a quarter and three quarters of the way');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('"no name" answers saved on the phone before 0.67 are dropped once; names are kept', async () => {
  const init = () => { if (!localStorage.getItem('wnv')) localStorage.setItem('opv', '3'), localStorage.setItem('wnames', JSON.stringify({ a: { n: '', by: 'nominatim', t: Date.now() }, b: { n: 'Rue A', by: 'overpass', t: Date.now() } })); };
  const { page, ctx } = await openTrip({ init });
  const c = await page.evaluate(() => JSON.parse(localStorage.getItem('wnames')));
  assert.ok(!('a' in c) && c.b?.n === 'Rue A', JSON.stringify(c));
  await ctx.close();
});
test('Lionel-Groulx with "Station …" names and headsigns is still cross-platform (Georges-Vanier → Angrignon)', async () => {
  const it = structuredClone(PLAN.itineraries[0]), L = it.legs;
  L[1] = { ...L[1], routeShortName: '2', headsign: 'STATION CÔTE-VERTU', to: { name: 'STATION LIONEL-GROULX' } };
  L[2] = { ...L[2], from: { name: 'STATION LIONEL-GROULX' }, to: { name: 'STATION LIONEL-GROULX' } };
  L[3] = { ...L[3], routeShortName: '1', headsign: 'Station Angrignon', from: { name: 'Station Lionel-Groulx' }, to: { name: 'Station Angrignon' }, startTime: L[2].endTime };
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [it], direct: [] }, now: BEFORE });
  assert.match(await stepsText(page), /Cross the platform to 1 toward Station Angrignon/);
  assert.doesNotMatch(await page.locator('.trip').first().innerText(), /Tight/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('a safer ride listed above one that arrives sooner is tagged "Safer transfer", not "Fastest"', async () => {
  const it = PLAN.itineraries[0];
  const keep = i => ({ startTime: it.legs[i].startTime, endTime: it.legs[i].endTime });
  const safe = shiftIt(it, 7, { 0: keep(0), 1: keep(1), 2: keep(2), 3: { routeShortName: '5' } });
  const { page, ctx } = await openTrip({ plan: { ...PLAN, itineraries: [it, safe], direct: [] }, now: BEFORE });
  const first = await page.locator('.trip').first().innerText();
  assert.match(first, /Safer transfer/i); assert.doesNotMatch(first, /Fastest/i);
  await ctx.close();
  const b = await openTrip({ now: BEFORE });
  assert.match(await b.page.locator('.trip').first().innerText(), /Fastest/i, 'the earliest arrival is still "Fastest"');
  await b.ctx.close();
});
test('stop names in capitals read "Station Berri-UQAM", "Station McGill"', async () => {
  const it = structuredClone(PLAN.itineraries[0]);
  it.legs[1].to = { name: 'STATION BERRI-UQAM' }; it.legs[3].to = { name: 'STATION MCGILL' };
  const { page, ctx } = await openTrip({ plan: { ...PLAN, itineraries: [it], direct: [] }, now: BEFORE });
  const t = await page.locator('.trip').first().innerText();
  assert.match(t, /Station Berri-UQAM/); assert.match(t, /Station McGill/);
  await ctx.close();
});

/* batch 13 (alpha 0.68) */
const ANGR = 'wkfyaZdktzzj@fe@v}@??fu@rwA??rv@xyA??`IhP??pWph@??jg@vcA??fv@`yA??zY`h@??tt@jzA??~qCeFhVg@??j_@lA??C~V??Trm@??bK}IbN{G|KuBtPn@dQlCfNdEpEtAnYpK`S|KzNfI~VhS??fSrN??ff@tY|\\jVfc@t]tf@lc@??`m@~r@xh@bq@va@rt@??lT|a@xUzh@tLz[fVlr@pC|I??`HrTdOzk@??tLnn@rArH??|Gz_@pDxXvDjYlHvt@??rSwA|XkCbMeDnLwAzLn@hGnB??vVh^xk@feAlsA|dCtu@j_Brl@h{Ah`@npA??tYzmAzz@`gEdSdhA';
const angrPlan = () => {
  const W = [[10, 0], [33, 1001792048], [33, 297305513], [22, 1410017645], [30, 546131884], [6, 1001773227], [3, 1001773221], [6, 1001773214], [35, 1001773220],
    [4, 1008187551], [31, 1008187551], [29, 1008187551], [26, 1008187551], [9, 1008187551], [8, 1008187551], [18, 1008187551], [17, 1076815092], [81, 1076815086], [47, 0]];
  const base = PLAN.itineraries[0].legs[0].steps[0];
  const steps = W.map(([m, w], i) => ({ ...base, relativeDirection: i ? 'CONTINUE' : 'DEPART', streetName: '', distance: m, polyline: '', osmWay: w }));
  const p = structuredClone(PLAN), it = p.itineraries[0];
  it.legs = [{ ...it.legs[0], distance: 447, duration: 380, steps, legGeometry: { points: ANGR, precision: 7 }, from: { name: 'Angrignon', lat: 45.446465, lon: -73.60312 }, to: { name: 'END', lat: 45.4435, lon: -73.6065 } }];
  return p;
};
test('Angrignon: a fork where the route leaves the straight path is a turn, even when the router says CONTINUE', async () => {
  const { page, ctx, errors } = await openTrip({ plan: angrPlan(), toPlace: { lat: 45.4435, lon: -73.6065, name: 'Parc Angrignon' } });
  const items = await dirItems(page), text = items.join(' | ');
  assert.match(items[0], /^Start walking\s+100 m/, text);
  assert.match(items[1], /^Keep left\s+350 m/, text);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('two rides arriving at the same time: the shorter trip (leave later) comes first and is "Fastest"', async () => {
  const it = PLAN.itineraries[0], mv = (t, m) => new Date(Date.parse(t) + m * 60000).toISOString();
  const short = { ...it, startTime: mv(it.startTime, 4), legs: it.legs.map((l, i) => i === 0 ? { ...l, startTime: mv(l.startTime, 4), duration: l.duration - 240 } : i === 1 ? { ...l, headsign: 'Honoré-Beaugrand' } : l) };
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [it, short], direct: [] }, now: BEFORE });
  const first = await page.locator('.trip').first().innerText();
  assert.match(first, /Fastest/i); assert.match(first, /Honoré-Beaugrand/, first);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('a park name from Nominatim is never used as a street ("onto Parc du Premier-Chemin-de-Fer")', async () => {
  const nominatim = () => ({ category: 'leisure', type: 'park', name: 'Parc du Premier-Chemin-de-Fer', geojson: { type: 'LineString', coordinates: [at2(-50, 0), at2(300, 0)].map(([la, lo]) => [lo, la]) } });
  const calls = [];
  const { page, ctx } = await openTrip({ plan: walkPlan([st('DEPART', '', 220, [at2(0, 0), at2(220, 0)])]), overpass: r => r.fulfill({ status: 500, body: '' }), nominatim, nominatimCalls: calls });
  await page.waitForTimeout(2500);
  assert.ok(calls.length >= 1);
  assert.doesNotMatch(await stepsText(page), /Parc du Premier/);
  await ctx.close();
});

/* Valéria (13 Dec 2026): no compass word on the first step of a walk */
test('first step: "Head along Rue Jean-Talon Est toward Avenue Henri-Julien", no compass word', async () => {
  const d = 212 * Math.PI / 180, A = [0, 0], B = [270 * Math.cos(d), 270 * Math.sin(d)], C = [B[0] + 85 * Math.cos(d + Math.PI / 2 * -1), B[1] + 85 * Math.sin(d - Math.PI / 2)];
  const steps = [st('DEPART', 'Rue Jean-Talon Est', 270, [at2(...A), at2(...B)]), st('LEFT', 'Avenue Henri-Julien', 85, [at2(...B), at2(...C)])];
  const { page, ctx, errors } = await openTrip({ plan: walkPlan(steps) });
  const items = await dirItems(page);
  assert.match(items[0], /^Head along Rue Jean-Talon Est toward Avenue Henri-Julien\s+270 m/, items.join(' | '));
  assert.doesNotMatch(items[0], /north|south|east|west/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Valéria (13 Dec, live test): "picking one takes it away". Following a trip keeps the whole route readable. */
test('following a trip: all its steps stay open in "On your way", and the trip is marked in the list', async () => {
  const it = PLAN.itineraries[0], later = shiftIt(it, 10, { 3: { routeShortName: '5' } });
  const { page, ctx, errors } = await openTrip({ plan: { ...PLAN, itineraries: [it, later], direct: [] }, now: BEFORE });
  const card = page.locator('.trip').nth(1);
  await card.click(); await card.locator('[data-start]').click();
  const box = page.locator('#ride');
  await box.locator('details.rsteps[open]').waitFor();
  const t = await box.locator('.rsteps').innerText();
  assert.match(t, /Head along Rue Ontario Est/); assert.match(t, /Arrive/);
  assert.equal(await box.locator('.rsteps select, .rsteps [data-start], .rsteps .xask').count(), 0, 'no forms or buttons in the copy');
  assert.equal(await page.locator('.trip.chosen').count(), 1);
  assert.match(await page.locator('.trip.chosen').innerText(), /✓ Following this trip/);
  assert.match(await page.locator('.trip.chosen').innerText(), /arrive 08:50 AM/, 'the trip that was picked, not the other one');
  assert.equal(await page.locator('.trip.chosen [data-start]').count(), 0);
  // closed with one tap, open again with one tap
  await box.locator('.rsteps summary').click(); assert.equal(await box.locator('details.rsteps[open]').count(), 0);
  await box.locator('.rsteps summary').click(); assert.equal(await box.locator('details.rsteps[open]').count(), 1);
  // still there after the app is reopened
  await page.reload(); await page.locator('#ride details.rsteps[open]').waitFor();
  assert.match(await page.locator('#ride .rsteps').innerText(), /Head along Rue Ontario Est/);
  // stop following: the mark goes away
  await go(page); await page.locator('.trip').first().waitFor();
  assert.equal(await page.locator('.trip.chosen').count(), 1);
  await page.locator('#ride [data-ride="close"]').first().click();
  assert.equal(await page.locator('.trip.chosen').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('following a trip: the step you are on is highlighted', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  await page.locator('.trip').first().locator('[data-start]').click();
  await page.clock.setFixedTime(new Date(Date.parse(PLAN.itineraries[0].legs[1].startTime) + 60000));   // on the metro
  await page.locator('#ride .rsteps li.now').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('#ride .rsteps li.now').getAttribute('data-leg'), '1');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Valéria (13 Dec, live test): "a trip is quicker than expected: this part is done, recalculate" */
const twoTrips = () => { const it = structuredClone(PLAN.itineraries[0]);
  it.legs[1].from = { name: 'Papineau', lat: 45.5235, lon: -73.552 };
  return { ...PLAN, itineraries: [it, shiftIt(it, 10, { 3: { routeShortName: '5' } })], direct: [] }; };
const at = min => new Date(Date.parse(PLAN.itineraries[0].legs[0].startTime) + min * 60000);   // minutes after the first walk starts
test('TRAJ-43/53: "✓ Done · next step" skips ahead in the same route; at most one search per step, for an earlier departure', async () => {
  const { page, ctx, errors, planUrls } = await openTrip({ plan: twoTrips(), now: BEFORE });
  await page.locator('.trip').first().locator('[data-start]').click();
  assert.equal(await page.locator('#ride .rdone').count(), 0, 'not before you leave');
  await page.clock.setFixedTime(at(2));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const n = planUrls.length;
  assert.match(await page.locator('#ride .rnow').innerText(), /Now: Walk to Papineau/);
  await page.locator('#ride .rdone').click();
  assert.match(await page.locator('#ride .rnow').innerText(), /Now: wait for\s*1\s*at Papineau\s*· departs/, 'the next step of the same route');
  assert.equal(await page.locator('#ride .rsteps li.now').getAttribute('data-leg'), '1');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#ride .rstrip b.done').length), 1, 'the first part shows as done');
  await page.locator('#ride .rdone').click();
  assert.match(await page.locator('#ride .rnow').innerText(), /Transfer to/, 'and the next');
  await page.waitForTimeout(500);
  assert.ok(planUrls.length <= n + 2, 'at most one search per step (TRAJ-53), none of them a new route');
  assert.equal(await page.locator('.trip.chosen').count(), 1, 'same trip, still followed');
  await page.reload();
  assert.match(await page.locator('#ride .rnow').innerText(), /Transfer to/, 'kept after reopening');
  assert.equal(await page.locator('#ride details.rsteps').count(), 1, 'still following');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('TRAJ-43/53: at the next stop 3+ min early (location already allowed), Trajet skips to that step of the same route, then looks once for an earlier departure', async () => {
  const { page, ctx, errors, planUrls } = await openTrip({ plan: twoTrips(), now: BEFORE });
  await page.locator('.trip').first().locator('[data-start]').click();
  // only a minute early: nothing happens
  await page.clock.setFixedTime(at(7)); const n = planUrls.length;
  // no GPS left running (battery): the reading is taken when you look at Trajet again
  const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await ctx.setGeolocation({ latitude: 45.5235, longitude: -73.552 }); await look(); await page.waitForTimeout(1500);
  assert.equal(planUrls.length, n, 'one minute early is not worth a new route');
  // 5 minutes early
  await page.clock.setFixedTime(at(3));
  await ctx.setGeolocation({ latitude: 45.52351, longitude: -73.55201 }); await look();
  await page.locator('#msg:has-text("ahead of schedule")').waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  assert.equal(planUrls.length, n + 1, 'TRAJ-53: one search from that stop, for an earlier departure (none here: nothing changes)');
  assert.match(await page.locator('#ride .rnote').innerText(), /You’re ahead of schedule: skipped to “Ride 1/);
  assert.match(await page.locator('#ride .rnow').innerText(), /Now: wait for\s*1\s*at Papineau/);
  assert.equal(await page.locator('.trip.chosen').count(), 1, 'same trip, still followed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

/* Valéria (13 Dec): anonymous 👍 👎 and use counts, privacy kept */
const catchCounts = async page => { const sent = [];
  await page.route('**/rest/v1/feedback_events', r => { sent.push({ body: JSON.parse(r.request().postData()), h: r.request().headers() }); return r.fulfill({ status: 201, body: '' }); });
  return sent; };
test('starting a trip sends one anonymous use line: app, version, screen, kind; nothing about you or the route', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const sent = await catchCounts(page);
  await page.waitForTimeout(300); assert.equal(sent.length, 0, 'nothing sent just for opening the app or planning');
  await page.locator('.trip').first().locator('[data-start]').click();
  await page.waitForTimeout(300);
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0].body).sort(), ['app', 'kind', 'screen', 'version', 'vote']);
  assert.equal(sent[0].body.app, 'trajet'); assert.equal(sent[0].body.kind, 'use'); assert.equal(sent[0].body.screen, 'trip/start'); assert.equal(sent[0].body.vote, null);
  assert.match(sent[0].body.version, /^0\.\d+$/);
  assert.ok(!sent[0].h.referer, 'no Referer');
  assert.match(await page.locator('#privCount').textContent(), /only add lines, never read them/);
  assert.doesNotMatch(await page.locator('.pnote').textContent(), /nothing sent/, 'the short privacy line stays true');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('at the end of a trip, one quiet 👍 👎; one vote only; 👎 offers the report form', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const sent = await catchCounts(page);
  await page.locator('.trip').first().locator('[data-start]').click();
  assert.equal(await page.locator('#ride .rvote').count(), 0, 'not during the trip');
  await page.clock.setFixedTime(new Date(Date.parse(PLAN.itineraries[0].endTime) + 60000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#ride .rvote button[data-ride="down"]').click();
  await page.waitForTimeout(300);
  const votes = sent.filter(x => x.body.kind === 'vote');
  assert.equal(votes.length, 1); assert.equal(votes[0].body.vote, -1); assert.equal(votes[0].body.screen, 'trip/end');
  assert.equal(await page.locator('#ride .rvote button').count(), 0, 'one vote per trip');
  await page.locator('#ride [data-ride="tell"]').click();
  assert.equal(await page.locator('#feedback').getAttribute('open'), '');
  assert.deepEqual(errors, []);
  await ctx.close();
});
const toEnd = async page => {
  await page.clock.setFixedTime(new Date(Date.parse(PLAN.itineraries[0].endTime) + 60000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); };
test('"Do Not Track" / Global Privacy Control: nothing sent, and the 👍 👎 question is not asked', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE, init: () => Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true }) });
  const sent = await catchCounts(page);
  await page.locator('.trip').first().locator('[data-start]').click();
  await toEnd(page);
  await page.locator('#ride .rask').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#ride .rvote').count(), 0, 'no question');
  assert.equal(sent.length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('use is ticked once a day per phone, not once per trip', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const sent = await catchCounts(page);
  await page.locator('.trip').first().locator('[data-start]').click();
  await page.locator('#ride [data-ride="close"]').first().click();
  await page.locator('.trip').first().locator('[data-start]').click();
  await page.waitForTimeout(300);
  assert.equal(sent.filter(x => x.body.kind === 'use').length, 1, 'second trip the same day: no new line');
  await page.evaluate(() => localStorage.setItem('useDay', JSON.stringify('2000-1-1')));
  await page.locator('#ride [data-ride="close"]').first().click();
  await page.locator('.trip').first().locator('[data-start]').click();
  await page.waitForTimeout(300);
  assert.equal(sent.filter(x => x.body.kind === 'use').length, 2, 'a new day: one more line');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('the 👍 👎 question is asked once per version', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const v = (await import('node:fs')).readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/APP_VERSION='([^']+)'/)[1];
  await page.evaluate(v => localStorage.setItem('voteAsked', JSON.stringify(v)), v);
  await page.locator('.trip').first().locator('[data-start]').click();
  await toEnd(page);
  await page.locator('#ride .rask').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#ride .rvote').count(), 0, 'already asked in this version');
  await page.evaluate(() => localStorage.setItem('voteAsked', JSON.stringify('alpha 0.1')));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#ride .rvote button[data-ride="up"]').waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('the 👍 👎 question goes away after about 12 s', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  const sent = await catchCounts(page);
  await page.locator('.trip').first().locator('[data-start]').click();
  await toEnd(page);
  await page.locator('#ride .rvote button[data-ride="up"]').waitFor();
  await page.clock.setFixedTime(new Date(Date.parse(PLAN.itineraries[0].endTime) + 60000 + 13000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#ride .rvote').count(), 0, 'gone after ~12 s');
  assert.equal(sent.filter(x => x.body.kind === 'vote').length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
/* TRAJ-24 (Valéria: "Make trajet a french option"): follows the phone's language; FR/EN switch, remembered */
const EN_WORDS = /\b(Head|Turn|Walk|Leave|Arrive|Get off|transfers?|stops|Follow the signs|toward|Exit to)\b/;
test('a French phone gets Trajet in Quebec French: the page, the trip and the walking directions', async () => {
  const { page, ctx, errors } = await openTrip({ locale: 'fr-CA', now: BEFORE });
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.deepEqual(await page.evaluate(() => window.__trajetI18nMiss), [], 'every French text found its place');
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Trouver le trajet le plus rapide');
  assert.equal(await page.locator('#langBtn').innerText(), 'EN');
  assert.match(await page.locator('#msg').innerText(), /option possible · marche normale/);
  const card = await page.locator('.trip').first().innerText();
  assert.match(card, /Pars à 7 h 59 · dans 9 min/);
  assert.match(card, /Le plus rapide/);
  const t = await stepsText(page);
  assert.match(t, /Prends Rue Ontario Est vers Avenue Papineau/);
  assert.match(t, /Depuis Rue Ontario Est, tourne à gauche sur Avenue Papineau/);
  assert.match(t, /Descends l’escalier/);
  assert.match(t, /Suis les panneaux vers 2 direction Côte-Vertu/, 'STM’s own words: "direction"');
  assert.match(t, /Sors à la rue, sur Rue Atwater/);
  assert.match(t, /Depuis Rue Atwater, tourne à gauche sur Rue Notre-Dame Ouest/);
  assert.match(t, /Descends à Berri-UQAM/);
  assert.match(t, /8 h 12/, 'Quebec time format');
  assert.doesNotMatch(t, EN_WORDS);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('the FR/EN switch: one tap, everything switches at once (results too), and it is remembered', async () => {
  const { page, ctx, errors } = await openTrip({ now: BEFORE });
  assert.equal(await page.locator('#langBtn').innerText(), 'FR');
  assert.match(await stepsText(page), /Head along Rue Ontario Est/);
  await (await reveal(page, '#langBtn')).click();
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Trouver le trajet le plus rapide');
  assert.match(await stepsText(page), /Prends Rue Ontario Est vers Avenue Papineau/, 'the trip on screen is redrawn in French');
  assert.match(await page.locator('#privCount').textContent(), /jamais les lire/);
  await page.reload(); await go(page); await page.locator('.trip').first().waitFor();
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Trouver le trajet le plus rapide', 'remembered on this phone');
  await (await reveal(page, '#langBtn')).click();
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Find quickest route');
  assert.match(await page.locator('#privCount').textContent(), /only add lines, never read them/, 'the English comes back as it was');
  assert.match(await stepsText(page), /Head along Rue Ontario Est/);
  assert.equal(await page.locator('#langBtn').innerText(), 'FR');
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('an English choice wins over a French phone, and following a trip speaks French on a French phone', async () => {
  const fr = await openTrip({ locale: 'fr-CA', now: BEFORE });
  await fr.page.locator('.trip').first().locator('[data-start]').click();
  const box = fr.page.locator('#ride');
  assert.match(await box.innerText(), /En route/);
  assert.match(await box.innerText(), /Toutes les étapes/);
  await fr.page.clock.setFixedTime(new Date(Date.parse(PLAN.itineraries[0].endTime) + 60000));
  await fr.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await box.locator('text=Tu y es?').waitFor();
  assert.match(await box.innerText(), /Trajet t’a bien servi pour ce trajet\?/);
  assert.deepEqual(fr.errors, []);
  await fr.ctx.close();
  const en = await openTrip({ locale: 'fr-CA', now: BEFORE, init: () => localStorage.setItem('lang', JSON.stringify('en')) });
  assert.equal(await en.page.locator('#goBtn').getAttribute('aria-label'), 'Find quickest route');
  assert.match(await stepsText(en.page), /Head along Rue Ontario Est/);
  await en.ctx.close();
});
test('the crash card follows the language picked in Trajet', async () => {
  const { page, ctx } = await openTrip({ now: BEFORE });
  await (await reveal(page, '#langBtn')).click();
  await page.evaluate(() => dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' })));
  await page.locator('#crash').waitFor();
  assert.match(await page.locator('#crashTxt').innerText(), /^Oups, quelque chose a planté/);
  await ctx.close();
});
