# Live visitor count

Admins see "On the site now" at the top of the Admin page: how many tabs have the site open right now. Added 12 December 2026. No database change.

## How it works

- `app/src/lib/presence.ts` joins one Supabase Realtime presence channel, `site-presence`, once per tab (production builds, from `main.tsx`). The presence key is a random UUID made fresh for that tab, and the payload is empty: no user id, name, email or device id. Nothing is written to the database.
- The Admin page card (`app/src/components/LiveVisitors.tsx`) reads the same channel and shows the number of keys. Only admins can open that page, but the channel itself is public, so anyone technical could read the count too. It holds nothing personal.
- It counts tabs, not people: two tabs count twice. Tabs drop off when closed, and a locked phone drops off after Realtime's heartbeat times out (about a minute).
- The Supabase Free plan allows 200 Realtime connections at once, shared with chat and notification updates. Past that, new tabs simply are not counted or get live updates; the site still works.
- The privacy page describes this.
