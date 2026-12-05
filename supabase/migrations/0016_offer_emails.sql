-- Offer emails: when a buyer makes an offer, the seller gets an email from the project's Gmail account.
-- Works like push notifications (0009): an insert trigger calls the `offer-email` Edge Function through pg_net with
-- a secret generated here, and the function hands that secret back to offer_email_claim() to get the message.
-- Sellers can turn the emails off on their profile. Limits keep a buyer from flooding someone's inbox.

-- Single private row. function_url is set once the Edge Function is deployed (docs/offer-emails.md).
create table public.email_config (
  id boolean primary key default true check (id),
  function_url text check (function_url like 'https://%'),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.email_config enable row level security;
revoke all on public.email_config from public, anon, authenticated;
insert into public.email_config default values on conflict do nothing;

-- One row per person who changed the default. No row means offer emails are on.
create table public.email_prefs (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  offers boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.email_prefs enable row level security;
revoke all on public.email_prefs from public, anon, authenticated;

-- Every offer email that was claimed for sending (also what the limits count).
create table public.offer_emails (
  offer_id uuid primary key references public.offers(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete set null,
  buyer_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index offer_emails_seller_time on public.offer_emails (seller_id, created_at desc);
alter table public.offer_emails enable row level security;
revoke all on public.offer_emails from public, anon, authenticated;

create or replace function public.my_offer_emails() returns boolean
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then null
              else coalesce((select offers from email_prefs where user_id = auth.uid()), true) end
$$;

create or replace function public.set_offer_emails(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from profiles where id = auth.uid()) then raise exception 'Not signed in'; end if;
  if p_on is null then raise exception 'Choose on or off'; end if;
  insert into email_prefs (user_id, offers, updated_at) values (auth.uid(), p_on, now())
    on conflict (user_id) do update set offers = excluded.offers, updated_at = excluded.updated_at;
  return p_on;
end $$;

-- Called by the Edge Function with the secret. Returns the email to send, or null when nothing should be sent:
-- unknown offer, already claimed, seller turned emails off or is not an approved member, the same buyer already
-- triggered an email for this listing in the last 6 hours, or the seller already got 20 offer emails in 24 hours.
-- Claiming records the send first, so a retried request never sends the same email twice.
create or replace function public.offer_email_claim(p_offer uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o offers; l listings; s profiles; b profiles; seller_email text;
begin
  if p_secret is null or p_secret is distinct from (select secret from email_config where id) then raise exception 'Not allowed'; end if;
  select * into o from offers where id = p_offer;
  if not found then return null; end if;
  select * into l from listings where id = o.listing_id;
  if not found then return null; end if;
  select * into s from profiles where id = l.seller_id;
  if not found or s.status <> 'approved' then return null; end if;
  if not coalesce((select offers from email_prefs where user_id = s.id), true) then return null; end if;
  select email into seller_email from auth.users where id = s.id;
  if seller_email is null or seller_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended('offer-email:' || s.id::text, 0));
  if exists (select 1 from offer_emails where offer_id = o.id) then return null; end if;
  if exists (select 1 from offer_emails where seller_id = s.id and listing_id = l.id and buyer_id = o.buyer_id
             and created_at > now() - interval '6 hours') then return null; end if;
  if (select count(*) from offer_emails where seller_id = s.id and created_at > now() - interval '24 hours') >= 20 then return null; end if;
  insert into offer_emails (offer_id, seller_id, listing_id, buyer_id) values (o.id, s.id, l.id, o.buyer_id);

  select * into b from profiles where id = o.buyer_id;
  return jsonb_build_object(
    'to', seller_email,
    'seller_name', coalesce(nullif(s.display_name, ''), 'there'),
    'buyer_name', coalesce(nullif(b.display_name, ''), 'A student'),
    'title', l.title,
    'amount_inr', o.amount_inr,
    'asking_inr', l.price_inr,
    'link', '/inbox/' || o.conversation_id);
end $$;

-- If sending fails, the function releases the claim so a later offer can still email.
create or replace function public.offer_email_release(p_offer uuid, p_secret text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_secret is null or p_secret is distinct from (select secret from email_config where id) then raise exception 'Not allowed'; end if;
  delete from offer_emails where offer_id = p_offer;
end $$;

revoke all on function public.my_offer_emails() from public, anon, authenticated;
revoke all on function public.set_offer_emails(boolean) from public, anon, authenticated;
revoke all on function public.offer_email_claim(uuid, text) from public, anon, authenticated;
revoke all on function public.offer_email_release(uuid, text) from public, anon, authenticated;
grant execute on function public.my_offer_emails() to authenticated;
grant execute on function public.set_offer_emails(boolean) to authenticated;
-- The Edge Function calls these with the public API key; the secret is what authorises it.
grant execute on function public.offer_email_claim(uuid, text) to anon;
grant execute on function public.offer_email_release(uuid, text) to anon;

create or replace function public.send_offer_email() returns trigger
language plpgsql security definer set search_path = public as $$
declare cfg email_config;
begin
  select * into cfg from email_config where id;
  if cfg.function_url is null
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'net' and p.proname = 'http_post') then
    return new;
  end if;
  begin
    perform net.http_post(
      url := cfg.function_url,
      body := jsonb_build_object('offer_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-email-secret', cfg.secret),
      timeout_milliseconds := 15000);
  exception when others then
    null; -- an email problem must never stop the offer from being saved
  end;
  return new;
end $$;
revoke all on function public.send_offer_email() from public, anon, authenticated;
create trigger offers_email after insert on public.offers
for each row execute function public.send_offer_email();
