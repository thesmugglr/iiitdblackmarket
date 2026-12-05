import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadOfferEmails, saveOfferEmails } from '../lib/offerEmails'

// "Email me about offers": one switch on the profile page.
export default function OfferEmailSetting() {
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    let active = true
    loadOfferEmails(supabase).then((v) => { if (active) setOn(v) }).catch((e: Error) => { if (active) setErr(e.message) })
    return () => { active = false }
  }, [])
  const change = async (next: boolean) => {
    setBusy(true); setErr('')
    try { setOn(await saveOfferEmails(supabase, next)) }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save your email setting.') }
    finally { setBusy(false) }
  }
  return (
    <div className="panel small offer-email-setting">
      {on === true && <>We email your college address when someone makes an offer on your listing. <button disabled={busy} onClick={() => void change(false)}>Turn off offer emails</button></>}
      {on === false && <>Offer emails are off. <button className="primary" disabled={busy} onClick={() => void change(true)}>Email me about offers</button></>}
      {err && <p className="error small" role="alert">{err}</p>}
    </div>
  )
}
