import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'

// Live "on the site right now" count (docs/live-visitors.md). Each open tab joins one shared Realtime
// presence channel under a random per-tab key with an empty payload: no user id, device id or name,
// and nothing is stored. Only the Admin page shows the number.
export const PRESENCE_TOPIC = 'site-presence'

type PresenceClient = Pick<SupabaseClient, 'channel'>
type Listener = (count: number) => void

let channel: RealtimeChannel | undefined
let latest: number | null = null
const listeners = new Set<Listener>()

/** Number of open tabs in a presence state (one key per tab; a key with no entries has left). */
export function countPresence(state: Record<string, unknown[] | undefined>): number {
  return Object.values(state).filter((metas) => Array.isArray(metas) && metas.length > 0).length
}

/** Join the shared channel once per tab; later calls do nothing. */
export function joinPresence(client: PresenceClient): void {
  if (channel) return
  const ch = client.channel(PRESENCE_TOPIC, { config: { presence: { key: globalThis.crypto.randomUUID() } } })
  channel = ch
  ch.on('presence', { event: 'sync' }, () => {
    latest = countPresence(ch.presenceState())
    for (const listener of listeners) listener(latest)
  }).subscribe((status) => {
    if (status === 'SUBSCRIBED') void ch.track({})
  })
}

/** Get the count now (if known) and on every change; returns an unsubscribe function. */
export function onPresenceCount(listener: Listener): () => void {
  listeners.add(listener)
  if (latest !== null) listener(latest)
  return () => { listeners.delete(listener) }
}
