import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countPresence, joinPresence, onPresenceCount, PRESENCE_TOPIC } from '../src/lib/presence.ts'

test('countPresence counts tabs that are still present', () => {
  assert.equal(countPresence({}), 0)
  assert.equal(countPresence({ a: [{}], b: [{}, {}], c: [], d: undefined }), 2)
})

test('joinPresence joins once with a random key, tracks an empty payload and reports counts', () => {
  const calls = { channel: [], track: [] }
  let sync, state = {}
  const ch = {
    on(type, filter, cb) { assert.equal(type, 'presence'); assert.deepEqual(filter, { event: 'sync' }); sync = cb; return ch },
    subscribe(cb) { cb('SUBSCRIBED'); return ch },
    track(payload) { calls.track.push(payload); return Promise.resolve('ok') },
    presenceState: () => state,
  }
  const client = { channel(topic, opts) { calls.channel.push({ topic, opts }); return ch } }
  joinPresence(client)
  joinPresence(client)
  assert.equal(calls.channel.length, 1)
  assert.equal(calls.channel[0].topic, PRESENCE_TOPIC)
  assert.match(calls.channel[0].opts.config.presence.key, /^[0-9a-f-]{36}$/)
  assert.deepEqual(calls.track, [{}])

  const seen = []
  const stop = onPresenceCount((n) => seen.push(n))
  state = { a: [{}], b: [{}] }; sync()
  state = { a: [{}] }; sync()
  stop()
  state = {}; sync()
  assert.deepEqual(seen, [2, 1])
  const late = []
  onPresenceCount((n) => late.push(n))
  assert.deepEqual(late, [0])
})
