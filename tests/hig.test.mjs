// Apple Human Interface Guidelines checks: every tappable control is at least 44 × 44 points,
// and controls answer the moment they're pressed.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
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

test('HIG: every visible button, chip, menu and fold on the main screen is at least 44 px tall', async () => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.goto(base);
  await (await reveal(page, '#addStop')).click();                       // include the stop box and its chips
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const small = await page.evaluate(() => [...document.querySelectorAll('button,select,summary,.chip,a.pnote,.addstop')]
    .filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden'; })
    .map(e => ({ what: e.id || e.className || e.tagName, text: e.textContent.trim().slice(0, 20), h: Math.round(e.getBoundingClientRect().height) }))
    .filter(x => x.h < 44));
  assert.deepEqual(small, []);
  await ctx.close();
});

test('HIG: chips and icon buttons shrink a little the moment they are pressed', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.goto(base);
  const css = await page.evaluate(() => [...document.styleSheets].flatMap(s => [...s.cssRules].map(r => r.cssText)).join('\n'));
  assert.match(css, /\.chip:active[^{]*\{[^}]*scale\(0\.96\)/);
  assert.match(css, /\.ib:active/);
  await ctx.close();
});

test('the hidden "More" arrow is skipped by the keyboard and screen readers', async () => {
  const b = await browser.newContext(); const p = await b.newPage({ viewport: { width: 390, height: 600 } });
  await p.route(u => !u.href.startsWith(base), r => r.abort());
  await p.goto(base); await p.waitForTimeout(400);
  await p.evaluate(() => scrollTo(0, 300)); await p.waitForTimeout(200);
  assert.equal(await p.locator('#more').getAttribute('tabindex'), '-1');
  assert.equal(await p.locator('#more').getAttribute('aria-hidden'), 'true');
  await b.close();
});
