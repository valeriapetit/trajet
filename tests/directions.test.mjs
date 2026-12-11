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
  server = http.createServer(async (_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

/* A trip leaving 10 min from "now" (fixed to a Tuesday 8:00 for the rush-hour check). */
const NOW = new Date('2026-12-15T08:00:00-05:00');
const at = m => new Date(NOW.getTime() + m * 60000).toISOString();
const step = (relativeDirection, streetName, distance, fromLevel = 0, toLevel = 0) =>
  ({ relativeDirection, streetName, distance, fromLevel, toLevel, polyline: { points: '', precision: 7, length: 0 }, exit: '', stayOn: false, area: false });
const PLAN = {
  itineraries: [{
    startTime: at(2), endTime: at(40), duration: 38 * 60, transfers: 1,
    legs: [
      { mode: 'WALK', startTime: at(2), endTime: at(10), duration: 480, distance: 600, from: { name: 'START' }, to: { name: 'Papineau' },
        steps: [step('DEPART', 'Rue Ontario Est', 200), step('CONTINUE', 'Rue Ontario Est', 150), step('LEFT', 'Avenue Papineau', 240), step('STAIRS', '', 10, 0, -1)] },
      { mode: 'SUBWAY', routeShortName: '1', routeColor: '00a650', headsign: 'Angrignon', startTime: at(12), endTime: at(15), duration: 180,
        from: { name: 'Papineau' }, to: { name: 'Berri-UQAM' }, intermediateStops: [{}] },
      { mode: 'WALK', startTime: at(15), endTime: at(20), duration: 300, distance: 280, from: { name: 'Berri-UQAM' }, to: { name: 'Berri-UQAM' },
        steps: [step('DEPART', '', 60, -1, -1), step('STAIRS', '', 20, -1, -2), step('RIGHT', '', 150, -2, -2), step('STAIRS', '', 20, -2, -3)] },
      { mode: 'SUBWAY', routeShortName: '2', routeColor: 'f58025', headsign: 'Côte-Vertu', startTime: at(21), endTime: at(30), duration: 540,
        from: { name: 'Berri-UQAM' }, to: { name: 'Lionel-Groulx' }, intermediateStops: [{}, {}, {}] },
      { mode: 'WALK', startTime: at(30), endTime: at(40), duration: 600, distance: 700, from: { name: 'Lionel-Groulx' }, to: { name: 'END' },
        steps: [step('DEPART', '', 40, -1, -1), step('STAIRS', 'Rue Atwater', 15, -1, 0), step('RIGHT', 'Rue Atwater', 300), step('SLIGHTLY_LEFT', 'Rue Notre-Dame Ouest', 4), step('LEFT', 'Rue Notre-Dame Ouest', 340)] }
    ]
  }]
};

async function openTrip({ tips = null } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], planUrls = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(([to, tips]) => {
    localStorage.setItem('lastTo', JSON.stringify(to));
    if (tips) localStorage.setItem('stand', JSON.stringify(tips));
  }, [{ lat: 45.48, lon: -73.58, name: 'Atwater Market' }, tips]);
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { planUrls.push(u); return r.fulfill({ json: PLAN }); }
    return r.abort();
  });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await page.locator('#goBtn').click();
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
  assert.match(t, /Head off on Rue Ontario Est/);
  assert.equal((t.match(/Rue Ontario Est/g) || []).length, 1, 'continue on the same street is merged');
  assert.match(t, /350 m/);
  assert.match(t, /Turn left onto Avenue Papineau/);
  assert.match(t, /Stairs down/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('metro exit: says when you reach the street and which street', async () => {
  const { page, ctx } = await openTrip();
  const t = await stepsText(page);
  assert.match(t, /Exit to the street onto Rue Atwater/);
  assert.match(t, /Turn right onto Rue Atwater/);
  assert.doesNotMatch(t, /Keep left/, 'a 4 m wiggle is dropped');
  assert.match(t, /Turn left onto Rue Notre-Dame Ouest/);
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
  await page.locator('[data-unstand]').click();
  assert.equal(await page.locator('.trip').first().locator('select[data-stand]').count(), 2);
  await ctx.close();
});
