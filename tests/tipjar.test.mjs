// Robustness tests for the tip jar and the Interac e-Transfer button.
// Run:  node --test tests/
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium).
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
    try {
      const html = await readFile(ROOT + 'index.html');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    } catch { res.writeHead(500).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

/** A fresh page with the network cut off (no fonts, no geocoders) and clipboard allowed or not. */
async function open({ clipboard = true } = {}) {
  const ctx = await browser.newContext({ permissions: clipboard ? ['clipboard-read', 'clipboard-write'] : [] });
  if (!clipboard) await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base);
  await (await reveal(page, '#tipOpen')).click();   // the tip jar opens in its own sheet
  await page.waitForFunction(() => document.getElementById('tipSheet').getAnimations().every(x => x.playState !== 'running'));   // let it finish sliding up
  return { page, ctx, errors };
}
const text = (p, sel) => p.locator(sel).innerText();
/** Waits up to 2 s for an element's text to match (copying is asynchronous). */
const until = (p, sel, re) => p.waitForFunction(([s, src]) => new RegExp(src, 'i').test(document.querySelector(s)?.innerText || ''), [sel, re.source], { timeout: 2000 })
  .then(() => true, () => false);
const decodedMail = p => p.evaluate(() => {
  const s = document.documentElement.innerHTML.match(/etransferCode:'([^']*)'/)[1];
  return atob(s).split('').reverse().join('');
});

test('Interac button opens and closes the e-Transfer panel, and says so to screen readers', async () => {
  const { page, ctx, errors } = await open();
  const btn = page.locator('#payET');
  assert.equal(await page.locator('#etp').isHidden(), true);
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');
  await btn.click();
  assert.equal(await page.locator('#etp').isVisible(), true);
  assert.equal(await btn.getAttribute('aria-expanded'), 'true');
  await btn.click();
  assert.equal(await page.locator('#etp').isHidden(), true);
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Interac button survives 25 rapid clicks and ends in a consistent state', async () => {
  const { page, ctx, errors } = await open();
  for (let i = 0; i < 25; i++) await page.locator('#payET').click({ delay: 0 });
  const hidden = await page.locator('#etp').isHidden();
  assert.equal(hidden, false, 'odd number of clicks leaves it open');
  assert.equal(await page.locator('#payET').getAttribute('aria-expanded'), String(!hidden));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Interac button works from the keyboard (Enter and Space)', async () => {
  const { page, ctx } = await open();
  await page.locator('#payET').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#etp').isVisible(), true);
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#etp').isHidden(), true);
  await ctx.close();
});

test('e-Transfer address stays masked in the page until asked for', async () => {
  const { page, ctx } = await open();
  const mail = await decodedMail(page);
  assert.ok(mail.includes('@'), 'encoded address decodes to an email');
  assert.equal((await page.content()).includes(mail), false, 'address not in the HTML as plain text');
  await page.locator('#payET').click();
  assert.notEqual(await text(page, '#etMail'), mail);
  await page.locator('#cpMail').click();                 // "Show"
  assert.equal(await text(page, '#etMail'), mail);
  await ctx.close();
});

test('Copy puts the exact address on the clipboard', async () => {
  const { page, ctx } = await open();
  const mail = await decodedMail(page);
  await page.locator('#payET').click();
  await page.locator('#cpMail').click();                 // Show
  await page.locator('#cpMail').click();                 // Copy
  assert.ok(await until(page, '#cpMail', /Copied/), 'label says Copied');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), mail);
  await ctx.close();
});

test('Copy without clipboard access selects the address so it can be copied by hand', async () => {
  const { page, ctx, errors } = await open({ clipboard: false });
  const mail = await decodedMail(page);
  await page.locator('#payET').click();
  await page.locator('#cpMail').click();
  await page.locator('#cpMail').click();
  assert.ok(await until(page, '#cpMail', /hold to copy|select/), 'label explains how to copy by hand');
  assert.equal(await page.evaluate(() => String(getSelection())), mail);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Copy label does not flicker back early after several quick copies', async () => {
  const { page, ctx } = await open();
  await page.locator('#payET').click();
  await page.locator('#cpMail').click();
  await page.locator('#cpMail').click();
  await page.waitForTimeout(1500);
  await page.locator('#cpMail').click();                 // second copy 1.5 s later
  await page.waitForTimeout(1500);                       // first timer would fire now
  assert.ok(await until(page, '#cpMail', /Copied/), 'still says Copied');
  await ctx.close();
});

test('Amount chips update the Interac amount and mark the pressed chip', async () => {
  const { page, ctx } = await open();
  await page.locator('#payET').click();
  assert.equal(await text(page, '#etAmt'), '3$');
  await page.locator('#amts [data-a="5"]').click();
  assert.equal(await text(page, '#etAmt'), '5$');
  assert.equal(await page.locator('#amts [data-a="5"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#amts [data-a="3"]').getAttribute('aria-pressed'), 'false');
  await ctx.close();
});

const custom = [
  // typed        expected Interac amount
  ['7', '7$'],
  ['4.5', '4,50$'],
  ['2.555', '2,56$'],          // rounded to the cent
  ['0', '3$'],                 // not a tip: back to the chosen chip
  ['-5', '3$'],
  ['0.004', '3$'],             // rounds to 0
  ['', '3$'],                  // cleared: back to the chosen chip
  ['1e3', '500$'],             // capped
  ['99999999', '500$'],
];
for (const [typed, want] of custom) {
  test(`Other amount "${typed}" gives ${want}`, async () => {
    const { page, ctx, errors } = await open();
    await page.locator('#payET').click();
    await page.locator('#amtC').fill('9');               // something custom first
    await page.locator('#amtC').fill(typed);
    assert.equal(await text(page, '#etAmt'), want);
    assert.match(await text(page, '#payPP'), /soon|PayPal/);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('Clearing a custom amount re-selects the chip that was chosen before', async () => {
  const { page, ctx } = await open();
  await page.locator('#amts [data-a="5"]').click();
  await page.locator('#amtC').fill('8');
  assert.equal(await page.locator('#amts .chip.on').count(), 0);
  await page.locator('#amtC').fill('');
  assert.equal(await page.locator('#amts [data-a="5"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#payET').click();
  assert.equal(await text(page, '#etAmt'), '5$');
  await ctx.close();
});

test('PayPal is live and opens paypal.me/<handle>/<amount>CAD only when tapped', async () => {
  const { page, ctx } = await open();
  const opened = [];
  await page.exposeFunction('__open', u => opened.push(u));
  await page.evaluate(() => { window.open = u => { window.__open(u); return null; }; });
  assert.equal(await page.locator('#payPP').isDisabled(), false);
  assert.match(await page.locator('#payPP').innerText(), /PayPal 3\$/);
  assert.deepEqual(opened, [], 'nothing opened before a tap');
  await page.locator('#payPP').click(); await page.waitForTimeout(50);
  await page.locator('#amtC').fill('2.555');
  assert.match(await page.locator('#payPP').innerText(), /PayPal 2,56\$/);
  await page.locator('#payPP').click(); await page.waitForTimeout(50);
  assert.deepEqual(opened, ['https://paypal.me/valeriapetit/3CAD', 'https://paypal.me/valeriapetit/2.56CAD']);
  await ctx.close();
});

test('the PayPal handle and paypal.me link are not in the served HTML', async () => {
  const html = await (await fetch(base)).text();
  assert.equal(/paypal\.me\/[a-z0-9]/i.test(html), false, 'no paypal.me/<handle> link');
  // The same name is the GitHub username: it must not appear in plain text anywhere in the page either.
  assert.equal(/valeriapetit/i.test(html), false, 'username/handle only appears encoded');
  assert.ok(html.includes("paypalCode:'dGl0ZXBhaXJlbGF2'"), 'stored encoded');
});

test('a missing or broken PayPal code turns the button off ("soon")', async () => {
  const { page, ctx, errors } = await open();
  for (const code of ['', '%%bad%%', btoa('moc.liam@sey')]) {   // last one decodes to an email, not a handle
    await page.evaluate(c => window.__trajetTip.set({ paypalCode: c }), code);
    assert.equal(await page.locator('#payPP').isDisabled(), true, `off for ${JSON.stringify(code)}`);
    assert.match(await page.locator('#payPP').innerText(), /soon/i);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('"Not connected yet" note is hidden while e-Transfer works', async () => {
  const { page, ctx } = await open();
  const mail = await decodedMail(page);
  if (/example\.com$/.test(mail)) return;                 // demo address: note should show
  assert.equal(await page.locator('.proto').isHidden(), true);
  await ctx.close();
});

test('A broken e-Transfer code disables the button instead of showing a blank address', async () => {
  const { page, ctx, errors } = await open();
  await page.evaluate(() => window.__trajetTip.set({ etransferCode: '%%not base64%%' }));
  assert.equal(await page.locator('#payET').isDisabled(), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('PayPal and Interac sit side by side with the currency note underneath', async () => {
  const { page, ctx } = await open();
  const pp = await page.locator('#payPP').boundingBox(), et = await page.locator('#payET').boundingBox();
  const note = await page.locator('#payNote').boundingBox();
  assert.ok(Math.abs(pp.y - et.y) < 2 && pp.x < et.x, 'same row, PayPal first');
  assert.ok(note.y >= Math.max(pp.y + pp.height, et.y + et.height), 'note below both buttons');
  assert.match(await page.locator('#payNote').innerText(), /In Canada\? Interac e.Transfer is best.*PayPal is for other currencies/s);
  const size = await page.locator('#payNote').evaluate(e => parseFloat(getComputedStyle(e).fontSize));
  assert.ok(size <= 12, `tiny type (${size}px)`);
  await ctx.close();
});

test('tip jar text says it stays free while it costs nothing but time', async () => {
  const { page, ctx } = await open();
  const t = await page.locator('#tip').innerText();
  assert.match(t, /spare time: free, ad-free, no big tech/);
  assert.doesNotMatch(t, /not a coder/);
  assert.match(t, /stays free as long as it costs me nothing but time/);
  assert.ok(t.length < 520, `short copy (${t.length} chars)`);
  await ctx.close();
});

/* simulate leaving Trajet for the payment app and coming back */
const leave = p => p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
const back = p => p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });

test('coming back after tapping PayPal shows a thank-you with 🙏, once', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-15T12:00:00-05:00') });
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base);
  await page.evaluate(() => { window.open = () => null; });
  assert.equal(await page.locator('#thanks').isHidden(), true);
  await (await reveal(page, '#tipOpen')).click();
  await page.locator('#payPP').click();
  await leave(page); await page.clock.fastForward(60000); await back(page);
  assert.equal(await page.locator('#thanks').isVisible(), true);
  assert.match(await page.locator('#thanks').innerText(), /🙏[\s\S]*Thank you!/);
  await page.locator('#thanksX').click();
  await leave(page); await page.clock.fastForward(60000); await back(page);
  assert.equal(await page.locator('#thanks').isHidden(), true, 'not again without a new tap');
  await ctx.close();
});

test('copying the e-Transfer address then coming back also thanks; a quick blink does not', async () => {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-15T12:00:00-05:00') });
  await page.route(u => !u.href.startsWith(base), r => r.abort());
  await page.goto(base);
  await (await reveal(page, '#tipOpen')).click();
  await page.locator('#payET').click(); await page.locator('#cpMail').click(); await page.locator('#cpMail').click();
  await page.waitForFunction(() => /Copied/.test(document.getElementById('cpMail').innerText));
  await leave(page); await page.clock.fastForward(1000); await back(page);
  assert.equal(await page.locator('#thanks').isHidden(), true, 'away 1 s: no thanks yet');
  await leave(page); await page.clock.fastForward(120000); await back(page);
  assert.equal(await page.locator('#thanks').isVisible(), true);
  await page.clock.fastForward(9000);
  assert.equal(await page.locator('#thanks').isHidden(), true, 'hides by itself');
  await ctx.close();
});

test('no thank-you if they never tapped a tip button', async () => {
  const { page, ctx } = await open();
  await leave(page); await page.waitForTimeout(50); await back(page);
  assert.equal(await page.locator('#thanks').isHidden(), true);
  await ctx.close();
});

test('license and fork-notice links still reach GitHub, built from the encoded repo', async () => {
  const { page, ctx } = await open();
  const hrefs = await page.locator('#madeBy a').evaluateAll(as => as.map(a => a.href));
  assert.deepEqual(hrefs, ['https://github.com/valeriapetit/trajet/blob/main/LICENSE', 'https://github.com/valeriapetit/trajet/blob/main/NOTICE.md']);
  await ctx.close();
});

test('the tip jar is in its own sheet: closed at first, opens from the header, closes with ✕, Escape or a tap outside', async () => {
  const { page, ctx, errors } = await open();
  assert.equal(await page.locator('#tipSheet').isVisible(), true);
  await page.locator('#tipClose').click();
  assert.equal(await page.locator('#tipSheet').isVisible(), false);
  assert.equal(await page.locator('#payET').isVisible(), false, 'not on the main screen any more');
  await (await reveal(page, '#tipOpen')).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#tipSheet').isVisible(), false);
  await (await reveal(page, '#tipOpen')).click();
  await page.mouse.click(10, 10);
  assert.equal(await page.locator('#tipSheet').isVisible(), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});
