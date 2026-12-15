// Web Push, done by hand with the standard Web Crypto API (works in Deno and Node 20+), so no library is needed.
// RFC 8291: the message is encrypted for the phone only (aes128gcm). RFC 8292: VAPID, the sender proves who it is.
const te = new TextEncoder();

export const b64u = {
  enc(buf) {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = ''; for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    return Uint8Array.from(s, c => c.charCodeAt(0));
  },
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
/* a P-256 private key from its raw 32 bytes and its 65-byte public key */
export async function importEcPrivate(d, pub, alg) {
  const jwk = { kty: 'EC', crv: 'P-256', d: b64u.enc(d), x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), ext: true };
  return crypto.subtle.importKey('jwk', jwk, alg, true, alg.name === 'ECDH' ? ['deriveBits'] : ['sign']);
}

/* RFC 8291. `opts.salt` and `opts.as` (sender's one-time key pair) are only given by the tests */
export async function encrypt(payload, p256dh, auth, opts = {}) {
  const ua = b64u.dec(p256dh), secret = b64u.dec(auth);
  const as = opts.as || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(secret, shared, concat(te.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(te.encode(payload), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}

/* RFC 8292: a short signed token naming the push service and how to reach the sender */
export async function vapidHeader(endpoint, keys, subject, now = Date.now()) {
  const enc = o => b64u.enc(te.encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const priv = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, te.encode(unsigned)));
  return `vapid t=${unsigned}.${b64u.enc(sig)}, k=${keys.publicKey}`;
}
export async function newVapidKeys() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateJwk = await crypto.subtle.exportKey('jwk', k.privateKey);
  const publicKey = b64u.enc(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)));
  return { privateJwk, publicKey };
}

/* only real push services: Apple, Google, Mozilla, Microsoft */
export const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function okSub(sub) {
  try {
    const u = new URL(sub.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && b64u.dec(sub.keys.p256dh).length === 65 && b64u.dec(sub.keys.auth).length === 16;
  } catch { return false; }
}

export async function send(sub, payload, keys, subject, ttl = 600) {
  const body = await encrypt(payload, sub.keys.p256dh, sub.keys.auth);
  return fetch(sub.endpoint, {
    method: 'POST', body,
    headers: { TTL: String(ttl), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      Authorization: await vapidHeader(sub.endpoint, keys, subject) },
  });
}
