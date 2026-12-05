// The seller's "email me when someone makes an offer" setting. Stored in the database; on unless turned off.
interface Rpc { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }

export async function loadOfferEmails(client: Rpc): Promise<boolean> {
  const { data, error } = await client.rpc('my_offer_emails')
  if (error || typeof data !== 'boolean') throw new Error('Could not load your email setting.')
  return data
}

export async function saveOfferEmails(client: Rpc, on: boolean): Promise<boolean> {
  const { data, error } = await client.rpc('set_offer_emails', { p_on: on })
  if (error || typeof data !== 'boolean') throw new Error('Could not save your email setting. Please try again.')
  return data
}
