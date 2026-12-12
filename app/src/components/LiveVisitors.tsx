import { useEffect, useState } from 'react'
import { demoMode, supabase } from '../lib/supabase'
import { joinPresence, onPresenceCount } from '../lib/presence'

// Shown only on the Admin page. Counts open tabs right now; nothing is stored.
export default function LiveVisitors() {
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    if (demoMode) return
    joinPresence(supabase)
    return onPresenceCount(setCount)
  }, [])
  return (
    <>
      <h2>On the site now</h2>
      <p className="muted small">Open tabs right now, including yours. Two tabs count twice; a phone drops off about a minute after its screen locks.</p>
      {demoMode && <p className="muted">The live count only works on the real site.</p>}
      {!demoMode && count === null && <p className="muted" role="status">Connecting…</p>}
      {!demoMode && count !== null && (
        <ul className="list">
          <li className="row between"><span>Open tabs</span><span aria-live="polite">{count}</span></li>
        </ul>
      )}
    </>
  )
}
