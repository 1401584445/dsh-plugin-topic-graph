import test from 'node:test'
import assert from 'node:assert/strict'
import { PANEL_ID } from '../src/shared/contract.js'
import { createFocusBus } from '../src/client/focus-bus.js'
import {
  createNavigator,
  findTurnElement,
  highlightTemporarily,
} from '../src/client/navigation.js'

const ROOT_SELECTOR = '[data-conversation-scroll]'
const tailSelector = turn => `[data-turn-tail="${turn}"]`
const processSelector = turn => `[data-turn-process="${turn}"]`

function makeTarget({ visible = true, text = 'turn content' } = {}) {
  const target = {
    style: {},
    textContent: text,
    scrollCalls: [],
    getClientRects: () => (visible ? [{ width: 120, height: 40 }] : []),
    scrollIntoView(options) {
      target.scrollCalls.push(options)
    },
  }
  return target
}

function makeRoot({ visible = true, matches = {}, singleQuery = false } = {}) {
  const queries = []
  const root = {
    queries,
    getClientRects: () => (visible ? [{ width: 320, height: 480 }] : []),
  }
  function match(selector) {
    queries.push(selector)
    return matches[selector]
  }
  if (singleQuery) {
    root.querySelector = selector => match(selector)?.[0] ?? null
  } else {
    root.querySelectorAll = selector => match(selector) ?? []
  }
  return root
}

function makeDocument(roots) {
  const queries = []
  return {
    queries,
    querySelectorAll(selector) {
      queries.push(selector)
      return selector === ROOT_SELECTOR ? roots : []
    },
  }
}

function makeContext() {
  const events = []
  return {
    events,
    uiWorkspace: {
      openSession(sessionId) {
        events.push(['openSession', sessionId])
      },
    },
    layout: {
      selectPanel(panelId) {
        events.push(['selectPanel', panelId])
      },
    },
  }
}

function createHighlightScheduler() {
  const records = []
  const cancelledIds = []
  return {
    records,
    cancelledIds,
    pendingIds() {
      return records
        .filter(record => !record.cancelled && !record.fired)
        .map(record => record.id)
    },
    setTimeout(callback, delay) {
      const record = { id: records.length + 1, callback, delay, cancelled: false, fired: false }
      records.push(record)
      return record.id
    },
    clearTimeout(id) {
      const record = records.find(record => record.id === id)
      if (record) record.cancelled = true
      cancelledIds.push(id)
    },
    fire(id) {
      const record = records.find(record => record.id === id)
      assert.ok(record, `timer ${id} must have been scheduled`)
      record.fired = true
      // Invoke even when the timer was cancelled: this simulates a callback
      // that was already queued or retained, which restore must tolerate.
      record.callback()
    },
  }
}

function highlightWith(scheduler, element, durationMs) {
  return highlightTemporarily(element, {
    setTimeout: (callback, delay) => scheduler.setTimeout(callback, delay),
    clearTimeout: id => scheduler.clearTimeout(id),
    ...(durationMs === undefined ? {} : { durationMs }),
  })
}

test('findTurnElement returns the visible tail anchor and prefers it over the process anchor', async () => {
  const tail = makeTarget()
  const process = makeTarget()
  const root = makeRoot({
    matches: { [tailSelector(7)]: [tail], [processSelector(7)]: [process] },
  })
  const doc = makeDocument([root])
  const waits = []

  const result = await findTurnElement(7, {
    document: doc,
    timeoutMs: 500,
    intervalMs: 100,
    wait: async ms => {
      waits.push(ms)
    },
  })

  assert.equal(result, tail)
  assert.deepEqual(doc.queries, [ROOT_SELECTOR])
  assert.deepEqual(root.queries, [tailSelector(7)])
  assert.deepEqual(waits, [])
  assert.deepEqual(tail.scrollCalls, [])
})

test('findTurnElement falls back to the process anchor when the tail is absent', async () => {
  const process = makeTarget()
  const root = makeRoot({ matches: { [processSelector(3)]: [process] } })
  const doc = makeDocument([root])

  const result = await findTurnElement(3, { document: doc, timeoutMs: 0 })

  assert.equal(result, process)
  assert.deepEqual(root.queries, [tailSelector(3), processSelector(3)])
})

test('findTurnElement skips invisible roots and invisible candidates, then keeps looking later', async () => {
  const hiddenRootTail = makeTarget()
  const hiddenRoot = makeRoot({
    visible: false,
    matches: { [tailSelector(4)]: [hiddenRootTail] },
  })
  const hiddenTail = makeTarget({ visible: false })
  const hiddenProcess = makeTarget({ visible: false })
  const middle = makeRoot({
    matches: { [tailSelector(4)]: [hiddenTail], [processSelector(4)]: [hiddenProcess] },
  })
  const laterTail = makeTarget()
  const later = makeRoot({ matches: { [tailSelector(4)]: [laterTail] } })
  const doc = makeDocument([hiddenRoot, middle, later])

  const result = await findTurnElement(4, { document: doc, timeoutMs: 0 })

  assert.equal(result, laterTail)
  assert.equal(hiddenRoot.queries.length, 0)
  assert.deepEqual(middle.queries, [tailSelector(4), processSelector(4)])
})

test('findTurnElement uses a visible process anchor when the matching tail is invisible', async () => {
  const hiddenTail = makeTarget({ visible: false })
  const visibleProcess = makeTarget()
  const root = makeRoot({
    matches: { [tailSelector(2)]: [hiddenTail], [processSelector(2)]: [visibleProcess] },
  })
  const laterTail = makeTarget()
  const later = makeRoot({ matches: { [tailSelector(2)]: [laterTail] } })
  const doc = makeDocument([root, later])

  const result = await findTurnElement(2, { document: doc, timeoutMs: 0 })

  // The visible process anchor in the first visible root is the first match.
  assert.equal(result, visibleProcess)
  assert.equal(later.queries.length, 0)
})

test('findTurnElement treats missing getClientRects as visible and accepts querySelector-only roots', async () => {
  const target = { style: {} }
  const withoutQuery = {}
  const singleQuery = makeRoot({
    visible: false,
    singleQuery: true,
    matches: { [tailSelector(1)]: [target] },
  })
  // A root without getClientRects counts as visible.
  delete singleQuery.getClientRects
  const doc = makeDocument([withoutQuery, singleQuery])

  assert.equal(await findTurnElement(1, { document: doc, timeoutMs: 0 }), target)
})

test('findTurnElement returns null for non-finite turns without querying or waiting', async () => {
  const doc = makeDocument([])
  let waits = 0
  const invalidTurns = [NaN, Infinity, -Infinity, '3', null, undefined, {}, 3n]

  for (const turn of invalidTurns) {
    const result = await findTurnElement(turn, {
      document: doc,
      timeoutMs: 1000,
      wait: async () => {
        waits += 1
      },
    })
    assert.equal(result, null)
  }

  assert.deepEqual(doc.queries, [])
  assert.equal(waits, 0)
})

test('findTurnElement returns null without querying when document is missing or unusable', async () => {
  let waits = 0
  const wait = async () => {
    waits += 1
  }
  for (const document of [null, {}, { querySelectorAll: null }]) {
    assert.equal(await findTurnElement(1, { document, timeoutMs: 1000, wait }), null)
  }
  if (typeof globalThis.document === 'undefined') {
    assert.equal(await findTurnElement(1, { timeoutMs: 1000, wait }), null)
  }
  assert.equal(waits, 0)
})

test('findTurnElement polls at a bounded interval and returns null after the timeout', async () => {
  const doc = makeDocument([])
  const waits = []

  const result = await findTurnElement(8, {
    document: doc,
    timeoutMs: 300,
    intervalMs: 100,
    wait: async ms => {
      waits.push(ms)
    },
  })

  assert.equal(result, null)
  assert.deepEqual(waits, [100, 100, 100])
  assert.equal(doc.queries.length, 4)
})

test('findTurnElement performs exactly one check when timeoutMs is zero or negative', async () => {
  for (const timeoutMs of [0, -100]) {
    const doc = makeDocument([])
    const waits = []
    const result = await findTurnElement(8, {
      document: doc,
      timeoutMs,
      intervalMs: 100,
      wait: async ms => {
        waits.push(ms)
      },
    })
    assert.equal(result, null)
    assert.equal(doc.queries.length, 1)
    assert.deepEqual(waits, [])
  }
})

test('findTurnElement returns a target that appears after two waits', async () => {
  const target = makeTarget()
  let tailQueries = 0
  const root = {
    getClientRects: () => [{ width: 1, height: 1 }],
    querySelectorAll(selector) {
      if (selector !== tailSelector(5)) return []
      tailQueries += 1
      return tailQueries >= 3 ? [target] : []
    },
  }
  const doc = makeDocument([root])
  const waits = []

  const result = await findTurnElement(5, {
    document: doc,
    timeoutMs: 500,
    intervalMs: 50,
    wait: async ms => {
      waits.push(ms)
    },
  })

  assert.equal(result, target)
  assert.equal(tailQueries, 3)
  assert.deepEqual(waits, [50, 50])
})

test('findTurnElement shortens the final wait to the remaining timeout budget', async () => {
  const cases = [
    { timeoutMs: 250, intervalMs: 100, expectedWaits: [100, 100, 50] },
    { timeoutMs: 40, intervalMs: 100, expectedWaits: [40] },
  ]

  for (const { timeoutMs, intervalMs, expectedWaits } of cases) {
    const doc = makeDocument([])
    const waits = []
    const result = await findTurnElement(5, {
      document: doc,
      timeoutMs,
      intervalMs,
      wait: async ms => {
        waits.push(ms)
      },
    })
    assert.equal(result, null)
    assert.deepEqual(waits, expectedWaits)
    assert.equal(doc.queries.length, expectedWaits.length + 1)
  }
})

test('findTurnElement stays defensive when the document or a root throws', async () => {
  const throwingDocument = {
    querySelectorAll() {
      throw new Error('broken document')
    },
  }
  assert.equal(await findTurnElement(1, { document: throwingDocument, timeoutMs: 0 }), null)

  const throwingRoot = {
    getClientRects: () => [{ width: 1, height: 1 }],
    querySelectorAll() {
      throw new Error('broken root')
    },
  }
  const doc = makeDocument([throwingRoot, null, {}])
  assert.equal(await findTurnElement(1, { document: doc, timeoutMs: 0 }), null)
})

test('highlightTemporarily outlines with the brand token and restores after the timer fires', () => {
  const element = {
    style: { outline: '1px solid red', outlineOffset: '2px', color: 'rgb(1, 2, 3)' },
    textContent: 'original text',
  }
  let scheduled = null
  let scheduledDelay = null
  const cancelled = []

  const cleanup = highlightTemporarily(element, {
    setTimeout(callback, delay) {
      scheduled = callback
      scheduledDelay = delay
      return 42
    },
    clearTimeout(id) {
      cancelled.push(id)
    },
  })

  assert.equal(typeof cleanup, 'function')
  assert.equal(scheduledDelay, 2400)
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')
  assert.equal(element.style.color, 'rgb(1, 2, 3)')
  assert.equal(element.textContent, 'original text')

  scheduled()
  assert.equal(element.style.outline, '1px solid red')
  assert.equal(element.style.outlineOffset, '2px')
  assert.equal(element.style.color, 'rgb(1, 2, 3)')
  assert.equal(element.textContent, 'original text')

  cleanup()
  cleanup()
  assert.equal(element.style.outline, '1px solid red')
  assert.deepEqual(cancelled, [42])
})

test('highlightTemporarily cleanup restores immediately, cancels once, and is idempotent', () => {
  const element = { style: { outline: '1px dotted blue', outlineOffset: '0px' } }
  const scheduled = []
  const cancelled = []

  const cleanup = highlightTemporarily(element, {
    durationMs: 1000,
    setTimeout(callback) {
      scheduled.push(callback)
      return 7
    },
    clearTimeout(id) {
      cancelled.push(id)
    },
  })

  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  cleanup()
  assert.equal(element.style.outline, '1px dotted blue')
  assert.equal(element.style.outlineOffset, '0px')
  assert.deepEqual(cancelled, [7])

  // A stale timer firing after cleanup must not clobber a later style change,
  // and repeated cleanup must not restore again or cancel twice.
  element.style.outline = 'changed by someone else'
  scheduled[0]()
  cleanup()
  assert.equal(element.style.outline, 'changed by someone else')
  assert.deepEqual(cancelled, [7])
})

test('highlightTemporarily is an inert no-op for missing elements, styles, or schedulers', () => {
  for (const element of [null, undefined, {}, { style: null }]) {
    const cleanup = highlightTemporarily(element)
    assert.equal(typeof cleanup, 'function')
    assert.doesNotThrow(() => cleanup())
    assert.doesNotThrow(() => cleanup())
  }

  const element = { style: { outline: 'original', outlineOffset: '1px' } }
  const cleanup = highlightTemporarily(element, { setTimeout: null })
  assert.equal(typeof cleanup, 'function')
  assert.equal(element.style.outline, 'original')
  assert.equal(element.style.outlineOffset, '1px')
  assert.doesNotThrow(() => cleanup())
})

test('highlightTemporarily tolerates style objects that reject writes', () => {
  const style = {
    get outline() {
      return 'original'
    },
    set outline(value) {
      throw new Error(`read only: ${value}`)
    },
    outlineOffset: '0px',
  }
  let scheduled = 0
  const cleanup = highlightTemporarily(
    { style },
    {
      setTimeout() {
        scheduled += 1
        return 1
      },
    },
  )

  assert.equal(typeof cleanup, 'function')
  assert.equal(scheduled, 0)
  assert.equal(style.outlineOffset, '0px')
  assert.doesNotThrow(() => cleanup())
})

test('highlightTemporarily treats a throwing style getter as a safe no-op', () => {
  let reads = 0
  const element = {
    get style() {
      reads += 1
      throw new Error('style unavailable')
    },
  }
  let scheduled = 0
  let cleanup

  assert.doesNotThrow(() => {
    cleanup = highlightTemporarily(element, {
      setTimeout() {
        scheduled += 1
        return 1
      },
    })
  })
  assert.equal(typeof cleanup, 'function')
  assert.equal(reads, 1)
  assert.equal(scheduled, 0)
  assert.doesNotThrow(() => cleanup())
  assert.doesNotThrow(() => cleanup())
  assert.equal(reads, 1)
})

test('overlapping highlights restore the base styles when timers fire first then second', () => {
  const scheduler = createHighlightScheduler()
  const element = {
    style: { outline: 'base outline', outlineOffset: 'base offset', color: 'inherit' },
    textContent: 'unchanged text',
  }

  const firstCleanup = highlightWith(scheduler, element)
  const firstId = scheduler.pendingIds()[0]
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')

  const secondCleanup = highlightWith(scheduler, element)
  // Starting the second highlight settled and cancelled the first timer.
  assert.deepEqual(scheduler.cancelledIds, [firstId])
  assert.deepEqual(scheduler.pendingIds(), [firstId + 1])
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')

  // A stale first timer firing after the second highlight started is a no-op.
  scheduler.fire(firstId)
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')

  // The last callback returns to the original inline values.
  scheduler.fire(firstId + 1)
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
  assert.equal(element.style.color, 'inherit')
  assert.equal(element.textContent, 'unchanged text')

  firstCleanup()
  firstCleanup()
  secondCleanup()
  secondCleanup()
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
})

test('overlapping highlights keep the base styles when timers fire second then first', () => {
  const scheduler = createHighlightScheduler()
  const element = { style: { outline: 'base outline', outlineOffset: 'base offset' } }

  const firstCleanup = highlightWith(scheduler, element)
  const secondCleanup = highlightWith(scheduler, element)
  const [firstId, secondId] = scheduler.records.map(record => record.id)

  scheduler.fire(secondId)
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')

  // The stale first callback runs last and must leave the base values alone.
  scheduler.fire(firstId)
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')

  firstCleanup()
  firstCleanup()
  secondCleanup()
  secondCleanup()
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
  assert.deepEqual(scheduler.pendingIds(), [])
})

test('a stale cleanup from the first highlight cannot clobber the second highlight', () => {
  const scheduler = createHighlightScheduler()
  const element = { style: { outline: 'base outline', outlineOffset: 'base offset' } }

  const firstCleanup = highlightWith(scheduler, element)
  const secondCleanup = highlightWith(scheduler, element)
  const secondId = scheduler.records[1].id

  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  firstCleanup()
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')
  assert.deepEqual(scheduler.pendingIds(), [secondId])

  firstCleanup()
  firstCleanup()
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')
  assert.deepEqual(scheduler.pendingIds(), [secondId])

  secondCleanup()
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
  secondCleanup()
  secondCleanup()
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
})

test('a later highlight after the first has finished still restores the original base', () => {
  const scheduler = createHighlightScheduler()
  const element = { style: { outline: 'base outline', outlineOffset: 'base offset' } }

  highlightWith(scheduler, element)
  scheduler.fire(scheduler.records[0].id)
  assert.equal(element.style.outline, 'base outline')

  highlightWith(scheduler, element)
  assert.equal(element.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(element.style.outlineOffset, '4px')
  scheduler.fire(scheduler.records[1].id)
  assert.equal(element.style.outline, 'base outline')
  assert.equal(element.style.outlineOffset, 'base offset')
})

test('navigator.openSession delegates to uiWorkspace.openSession', () => {
  const ctx = makeContext()
  const navigator = createNavigator(ctx, createFocusBus())

  navigator.openSession('session-1')

  assert.deepEqual(ctx.events, [['openSession', 'session-1']])
})

test('openQaAndLocate opens the session, scrolls, and highlights without leaving the conversation', async () => {
  const target = makeTarget({ text: 'the answer text' })
  target.style = { outline: '1px solid transparent', outlineOffset: '0px', color: 'inherit' }
  const root = makeRoot({ matches: { [tailSelector(4)]: [target] } })
  const doc = makeDocument([root])
  const ctx = makeContext()
  const bus = createFocusBus()
  let requestCalls = 0
  const focusBus = {
    request(payload) {
      requestCalls += 1
      return bus.request(payload)
    },
  }
  let scheduled = null
  const navigator = createNavigator(ctx, focusBus, {
    document: doc,
    timeoutMs: 0,
    intervalMs: 100,
    wait: async () => {
      throw new Error('a found target must not wait')
    },
    setTimeout(callback, delay) {
      scheduled = { callback, delay }
      return 1
    },
  })

  const opened = await navigator.openQaAndLocate({ sessionId: 's1', qaId: 's1#4', turn: 4 })

  assert.equal(opened, true)
  assert.deepEqual(ctx.events, [['openSession', 's1']])
  assert.equal(requestCalls, 0)
  assert.equal(bus.peek(), null)
  assert.deepEqual(target.scrollCalls, [{ behavior: 'smooth', block: 'center' }])
  assert.equal(target.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(target.style.outlineOffset, '4px')
  assert.equal(target.style.color, 'inherit')
  assert.equal(target.textContent, 'the answer text')
  assert.deepEqual(root.queries, [tailSelector(4)])
  assert.equal(doc.queries.length, 1)
  assert.equal(scheduled.delay, 2400)

  // The outline stays until the highlight duration elapses.
  assert.equal(target.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  scheduled.callback()
  assert.equal(target.style.outline, '1px solid transparent')
  assert.equal(target.style.outlineOffset, '0px')
  assert.equal(target.textContent, 'the answer text')
})

test('openQaAndLocate still succeeds when a found target has no scrollIntoView', async () => {
  const target = makeTarget()
  delete target.scrollIntoView
  const root = makeRoot({ matches: { [tailSelector(6)]: [target] } })
  const ctx = makeContext()
  let scheduled = null
  const navigator = createNavigator(ctx, createFocusBus(), {
    document: makeDocument([root]),
    timeoutMs: 0,
    setTimeout(callback) {
      scheduled = callback
      return 1
    },
  })

  const opened = await navigator.openQaAndLocate({ sessionId: 's2', qaId: 's2#6', turn: 6 })

  assert.equal(opened, true)
  assert.equal(target.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.deepEqual(ctx.events, [['openSession', 's2']])
  scheduled()
  assert.equal(target.style.outline, undefined)
  assert.equal(target.style.outlineOffset, undefined)
})

test('openQaAndLocate falls back to the graph with the exact focus request when the turn is not found', async () => {
  const hidden = makeTarget({ visible: false })
  const root = makeRoot({ matches: { [tailSelector(9)]: [hidden] } })
  const doc = makeDocument([root])
  const ctx = makeContext()
  const bus = createFocusBus()
  const requestArgs = []
  const focusBus = {
    request(payload) {
      requestArgs.push(payload)
      return bus.request(payload)
    },
  }
  const waits = []
  let scheduled = 0
  const navigator = createNavigator(ctx, focusBus, {
    document: doc,
    timeoutMs: 100,
    intervalMs: 50,
    wait: async ms => {
      waits.push(ms)
    },
    setTimeout() {
      scheduled += 1
      return 1
    },
  })

  const opened = await navigator.openQaAndLocate({ sessionId: 's1', qaId: 's1#9', turn: 9 })

  assert.equal(opened, false)
  assert.equal(PANEL_ID, 'topic-graph')
  assert.deepEqual(ctx.events, [
    ['openSession', 's1'],
    ['selectPanel', PANEL_ID],
  ])
  assert.equal(requestArgs.length, 1)
  assert.deepEqual(requestArgs[0], {
    sessionId: 's1',
    qaId: 's1#9',
    expandQa: true,
    noticeKey: 'locateFailed',
  })
  assert.deepEqual(Object.keys(requestArgs[0]).sort(), [
    'expandQa',
    'noticeKey',
    'qaId',
    'sessionId',
  ])
  const stored = bus.take()
  const { nonce, ...payload } = stored
  assert.equal(typeof nonce, 'number')
  assert.deepEqual(payload, requestArgs[0])
  assert.equal(bus.peek(), null)
  assert.deepEqual(waits, [50, 50])
  assert.equal(doc.queries.length, 3)
  assert.deepEqual(hidden.scrollCalls, [])
  assert.equal(hidden.style.outline, undefined)
  assert.equal(scheduled, 0)
})

test('openQaAndLocate lets uiWorkspace.openSession failures reach the caller', async () => {
  const failure = new Error('cannot open session')
  let requested = 0
  const ctx = {
    uiWorkspace: {
      openSession() {
        throw failure
      },
    },
    layout: {
      selectPanel() {
        throw new Error('must not select a panel after a failed open')
      },
    },
  }
  const navigator = createNavigator(
    ctx,
    {
      request() {
        requested += 1
      },
    },
    { document: makeDocument([]), timeoutMs: 0 },
  )

  await assert.rejects(
    () => navigator.openQaAndLocate({ sessionId: 's1', qaId: 's1#1', turn: 1 }),
    error => error === failure,
  )
  assert.equal(requested, 0)
})

test('importing navigation does not read document', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let accesses = 0
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    get() {
      accesses += 1
      throw new Error('document was read during import')
    },
  })
  try {
    const fresh = await import(`../src/client/navigation.js?import-check=${Date.now()}-${Math.random()}`)
    assert.equal(typeof fresh.createNavigator, 'function')
    assert.equal(typeof fresh.findTurnElement, 'function')
    assert.equal(typeof fresh.highlightTemporarily, 'function')
    assert.equal(accesses, 0)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
  }
})
