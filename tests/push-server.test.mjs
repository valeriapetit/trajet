// The trip-alert sender's Web Push code (supabase/functions/trajet-push/webpush.js), checked without any network.  Run:  npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64u, encrypt, importEcPrivate, vapidHeader, newVapidKeys, okSub } from '../supabase/functions/trajet-push/webpush.js';

/* RFC 8291, section 5: the example message, byte for byte */
const V = {
  plain: 'When I grow up, I want to be a watermelon',
  uaPub: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPriv: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  asPub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPriv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

test('encryption matches the example in the Web Push standard (RFC 8291) exactly', async () => {
  const pub = b64u.dec(V.asPub);
  const as = { privateKey: await importEcPrivate(b64u.dec(V.asPriv), pub, ECDH), publicKey: await crypto.subtle.importKey('raw', pub, ECDH, true, []) };
  const out = await encrypt(V.plain, V.uaPub, V.auth, { as, salt: b64u.dec(V.salt) });
  assert.equal(b64u.enc(out), V.body);
});

/* what the phone does: decrypt with its own private key */
async function phoneDecrypt(body, uaPriv, uaPub, auth) {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const te = new TextEncoder(), cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const priv = await importEcPrivate(uaPriv, uaPub, ECDH);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', asPub, ECDH, false, []) }, priv, 256));
  const ikm = await hk(auth, shared, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hk(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hk(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  assert.equal(p[p.length - 1], 2, 'last-record padding');
  return new TextDecoder().decode(p.slice(0, -1));
}

test('a fresh message (random key and salt) decrypts on the phone side', async () => {
  const out = await encrypt('{"id":"o1"}', V.uaPub, V.auth);
  assert.equal(await phoneDecrypt(out, b64u.dec(V.uaPriv), b64u.dec(V.uaPub), b64u.dec(V.auth)), '{"id":"o1"}');
  const again = await encrypt('{"id":"o1"}', V.uaPub, V.auth);
  assert.notEqual(b64u.enc(again), b64u.enc(out), 'never the same bytes twice');
});

test('the sender\'s signed token (VAPID) is valid ES256, for the push service, with no email in it', async () => {
  const keys = await newVapidKeys();
  assert.equal(b64u.dec(keys.publicKey).length, 65);
  const h = await vapidHeader('https://web.push.apple.com/QGuQyavXutnMH6-abc', keys, 'https://valeriapetit.github.io/trajet/', Date.UTC(2026, 11, 15, 13));
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m, h);
  const claims = JSON.parse(new TextDecoder().decode(b64u.dec(m[2])));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://valeriapetit.github.io/trajet/');
  assert.equal(claims.exp, Date.UTC(2026, 11, 15, 13) / 1000 + 12 * 3600);
  const pub = await crypto.subtle.importKey('raw', b64u.dec(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64u.dec(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`)));
});

test('only real push services are accepted as addresses', () => {
  const keys = { p256dh: V.uaPub, auth: V.auth };
  assert.equal(okSub({ endpoint: 'https://web.push.apple.com/abc', keys }), true);
  assert.equal(okSub({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }), true);
  assert.equal(okSub({ endpoint: 'https://evil.example.com/abc', keys }), false);
  assert.equal(okSub({ endpoint: 'http://web.push.apple.com/abc', keys }), false);
  assert.equal(okSub({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'AAAA', auth: V.auth } }), false);
});
