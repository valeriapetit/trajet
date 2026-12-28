// Trip alerts (Web Push): "Notify me" on a followed trip; leave now, your stop is next, get off here.  Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { NOW, planXp, go } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TYPES = { js: 'text/javascript', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
let server, base, browser;
before(async () => {
  server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname.slice(1), ext = p.split('.').pop();
    if (p && TYPES[ext]) { try { return res.writeHead(200, { 'content-type': TYPES[ext] }).end(await readFile(ROOT + p)); } catch { return res.writeHead(404).end(); } }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(ROOT + 'index.html'));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ channel: 'chromium' });   // the full browser: the lighter headless one always refuses notifications
});
after(async () => { await browser?.close(); server?.close(); });

const ENDPOINT = 'https://web.push.apple.com/QTEST-endpoint';
const KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
async function open({ locale = 'en-US', notify = 'granted', iphoneSafari = false, seen = {} } = {}) {
  const ctx = await browser.newContext({ locale, timezoneId: 'America/Toronto', geolocation: { latitude: 45.527, longitude: -73.549 },
    permissions: ['geolocation', ...(notify === 'granted' ? ['notifications'] : [])],
    ...(iphoneSafari ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1' } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  Object.assign(seen, { posts: [], deletes: [], keys: 0 });
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date(NOW.getTime() - 10 * 60000) });   // 7:50
  await page.addInitScript(([endpoint, iphoneSafari, notify]) => {
    localStorage.setItem('lastTo', JSON.stringify({ lat: 45.4806, lon: -73.5770, name: 'Atwater Market' }));
    window.__perm = []; window.__unsub = 0;
    if (iphoneSafari) { delete window.PushManager; return; }
    if (notify !== 'granted') { Object.defineProperty(Notification, 'permission', { get: () => 'default' }); Notification.requestPermission = () => { window.__perm.push(1); return Promise.resolve('denied'); }; }
    /* the browser's push service can't be reached in a test: a stand-in subscription */
    let sub = null;
    const make = () => ({ endpoint, toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }),
      unsubscribe: async () => { window.__unsub++; sub = null; return true; } });
    PushManager.prototype.getSubscription = async function () { return sub; };
    PushManager.prototype.subscribe = async function (o) { window.__subKey = o.applicationServerKey.length; sub = make(); return sub; };
  }, [ENDPOINT, iphoneSafari, notify]);
  await page.route('**/*', async r => {
    const u = r.request().url(), m = r.request().method();
    if (u.startsWith(base)) return r.continue();
    if (u.includes('/functions/v1/trajet-push')) {
      if (u.endsWith('?key')) { seen.keys++; return r.fulfill({ json: { key: KEY } }); }
      if (m === 'POST') { seen.posts.push(JSON.parse(r.request().postData())); return r.fulfill({ json: { ok: true } }); }
      if (m === 'DELETE') { seen.deletes.push(JSON.parse(r.request().postData())); return r.fulfill({ json: { ok: true } }); }
    }
    if (/\/api\/v\d+\/plan/.test(u)) return r.fulfill({ json: planXp() });
    return r.abort();
  });
  await page.goto(base);
  return { page, ctx, errors };
}
async function startTrip(page) {
  await page.waitForFunction(() => document.getElementById('from').placeholder.includes('✓'));
  await go(page);
  await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
}
/* start the first trip again: its card may still be open from before */
async function again(page) {
  if (!await page.locator('[data-start="0"]').isVisible()) await page.locator('.trip').first().click();
  await page.locator('[data-start="0"]').click();
}
const alerts = page => page.evaluate(async () => { const r = await (await caches.open('trajet-alerts')).match(new URL('alerts.json', location.href).href); return r ? r.json() : null; });
const t = iso => new Date(iso).toLocaleTimeString('en-CA', { timeZone: 'America/Toronto', hour12: false });

test('one tap on "Notify me" schedules leave / next stop / get off, and sends no place or words', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen });
  await startTrip(page);
  const chip = page.locator('#ride [data-ride="alerts"]');
  assert.match(await chip.innerText(), /Notify me: leave, next stop, get off/);
  assert.equal(seen.posts.length, 0, 'nothing before the tap');
  await chip.click();
  await page.locator('#ride [data-ride="alertsoff"]').waitFor();
  assert.match(await page.locator('#ride').innerText(), /Alerts on · turn off/);
  assert.equal(seen.posts.length, 1);
  const p = seen.posts[0];
  assert.equal(p.sub.endpoint, ENDPOINT);
  assert.deepEqual(p.jobs.map(j => [j.id, t(j.at)]), [['l', '07:59:00'], ['n1', '08:13:36'], ['o1', '08:14:00'], ['n3', '08:28:00'], ['o3', '08:29:00']]);
  const sent = JSON.stringify(p);
  for (const w of ['Papineau', 'Beaudry', 'Berri', 'Atwater', 'Lionel', 'Angrignon', 'Get off', '45.'])
    assert.ok(!sent.includes(w), `"${w}" is not sent`);
  assert.equal(await page.evaluate(() => window.__subKey), 65, 'subscribes with the sender\'s public key');
  const a = await alerts(page);
  assert.equal(a.l.t, 'Time to leave');
  assert.match(a.l.b, /metro 1 → Angrignon from Papineau at 0?8:12/);
  assert.equal(a.n1.t, 'Your stop is next');
  assert.equal(a.n1.b, 'Get off at Berri-UQAM, after Beaudry.');
  assert.equal(a.o1.t, 'Get off at Berri-UQAM');
  assert.match(a.o1.b, /^Then: Transfer to 2/);
  assert.equal(a.o3.t, 'Get off at Lionel-Groulx');
  assert.ok(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), 'the alert helper is installed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('ending the trip forgets the alerts; the next trip gets them with no tap; "turn off" sticks', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen });
  await startTrip(page);
  await page.locator('#ride [data-ride="alerts"]').click();
  await page.locator('#ride [data-ride="alertsoff"]').waitFor();
  await page.locator('#ride .rh [data-ride="close"]').click();
  await page.waitForFunction(() => window.__unsub === 1);
  assert.deepEqual(seen.deletes, [{ endpoint: ENDPOINT }]);
  assert.equal(await alerts(page), null, 'the alert words are gone from the phone too');
  // next trip: on by itself
  await again(page);
  await page.locator('#ride [data-ride="alertsoff"]').waitFor();
  assert.equal(seen.posts.length, 2);
  // turned off: forgotten now, and not on the next trip
  await page.locator('#ride [data-ride="alertsoff"]').click();
  await page.locator('#ride [data-ride="alerts"]').waitFor();
  await page.waitForFunction(() => window.__unsub === 2);
  assert.equal(seen.deletes.length, 2);
  await page.locator('#ride .rh [data-ride="close"]').click();
  await again(page);
  await page.waitForTimeout(300);
  assert.equal(seen.posts.length, 2, 'no alerts without a new tap');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('permission is asked only on the tap, never on load or when starting a trip', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen, notify: 'default' });
  await startTrip(page);
  assert.deepEqual(await page.evaluate(() => window.__perm), []);
  await page.locator('#ride [data-ride="alerts"]').click();
  await page.waitForFunction(() => window.__perm.length === 1);
  assert.equal(seen.posts.length, 0, 'said no: nothing sent');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('iPhone in Safari (not on the home screen yet): says to add Trajet to the home screen first', async () => {
  const { page, ctx, errors } = await open({ iphoneSafari: true });
  await startTrip(page);
  const a = page.locator('#ride a.abtn');
  assert.match(await a.innerText(), /Alerts: add Trajet to your home screen first/);
  assert.equal(await a.getAttribute('href'), '#install');
  assert.ok((await a.boundingBox()).height >= 44);
  await a.click();
  assert.equal(await page.locator('#install').evaluate(d => d.open), true, 'opens the home-screen steps');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('en français : les mots des alertes', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen, locale: 'fr-CA' });
  await startTrip(page);
  assert.match(await page.locator('#ride [data-ride="alerts"]').innerText(), /Avertis-moi : départ, prochain arrêt, descente/);
  await page.locator('#ride [data-ride="alerts"]').click();
  await page.locator('#ride [data-ride="alertsoff"]').waitFor();
  const a = await alerts(page);
  assert.equal(a.l.t, 'C’est l’heure de partir');
  assert.equal(a.n1.t, 'Ton arrêt est le prochain');
  assert.equal(a.n1.b, 'Descends à Berri-UQAM, après Beaudry.');
  assert.equal(a.o1.t, 'Descends à Berri-UQAM');
  assert.match(await page.locator('#ride').innerText(), /Alertes activées · désactiver/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('when an alert arrives, the phone shows its own words for that code', async () => {
  const seen = {};
  const { page, ctx, errors } = await open({ seen });
  await startTrip(page);
  await page.locator('#ride [data-ride="alerts"]').click();
  await page.locator('#ride [data-ride="alertsoff"]').waitFor();
  /* push a message into the service worker the way the push service would */
  const cdp = await ctx.newCDPSession(page);
  const regId = new Promise(res => cdp.on('ServiceWorker.workerRegistrationUpdated', e => { const r = e.registrations.find(x => !x.isDeleted); if (r) res(r.registrationId); }));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: base.slice(0, -1), registrationId: await regId, data: JSON.stringify({ id: 'o1' }) });
  let n = [];
  for (let k = 0; k < 50 && !n.length; k++) {
    n = await page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications()).map(x => ({ title: x.title, body: x.body, tag: x.tag })));
    if (!n.length) await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(n.length, 1, 'one notification shown');
  assert.equal(n[0].title, 'Get off at Berri-UQAM');
  assert.match(n[0].body, /^Then: Transfer to 2/);
  assert.equal(n[0].tag, 'trajet-o1');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('opening Trajet with a followed trip saved (leaves in 9 min, alerts off, push available) does not crash, and shows "Notify me"', async () => {
  /* Dec 27 crash reports, alpha 0.98 on a home-screen iPhone: "Cannot access 'xpKind' before initialization", then 'OPLOG' on later taps.
     At startup the saved trip is drawn before the rest of the script has run: everything that drawing needs must already exist. */
  for (const notify of ['granted', 'default']) {
    const { page, ctx, errors } = await open({ notify });
    await startTrip(page);
    await page.reload();
    await page.waitForTimeout(800);
    assert.deepEqual(errors, [], `no error on opening (${notify})`);
    assert.equal(await page.locator('#ride').isVisible(), true, 'the followed trip is back');
    assert.equal(await page.locator('#crash').isVisible(), false, 'no crash card');
    assert.match(await page.locator('#ride [data-ride="alerts"]').innerText(), /Notify me: leave, next stop, get off/);
    await page.locator('#ride [data-ride="end"], #ride [data-ride="close"]').first().click();   // the rest of the app works: later taps too
    await go(page);
    await page.locator('.trip').first().waitFor();
    assert.deepEqual(errors, [], `no error on later taps (${notify})`);
    await ctx.close();
  }
});
