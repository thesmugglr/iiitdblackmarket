// Supabase Edge Function `offer-email`: emails a seller when someone makes an offer on their listing.
// Deployed with JWT checking off (the caller is the database, authorised by a shared secret); see
// docs/offer-emails.md. Function secrets: EMAIL_API_KEY (the public API key), SITE_URL, SMTP_USER (the project's
// Gmail address) and SMTP_PASS (a Gmail app password). SUPABASE_URL is provided by the platform.
// Gmail is reached on port 465 (TLS): Supabase blocks outgoing connections to ports 25 and 587.
import nodemailer from 'npm:nodemailer@6.9.16'
import { createHandler } from './handler.ts'

const env = (name: string) => Deno.env.get(name)

let transport: ReturnType<typeof nodemailer.createTransport> | null = null
const mailer = () => transport ??= nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
})

Deno.serve(createHandler({
  env,
  fetch,
  send: async (mail) => {
    await mailer().sendMail({ from: `"The Smugglr" <${env('SMTP_USER')}>`, ...mail })
  },
}))
