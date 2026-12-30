// Token usage helpers shared by the Host service and the browser UI.
//
// DSH reports TokenUsage with disjoint prompt buckets: `inputTokens` is
// uncached input, while `cacheReadTokens`/`cacheWriteTokens` are separate.
// Billing input is their sum. Output is the second half of the total; optional
// reasoningTokens are already included in outputTokens and are not added again.
//
// `calls` counts model extraction attempts requested by this plugin's update.
// `reported` counts attempts for which the adapter returned a valid usage
// sample. Token buckets aggregate only reported samples, so a call can exist
// with no reported tokens.

function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function createEmptyUsage() {
  return {
    calls: 0,
    reported: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  }
}

/**
 * Normalize one DSH usage sample into disjoint buckets.
 * Returns null when required counts are missing/invalid or the total overflows
 * the safe integer range.
 */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const inputTokens = raw.inputTokens
  const outputTokens = raw.outputTokens
  if (!isCount(inputTokens) || !isCount(outputTokens)) return null
  const cacheReadTokens =
    raw.cacheReadTokens === undefined || raw.cacheReadTokens === null ? 0 : raw.cacheReadTokens
  const cacheWriteTokens =
    raw.cacheWriteTokens === undefined || raw.cacheWriteTokens === null ? 0 : raw.cacheWriteTokens
  if (!isCount(cacheReadTokens) || !isCount(cacheWriteTokens)) return null
  const totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
  if (!Number.isSafeInteger(totalTokens)) return null
  return { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, totalTokens }
}

/** Read a stored/job usage aggregate as a safe plain object; invalid => null. */
export function readUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const buckets = normalizeUsage(raw)
  if (!buckets) return null
  const reported =
    raw.reported === undefined || raw.reported === null
      ? buckets.totalTokens > 0
        ? 1
        : 0
      : raw.reported
  const calls =
    raw.calls === undefined || raw.calls === null ? reported : raw.calls
  if (!isCount(calls) || !isCount(reported) || reported > calls) return null
  return { calls, reported, ...buckets }
}

/** Persistable detached usage snapshot; invalid input becomes an empty record. */
export function snapshotUsage(raw) {
  return readUsage(raw) ?? createEmptyUsage()
}

/** Count one model extraction attempt (whether or not usage is reported). */
export function noteUsageCall(target) {
  if (!target || typeof target !== 'object') return target
  if (!isCount(target.calls) || !Number.isSafeInteger(target.calls + 1)) return target
  target.calls += 1
  return target
}

/**
 * Add one observed model-call usage sample to a mutable aggregate.
 * Invalid or overflowing samples are ignored; the aggregate is returned.
 */
export function addUsageSample(target, raw) {
  if (!target || typeof target !== 'object') return target
  const sample = normalizeUsage(raw)
  if (!sample) return target
  const inputTokens = target.inputTokens + sample.inputTokens
  const cacheReadTokens = target.cacheReadTokens + sample.cacheReadTokens
  const cacheWriteTokens = target.cacheWriteTokens + sample.cacheWriteTokens
  const outputTokens = target.outputTokens + sample.outputTokens
  const totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
  const reported = target.reported + 1
  if (
    !isCount(target.calls) ||
    !isCount(reported) ||
    reported > target.calls ||
    !isCount(inputTokens) ||
    !isCount(cacheReadTokens) ||
    !isCount(cacheWriteTokens) ||
    !isCount(outputTokens) ||
    !isCount(totalTokens)
  ) {
    return target
  }
  target.reported = reported
  target.inputTokens = inputTokens
  target.cacheReadTokens = cacheReadTokens
  target.cacheWriteTokens = cacheWriteTokens
  target.outputTokens = outputTokens
  target.totalTokens = totalTokens
  return target
}

/** Format a token count with plain three-digit grouping; invalid => ''. */
export function formatTokenCount(value) {
  if (!isCount(value)) return ''
  const digits = String(value)
  const groups = []
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end))
  }
  return groups.join(',')
}
