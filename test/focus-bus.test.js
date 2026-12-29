import test from 'node:test'
import assert from 'node:assert/strict'
import { createFocusBus } from '../src/client/focus-bus.js'

test('focus bus starts with no pending request', () => {
  const bus = createFocusBus()
  assert.equal(bus.peek(), null)
  assert.equal(bus.take(), null)
})

test('request stores the payload with an incrementing nonce and keeps extra fields', () => {
  const bus = createFocusBus()
  const first = bus.request({
    sessionId: 's1',
    qaId: 's1#1',
    expandQa: true,
    noticeKey: 'notice-1',
    extra: { scroll: 'center' },
  })
  assert.equal(typeof first.nonce, 'number')
  assert.equal(first.nonce, 1)
  assert.equal(first.sessionId, 's1')
  assert.equal(first.qaId, 's1#1')
  assert.equal(first.expandQa, true)
  assert.equal(first.noticeKey, 'notice-1')
  assert.deepEqual(first.extra, { scroll: 'center' })
  assert.equal(bus.peek(), first)

  const second = bus.request({ sessionId: 's2' })
  assert.equal(second.nonce, 2)
  assert.equal(bus.peek(), second)
})

test('peek leaves the pending request in place while take consumes it', () => {
  const bus = createFocusBus()
  const stored = bus.request({ sessionId: 's1', qaId: 's1#1' })
  assert.equal(bus.peek(), stored)
  assert.equal(bus.peek(), stored)
  assert.equal(bus.take(), stored)
  assert.equal(bus.peek(), null)
  assert.equal(bus.take(), null)

  const next = bus.request({ sessionId: 's2' })
  assert.equal(next.nonce, 2)
  assert.equal(bus.peek(), next)
})

test('a newer request replaces the pending one and increments the nonce', () => {
  const bus = createFocusBus()
  const first = bus.request({ sessionId: 's1' })
  const second = bus.request({ sessionId: 's2', qaId: 's2#3', expandQa: true })
  assert.equal(second.nonce, first.nonce + 1)
  assert.equal(bus.peek(), second)
  assert.equal(bus.peek().sessionId, 's2')
  assert.equal(bus.take(), second)
  assert.equal(bus.peek(), null)
})

test('subscribers are notified with each stored request and can unsubscribe', () => {
  const bus = createFocusBus()
  const seen = []
  const listener = request => seen.push(request)
  const unsubscribe = bus.subscribe(listener)
  assert.equal(typeof unsubscribe, 'function')
  assert.deepEqual(seen, [])

  const first = bus.request({ sessionId: 's1' })
  const second = bus.request({ sessionId: 's2', qaId: 's2#1' })
  assert.equal(seen.length, 2)
  assert.equal(seen[0], first)
  assert.equal(seen[1], second)

  unsubscribe()
  const third = bus.request({ sessionId: 's3' })
  assert.equal(third.nonce, 3)
  assert.equal(seen.length, 2)
  unsubscribe()
  assert.equal(seen.length, 2)
})

test('multiple subscribers are all notified and unsubscribe independently', () => {
  const bus = createFocusBus()
  const first = []
  const second = []
  const unsubscribeFirst = bus.subscribe(request => first.push(request.nonce))
  bus.subscribe(request => second.push(request.nonce))
  bus.request({ sessionId: 's1' })
  bus.request({ sessionId: 's2' })
  unsubscribeFirst()
  bus.request({ sessionId: 's3' })
  assert.deepEqual(first, [1, 2])
  assert.deepEqual(second, [1, 2, 3])
})

test('a throwing subscriber does not prevent later subscribers from being notified', () => {
  const bus = createFocusBus()
  const seen = []
  bus.subscribe(() => {
    throw new Error('listener boom')
  })
  bus.subscribe(request => seen.push(request.sessionId))
  const stored = bus.request({ sessionId: 's1' })
  assert.deepEqual(seen, ['s1'])
  assert.equal(bus.peek(), stored)
  bus.request({ sessionId: 's2' })
  assert.deepEqual(seen, ['s1', 's2'])
})

test('a reentrant request keeps the outer result and delivers A then B to every subscriber', () => {
  const bus = createFocusBus()
  const first = []
  const second = []
  let inner = null

  bus.subscribe(entry => {
    first.push(entry.sessionId)
    if (entry.sessionId === 'A' && inner === null) {
      inner = bus.request({ sessionId: 'B', qaId: 'b#1' })
    }
  })
  bus.subscribe(entry => second.push(entry.sessionId))

  const outer = bus.request({ sessionId: 'A' })

  // The outer call owns its frozen entry even though a listener stored a newer
  // request while A was being delivered. Reentrant notifications are queued so
  // every subscriber observes requests in the order they were made.
  assert.equal(outer.sessionId, 'A')
  assert.equal(outer.nonce, 1)
  assert.notEqual(inner, null)
  assert.equal(inner.sessionId, 'B')
  assert.equal(inner.nonce, 2)
  assert.deepEqual(first, ['A', 'B'])
  assert.deepEqual(second, ['A', 'B'])
  assert.equal(bus.peek(), inner)
  assert.equal(bus.take(), inner)
  assert.equal(bus.peek(), null)
})

test('stored requests are frozen and cannot be changed by listeners or callers', () => {
  const bus = createFocusBus()
  const received = []
  bus.subscribe(entry => received.push(entry))

  const stored = bus.request({ sessionId: 's1', qaId: 's1#1', extra: { nested: true } })
  assert.equal(Object.isFrozen(stored), true)
  assert.throws(() => {
    stored.sessionId = 'mutated'
  }, TypeError)
  assert.throws(() => {
    stored.injected = true
  }, TypeError)
  assert.equal(stored.sessionId, 's1')
  assert.equal(Object.hasOwn(stored, 'injected'), false)
  assert.equal(bus.peek(), stored)
  assert.equal(bus.peek().sessionId, 's1')

  assert.equal(received.length, 1)
  assert.equal(received[0], stored)
  assert.throws(() => {
    received[0].qaId = 'mutated'
  }, TypeError)
  assert.equal(bus.peek().qaId, 's1#1')

  const next = bus.request({ sessionId: 's2' })
  assert.equal(Object.isFrozen(next), true)
  assert.equal(next.nonce, 2)
  assert.equal(bus.take(), next)

  // The input is copied into the stored entry, so later input mutation cannot
  // rewrite the pending request either.
  const input = { sessionId: 's3' }
  const third = bus.request(input)
  input.sessionId = 'changed'
  assert.equal(third.sessionId, 's3')
  assert.equal(bus.peek().sessionId, 's3')
})
