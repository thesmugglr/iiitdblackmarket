import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOfferMail, createHandler } from '../../supabase/functions/offer-email/handler.ts'

const env = { SUPABASE_URL: 'https://example.supabase.co/', EMAIL_API_KEY: 'sb_publishable_example', SITE_URL: 'https://site.example/', SMTP_USER: 'shop@example.com', SMTP_PASS: 'app-password' }
const offerId = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
const claim = { to: 'seller@iiitd.ac.in', seller_name: 'Asha', buyer_name: 'Ravi', title: 'Cycle', amount_inr: 1200, asking_inr: 1500, link: '/inbox/abc' }
const post = (body, secret = 'db-secret') => new Request('https://example.supabase.co/functions/v1/offer-email', {
  method: 'POST', headers: secret ? { 'x-email-secret': secret, 'Content-Type': 'application/json' } : {}, body: JSON.stringify(body),
})

function harness({ payload = claim, status = 200, sendError = null, settings = env } = {}) {
  const rpcs = [], mails = []
  const fetch = async (url, init) => {
    rpcs.push({ name: url.split('/').pop(), args: JSON.parse(init.body), apikey: init.headers.apikey })
    if (url.endsWith('/offer_email_claim')) return new Response(JSON.stringify(payload), { status })
    return new Response('', { status: 204 })
  }
  const send = async (mail) => { if (sendError) throw sendError; mails.push(mail) }
  return { rpcs, mails, handle: createHandler({ env: (n) => settings[n], fetch, send }) }
}

test('rejects anything but a POST with a secret and an offer id', async () => {
  const { handle, rpcs } = harness()
  assert.equal((await handle(new Request('https://x.test/', { method: 'GET' }))).status, 405)
  assert.equal((await handle(post({ offer_id: offerId }, ''))).status, 400)
  assert.equal((await handle(post({ offer_id: 'nope' }))).status, 400)
  assert.equal(rpcs.length, 0)
})

test('missing settings: 500 and no database call', async () => {
  const { handle, rpcs } = harness({ settings: { ...env, SMTP_PASS: '' } })
  const res = await handle(post({ offer_id: offerId }))
  assert.equal(res.status, 500)
  assert.match((await res.json()).error, /SMTP_PASS/)
  assert.equal(rpcs.length, 0)
})

test('a wrong secret (refused by the database) sends nothing', async () => {
  const { handle, mails } = harness({ status: 400 })
  assert.equal((await handle(post({ offer_id: offerId }))).status, 403)
  assert.equal(mails.length, 0)
})

test('nothing to send (opted out, limited or already sent) is not an error', async () => {
  const { handle, mails } = harness({ payload: null })
  const res = await handle(post({ offer_id: offerId }))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { sent: false, status: 'skipped' })
  assert.equal(mails.length, 0)
})

test('sends one email, passing the secret back to the claim with the public key', async () => {
  const { handle, mails, rpcs } = harness()
  const res = await handle(post({ offer_id: offerId }))
  assert.deepEqual(await res.json(), { sent: true })
  assert.deepEqual(rpcs, [{ name: 'offer_email_claim', args: { p_offer: offerId, p_secret: 'db-secret' }, apikey: 'sb_publishable_example' }])
  assert.equal(mails.length, 1)
  assert.equal(mails[0].to, 'seller@iiitd.ac.in')
  assert.equal(mails[0].subject, 'New offer: ₹1,200 for "Cycle"')
  assert.match(mails[0].text, /Ravi offered ₹1,200 for "Cycle" \(you asked ₹1,500\)/)
  assert.match(mails[0].text, /https:\/\/site\.example\/inbox\/abc/)
  assert.match(mails[0].text, /https:\/\/site\.example\/profile/)
})

test('a failed send releases the claim so a later offer can email again', async () => {
  const { handle, rpcs } = harness({ sendError: new Error('smtp down') })
  const res = await handle(post({ offer_id: offerId }))
  assert.equal(res.status, 502)
  assert.deepEqual(rpcs.map(r => r.name), ['offer_email_claim', 'offer_email_release'])
  assert.deepEqual(rpcs[1].args, { p_offer: offerId, p_secret: 'db-secret' })
})

test('user-written names and titles cannot inject HTML or break the subject line', () => {
  const mail = buildOfferMail({ ...claim, buyer_name: '<script>x</script>', title: 'Lamp\r\nBcc: evil@example.com', asking_inr: 1200 }, 'https://site.example')
  assert.ok(!mail.subject.includes('\n') && !mail.subject.includes('\r'))
  assert.equal(mail.subject, 'New offer: ₹1,200 for "Lamp Bcc: evil@example.com"')
  assert.ok(!mail.html.includes('<script>'))
  assert.match(mail.html, /&lt;script&gt;/)
  assert.ok(!mail.text.includes('you asked'), 'no "you asked" when the offer equals the price')
})
