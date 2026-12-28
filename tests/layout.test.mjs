// Folded sections, the separate roadmap page and the privacy list.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { reveal } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => {
    const f = new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html').slice(1);
    const types = { html: 'text/html; charset=utf-8', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', js: 'text/javascript; charset=utf-8' };
    if (!/^(icons\/)?[a-z0-9-]+\.(html|png|svg|webmanifest|js)$/.test(f)) return res.writeHead(404).end();
    try { res.writeHead(200, { 'content-type': types[f.split('.').pop()] }).end(await readFile(ROOT + f)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(path = '') {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base + path);
  return { page, ctx, errors };
}

test('report form, privacy and credits start folded; the made-by credit stays visible', async () => {
  const { page, ctx, errors } = await open();
  await page.locator('#menuBtn').click();
  for (const id of ['feedback', 'privacy', 'credits']) {
    assert.equal(await page.locator(`#${id}`).getAttribute('open'), null, `${id} folded`);
    assert.equal(await page.locator(`#${id} > summary`).isVisible(), true, `${id} heading visible`);
  }
  assert.equal(await page.locator('#fbBody').isVisible(), false);
  assert.equal(await page.locator('#madeBy').isVisible(), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('tapping a folded heading opens it', async () => {
  const { page, ctx } = await open();
  await (await reveal(page, '#privacy > summary')).click();
  assert.equal(await page.locator('#privacy li').first().isVisible(), true);
  await ctx.close();
});

test('"How it works" link and #privacy / #feedback links open their section', async () => {
  const { page, ctx } = await open();
  await page.locator('a.pnote').click();
  assert.notEqual(await page.locator('#privacy').getAttribute('open'), null);
  await ctx.close();
  const direct = await open('#feedback');
  assert.equal(await direct.page.locator('#fbBody').isVisible(), true);
  await direct.ctx.close();
});

test('roadmap lives on its own page, linked from the app and back', async () => {
  const { page, ctx, errors } = await open();
  assert.equal(await page.locator('#roadmap').count(), 0, 'not on the main page');
  assert.equal(await page.locator('a.roadlink[href="roadmap.html"]').isVisible(), false, 'tucked in a closed menu, not up front');
  await (await reveal(page, '#roadfold > summary')).click();
  assert.match(await page.locator('#roadfold').innerText(), /alpha: it works, but it's still very much in early testing/);
  await page.locator('a.roadlink[href="roadmap.html"]').click();
  await page.waitForURL(/roadmap\.html$/);
  assert.match(await page.locator('#roadmap').innerText(), /iPhone app/);
  assert.match(await page.locator('#roadmap .now').innerText(), /We're in alpha\. Trajet works, but it's still very much in early testing/);
  assert.match(await page.locator('#roadmap').innerText(), /Metropolitan cities across Canada/);
  assert.match(await page.locator('#roadmap .later').innerText(), /^LATER\s+A simple version for drivers\.$/, 'one small line for later, under the steps');
  await page.locator('a.back').click();
  await page.waitForURL(u => !/roadmap/.test(u.href));
  assert.equal(await page.locator('#goBtn').isVisible(), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('privacy names every outside service the app can talk to', async () => {
  const { page, ctx } = await open();
  await (await reveal(page, '#privacy > summary')).click();
  const t = await page.locator('#privacy').innerText();
  for (const name of ['Transitous', 'Adresses Québec', 'Photon', 'GitHub', 'Jira', 'PayPal', 'Hosting', 'where to stand'])
    assert.ok(t.includes(name), `mentions ${name}`);
  assert.ok(!t.includes('Canada Post'), 'Canada Post option removed (KAN-10)');
  assert.equal(await page.locator('#privacyTips').innerText(), 'Tips');
  assert.match(t, /Trajet never touches your money\./);
  assert.match(t, /PayPal shows me your name, email address and the amount\./);
  assert.match(t, /no PayPal or Interac code runs in Trajet until you tap one\./);
  await ctx.close();
});

test('app icon, home-screen icon, manifest and link preview are all served', async () => {
  for (const page of ['', 'roadmap.html', 'faq.html']) {
    const html = await (await fetch(base + page)).text();
    const refs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"|property="og:image" content="([^"]+)"/g)].map(m => m[1] || m[2]);
    assert.ok(refs.length >= 4, `${page || 'index'} links its icons`);
    for (const r of refs) assert.equal((await fetch(base + r)).status, 200, r);
  }
  const man = await (await fetch(base + 'manifest.webmanifest')).json();
  assert.equal(man.name, 'Trajet');
  for (const i of man.icons) assert.equal((await fetch(base + i.src)).status, 200, i.src);
  assert.ok(man.icons.some(i => i.purpose === 'maskable'));
});

test('"Add Trajet to your home screen" gives iPhone and Android steps; Android gets a one-tap install button', async () => {
  const { page, ctx } = await open();
  const d = page.locator('#install');
  assert.equal(await d.evaluate(e => e.open), false, 'folded by default');
  await (await reveal(page, '#install summary')).click();
  const t = await d.innerText();
  assert.match(t, /iPhone\s+Open this page in Safari\s+Tap Share\s+Tap Add to Home Screen/);
  assert.match(t, /Android\s+Open this page in Chrome\s+Tap the ⋮ menu\s+Tap Add to Home screen/);
  assert.equal(await page.locator('#install li').count(), 6, 'three short steps each, on a computer');
  assert.equal(await page.locator('#installBtn').isVisible(), false, 'no button until the browser offers install');
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' });
    dispatchEvent(e);
  });
  assert.equal(await page.locator('#installBtn').isVisible(), true);
  assert.equal(await page.locator('#instAnd').isVisible(), false, 'the one-tap button replaces the Android steps');
  await (await reveal(page, '#installBtn')).click();
  assert.equal(await page.evaluate(() => window.__prompted), true);
  await page.waitForFunction(() => document.getElementById('installBtn').hidden);
  await ctx.close();
});

test('home-screen steps: only your own phone\'s, short, in French too; the alerts link opens them', async () => {
  for (const [ua, show, hide] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1', '#instIOS', '#instAnd'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', '#instAnd', '#instIOS']]) {
    const ctx = await browser.newContext({ userAgent: ua, viewport: { width: 393, height: 793 } });
    const page = await ctx.newPage();
    await page.route(u => !u.href.startsWith(base), r => r.abort());
    await page.goto(base + '#install');
    assert.equal(await page.locator('#install').evaluate(e => e.open), true, 'a link to #install opens the steps');
    assert.equal(await page.locator(show).isVisible(), true, show);
    assert.equal(await page.locator(hide).isVisible(), false, hide);
    assert.equal(await page.locator(show + ' li').count(), 3);
    await ctx.close();
  }
  const ctx = await browser.newContext({ locale: 'fr-CA', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base + '#install');
  const t = await page.locator('#install').innerText();
  assert.match(t, /Ajouter Trajet à ton écran d’accueil[\s\S]*Ouvre cette page dans Safari[\s\S]*Touche Partager[\s\S]*Touche Sur l’écran d’accueil/);
  await ctx.close();
});

test('Daylight Bauhaus: the wordmark "trajet" and a black square menu button sit at the top', async () => {
  const { page, ctx } = await open();
  assert.equal(await page.locator('h1').evaluate(h => h.innerText.trim().split(/\s/)[0]), 'trajet');
  const m = await page.locator('#menuBtn').boundingBox(), h = await page.locator('h1').boundingBox();
  assert.ok(m.width >= 44 && m.height >= 44, 'menu is a 44 px target');
  assert.ok(Math.abs((m.y + m.height / 2) - (h.y + h.height / 2)) < 12 && m.x > h.x, 'on the same line, menu on the right');
  assert.equal(await page.locator('#menuBtn').evaluate(b => [getComputedStyle(b).backgroundColor, getComputedStyle(b).borderRadius]).then(String), 'rgb(20, 20, 20),0px');
  await ctx.close();
});

test('KAN-18: the destination suggestions pop over the rest of the page', async () => {
  const { page, ctx } = await open();
  await page.locator('#to').fill('ber');
  await page.locator('#sugg li').first().waitFor();
  // check points across the list, including over the buttons right under the search box
  const hits = await page.evaluate(() => {
    const r = document.getElementById('sugg').getBoundingClientRect(), out = [];
    for (const fx of [0.1, 0.3, 0.5, 0.9]) for (const fy of [0.2, 0.5, 0.8]) {
      const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      out.push(!!el?.closest('#sugg'));
    }
    return out;
  });
  assert.ok(hits.every(Boolean), `covered at ${hits.map((h, i) => h ? '' : i).filter(String)}`);
  await ctx.close();
});

test('KAN-14: privacy names the web host and links its privacy policy', async () => {
  const { page, ctx } = await open();
  await (await reveal(page, '#privacy > summary')).click();
  assert.match(await page.locator('#hostLine').innerText(), /hosted by GitHub Pages/);
  assert.match(await page.locator('#hostLine a').getAttribute('href'), /^https:\/\/docs\.github\.com\/.*privacy/);
  await ctx.close();
});

test('KAN-33: Help & FAQ page: linked from the app, has every section, links back, keeps the credits', async () => {
  const { page, ctx } = await open();
  await (await reveal(page, '#faqlink')).click();
  await page.waitForURL(/faq\.html$/);
  for (const id of ['features', 'icons', 'progress', 'report', 'idea', 'privacy', 'credits']) assert.equal(await page.locator('#' + id).count(), 1, id);
  assert.equal(await page.locator('nav.toc a').count(), 8);
  assert.equal(await page.locator('nav.toc a[href="about.html"]').count(), 1, 'links to the landing page');
  await openAll(page);   // questions open with a tap: read every answer
  const t = await page.locator('body').innerText();
  assert.match(t, /We're in alpha\./);
  for (const c of ['Transitous', 'MOTIS', 'Adresses Québec', 'CC BY 4.0', 'Photon', 'OpenStreetMap', 'MIT license']) assert.ok(t.includes(c), c);
  assert.match(t, /Add a stop/); assert.match(t, /Share this route/);
  assert.match(t, /Checked at every change[\s\S]*to save your battery[\s\S]*web app can’t run in the background/, 'TRAJ-48, with its iPhone limit');
  assert.match(t, /Plan B[\s\S]*Google Maps, Apple Maps or Waze/, 'TRAJ-40');
  assert.match(t, /What the icons mean/); assert.match(t, /Stairs up[\s\S]*top right/); assert.match(t, /♿/);
  const small = await page.evaluate(() => [...document.querySelectorAll('nav.toc a,a.back')].filter(e => e.getBoundingClientRect().height < 44).length);
  assert.equal(small, 0, 'tap targets at least 44 px');
  await page.locator('a.back').click();
  await page.locator('#goBtn').waitFor();
  await ctx.close();
});

const openAll = page => page.evaluate(() => document.querySelectorAll('details.q').forEach(d => { d.open = true; }));

// Text in the page that has no French: every bit of writing must sit inside an element that carries data-fr
// (the logo's "Trajet alpha" is a name, and the FR/EN switch names the other language).
const untranslated = page => page.evaluate(() => {
  const out = [], w = document.createTreeWalker(document.querySelector('.wrap'), NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const t = n.textContent.trim();
    if (/[A-Za-z]/.test(t) && !n.parentElement.closest('[data-fr],h1,#langBtn')) out.push(t);
  }
  return out;
});

test("Help & FAQ in Quebec French: follows the app's language, nothing left in English, FR/EN switch", async () => {
  const ctx = await browser.newContext({ locale: 'fr-CA', viewport: { width: 393, height: 793 } });
  const page = await ctx.newPage();
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base + 'faq.html');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.equal(await page.title(), 'Trajet · Aide et FAQ');
  assert.match(await page.locator('meta[name=description]').getAttribute('content'), /^Aide et FAQ de Trajet/);
  await openAll(page);
  const t = await page.locator('body').innerText();
  assert.match(t, /‹ Retour à Trajet/);
  assert.match(t, /On est en alpha\./);
  assert.match(t, /touche ＋ Ajouter un arrêt/, "the app's own French button names");
  assert.match(t, /Touche ↗ Partager ce trajet/);
  assert.match(t, /Escaliers qui montent[\s\S]*vers le haut à droite/);
  assert.match(t, /« Un bogue\? Une idée\? »/);
  assert.match(t, /Vérifié à chaque changement[\s\S]*ménager ta batterie[\s\S]*ne peut pas tourner en arrière-plan/);
  assert.doesNotMatch(t, /\b(How do I|Report a bug|Turn left|Tap|your)\b/);
  assert.deepEqual(await untranslated(page), []);
  for (const c of ['Transitous', 'MOTIS', 'Adresses Québec', 'CC BY 4.0', 'Photon', 'OpenStreetMap', 'licence MIT']) assert.ok(t.includes(c), c);
  const b = page.locator('#langBtn');
  assert.equal(await b.innerText(), 'EN');
  assert.ok((await b.boundingBox()).height >= 44, 'tap target at least 44 px');
  await b.click();
  assert.equal(await page.locator('#about h2').innerText(), 'Help & FAQ');
  assert.equal(await page.title(), 'Trajet · Help & FAQ');
  assert.equal(await b.innerText(), 'FR');
  // the choice is the app's: it carries over to the app and back
  await page.goto(base);
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Find quickest route');
  await (await reveal(page, '#langBtn')).click();
  await page.goto(base + 'faq.html');
  assert.equal(await page.locator('#about h2').innerText(), 'Aide et FAQ');
  await ctx.close();
});

test('roadmap in Quebec French too: same switch, nothing left in English, and "Now" lists what shipped', async () => {
  const ctx = await browser.newContext({ locale: 'fr-CA', viewport: { width: 393, height: 793 } });
  const page = await ctx.newPage();
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base + 'roadmap.html');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.equal(await page.title(), 'Trajet · Feuille de route');
  const t = await page.locator('#roadmap').innerText();
  assert.match(t, /^Feuille de route/);
  assert.match(t, /On est en alpha\./);
  assert.match(t, /anglais et français, alertes de trajet sur ton téléphone, vue expert/);
  assert.match(t, /App iPhone[\s\S]*D’autres villes du Québec[\s\S]*Les grandes villes partout au Canada/);
  assert.match(t, /PLUS TARD\s+Une version simple pour les automobilistes\./);
  assert.deepEqual(await untranslated(page), []);
  await (await reveal(page, '#langBtn')).click();
  assert.match(await page.locator('#roadmap').innerText(), /English and French, trip alerts on your phone, expert view/);
  await page.locator('a.back').click();
  await page.locator('#goBtn').waitFor();
  assert.equal(await page.locator('#goBtn').getAttribute('aria-label'), 'Find quickest route', 'the app follows the switch');
  await ctx.close();
});

test('privacy: location is read once at each planned change, not tracked; bug reports go to the private Jotform form (EN and FR, and in the page itself)', async () => {
  const html = await (await fetch(base)).text();
  const rep = html.slice(html.indexOf('<li id="privReports">'), html.indexOf('</li>', html.indexOf('<li id="privReports">')));
  assert.match(rep, /private form on <b>Jotform<\/b>/, 'even before the app starts');
  assert.doesNotMatch(rep, /public/);
  assert.doesNotMatch(html, /to notice when you're ahead of schedule/);
  const { page, ctx } = await open();
  await (await reveal(page, '#privacy > summary')).click();
  const t = await page.locator('#privacy').innerText();
  assert.match(t, /While you follow a trip, Trajet doesn't track you\. It reads your location once at each planned change/);
  assert.match(t, /Bug reports[\s\S]*private form on Jotform/);
  await (await reveal(page, '#langBtn')).click();
  const f = await page.locator('#privacy').innerText();
  assert.match(f, /Trajet ne te suit pas à la trace\. Il lit ta position une fois à chaque changement prévu/);
  assert.match(f, /formulaire privé sur Jotform/);
  await ctx.close();
});

test('French speaks to you with "tu" everywhere: no "vous", "votre" or "vos" in the app, FAQ, roadmap or landing page', async () => {
  const words = /\b(vous|votre|vos|veuillez)\b/i;
  for (const f of ['index.html', 'faq.html', 'roadmap.html', 'about.html', 'pages.js', 'sw.js']) {
    const src = await readFile(ROOT + f, 'utf8');
    const hit = src.split('\n').findIndex(l => words.test(l));
    assert.equal(hit, -1, `${f} line ${hit + 1}: ${hit >= 0 ? src.split('\n')[hit].match(words)[0] : ''}`);
  }
  for (const path of ['', 'faq.html', 'roadmap.html', 'about.html']) {
    const ctx = await browser.newContext({ locale: 'fr-CA' });
    const page = await ctx.newPage();
    await page.route(u => !u.href.startsWith(base), r => r.abort());
    await page.goto(base + path);
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    const t = await page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[placeholder],[aria-label],[title]')].map(e => [e.placeholder, e.ariaLabel, e.title].join(' ')).join(' '));
    assert.doesNotMatch(t, words, path || 'index.html');
    await ctx.close();
  }
});
