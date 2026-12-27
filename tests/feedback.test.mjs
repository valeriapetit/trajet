// The in-app bug report / feature idea form.  Run:  npm test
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

async function open({ app = false } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], opened = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.exposeFunction('__open', u => opened.push(u));
  await page.addInitScript(() => { window.open = u => { window.__open(u); return null; }; });
  await page.addInitScript(() => { window.__posts = []; window.__trajetPost = (u, o) => { if (window.__failPost) return Promise.reject(new TypeError('offline')); window.__posts.push([u, o.body.toString()]); return Promise.resolve(); }; });
  await page.goto(app ? base : base + '?gh=1');
  await (await reveal(page, '#feedback > summary')).click();   // the form is folded by default
  return { page, ctx, errors, opened };
}
const settle = p => p.waitForTimeout(50);

test('Button stays disabled until something is written', async () => {
  const { page, ctx, opened } = await open();
  assert.equal(await page.locator('#fbGo').isDisabled(), true);
  await (await reveal(page, '#fbBody')).fill('   ');
  assert.equal(await page.locator('#fbGo').isDisabled(), true);
  await (await reveal(page, '#fbBody')).fill('Map is blank');
  assert.equal(await page.locator('#fbGo').isDisabled(), false);
  assert.deepEqual(opened, []);
  await ctx.close();
});

test('GitHub fallback: bug report opens the bug form, title from the first line, no device info by default', async () => {
  const { page, ctx, errors, opened } = await open();
  await (await reveal(page, '#fbBody')).fill('747 bus missing\nFrom Berri-UQAM at 8:10 & it said "walk" — ?');
  await (await reveal(page, '#fbGo')).click(); await settle(page);
  assert.equal(opened.length, 1);
  const u = new URL(opened[0]);
  assert.equal(u.origin + u.pathname, 'https://github.com/valeriapetit/trajet/issues/new');
  assert.equal(u.searchParams.get('template'), 'bug_report.yml');
  assert.equal(u.searchParams.get('title'), '[Bug] 747 bus missing');
  assert.equal(u.searchParams.get('details'), '747 bus missing\nFrom Berri-UQAM at 8:10 & it said "walk" — ?');
  assert.equal(u.searchParams.has('device'), false);
  assert.match(u.searchParams.get('version'), /^alpha \d+\.\d+$/, 'version always included');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Feature idea uses the feature form and changes the labels', async () => {
  const { page, ctx, opened } = await open();
  await (await reveal(page, '#feedback [data-k="feature"]')).click();
  assert.equal(await page.locator('#feedback [data-k="feature"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#fbBodyL').innerText(), /like Trajet to do/i);
  await (await reveal(page, '#fbBody')).fill('Disruption alerts');
  await (await reveal(page, '#fbGo')).click(); await settle(page);
  const u = new URL(opened[0]);
  assert.equal(u.searchParams.get('template'), 'feature_request.yml');
  assert.equal(u.searchParams.get('title'), '[Idea] Disruption alerts');
  await ctx.close();
});

test('Device info is shown before sending and only added when ticked', async () => {
  const { page, ctx, opened } = await open();
  assert.equal(await page.locator('#fbDevTxt').isHidden(), true);
  await (await reveal(page, '#fbDev')).check();
  const shown = await page.locator('#fbDevTxt').innerText();
  assert.match(shown, /Trajet alpha/);
  assert.doesNotMatch(shown, /-?\d+\.\d{3,}, ?-?\d+\.\d{3,}/, 'no coordinates');
  await (await reveal(page, '#fbBody')).fill('x');
  await (await reveal(page, '#fbGo')).click(); await settle(page);
  assert.equal(new URL(opened[0]).searchParams.get('device'), shown);
  await ctx.close();
});

test('Very long reports are trimmed to fit in a GitHub link', async () => {
  const { page, ctx, opened } = await open();
  await (await reveal(page, '#fbBody')).fill('é'.repeat(4000));
  await (await reveal(page, '#fbDev')).check();
  await (await reveal(page, '#fbGo')).click(); await settle(page);
  assert.ok(opened[0].length < 8000, `URL is ${opened[0].length} chars`);
  await ctx.close();
});

test('while no Jira help desk is set, reports go to GitHub and privacy says so', async () => {
  const { page, ctx } = await open();
  assert.equal(await page.locator('#fbGo').innerText(), 'Continue on GitHub');
  assert.match(await page.locator('#privReports').textContent(), /GitHub/);
  await ctx.close();
});

test('once the Jira help desk is set, reports go only there as a pre-filled email', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], opened = [];
  page.on('pageerror', e => errors.push(e.message));
  // serve the app with a help desk address filled in (encoded the way the code comment says)
  const code = Buffer.from('support@trajet-alpha.atlassian.net'.split('').reverse().join('')).toString('base64');
  await page.route(u => u.href.startsWith(base), async r => {
    const html = (await readFile(ROOT + 'index.html', 'utf8')).replace("jira:''", `jira:'${code}'`).replace(/jotform:'\d+'/, "jotform:''");
    r.fulfill({ body: html, contentType: 'text/html' });
  });
  await page.route(u => !u.href.startsWith(base) && !u.href.startsWith('mailto:'), r => r.abort());
  await page.exposeFunction('__open', u => opened.push(u));
  await page.addInitScript(() => { window.open = u => { window.__open(u); return null; }; });
  await page.goto(base);
  await (await reveal(page, '#feedback > summary')).click();
  assert.equal(await page.locator('#fbGo').innerText(), 'Send');
  assert.match(await page.locator('#fbNote').innerText(), /private Jira help desk/);
  assert.match(await page.locator('#privReports').textContent(), /Nothing goes to GitHub/);
  assert.equal((await page.content()).includes('support@trajet-alpha'), false, 'address not in the page as plain text');
  await (await reveal(page, '#fbBody')).fill('Map is blank\n' + 'x'.repeat(3000));
  const mails = [];
  await page.exposeFunction('__mail', u => mails.push(u));
  await page.evaluate(() => { window.__trajetMail = u => window.__mail(u); });
  await (await reveal(page, '#fbGo')).click(); await page.waitForTimeout(50);
  const href = mails[0];
  assert.deepEqual(opened, [], 'nothing opened on GitHub');
  assert.ok(href && href.startsWith('mailto:support@trajet-alpha.atlassian.net?'), `mailto link (${String(href).slice(0, 60)})`);
  const u = new URL(href);
  assert.equal(u.searchParams.get('subject'), 'Trajet [Bug] Map is blank');
  assert.ok(u.searchParams.get('body').length < 1900, 'body capped');
  assert.match(u.searchParams.get('body'), /\n\nTrajet version: alpha \d+\.\d+$/, 'version kept at the end even when the body is cut');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the app version shows at the bottom of the page and matches what reports send', async () => {
  const { page, ctx, opened } = await open();
  const shown = (await page.locator('#ver').innerText()).trim();
  assert.match(shown, /^Trajet alpha \d+\.\d+$/);
  const box = await page.locator('#ver').boundingBox();
  const madeBy = await page.locator('#madeBy').boundingBox();
  assert.ok(box.y > madeBy.y, 'below the credit line');
  await (await reveal(page, '#fbBody')).fill('x');
  await (await reveal(page, '#fbGo')).click(); await page.waitForTimeout(50);
  assert.equal('Trajet ' + new URL(opened[0]).searchParams.get('version'), shown);
  await ctx.close();
});

test('in-app: one box and Send, the report goes straight to the form with the version, no login, nothing opened', async () => {
  const { page, ctx, errors, opened } = await open({ app: true });
  assert.equal(await page.locator('#fbTitle').count(), 0, 'no separate title box');
  assert.equal(await page.locator('#fbGo').innerText(), 'Send');
  assert.match(await page.locator('#fbNote').innerText(), /No account|private tracker/);
  await (await reveal(page, '#feedback [data-k="feature"]')).click();
  await (await reveal(page, '#fbBody')).fill('Recommend a song for the walk');
  await (await reveal(page, '#fbGo')).click();
  await page.waitForFunction(() => /Sent/.test(document.getElementById('fbNote').innerText));
  const posts = await page.evaluate(() => window.__posts);
  assert.equal(posts.length, 1);
  assert.equal(posts[0][0], 'https://submit.jotform.com/submit/263438657017059/');
  const b = new URLSearchParams(posts[0][1]);
  assert.equal(b.get('formID'), '263438657017059');
  assert.equal(b.get('q2_textbox0'), 'Idea');
  assert.equal(b.get('q3_textarea1'), 'Recommend a song for the walk');
  assert.match(b.get('q4_textbox2'), /^alpha \d+\.\d+$/);
  assert.equal(b.get('q5_textarea3'), '', 'no device info unless ticked');
  assert.equal(await page.locator('#fbBody').inputValue(), '', 'box cleared');
  assert.deepEqual(opened, []);
  assert.match(await page.locator('#privReports').textContent(), /Jotform[\s\S]*Jira/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('in-app: a second report within 20 s is held back (spam guard)', async () => {
  const { page, ctx } = await open({ app: true });
  for (const m of ['one', 'two']) { await (await reveal(page, '#fbBody')).fill(m); await (await reveal(page, '#fbGo')).click(); await page.waitForTimeout(80); }
  assert.equal((await page.evaluate(() => window.__posts)).length, 1);
  assert.match(await page.locator('#fbNote').innerText(), /wait a moment/);
  assert.equal(await page.locator('#fbBody').inputValue(), 'two', 'text kept');
  await ctx.close();
});

test('in-app: the hidden bot field drops the report quietly', async () => {
  const { page, ctx } = await open({ app: true });
  await page.evaluate(() => { document.getElementById('fbHp').value = 'http://spam'; });
  await (await reveal(page, '#fbBody')).fill('buy stuff'); await (await reveal(page, '#fbGo')).click(); await page.waitForTimeout(80);
  assert.equal((await page.evaluate(() => window.__posts)).length, 0);
  await ctx.close();
});

test('in-app: if sending fails, the text stays and a GitHub link is offered', async () => {
  const { page, ctx } = await open({ app: true });
  await page.evaluate(() => { window.__failPost = true; });
  await (await reveal(page, '#fbBody')).fill('Map is blank'); await (await reveal(page, '#fbGo')).click(); await page.waitForTimeout(80);
  assert.match(await page.locator('#fbNote').innerText(), /Couldn't send/);
  const href = await page.locator('#fbNote a').getAttribute('href');
  assert.match(href, /^https:\/\/github\.com\/.+\/issues\/new\?/);
  assert.equal(await page.locator('#fbBody').inputValue(), 'Map is blank');
  assert.equal(await page.locator('#fbGo').isDisabled(), false);
  await ctx.close();
});
