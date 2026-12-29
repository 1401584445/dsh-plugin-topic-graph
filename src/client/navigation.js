import { PANEL_ID } from '../shared/contract.js'

const DEFAULT_TIMEOUT_MS = 2000
const DEFAULT_INTERVAL_MS = 100
const DEFAULT_HIGHLIGHT_MS = 2400
// Hard cap on polling attempts. Even a pathological interval/timeout pair can
// never turn a locate request into an unbounded loop.
const MAX_POLL_ATTEMPTS = 1000
const ROOT_SELECTOR = '[data-conversation-scroll]'
const HIGHLIGHT_OUTLINE = '2px solid var(--dsw-alias-brand-primary)'
const HIGHLIGHT_OUTLINE_OFFSET = '4px'
// Active highlight restores keyed by element. A new highlight settles the
// previous one before capturing its own base styles; weak keys never keep a
// detached chat element alive.
const activeRestores = new WeakMap()

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function defaultWait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function noop() {}

/**
 * Whether an element is rendered. Elements without `getClientRects` (plain
 * test doubles and non-layout hosts) are treated as visible; an element whose
 * layout probe throws is treated as hidden.
 */
function isVisible(element) {
  if (!element || (typeof element !== 'object' && typeof element !== 'function')) return false
  if (typeof element.getClientRects !== 'function') return true
  try {
    const rects = element.getClientRects()
    return Boolean(rects) && typeof rects.length === 'number' && rects.length > 0
  } catch {
    return false
  }
}

function firstVisibleMatch(root, selector) {
  try {
    if (typeof root.querySelectorAll === 'function') {
      const matches = root.querySelectorAll(selector)
      if (matches && typeof matches.length === 'number') {
        for (let index = 0; index < matches.length; index += 1) {
          const candidate = matches[index]
          if (isVisible(candidate)) return candidate
        }
      }
      return null
    }
    if (typeof root.querySelector === 'function') {
      const candidate = root.querySelector(selector)
      return isVisible(candidate) ? candidate : null
    }
  } catch {
    return null
  }
  return null
}

function findTurnInDocument(doc, turn) {
  let roots
  try {
    roots = doc.querySelectorAll(ROOT_SELECTOR)
  } catch {
    return null
  }
  if (!roots || typeof roots.length !== 'number') return null

  // `turn` is already known to be a finite number, so only a numeric literal is
  // ever interpolated into these selectors.
  const tailSelector = `[data-turn-tail="${turn}"]`
  const processSelector = `[data-turn-process="${turn}"]`

  for (let index = 0; index < roots.length; index += 1) {
    const root = roots[index]
    if (!isVisible(root)) continue
    // Tail is the settled answer anchor; process covers a turn whose tail has
    // not rendered yet. Both stay within the same conversation root.
    const tail = firstVisibleMatch(root, tailSelector)
    if (tail !== null) return tail
    const process = firstVisibleMatch(root, processSelector)
    if (process !== null) return process
  }
  return null
}

/**
 * Find the rendered anchor for a conversation turn without clicking or
 * mutating anything. Polls the currently visible conversation-scroll roots and
 * gives up after a bounded timeout.
 *
 * Options: `{ document, timeoutMs, intervalMs, wait }`. Invalid turns and a
 * missing document return `null` before any DOM work. `timeoutMs <= 0` performs
 * exactly one check, the final wait is shortened to the remaining budget, and
 * the loop is hard-capped at 1000 attempts.
 */
export async function findTurnElement(turn, options = {}) {
  if (!isFiniteNumber(turn)) return null
  const settings = options && typeof options === 'object' ? options : {}
  const doc = settings.document === undefined ? globalThis.document : settings.document
  if (!doc || typeof doc.querySelectorAll !== 'function') return null

  const timeoutMs = isFiniteNumber(settings.timeoutMs) ? settings.timeoutMs : DEFAULT_TIMEOUT_MS
  const intervalMs =
    isFiniteNumber(settings.intervalMs) && settings.intervalMs > 0
      ? settings.intervalMs
      : DEFAULT_INTERVAL_MS
  const wait = typeof settings.wait === 'function' ? settings.wait : defaultWait

  // Elapsed time is derived from completed waits, so an injected wait keeps the
  // bound deterministic even when it does not advance a real clock.
  let elapsed = 0
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    const found = findTurnInDocument(doc, turn)
    if (found !== null) return found
    if (elapsed >= timeoutMs || attempt === MAX_POLL_ATTEMPTS - 1) return null
    // Never sleep past the deadline: the last wait is shortened to the
    // remaining budget instead of overshooting by one interval.
    const delay = Math.min(intervalMs, timeoutMs - elapsed)
    await wait(delay)
    elapsed += delay
  }
  return null
}

/**
 * Temporarily outline an element with the DSH brand token, then restore its
 * previous inline outline values. Only `style.outline` and
 * `style.outlineOffset` are touched; text and chat DOM are never modified.
 *
 * Options: `{ setTimeout, clearTimeout, durationMs }`. The returned cleanup
 * restores immediately, cancels the pending timer when possible, and is safe to
 * call repeatedly. Starting a new highlight on the same element first restores
 * the previous one, so overlapping calls always return to the true base style.
 */
export function highlightTemporarily(element, options = {}) {
  const settings = options && typeof options === 'object' ? options : {}
  const schedule =
    settings.setTimeout === undefined ? globalThis.setTimeout : settings.setTimeout
  const isElementLike =
    element && (typeof element === 'object' || typeof element === 'function')
  if (!isElementLike || typeof schedule !== 'function') return noop

  const durationMs =
    isFiniteNumber(settings.durationMs) && settings.durationMs >= 0
      ? settings.durationMs
      : DEFAULT_HIGHLIGHT_MS
  // A caller-supplied scheduler can bring its own canceller. Numeric timer ids
  // (browser timers and timer wrappers) are cancelled through the global
  // canceller; non-numeric ids from a custom scheduler are left to it.
  const customSchedule = settings.setTimeout !== undefined

  // Overlapping highlights on the same element: settle the earlier one back to
  // its true base before reading that base for this highlight. The earlier
  // restore stays idempotent, so a stale timer callback or a cleanup retained
  // by the first caller cannot undo this new highlight.
  const active = activeRestores.get(element)
  if (typeof active === 'function') {
    try {
      active()
    } catch {
      // An earlier restore handles its own style errors; keep installing this
      // highlight rather than leaving the element stuck.
    }
  }

  let style
  let previousOutline
  let previousOutlineOffset
  let captured = false
  try {
    style = element.style
    if (!style) return noop
    previousOutline = style.outline
    previousOutlineOffset = style.outlineOffset
    captured = true
    style.outline = HIGHLIGHT_OUTLINE
    style.outlineOffset = HIGHLIGHT_OUTLINE_OFFSET
  } catch {
    // If base values were captured before a write failed, put them back;
    // otherwise leave the unwritable style object untouched.
    if (captured) {
      try {
        style.outline = previousOutline
      } catch {
        // Ignore a style object that became unwritable.
      }
      try {
        style.outlineOffset = previousOutlineOffset
      } catch {
        // Ignore a style object that became unwritable.
      }
    }
    return noop
  }

  let restored = false
  let timer = null

  function restore() {
    if (restored) return
    restored = true
    if (timer !== null && timer !== undefined) {
      const cancel =
        typeof settings.clearTimeout === 'function'
          ? settings.clearTimeout
          : typeof globalThis.clearTimeout === 'function' &&
              (!customSchedule || typeof timer === 'number')
            ? globalThis.clearTimeout
            : null
      if (cancel) {
        try {
          cancel(timer)
        } catch {
          // Cancellation is best effort; the timer callback itself is idempotent.
        }
      }
    }
    timer = null
    try {
      style.outline = previousOutline
    } catch {
      // Ignore a style object that became unwritable.
    }
    try {
      style.outlineOffset = previousOutlineOffset
    } catch {
      // Ignore a style object that became unwritable.
    }
    // Only remove our own registration; a newer highlight may already own the
    // element by the time an older timer or cleanup runs.
    if (activeRestores.get(element) === restore) activeRestores.delete(element)
  }

  // Register before scheduling so a scheduler that invokes its callback
  // synchronously still leaves no stale entry behind.
  activeRestores.set(element, restore)

  try {
    timer = schedule(restore, durationMs)
  } catch {
    restore()
    return noop
  }

  return restore
}

/**
 * Navigation adapter for the topic graph.
 *
 * Options are forwarded to the helpers: `{ document, timeoutMs, intervalMs,
 * wait }` for locating a turn and `{ setTimeout, clearTimeout, durationMs }`
 * for the temporary highlight.
 */
export function createNavigator(ctx, focusBus, options = {}) {
  const settings = options && typeof options === 'object' ? options : {}
  const { setTimeout: highlightSchedule, clearTimeout: highlightCancel, durationMs, ...findOptions } =
    settings
  const highlightOptions = {
    setTimeout: highlightSchedule,
    clearTimeout: highlightCancel,
    durationMs,
  }

  function openSession(sessionId) {
    return ctx.uiWorkspace.openSession(sessionId)
  }

  async function openQaAndLocate({ sessionId, qaId, turn } = {}) {
    // Open first so the conversation renders; errors from openSession are left
    // to the caller instead of being swallowed here.
    ctx.uiWorkspace.openSession(sessionId)
    const element = await findTurnElement(turn, findOptions)
    if (element === null) {
      focusBus.request({ sessionId, qaId, expandQa: true, noticeKey: 'locateFailed' })
      ctx.layout.selectPanel(PANEL_ID)
      return false
    }
    if (typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    highlightTemporarily(element, highlightOptions)
    return true
  }

  return { openSession, openQaAndLocate }
}
