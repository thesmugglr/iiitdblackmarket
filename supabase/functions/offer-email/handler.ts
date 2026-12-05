// Request handling for the `offer-email` Edge Function, kept free of Deno globals so the Node tests can run it.
//
// The database (trigger send_offer_email, through pg_net) posts {"offer_id": ...} with an `x-email-secret` header.
// The function does not store that secret: it hands it back to offer_email_claim(), which checks it, applies the
// opt-out and the anti-flood limits, records the send and returns what to write. If sending fails the claim is
// released with offer_email_release(). Calls to both use the public API key.

export interface OfferEmail {
  to: string
  seller_name: string
  buyer_name: string
  title: string
  amount_inr: number
  asking_inr: number | null
  link: string
}

export interface Mail { to: string; subject: string; text: string; html: string }

export interface HandlerDeps {
  env: (name: string) => string | undefined
  fetch: typeof fetch
  send: (mail: Mail) => Promise<void>
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const inr = (n: number) => `₹${new Intl.NumberFormat('en-IN').format(n)}`
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
// Keep user-written text on one line and short, so it cannot break the subject line or the layout.
const clean = (s: string, max: number) => s.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max)

export function buildOfferMail(offer: OfferEmail, siteUrl: string): Mail {
  const site = siteUrl.replace(/\/+$/, '')
  const link = `${site}${offer.link.startsWith('/') ? '' : '/'}${offer.link}`
  const profile = `${site}/profile`
  const title = clean(offer.title, 120)
  const buyer = clean(offer.buyer_name, 60)
  const seller = clean(offer.seller_name, 60)
  const asking = offer.asking_inr != null && offer.asking_inr !== offer.amount_inr ? ` (you asked ${inr(offer.asking_inr)})` : ''
  const subject = `New offer: ${inr(offer.amount_inr)} for "${title}"`
  const text = [
    `Hi ${seller},`,
    '',
    `${buyer} offered ${inr(offer.amount_inr)} for "${title}"${asking}.`,
    '',
    `Accept or decline it in the chat: ${link}`,
    '',
    '— The Smugglr',
    '',
    `You get these emails because you listed this item on The Smugglr. Turn them off on your profile: ${profile}`,
  ].join('\n')
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.5;max-width:520px">
<p>Hi ${escapeHtml(seller)},</p>
<p><strong>${escapeHtml(buyer)}</strong> offered <strong>${escapeHtml(inr(offer.amount_inr))}</strong> for “${escapeHtml(title)}”${escapeHtml(asking)}.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:8px;text-decoration:none">Open the chat</a></p>
<p style="color:#555">— The Smugglr</p>
<p style="color:#888;font-size:12px">You get these emails because you listed this item on The Smugglr. <a href="${escapeHtml(profile)}" style="color:#888">Turn them off on your profile</a>.</p>
</body></html>`
  return { to: offer.to, subject, text, html }
}

export function createHandler({ env, fetch: request, send }: HandlerDeps) {
  const setting = (name: string) => {
    const value = env(name)
    if (!value) throw new Error(`Missing function secret ${name}`)
    return value
  }
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const secret = req.headers.get('x-email-secret') ?? ''
    let id = ''
    try { id = String((await req.json())?.offer_id ?? '') } catch { /* not JSON */ }
    if (!secret || !UUID.test(id)) return json({ error: 'Bad request' }, 400)

    let base: string, apiKey: string, site: string
    try {
      base = setting('SUPABASE_URL').replace(/\/+$/, '')
      apiKey = setting('EMAIL_API_KEY')
      site = setting('SITE_URL')
      setting('SMTP_USER'); setting('SMTP_PASS')
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : 'Email is not configured' }, 500)
    }
    const rpc = (name: string, args: unknown) => request(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })

    let answer: Response
    try { answer = await rpc('offer_email_claim', { p_offer: id, p_secret: secret }) }
    catch { return json({ error: 'Claim service unavailable' }, 502) }
    if (!answer.ok) {
      await answer.body?.cancel()
      return json({ error: answer.status >= 500 ? 'Claim service unavailable' : 'Forbidden' }, answer.status >= 500 ? 502 : 403)
    }
    let offer: OfferEmail | null
    try { offer = await answer.json() as OfferEmail | null }
    catch { return json({ error: 'Invalid claim response' }, 502) }
    if (!offer) return json({ sent: false, status: 'skipped' }) // opted out, limited, already sent or offer gone

    try {
      await send(buildOfferMail(offer, site))
    } catch {
      try { const r = await rpc('offer_email_release', { p_offer: id, p_secret: secret }); await r.body?.cancel() } catch { /* best effort */ }
      return json({ sent: false, status: 'send_failed' }, 502)
    }
    return json({ sent: true })
  }
}
