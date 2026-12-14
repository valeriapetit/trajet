// Trajet trip alerts: the only server part of Trajet. A Supabase Edge Function.
// It keeps, for a trip someone chose to get alerts for: the phone's push address (from Apple, Google...) and
// the times and short codes of the alerts ("l" leave, "n2" next stop, "o2" get off). Never where you're going,
// stop names or the alert words: those stay on the phone, which shows them when the code arrives.
// Rows are deleted when sent, when the trip ends, and anyway 12 hours later.
//   GET  ?key           the public key phones subscribe with (made once, kept in trajet_push_keys)
//   POST {sub, jobs}    (re)schedules one phone's alerts: at most 12, within the next 12 hours
//   DELETE {endpoint}   forgets that phone's alerts (trip ended, or alerts turned off)
//   POST ?run           sends what's due; called every 20 s by the database's scheduler, only when something is due
import { createClient } from 'npm:@supabase/supabase-js@2';
import { newVapidKeys, okSub, send } from './webpush.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const SUBJECT = 'https://valeriapetit.github.io/trajet/';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });

async function keys() {
  const { data } = await db.from('trajet_push_keys').select('private_jwk, public_key').eq('id', 1).maybeSingle();
  if (data) return { privateJwk: data.private_jwk, publicKey: data.public_key };
  const k = await newVapidKeys();
  await db.from('trajet_push_keys').upsert({ id: 1, private_jwk: k.privateJwk, public_key: k.publicKey }, { onConflict: 'id', ignoreDuplicates: true });
  const { data: d2 } = await db.from('trajet_push_keys').select('private_jwk, public_key').eq('id', 1).single();
  return { privateJwk: d2!.private_jwk, publicKey: d2!.public_key };
}

async function run() {
  await db.from('trajet_push').delete().lt('at', new Date(Date.now() - 12 * 3600e3).toISOString());
  const { data: due } = await db.from('trajet_push').select('id, endpoint, p256dh, auth, code').lte('at', new Date(Date.now() + 5000).toISOString()).limit(200);
  if (!due?.length) return { sent: 0 };
  const k = await keys();
  let sent = 0;
  for (const r of due) {
    await db.from('trajet_push').delete().eq('id', r.id);
    try {
      const res = await send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, JSON.stringify({ id: r.code }), k, SUBJECT);
      if (res.status === 404 || res.status === 410) await db.from('trajet_push').delete().eq('endpoint', r.endpoint);
      else if (res.ok) sent++;
    } catch { /* one failed alert never stops the others */ }
  }
  return { sent };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const u = new URL(req.url);
  try {
    if (req.method === 'GET' && u.searchParams.has('key')) return out({ key: (await keys()).publicKey });
    if (req.method === 'POST' && u.searchParams.has('run')) return out(await run());
    const b = await req.json().catch(() => null);
    if (req.method === 'DELETE') {
      if (typeof b?.endpoint !== 'string') return out({ error: 'endpoint' }, 400);
      await db.from('trajet_push').delete().eq('endpoint', b.endpoint);
      return out({ ok: true });
    }
    if (req.method === 'POST') {
      const sub = b?.sub, jobs = Array.isArray(b?.jobs) ? b.jobs : null;
      if (!okSub(sub) || !jobs || jobs.length > 12) return out({ error: 'bad request' }, 400);
      const now = Date.now(), rows = [];
      for (const j of jobs) {
        const at = Date.parse(j?.at);
        if (typeof j?.id !== 'string' || !/^[lno]\d{0,2}$/.test(j.id) || !(at > now - 60e3 && at < now + 12 * 3600e3)) return out({ error: 'bad job' }, 400);
        rows.push({ endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, code: j.id, at: new Date(at).toISOString() });
      }
      await db.from('trajet_push').delete().eq('endpoint', sub.endpoint);
      if (rows.length) { const { error } = await db.from('trajet_push').insert(rows); if (error) return out({ error: 'store' }, 500); }
      return out({ ok: true, n: rows.length });
    }
    return out({ error: 'not found' }, 404);
  } catch { return out({ error: 'server' }, 500); }
});
