// The in-app bug report / feature idea form.  Run:  npm test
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

async function open() {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], opened = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.exposeFunction('__open', u => opened.push(u));
  await page.addInitScript(() => { window.open = u => { window.__open(u); return null; }; });
  await page.goto(base);
  await page.locator('#feedback > summary').click();   // the form is folded by default
  return { page, ctx, errors, opened };
}
const settle = p => p.waitForTimeout(50);

test('Button stays disabled until there is a title', async () => {
  const { page, ctx, opened } = await open();
  assert.equal(await page.locator('#fbGo').isDisabled(), true);
  await page.locator('#fbTitle').fill('   ');
  assert.equal(await page.locator('#fbGo').isDisabled(), true);
  await page.locator('#fbTitle').fill('Map is blank');
  assert.equal(await page.locator('#fbGo').isDisabled(), false);
  assert.deepEqual(opened, []);
  await ctx.close();
});

test('Bug report opens the bug form with title and details filled in, no device info by default', async () => {
  const { page, ctx, errors, opened } = await open();
  await page.locator('#fbTitle').fill('747 bus missing');
  await page.locator('#fbBody').fill('From Berri-UQAM at 8:10 & it said "walk" — ?');
  await page.locator('#fbGo').click(); await settle(page);
  assert.equal(opened.length, 1);
  const u = new URL(opened[0]);
  assert.equal(u.origin + u.pathname, 'https://github.com/valeriapetit/trajet/issues/new');
  assert.equal(u.searchParams.get('template'), 'bug_report.yml');
  assert.equal(u.searchParams.get('title'), '[Bug] 747 bus missing');
  assert.equal(u.searchParams.get('details'), 'From Berri-UQAM at 8:10 & it said "walk" — ?');
  assert.equal(u.searchParams.has('device'), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Feature idea uses the feature form and changes the labels', async () => {
  const { page, ctx, opened } = await open();
  await page.locator('#feedback [data-k="feature"]').click();
  assert.equal(await page.locator('#feedback [data-k="feature"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#fbTitleL').innerText(), /idea/i);
  await page.locator('#fbTitle').fill('Disruption alerts');
  await page.locator('#fbGo').click(); await settle(page);
  const u = new URL(opened[0]);
  assert.equal(u.searchParams.get('template'), 'feature_request.yml');
  assert.equal(u.searchParams.get('title'), '[Idea] Disruption alerts');
  await ctx.close();
});

test('Device info is shown before sending and only added when ticked', async () => {
  const { page, ctx, opened } = await open();
  assert.equal(await page.locator('#fbDevTxt').isHidden(), true);
  await page.locator('#fbDev').check();
  const shown = await page.locator('#fbDevTxt').innerText();
  assert.match(shown, /Trajet alpha/);
  assert.doesNotMatch(shown, /-?\d+\.\d{3,}, ?-?\d+\.\d{3,}/, 'no coordinates');
  await page.locator('#fbTitle').fill('x');
  await page.locator('#fbGo').click(); await settle(page);
  assert.equal(new URL(opened[0]).searchParams.get('device'), shown);
  await ctx.close();
});

test('Very long reports are trimmed to fit in a GitHub link', async () => {
  const { page, ctx, opened } = await open();
  await page.locator('#fbTitle').fill('t'.repeat(120));
  await page.locator('#fbBody').fill('é'.repeat(4000));
  await page.locator('#fbDev').check();
  await page.locator('#fbGo').click(); await settle(page);
  assert.ok(opened[0].length < 8000, `URL is ${opened[0].length} chars`);
  await ctx.close();
});

test('Email link stays hidden while no email is set', async () => {
  const { page, ctx } = await open();
  assert.equal(await page.locator('#fbMail').isHidden(), true);
  await ctx.close();
});
