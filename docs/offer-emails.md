# Offer emails

When a buyer makes an offer, the seller gets an email at their institute address from the project's Gmail account.
Added 2026-12-05 (migration 0016, Edge Function `offer-email`).

## How it works

1. `offers` insert trigger `send_offer_email()` posts `{"offer_id": ...}` to the `offer-email` Edge Function through
   pg_net, with an `x-email-secret` header. The secret is generated in the database (`email_config`) and never stored
   in the function.
2. The function calls `offer_email_claim(offer, secret)` with the public API key. The database checks the secret and
   returns the email to send, or `null` when nothing should go out:
   - the seller turned offer emails off (profile page, `set_offer_emails`), or is not an approved member;
   - this offer was already emailed;
   - the same buyer already caused an email about the same listing in the last 6 hours;
   - the seller already got 20 offer emails in the last 24 hours.
   The claim is recorded in `offer_emails` before sending, so a retried request cannot send twice.
3. The function sends through Gmail SMTP on port 465 (TLS). Supabase blocks outgoing ports 25 and 587. If sending
   fails, `offer_email_release` removes the claim.

Offer emails are on by default; every email links to the profile page where they can be turned off. Gmail allows
about 500 emails a day from a normal account.

## One-time setup

1. **Gmail app password.** Sign in to the project Gmail account, turn on 2-Step Verification, then create an app
   password (Google Account → Security → App passwords). It is 16 letters, shown once.
2. **Function secrets** (Supabase dashboard → Edge Functions → Secrets), typed by the owner, never in the repo or a chat:
   - `SMTP_USER`: the project Gmail address
   - `SMTP_PASS`: the app password
   - `EMAIL_API_KEY`: the project's public (publishable) API key, same value as `PUSH_API_KEY`
   - `SITE_URL`: `https://thesmugglr.github.io`
3. **Deploy:** `supabase functions deploy offer-email --remote=<project ref> --use-api --yes` (JWT checking is off in
   `supabase/config.toml`).
4. **Switch on:** `update public.email_config set function_url = 'https://<project ref>.supabase.co/functions/v1/offer-email' where id;`

To switch emails off for everyone, set `function_url` back to `null`.
