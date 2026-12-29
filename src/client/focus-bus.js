/**
 * Tiny in-memory bus for cross-component "focus this session/QA" requests.
 *
 * The latest request replaces any pending one and carries a monotonically
 * increasing nonce so consumers can distinguish repeated requests with
 * identical payloads. `peek` observes without consuming, `take` consumes.
 *
 * Stored entries are frozen shallow copies. Notifications are drained in
 * request order, so a listener that makes a newer request while an earlier one
 * is being delivered cannot change the outer request's return value or
 * reorder delivery for subscribers that have not seen the earlier request yet.
 */
export function createFocusBus() {
  let pending = null
  let nonce = 0
  let draining = false
  const queue = []
  const listeners = new Set()

  function notify(entry) {
    for (const listener of [...listeners]) {
      try {
        listener(entry)
      } catch {
        // A failing subscriber must not prevent the remaining subscribers
        // from being notified. Subscribers own their error handling.
      }
    }
  }

  function request(input) {
    nonce += 1
    const base = input && typeof input === 'object' ? input : {}
    const entry = Object.freeze({ ...base, nonce })
    pending = entry
    queue.push(entry)
    if (draining) return entry
    draining = true
    try {
      while (queue.length > 0) {
        notify(queue.shift())
      }
    } finally {
      draining = false
    }
    return entry
  }

  function peek() {
    return pending
  }

  function take() {
    const current = pending
    pending = null
    return current
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {}
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return { request, peek, take, subscribe }
}
