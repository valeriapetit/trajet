// Crash reports: one-tap report to Jira through the Jotform form.  Run:  npm test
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
  server = http.createServer(async (req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html', 'utf8')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function open(ctx) {
  const page = await ctx.newPage();
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.addInitScript(() => { window.__posts = []; window.__trajetPost = (u, o) => { window.__posts.push([u, o.body.toString()]); return Promise.resolve(); }; });
  await page.goto(base);
  return page;
}
const boom = (page, msg) => page.evaluate(m => setTimeout(() => { throw new Error(m); }), msg);

test('A crash offers a one-tap report that holds no personal details', async () => {
  const ctx = await browser.newContext(); const page = await open(ctx);
  assert.equal(await page.locator('#crash').isVisible(), false);
  await (await reveal(page, '#feedback > summary')).click();
  await boom(page, 'Cannot read x near 45.501234,-73.567890 for me@example.com, call 514 555-0199 or +1 (438) 555 0123');
  await page.locator('#crash').waitFor();
  assert.equal(await page.evaluate(() => window.__posts.length), 0, 'nothing is sent before the tap');
  assert.equal(await page.locator('#crashPriv').innerText(), 'Emails, phone numbers and locations are removed before anything is sent.');
  await page.locator('#crashGo').click();
  await page.waitForFunction(() => window.__posts.length === 1);
  const body = new URLSearchParams((await page.evaluate(() => window.__posts[0]))[1]);
  const all = [...body.values()].join('\n');
  assert.equal(body.get('q2_textbox0'), 'Crash');
  assert.match(all, /Crash in Trajet alpha/);
  assert.match(all, /Cannot read x/);
  assert.match(all, /tap feedback|tap summary/);
  assert.match(all, /Browser: /);
  assert.doesNotMatch(all, /45\.501234|73\.567890|example\.com|555-0199|555 0123|\(438\)/);
  await page.locator('#crashTxt', { hasText: 'Thanks' }).waitFor();
  // the same crash isn't offered again today on this phone
  await page.reload(); await boom(page, 'Cannot read x near 45.501234,-73.567890 for me@example.com, call 514 555-0199 or +1 (438) 555 0123');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#crash').isVisible(), false);
  await ctx.close();
});

test('Network failures and "Not now" stay quiet', async () => {
  const ctx = await browser.newContext(); const page = await open(ctx);
  await page.evaluate(() => { Promise.reject(new TypeError('Failed to fetch')); });
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#crash').isVisible(), false);
  await boom(page, 'Real bug');
  await page.locator('#crash').waitFor();
  await page.locator('#crashX').click();
  assert.equal(await page.locator('#crash').isVisible(), false);
  assert.equal(await page.evaluate(() => window.__posts.length), 0);
  await ctx.close();
});

test('the crash prompt says what is removed, in French on a French phone', async () => {
  const ctx = await browser.newContext({ locale: 'fr-CA' }); const page = await open(ctx);
  await boom(page, 'Cannot read y');
  await page.locator('#crash').waitFor();
  assert.equal(await page.locator('#crashPriv').innerText(), 'On retire courriels, numéros de téléphone et lieux avant tout envoi.');
  assert.match(await page.locator('#crashTxt').innerText(), /Oups, quelque chose a planté/);
  assert.equal(await page.locator('#crashGo').innerText(), 'Envoyer');
  assert.equal(await page.locator('#crashX').innerText(), 'Pas maintenant');
  await ctx.close();
});

test('TRAJ-47: opening the app right after a followed trip ended does not crash (the 👍 👎 row needs the version at startup)', async () => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.addInitScript(() => {
    const now = Date.now();
    localStorage.setItem('ride', JSON.stringify({ key: 'k', steps: '', to: 'Atwater Market', leaveBy: now - 40 * 60000, end: now - 60000, legs: [] }));
  });
  await page.goto(base);
  await page.waitForTimeout(300);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator('#crash').isVisible(), false, 'no crash card');
  assert.match(await page.locator('#ride').innerText(), /How was Trajet on this trip\?/, 'the 👍 👎 question shows');
  await ctx.close();
});
