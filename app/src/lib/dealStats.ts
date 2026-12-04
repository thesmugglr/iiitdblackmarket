// Admin-only deal totals: reads deal_summary() (one row for approved admins, nothing for anyone else).
export interface DealSummary {
  total: number
  week: number
  month: number
  amountInr: number
  smooth: number
  notSmooth: number
  unrated: number
  listingsSold: number
}

interface Rpc { rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }> }

const n = (v: unknown) => Number(v) || 0

export function toDealSummary(row: Record<string, unknown>): DealSummary {
  return {
    total: n(row.deals_total),
    week: n(row.deals_7d),
    month: n(row.deals_30d),
    amountInr: n(row.amount_inr_total),
    smooth: n(row.rated_smooth),
    notSmooth: n(row.rated_not_smooth),
    unrated: n(row.unrated),
    listingsSold: n(row.listings_sold),
  }
}

export async function loadDealSummary(client: Rpc): Promise<DealSummary> {
  const { data, error } = await client.rpc('deal_summary')
  if (error || !Array.isArray(data) || data.length === 0) throw new Error('deal summary unavailable')
  return toDealSummary(data[0] as Record<string, unknown>)
}

export const formatInr = (amount: number) => `₹${new Intl.NumberFormat('en-IN').format(amount)}`
