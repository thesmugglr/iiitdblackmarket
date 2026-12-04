-- Admin-only deal totals for the Admin page. A deal row exists when a seller marks a listing sold to a buyer;
-- sellers who mark a listing sold without picking the buyer show up only in listings_sold.
-- Returns one row for approved admins and no rows for everyone else. Totals only: no names, ids or titles.
create or replace function public.deal_summary() returns table (
  deals_total integer,
  deals_7d integer,
  deals_30d integer,
  amount_inr_total bigint,
  rated_smooth integer,
  rated_not_smooth integer,
  unrated integer,
  listings_sold integer
)
language sql stable security definer set search_path = public as $$
  select
    (select count(*)::integer from public.deals),
    (select count(*)::integer from public.deals where created_at >= now() - interval '7 days'),
    (select count(*)::integer from public.deals where created_at >= now() - interval '30 days'),
    (select coalesce(sum(amount_inr), 0)::bigint from public.deals),
    (select count(*)::integer from public.deals where smooth is true),
    (select count(*)::integer from public.deals where smooth is false),
    (select count(*)::integer from public.deals where smooth is null),
    (select count(*)::integer from public.listings where status = 'sold')
  where public.is_admin();
$$;
revoke all on function public.deal_summary() from public, anon;
grant execute on function public.deal_summary() to authenticated;
