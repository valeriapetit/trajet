import { readFileSync } from 'node:fs';
// Daylight Bauhaus (alpha 0.94, Valéria 27 Dec 2026): the new look, fewer controls up front, and the landing page.  Run:  npm test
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
  server = http.createServer(async (req, res) => {
    const f = new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html').slice(1);
    const types = { html: 'text/html; charset=utf-8', svg: 'image/svg+xml', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', png: 'image/png' };
    try { res.writeHead(200, { 'content-type': types[f.split('.').pop()] || 'application/octet-stream' }).end(await readFile(ROOT + f)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const ATWATER = { lat: 45.48, lon: -73.58, name: 'Atwater Market' };
async function open({ path = '', width = 390, locale = 'en-CA', lastTo = null, plan = PLAN } = {}) {
  const ctx = await browser.newContext({ locale, viewport: { width, height: 844 }, timezoneId: 'America/Toronto', geolocation: { latitude: 45.52, longitude: -73.56 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const errors = [], plans = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });
  if (lastTo) await page.addInitScript(t => localStorage.setItem('lastTo', JSON.stringify(t)), lastTo);
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (/\/api\/v\d+\/plan/.test(u)) { plans.push(u); return r.fulfill({ json: plan }); }
    if (u.includes('photon.komoot.io')) return r.fulfill({ json: { features: [{ geometry: { coordinates: [ATWATER.lon, ATWATER.lat] }, properties: { name: 'Atwater Market', city: 'Montréal', osm_key: 'amenity', osm_value: 'marketplace' } }] } });
    return r.abort();
  });
  await page.goto(base + path);
  if (!path) await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  return { page, ctx, errors, plans };
}
/* WCAG AA: 4.5:1 for body text, 3:1 for large text; touch targets 44 px (links inside a sentence aside) */
const audit = page => page.evaluate(() => {
  const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const bgOf = el => { for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e), c = cs.backgroundColor, a = (c.match(/[\d.]+/g) || [])[3];
    if (c !== 'rgba(0, 0, 0, 0)' && (a === undefined || +a > .9)) return c; if (cs.backgroundImage !== 'none' && e.tagName !== 'BODY') return null; } return getComputedStyle(document.body).backgroundColor; };
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.sr,svg,[aria-hidden="true"]')) continue;
    const cs = getComputedStyle(el), bg = bgOf(el); if (!bg) continue;
    const L1 = lum(cs.color), L2 = lum(bg), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) bad.push(`${ratio.toFixed(2)} "${el.textContent.trim().slice(0, 30)}"`);
  }
  for (const el of document.querySelectorAll('button,summary,select,input[type=text]')) {
    const r = el.getBoundingClientRect(); if (!r.width || !el.checkVisibility()) continue;
    if (r.height < 43.5) bad.push(`target ${Math.round(r.height)} px: ${el.id || el.className}`);
  }
  return bad;
});

test('the look: warm paper, ink, Jost, square corners, no glass anywhere', async () => {
  const { page, ctx, errors } = await open();
  await page.evaluate(() => document.fonts.ready);
  const st = await page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, ink: getComputedStyle(document.body).color,
    font: getComputedStyle(document.body).fontFamily, jost: document.fonts.check('500 20px Jost'),
    glass: [...document.querySelectorAll('*')].filter(e => { const b = getComputedStyle(e).backdropFilter; return b && b !== 'none'; }).length,
    radius: [...document.querySelectorAll('.chip, .btn, .gob, .menub')].map(e => getComputedStyle(e).borderRadius).filter(r => r !== '0px') }));
  assert.equal(st.bg, 'rgb(242, 238, 227)', 'paper #F2EEE3');
  assert.equal(st.ink, 'rgb(20, 20, 20)', 'ink #141414');
  assert.match(st.font, /^Jost/);
  assert.equal(st.jost, true, 'Jost is loaded from Trajet itself (no Google request)');
  assert.equal(st.glass, 0, 'no blur');
  assert.deepEqual(st.radius, [], 'square corners');
  assert.equal(await page.locator('.ground').count(), 0, 'no night map');
  assert.equal(await page.locator('.hart').isVisible(), true, 'the circle, square and quarter-circle composition');
  assert.equal(await page.locator('#hero').innerText(), 'where to?');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('home keeps only what you need: where to, from, saved places, one "options" line; nothing was deleted', async () => {
  const { page, ctx, errors } = await open();
  const shown = await page.evaluate(() => [...document.querySelectorAll('button, select, input[type=text], summary, a')].filter(e => e.checkVisibility()).map(e => e.id || e.className));
  assert.ok(shown.length <= 10, `few controls up front (${shown.length}: ${shown.join(', ')})`);
  for (const id of ['#tabXp', '#mode', '#stepFree', '#addStop', '#swap', '#resetBtn', '#bufReset'])
    assert.equal(await page.locator(id).evaluate(e => !!e.closest('#optSheet')), true, `${id} is in options`);
  for (const id of ['#langBtn', '#tipOpen', '#feedback', '#privacy', '#faqlink', '#roadfold', '#install', '#credits', '#aboutLink'])
    assert.equal(await page.locator(id).evaluate(e => !!e.closest('#menuSheet')), true, `${id} is in the menu`);
  assert.match(await page.locator('#homeLine').innerText(), /leaving now · normal walk\s*options/);
  await page.locator('#optBtn').click();
  await page.locator('#optSheet .walk [data-s="fast"]').click();
  await page.locator('#optDone').click();
  assert.match(await page.locator('#homeLine').innerText(), /leaving now · fast walk/);
  assert.match(await page.locator('#fromLine').innerText(), /from my location\s*change/);
  await page.locator('#fromChg').click();
  assert.equal(await page.locator('#from').isVisible(), true, '"change" opens the start box');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no Find button to press: picking a destination searches; the results screen has a way back that keeps your trip', async () => {
  const { page, ctx, errors, plans } = await open();
  await page.locator('#to').fill('atwater');
  await page.locator('#sugg li[data-i]').first().click();
  await page.locator('.trip').first().waitFor();
  assert.equal(plans.length, 1, 'one search, by itself');
  assert.equal(await page.locator('#resHead').isVisible(), true);
  assert.match(await page.locator('#resTrip').innerText(), /my location → Atwater Market/);
  assert.equal(await page.locator('#form').isVisible(), false, 'results have their own screen');
  const best = page.locator('.trip.best');
  assert.match(await best.locator('.ycirc').innerText(), /^9\s*min to leave$/);
  assert.match(await best.innerText(), /41\s*min[\s\S]*Fastest[\s\S]*arrive 0?8:40/i);
  assert.equal(await page.locator('.trip.best .route .first').count(), 1, 'the route bar starts with a ring');
  await page.locator('#backBtn').click();
  assert.equal(await page.locator('#to').inputValue(), 'Atwater Market', 'your destination stays');
  assert.equal(await page.locator('#out').isVisible(), false);
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().waitFor();
  assert.equal(plans.length, 2, 'the → arrow searches again');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('"or just walk it" is back, as the last row, with its joke and its time', async () => {
  const { page, ctx } = await open({ lastTo: ATWATER });
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().waitFor();
  const row = page.locator('#out > .walkjoke');
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /^or just walk it · (your legs might win|good podcast length|bring snacks|pack a lunch|maybe not today)\s*about \d/);
  assert.equal(await page.evaluate(() => document.querySelector('#out').lastElementChild.classList.contains('walkjoke')), true, 'under the other options');
  await ctx.close();
});

test('the ride: destination and "end", a blue "now" block, a yellow countdown', async () => {
  const { page, ctx, errors } = await open({ lastTo: ATWATER });
  await page.locator('#goBtn').click();
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
  assert.match(await page.locator('#ride .rh').innerText(), /Atwater Market by 0?8:40(?: [AaPp]\.?[Mm]\.?)?\s*end/);
  assert.equal(await page.locator('#ride .rblk').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(0, 131, 202)');
  assert.match(await page.locator('#ride .rcd').innerText(), /9\s*min\s*leave in 9 min/);
  assert.deepEqual(await audit(page), []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('contrast and touch targets on home, options, menu and results', async () => {
  const { page, ctx } = await open({ lastTo: ATWATER });
  assert.deepEqual(await audit(page), [], 'home');
  await page.locator('#optBtn').click(); await page.waitForTimeout(350);
  assert.deepEqual(await audit(page), [], 'options'); await page.locator('#optDone').click();
  await page.locator('#menuBtn').click(); await page.waitForTimeout(350);
  await page.evaluate(() => document.querySelectorAll('#menuSheet details').forEach(d => { d.open = true; }));
  assert.deepEqual((await audit(page)).filter(x => !/fbDev/.test(x)), [], 'menu'); await page.locator('#menuX').click();
  await page.locator('#goBtn').click(); await page.locator('.trip').first().waitFor();
  assert.deepEqual(await audit(page), [], 'results');
  await ctx.close();
});

test('French: the new words are in Quebec French too', async () => {
  const { page, ctx } = await open({ locale: 'fr-CA' });
  assert.equal(await page.locator('#hero').innerText(), 'où vas-tu?');
  assert.equal(await page.locator('#toLab').innerText(), 'VERS');
  assert.match(await page.locator('#homeLine').innerText(), /départ maintenant · marche normale\s*options/);
  assert.match(await page.locator('#fromLine').innerText(), /de ma position\s*changer/);
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Trouver le trajet le plus rapide');
  assert.deepEqual(await page.evaluate(() => window.__trajetI18nMiss), []);
  await ctx.close();
});

test('landing page: dark poster, TR▲JET, Open Trajet, three columns, French, and linked from the menu', async () => {
  const { page, ctx, errors } = await open();
  await page.locator('#menuBtn').click();
  await page.locator('#aboutLink').click();
  await page.waitForURL(/about\.html$/);
  assert.equal(await page.locator('h1').getAttribute('aria-label'), 'Trajet');
  assert.match(await page.locator('.kick').innerText(), /THE QUICKEST WAY THROUGH/);
  assert.match(await page.locator('.no').innerText(), /NO APP STORE\s*—\s*NO ACCOUNT\s*—\s*NO TRACKING/);
  assert.equal(await page.locator('a.open').getAttribute('href'), './');
  assert.deepEqual(await page.locator('.col h2').allInnerTexts(), ['leave on time', 'every step', 'private by design']);
  assert.match(await page.locator('.col').nth(1).innerText(), /Or just walk it, and bring snacks\./);
  const xs = await page.locator('.col').evaluateAll(c => c.map(e => Math.round(e.getBoundingClientRect().x)));
  assert.equal(new Set(xs).size, 1, 'stacked at phone width');
  assert.deepEqual(await audit(page), []);
  await page.locator('#langBtn').click();
  assert.equal(await page.locator('.col h2').first().innerText(), 'pars à temps');
  assert.equal(await page.locator('.kick').innerText(), 'PRENDS LA VOIE RAPIDE', 'Valéria’s French tagline');
  assert.equal(await page.title(), 'Trajet · prends la voie rapide');
  assert.equal(await page.locator('#langBtn').innerText(), 'English');
  await page.setViewportSize({ width: 1280, height: 900 });
  const xw = await page.locator('.col').evaluateAll(c => c.map(e => Math.round(e.getBoundingClientRect().x)));
  assert.equal(new Set(xw).size, 3, 'side by side on a wide screen');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the landing page "Tip jar" link opens the tip jar in the app', async () => {
  const { page, ctx } = await open({ path: '#tip' });
  await page.waitForFunction(() => document.getElementById('tipSheet').open);
  await ctx.close();
});

test('Help & FAQ and roadmap pages wear the same look: paper, ink, Jost, flat shapes, no glass; back and FR stay 44 px', async () => {
  for (const path of ['faq.html', 'roadmap.html']) {
    const { page, ctx, errors } = await open({ path });
    await page.evaluate(() => document.fonts.ready);
    const st = await page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, ink: getComputedStyle(document.body).color,
      font: getComputedStyle(document.body).fontFamily, jost: document.fonts.check('500 17px Jost'),
      glass: [...document.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return (s.backdropFilter && s.backdropFilter !== 'none') || /gradient/.test(s.backgroundImage); }).length,
      rule: getComputedStyle(document.querySelector('.road')).borderTop }));
    assert.equal(st.bg, 'rgb(242, 238, 227)', `${path}: paper`);
    assert.equal(st.ink, 'rgb(20, 20, 20)', `${path}: ink`);
    assert.match(st.font, /^Jost/); assert.equal(st.jost, true);
    assert.equal(st.glass, 0, `${path}: no glass or gradients`);
    assert.equal(st.rule, '3px solid rgb(20, 20, 20)', `${path}: heavy rule between sections`);
    assert.equal(await page.locator('.ground').count(), 0);
    for (const s of ['.back', '#langBtn']) assert.ok((await page.locator(s).boundingBox()).height >= 44, `${path}: ${s} is 44 px`);
    assert.deepEqual(await audit(page), [], path);
    if (path === 'faq.html') {
      const shapes = await page.locator('h1 i b').evaluateAll(bs => bs.map(b => [getComputedStyle(b).backgroundColor, getComputedStyle(b).borderRadius, getComputedStyle(b).clipPath !== 'none']));
      assert.deepEqual(shapes.map(s => s[0]), ['rgb(0, 166, 80)', 'rgb(245, 128, 37)', 'rgb(255, 210, 0)', 'rgb(0, 131, 202)'], 'the 4 metro colours stay');
      assert.deepEqual(shapes.map(s => s[1] === '50%' ? 'circle' : s[2] ? 'triangle' : 'square'), ['circle', 'square', 'triangle', 'circle'], 'flat shapes');
    } else {
      assert.equal(await page.locator('h1 img.logo').getAttribute('src'), 'icons/roadmap-flat.svg', 'the steps logo, flat');
      assert.equal(await page.locator('#roadmap li.now').evaluate(li => getComputedStyle(li, '::before').backgroundColor), 'rgb(245, 128, 37)', 'now: an orange circle');
    }
    await page.locator('#langBtn').click();
    assert.match(await page.locator('.back').innerText(), /Retour à Trajet/);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('Help & FAQ: each question opens with a tap and closes again; a square when closed, an orange circle when open', async () => {
  const { page, ctx, errors } = await open({ path: 'faq.html' });
  const qs = page.locator('details.q');
  assert.equal(await qs.count(), 22, 'every question');
  assert.equal(await page.locator('details.q[open]').count(), 0, 'all closed: the questions read like a list');
  const i = await qs.evaluateAll(d => d.findIndex(x => /Can I stop somewhere on the way\?/.test(x.textContent)));
  const q = qs.nth(i);
  const answer = q.locator('.a');
  assert.equal(await answer.isVisible(), false);
  const sum = q.locator('summary');
  assert.ok((await sum.boundingBox()).height >= 44, 'the question is a 44 px target');
  assert.equal(await sum.evaluate(e => getComputedStyle(e, '::before').borderRadius), '0px', 'closed: a square');
  await sum.click();
  assert.equal(await answer.isVisible(), true);
  assert.match(await answer.innerText(), /In options, tap ＋ Add a stop/);
  assert.equal(await sum.evaluate(e => getComputedStyle(e, '::before').backgroundColor), 'rgb(245, 128, 37)', 'open: an orange circle');
  await sum.focus(); await page.keyboard.press('Enter');
  assert.equal(await answer.isVisible(), false, 'closes again, also from the keyboard');
  await page.locator('#langBtn').click();
  assert.equal(await q.locator('summary').innerText(), 'Je peux m’arrêter quelque part en chemin?');
  await q.locator('summary').click();
  assert.match(await answer.innerText(), /Dans options, touche ＋ Ajouter un arrêt/);
  assert.deepEqual(await audit(page), []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Conditions · Terms: a plain page, French first then English, dates filled in; linked next to privacy, in the FAQ and landing footers; nothing to accept', async () => {
  const { page, ctx, errors } = await open();
  assert.equal(await page.locator('input[type=checkbox][name*=terms], #termsBanner, dialog[id*=terms]').count(), 0, 'nothing to accept');
  await page.locator('#menuBtn').click();
  const link = page.locator('#termsLink');
  await link.waitFor();
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  assert.equal(await link.innerText(), 'Conditions · Terms');
  assert.equal(await link.evaluate(a => a.parentElement.previousElementSibling.id), 'privacy', 'right after the privacy section');
  assert.ok((await link.boundingBox()).height >= 44, 'the link is at least 44px tall');
  await link.click();
  await page.waitForURL(/terms\.html$/);
  assert.equal(await page.title(), 'Trajet · Conditions · Terms');
  const ids = await page.locator('section.road').evaluateAll(s => s.map(e => e.id + ':' + e.lang));
  assert.deepEqual(ids, ['fr:fr', 'en:en'], 'French first, then English');
  const fr = await page.locator('#fr').innerText(), en = await page.locator('#en').innerText();
  assert.doesNotMatch(fr + en, /\[|\]/, 'no placeholder left');
  assert.match(fr, /Dernière mise à jour : 29 décembre 2026/); assert.match(en, /Last updated: December 29, 2026/);
  assert.equal(await page.locator('#fr ol > li').count(), 11); assert.equal(await page.locator('#en ol > li').count(), 11);
  assert.equal(await page.locator('#fr ul').first().locator('li').count(), 8); assert.equal(await page.locator('#en ul').first().locator('li').count(), 8);
  assert.match(fr, /Confidentialité en bref[\s\S]*Trajet\s+Pas la STM\./i); assert.match(en, /Privacy in short[\s\S]*Trajet\s+Not the STM\./i);
  assert.doesNotMatch(fr + en, /Home Sweet Home donne|Riff n’en télécharge|Prep & Rep\b.*Open Food Facts|Before you read|Open questions/, 'only Trajet’s own part');
  assert.equal(await page.locator('a[href="https://form.jotform.com/263624394381058"]').count(), 4, 'the Privacy form, as in the approved text');
  assert.deepEqual(await audit(page), []);
  await page.locator('a.back').click();
  await page.locator('#goBtn').waitFor();
  for (const p of ['faq.html', 'about.html']) {
    await page.goto(base + p);
    assert.equal(await page.locator('a[href="terms.html"]').count(), 1, `${p} links to the terms`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Terms: the French Trajet part names the privacy section as the app does (« Ta vie privée »), linked', async () => {
  const { page, ctx } = await open({ path: 'terms.html' });
  const a = page.locator('#fr a[href="./#privacy"]');
  assert.equal(await a.innerText(), '« Ta vie privée »');
  assert.doesNotMatch(await page.locator('#fr').innerText(), /Ta confidentialité/);
  await ctx.close();
});

test('terms change notice: quiet on a first visit; once per newer terms version, a small card (French then English) with « Read it all »; OK saves it; nothing to accept', async () => {
  const ver = JSON.parse(readFileSync(new URL('../terms-news.json', import.meta.url), 'utf8')).version;
  assert.match(readFileSync(new URL('../terms.html', import.meta.url), 'utf8'), new RegExp(`<meta name="terms-version" content="${ver}">`), 'terms-news.json and terms.html carry the same version');
  // first visit ever: nothing shows, the version is saved quietly
  let { page, ctx, errors } = await open();
  assert.equal(await page.locator('#termsNews').isVisible(), false);
  await page.waitForFunction(() => localStorage.getItem('termsSeen'));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('termsSeen'))), ver);
  await ctx.close();
  // a newer version with recap lines, seen an older one: the card shows once
  const news = { version: '2099-01-01', lines: [{ fr: 'Nouvelle ligne sur les alertes.', en: 'New line about alerts.' }] };
  const seeded = async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx2.addInitScript(() => { if (!sessionStorage.getItem('s')) { localStorage.setItem('termsSeen', '"2026-01-01"'); sessionStorage.setItem('s', 1); } });
    await ctx2.route('**/*', r => { const u = r.request().url(); if (u.endsWith('/terms-news.json')) return r.fulfill({ json: news }); return u.startsWith(base) ? r.continue() : r.abort(); });
    const p = await ctx2.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(base); await p.locator('#hero').waitFor();
    return { p, ctx2, errs };
  };
  let s = await seeded();
  const card = s.p.locator('#termsNews');
  await card.waitFor();
  assert.match(await s.p.locator('#tnT').innerText(), /Nouveautés dans les conditions · What changed in the terms/);
  assert.deepEqual(await s.p.locator('#tnL li').evaluateAll(l => l.map(e => e.lang + ':' + e.textContent)), ['fr:Nouvelle ligne sur les alertes.', 'en:New line about alerts.'], 'French first, then English');
  assert.equal(await s.p.locator('#tnRead').getAttribute('href'), 'terms.html');
  assert.equal(await s.p.locator('dialog[open], input[type=checkbox]:visible').count(), 0, 'not a modal, nothing to tick');
  assert.ok(await s.p.locator('#goBtn').isEnabled(), 'the app stays usable with the card up');
  for (const b of ['#tnX', '#tnOk', '#tnRead']) assert.ok((await s.p.locator(b).boundingBox()).height >= 44, `${b} is 44px tall`);
  assert.deepEqual(await audit(s.p), []);
  await s.p.locator('#tnOk').click();
  assert.equal(await card.isVisible(), false);
  assert.equal(await s.p.evaluate(() => JSON.parse(localStorage.getItem('termsSeen'))), '2099-01-01');
  await s.p.reload(); await s.p.locator('#hero').waitFor();
  assert.equal(await card.isVisible(), false, 'shown once');
  assert.deepEqual(s.errs, []);
  // the file can't be read (offline, a server that answers with a page): nothing shows, nothing breaks
  await s.ctx2.route('**/terms-news.json', r => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><p>not found</p>' }));
  await s.p.evaluate(() => localStorage.setItem('termsSeen', '"2026-01-01"'));
  await s.p.reload(); await s.p.locator('#hero').waitFor(); await s.p.waitForTimeout(300);
  assert.equal(await card.isVisible(), false);
  assert.equal(await s.p.locator('#crash').isVisible(), false);
  assert.deepEqual(s.errs, []);
  await s.ctx2.close();
  assert.deepEqual(errors, []);
});

test('Expert is one tap from the first screen again (it was only in options since 0.94): top right, phone sizes, and back', async () => {
  for (const width of [320, 390]) {
    const { page, ctx, errors } = await open({ width });
    const go = page.locator('#xpGo');
    assert.ok(await go.isVisible(), `expert button shows at ${width}px`);
    const b = await go.boundingBox();
    assert.ok(b.height >= 44 && b.x + b.width <= width, 'a full-size tap target, on screen');
    await go.click();
    assert.ok(await page.locator('#expert').isVisible(), 'the Expert view opens');
    assert.equal(await go.isVisible(), false, 'in Expert, "← plan" takes its place');
    await page.locator('#xpBack').click();
    assert.equal(await page.locator('#expert').isVisible(), false);
    assert.ok(await go.isVisible());
    assert.deepEqual(await audit(page), []);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});
