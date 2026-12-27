// KAN-10: better address search (merged sources, stations, nearby only, recents, spellings).  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => {
    const f = new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html').slice(1);
    if (!/^(icons\/)?[a-z0-9-]+\.(html|png|svg|webmanifest)$/.test(f)) return res.writeHead(404).end();
    try { res.writeHead(200, { 'content-type': f.endsWith('html') ? 'text/html; charset=utf-8' : 'image/svg+xml' }).end(await readFile(ROOT + f)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const json = (r, body) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Page with fake geocoders. Each fake gets the query text and returns its answer; `seen` logs the queries. */
async function open({ aq = () => [], osm = () => [], photon = () => [], candidate = { x: -73.57, y: 45.51 } } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], seen = { aq: [], osm: [], photon: [], urls: [] };
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => {
    const u = new URL(r.request().url()); seen.urls.push(u.href);
    if (u.pathname.endsWith('/suggest')) { const q = u.searchParams.get('text'); seen.aq.push(q); const a = aq(q); return a ? json(r, { suggestions: a }) : r.abort(); }
    if (u.pathname.endsWith('/geocode')) { const q = u.searchParams.get('text'); seen.osm.push(q); return json(r, osm(q)); }
    if (u.hostname === 'photon.komoot.io') { const q = u.searchParams.get('q'); seen.photon.push(q); return json(r, { features: photon(q) }); }
    if (u.pathname.endsWith('/findAddressCandidates')) return json(r, { candidates: [{ location: candidate, attributes: { City: 'Montréal' } }] });
    return r.abort();
  });
  await page.goto(base);
  return { page, ctx, errors, seen };
}
const rows = page => page.locator('#sugg li').allInnerTexts();
async function type(page, q) { await page.locator('#to').fill(q); await page.locator('#sugg li').first().waitFor(); await page.waitForTimeout(400); }
const feat = (name, lat, lon, extra = {}) => ({ geometry: { coordinates: [lon, lat] }, properties: { name, city: 'Montréal', ...extra } });

test('stations come first when you type a name, and far-away places are dropped', async () => {
  const { page, ctx, errors } = await open({
    aq: () => [{ text: 'Rue Berri, Montréal', magicKey: 'k1' }],
    osm: () => [
      { type: 'STOP', name: 'Berri-UQAM', lat: 45.515, lon: -73.561, areas: [{ name: 'Montréal' }] },
      { type: 'PLACE', name: 'Berri Café', lat: 46.81, lon: -71.21, areas: [{ name: 'Québec' }] },
    ],
    photon: () => [feat('Berri Shop', 45.52, -73.56), feat('Berri Lodge', 48.4, -71.06)],
  });
  await type(page, 'berri');
  const r = await rows(page);
  assert.match(r[0], /🚇\s*Berri-UQAM/);
  assert.ok(r.some(t => /Rue Berri/.test(t)), 'address kept');
  assert.ok(r.some(t => /Berri Shop/.test(t)), 'nearby Photon place kept');
  assert.ok(!r.some(t => /Berri Café|Berri Lodge/.test(t)), `far places dropped: ${r}`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('addresses come first when you type a house number, without duplicates', async () => {
  const { page, ctx } = await open({
    aq: () => [{ text: '1234 Rue Saint-Denis, Montréal', magicKey: 'k1' }],
    osm: () => [{ type: 'STOP', name: 'Saint-Denis / Rachel', lat: 45.52, lon: -73.57 }],
    photon: () => [{ geometry: { coordinates: [-73.57, 45.52] }, properties: { housenumber: '1234', street: 'Rue Saint-Denis', city: 'Montréal' } }],
  });
  await type(page, '1234 saint-denis');
  const r = await rows(page);
  assert.match(r[0], /QC\s*1234 Rue Saint-Denis/);
  assert.equal(r.filter(t => /1234 Rue Saint-Denis/.test(t)).length, 1, `one copy: ${r}`);
  await ctx.close();
});

test('Montreal spellings and postal codes are tidied before searching', async () => {
  const { page, ctx, seen } = await open({ aq: () => [{ text: 'X, Montréal', magicKey: 'k' }] });
  await type(page, 'st-laurent');
  await type(page, 'h2x1y4');
  await type(page, 'boul pie-ix');
  assert.ok(seen.aq.includes('Saint-laurent'), seen.aq.join(' | '));
  assert.ok(seen.aq.includes('H2X 1Y4'), seen.aq.join(' | '));
  assert.ok(seen.photon.includes('Boulevard pie-ix'), seen.photon.join(' | '));
  assert.ok(!seen.aq.includes('st-laurent'));
  await ctx.close();
});

test('places you picked before show up when you tap the box', async () => {
  const { page, ctx } = await open({ photon: () => [feat('Marché Jean-Talon', 45.536, -73.615)] });
  await type(page, 'jean-talon');
  await page.locator('#sugg li', { hasText: 'Marché Jean-Talon' }).click();
  if (await page.locator('#backBtn').isVisible()) await page.locator('#backBtn').click();
  await page.locator('#to').fill('');
  await page.locator('#fromChg').click();
  await page.locator('#from').click();
  await page.locator('#sugg li').first().waitFor();
  assert.match((await rows(page))[0], /🕘\s*Marché Jean-Talon/);
  await page.locator('#sugg li').first().dispatchEvent('mousedown');
  assert.equal(await page.locator('#from').inputValue(), 'Marché Jean-Talon');
  const stored = await page.evaluate(() => localStorage.getItem('recent') || Object.keys(localStorage).join());
  assert.match(stored, /Jean-Talon/);
  await ctx.close();
});

test('one source down still gives results', async () => {
  const a = await open({ aq: () => null, photon: () => [feat('Parc La Fontaine', 45.527, -73.569)] });
  await type(a.page, 'parc la fontaine');
  assert.ok((await rows(a.page)).some(t => /Parc La Fontaine/.test(t)));
  await a.ctx.close();
});

test('only places STM, exo, REM and ARTM serve: searches are limited to that area', async () => {
  const { page, ctx, seen } = await open({
    osm: () => [{ type: 'STOP', name: 'Saint-Jérôme', lat: 45.776, lon: -74.003 }, { type: 'STOP', name: 'Gare de Sherbrooke', lat: 45.40, lon: -71.89 }],
  });
  await type(page, 'gare');
  const r = await rows(page);
  assert.ok(r.some(t => /Saint-Jérôme/.test(t)), 'exo end of line kept');
  assert.ok(!r.some(t => /Sherbrooke/.test(t)), `outside dropped: ${r}`);
  assert.ok(seen.urls.some(u => /suggest\?.*searchExtent=-74.4%2C45.2%2C-73.05%2C45.9/.test(u)), 'Adresses Québec limited to the area');
  assert.ok(seen.urls.some(u => /photon.*bbox=-74.4%2C45.2%2C-73.05%2C45.9/.test(u)), 'Photon limited to the area');
  await ctx.close();
});

test('an address outside the served area is refused with a clear message', async () => {
  const { page, ctx } = await open({ aq: () => [{ text: '1 Rue King, Sherbrooke', magicKey: 'k' }], candidate: { x: -71.89, y: 45.40 } });
  await type(page, '1 rue king');
  await page.locator('#sugg li', { hasText: 'Rue King' }).dispatchEvent('mousedown');
  await page.waitForFunction(() => /outside the area served/.test(document.body.innerText));
  await ctx.close();
});

test('the Canada Post option is gone and an old saved key is wiped', async () => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => { if (!sessionStorage.x) { localStorage.setItem('cpKey', '"AA11"'); sessionStorage.x = 1; } });
  const page = await ctx.newPage();
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base);
  assert.equal(await page.locator('#cpKey').count(), 0);
  assert.ok(!(await page.content()).includes('AddressComplete'));
  assert.equal(await page.evaluate(() => localStorage.getItem('cpKey')), null);
  await ctx.close();
});

test('KAN-27: a landmark beats street names that only share a word', async () => {
  const { page, ctx } = await open({
    aq: () => [1, 2, 3, 4, 5, 6].map(i => ({ text: `${i} Rue de l'Oratoire, Montréal`, magicKey: 'k' + i })),
    osm: () => [{ type: 'ADDRESS', name: 'Rue Saint-Joseph', lat: 45.5, lon: -73.6 }],
    photon: () => [feat('Oratoire Saint-Joseph du Mont-Royal', 45.4925, -73.6178)],
  });
  await type(page, 'oratoire saint-joseph');
  assert.match((await rows(page))[0], /Oratoire Saint-Joseph du Mont-Royal/);
  await ctx.close();
});

test('KAN-27: English names of landmarks find the French place', async () => {
  const { page, ctx, seen } = await open({
    photon: q => q === 'Stade olympique' ? [feat('Stade olympique', 45.558, -73.552)] : [],
  });
  await type(page, 'olympic stadium');
  assert.ok(seen.photon.includes('Stade olympique'), seen.photon.join(' | '));
  assert.match((await rows(page))[0], /Stade olympique/);
  await ctx.close();
});

test('KAN-28: places in other countries never show up, even when they match better', async () => {
  const { page, ctx } = await open({
    aq: () => [{ text: 'Rue Sherbrooke Ouest, Montréal', magicKey: 'k' }],
    osm: () => [{ type: 'PLACE', name: 'Sherbrooke Street', lat: 51.5, lon: -0.1 }, { type: 'PLACE', name: 'Sherbrooke', sub: 'no spot' }],
    photon: () => [feat('Sherbrooke', 45.51, -73.57, { countrycode: 'FR' }), feat('Sherbrooke Café', 45.51, -73.57, { countrycode: 'CA' })],
  });
  await type(page, 'sherbrooke');
  const r = await rows(page);
  assert.ok(r.some(t => /Rue Sherbrooke Ouest/.test(t)) && r.some(t => /Sherbrooke Café/.test(t)), r.join(' | '));
  assert.equal(r.filter(t => /^\W*Sherbrooke( Street)?\s*$/m.test(t.split('\n')[0])).length, 0, r.join(' | '));
  await ctx.close();
});

/* Walking stress test, batches 1 and 3 (browser helper vs Google Maps) */
test('bus stops get a bus-stop icon, stations the metro icon', async () => {
  const { page, ctx, errors } = await open({
    osm: () => [
      { type: 'STOP', name: 'Jarry', lat: 45.543, lon: -73.628 },
      { type: 'STOP', name: 'Jarry / Parkway', lat: 45.540, lon: -73.630 },
      { type: 'STOP', name: 'Station Jarry (Jarry / Lajeunesse)', lat: 45.543, lon: -73.629 },
      { type: 'STOP', name: 'Jarry Est', lat: 45.55, lon: -73.60, modes: ['BUS'] }],
  });
  await type(page, 'jarry');
  const r = await rows(page);
  assert.ok(r.some(t => /^🚇\s*Jarry\s*Station \/ stop/.test(t)), 'the metro station keeps 🚇: ' + r.join(' | '));
  assert.equal(r.filter(t => t.includes('🚇')).length, 1, 'only the station has 🚇');
  assert.match(r.find(t => /Jarry \/ Parkway/.test(t)), /🚏/);
  assert.match(r.find(t => /Station Jarry \(/.test(t)), /🚏/);
  assert.match(r.find(t => /Jarry Est/.test(t)), /🚏/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the same park from two map sources is listed once', async () => {
  const { page, ctx } = await open({
    osm: () => [{ type: 'PLACE', name: 'Parc Jarry', lat: 45.5385, lon: -73.6290 }],
    photon: () => [feat('Parc Jarry', 45.5340, -73.6270)],
  });
  await type(page, 'parc jarry');
  const r = await rows(page);
  assert.equal(r.filter(t => /Parc Jarry/.test(t)).length, 1, r.join(' | '));
  await ctx.close();
});

test('"419 Saint-Roch" also looks for "419 rue Saint-Roch", Montreal first', async () => {
  const { page, ctx, seen } = await open({
    aq: q => /rue/i.test(q) ? [{ text: '419 Rue Saint-Roch, Montréal', magicKey: 'm' }] : [{ text: '419 Rue Saint-Roch, Saint-Roch-de-Richelieu', magicKey: 'r' }],
  });
  await type(page, '419 Saint-Roch');
  const r = await rows(page);
  assert.ok(seen.aq.includes('419 rue Saint-Roch'), seen.aq.join(' | '));
  assert.match(r[0], /419 Rue Saint-Roch\s*Montréal/, r.join(' | '));
  await ctx.close();
});

test('a full name match hides streets that only share one word ("Collège Ahuntsic" vs McGill College)', async () => {
  const { page, ctx } = await open({
    photon: () => [feat('Avenue McGill College', 45.503, -73.572), feat('Collège Ahuntsic', 45.553, -73.653)],
  });
  await type(page, 'Collège Ahuntsic');
  const r = await rows(page);
  assert.match(r[0], /Collège Ahuntsic/);
  assert.ok(!r.some(t => /McGill College/.test(t)), r.join(' | '));
  await ctx.close();
});

test('"Carré Saint-Louis" also finds Square Saint-Louis', async () => {
  const { page, ctx, seen } = await open({
    photon: q => /square/i.test(q) ? [feat('Square Saint-Louis', 45.5170, -73.5700)] : [feat('Carré Saint-Louis', 45.36, -73.75, { city: 'Châteauguay' })],
  });
  await type(page, 'Carré Saint-Louis');
  const r = await rows(page);
  assert.ok(seen.photon.includes('Square Saint-Louis'));
  assert.match(r[0], /Square Saint-Louis/, r.join(' | '));
  await ctx.close();
});

/* Walking stress test, batch 5 */
test('every suggestion says its town or borough, never just "Canada, Québec"', async () => {
  const A = n => [{ name: 'Canada', adminLevel: 2 }, { name: 'Québec', adminLevel: 4 }, { name: n, adminLevel: 8 }];
  const { page, ctx } = await open({ osm: () => [{ type: 'PLACE', name: 'Église Saint-Raphaël-Archange', lat: 45.4960, lon: -73.8900, areas: A("L'Île-Bizard–Sainte-Geneviève") }] });
  await type(page, 'Église Saint-Raphaël');
  const r = await rows(page);
  assert.match(r[0], /L'Île-Bizard–Sainte-Geneviève/);
  assert.doesNotMatch(r[0], /Canada|Québec/);
  await ctx.close();
});

test('of two places with the same name, the one near the start of the trip comes first', async () => {
  const lvl8 = n => [{ name: n, adminLevel: 8 }];
  const { page, ctx } = await open({
    osm: q => /moulin|bizard/i.test(q) ? [{ type: 'PLACE', name: 'Parc du Bizard', lat: 45.4990, lon: -73.8890, areas: lvl8("L'Île-Bizard") }]
      : [{ type: 'PLACE', name: 'Église Saint-Raphaël-Archange', lat: 45.4980, lon: -73.6290, areas: lvl8('Côte-des-Neiges') },
         { type: 'PLACE', name: 'Église Saint-Raphaël-Archange', lat: 45.4960, lon: -73.8900, areas: lvl8("L'Île-Bizard") }],
  });
  await page.locator('#fromChg').click(); await page.locator('#from').fill('Parc du Bizard'); await page.locator('#sugg li').first().waitFor(); await page.waitForTimeout(400);
  await page.locator('#sugg li').first().dispatchEvent('mousedown');
  await type(page, 'Église Saint-Raphaël-Archange');
  const r = await rows(page);
  assert.match(r[0], /Île-Bizard/, r.join(' | '));
  await ctx.close();
});

test('train stations get a train icon', async () => {
  const { page, ctx } = await open({ osm: () => [{ type: 'STOP', name: 'Gare Lachine', lat: 45.4400, lon: -73.6720 }, { type: 'STOP', name: 'Lachine', lat: 45.44, lon: -73.67, modes: ['RAIL'] }] });
  await type(page, 'Lachine');
  const r = await rows(page);
  assert.match(r.find(t => /Gare Lachine/.test(t)), /🚆/);
  assert.ok(!r.some(t => /🚇/.test(t)), r.join(' | '));
  await ctx.close();
});

test('a picked landmark keeps its map ID (for its website link); addresses do not', async () => {
  const { page, ctx } = await open({ photon: q => /mus/i.test(q)
    ? [feat('Musée des beaux-arts de Montréal', 45.4986, -73.5794, { osm_type: 'W', osm_id: 4321, osm_key: 'tourism' })]
    : [feat('Rue Sherbrooke Ouest', 45.4986, -73.5794, { osm_type: 'W', osm_id: 99, osm_key: 'highway' })] });
  await type(page, 'Musée des beaux-arts');
  await page.locator('#sugg li', { hasText: 'beaux-arts' }).first().dispatchEvent('mousedown');
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('lastTo'))).osm, 'W4321');
  await type(page, 'Rue Sherbrooke Ouest');
  await page.locator('#sugg li', { hasText: 'Sherbrooke' }).first().dispatchEvent('mousedown');
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('lastTo'))).osm, undefined);
  await ctx.close();
});

test('"Jardin botanique": the garden comes before Rue du Jardin house numbers', async () => {
  const { page, ctx } = await open({
    aq: () => [1, 2, 3].map(n => ({ text: `${n}0${n} Rue du Jardin, Montréal`, magicKey: 'k' + n })),
    photon: q => /botanique de montr/i.test(q) ? [feat('Jardin botanique de Montréal', 45.5600, -73.5630, { osm_type: 'R', osm_id: 1, osm_key: 'leisure' })] : [],
  });
  await type(page, 'Jardin botanique');
  const r = await rows(page);
  assert.match(r[0], /Jardin botanique de Montréal/, r.join(' | '));
  await ctx.close();
});

test('"Carrefour Angrignon": the mall before bus stops of the same name', async () => {
  const stop = (lat) => ({ type: 'STOP', name: 'Carrefour Angrignon', lat, lon: -73.6020, modes: ['BUS'] });
  const { page, ctx } = await open({ osm: () => [stop(45.4460), stop(45.4465), stop(45.4470)],
    photon: () => [feat('Carrefour Angrignon', 45.4475, -73.6030, { osm_type: 'W', osm_id: 7, osm_key: 'shop' })] });
  await type(page, 'Carrefour Angrignon');
  const r = await rows(page);
  assert.doesNotMatch(r[0], /🚏/, r.join(' | '));
  assert.match(r[0], /Carrefour Angrignon/);
  await ctx.close();
});

test('"Carrefour Angrignon": the mall before OpenStreetMap bus stops (Newman / No 6900)', async () => {
  const bs = (n, lat) => feat(n, lat, -73.6020, { osm_type: 'N', osm_id: lat * 1e4 | 0, osm_key: 'highway', osm_value: 'bus_stop' });
  const { page, ctx } = await open({ photon: () => [bs('Carrefour Angrignon', 45.4460), bs('Carrefour Angrignon', 45.4480),
    feat('Carrefour Angrignon', 45.4475, -73.6030, { osm_type: 'W', osm_id: 7, osm_key: 'shop', osm_value: 'mall' })] });
  await type(page, 'Carrefour Angrignon');
  const r = await rows(page);
  assert.doesNotMatch(r[0], /🚏/, r.join(' | '));
  assert.match(r[0], /Carrefour Angrignon/);
  await ctx.close();
});

test('batch 11: ", Montreal" after an address is dropped (3255 rue Saint-Emile, Montreal)', async () => {
  const { page, ctx, errors, seen } = await open({
    aq: q => /montr/i.test(q) ? [{ text: '4236 Rue Sainte-Émilie, Montréal (Le Sud-Ouest)', magicKey: 'w' }] : [{ text: '3255 Rue Saint-Émile, Montréal (Mercier–Hochelaga-Maisonneuve)', magicKey: 'k' }],
  });
  await type(page, '3255 rue Saint-Emile, Montreal');
  assert.match((await rows(page))[0], /3255 Rue Saint-Émile/);
  assert.ok(seen.aq.every(q => !/montr/i.test(q)), seen.aq.join(' / '));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('batch 12: suggestions in capitals are written normally (STATION MCGILL → Station McGill)', async () => {
  const { page, ctx, errors } = await open({ osm: () => [{ type: 'STOP', name: 'STATION MCGILL', lat: 45.504, lon: -73.571, areas: [{ name: 'Montréal' }] }] });
  await type(page, 'mcgill');
  assert.match((await rows(page))[0], /Station McGill/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('batch 13: recent searches saved in capitals are shown normally', async () => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('recent', JSON.stringify([{ name: 'STATION GEORGES-VANIER', sub: '', lat: 45.489, lon: -73.576 }])));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base);
  await page.locator('#to').fill(''); await page.locator('#to').focus();
  await page.locator('#sugg li').first().waitFor();
  assert.match((await rows(page))[0], /Station Georges-Vanier/);
  await ctx.close();
});
