-- Trajet trip alerts (see supabase/functions/trajet-push/index.ts). Only the Edge Function (service role) reads or
-- writes these tables: row level security is on and there are no policies, so the public key can't touch them.
create table if not exists public.trajet_push (
  id bigint generated always as identity primary key,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  code text not null check (code ~ '^[lno][0-9]{0,2}$'),
  at timestamptz not null
);
create index if not exists trajet_push_at on public.trajet_push (at);
create index if not exists trajet_push_endpoint on public.trajet_push (endpoint);
alter table public.trajet_push enable row level security;

create table if not exists public.trajet_push_keys (
  id smallint primary key check (id = 1),
  private_jwk jsonb not null,
  public_key text not null
);
alter table public.trajet_push_keys enable row level security;
revoke all on public.trajet_push, public.trajet_push_keys from anon, authenticated;

-- Every 20 seconds, but the function is only called when an alert is due (so it costs nothing when idle).
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('trajet-push-run', '20 seconds', $$
  select net.http_post(url := 'https://onvxsclqhqwmgiyrbdwb.supabase.co/functions/v1/trajet-push?run=1',
                       body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)
  where exists (select 1 from public.trajet_push where at <= now() + interval '5 seconds');
$$);
