import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { formatInr, loadDealSummary, type DealSummary } from '../lib/dealStats'

// Shown only on the Admin page (route and database both admin-only).
export default function DealStats() {
  const [summary, setSummary] = useState<DealSummary | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    loadDealSummary(supabase)
      .then((s) => { if (active) setSummary(s) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [])
  return (
    <>
      <h2>Deals</h2>
      <p className="muted small">Counted when a seller marks a listing sold to a buyer in chat. Listings marked sold without picking a buyer are counted separately.</p>
      {error && <p className="muted" role="alert">Could not load deal numbers.</p>}
      {!summary && !error && <p className="muted" role="status">Loading…</p>}
      {summary && (
        <ul className="list">
          <li className="row between"><span>All time</span><span>{summary.total}</span></li>
          <li className="row between"><span>Last 7 days</span><span>{summary.week}</span></li>
          <li className="row between"><span>Last 30 days</span><span>{summary.month}</span></li>
          <li className="row between"><span>Value traded</span><span>{formatInr(summary.amountInr)}</span></li>
          <li className="row between"><span>Buyer ratings</span><span>{summary.smooth} smooth <span className="muted small">· {summary.notSmooth} not · {summary.unrated} unrated</span></span></li>
          <li className="row between"><span>Listings marked sold</span><span>{summary.listingsSold}</span></li>
        </ul>
      )}
    </>
  )
}
