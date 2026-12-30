import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addUsageSample,
  createEmptyUsage,
  formatTokenCount,
  normalizeUsage,
  noteUsageCall,
  readUsage,
  snapshotUsage,
} from '../src/shared/usage.js'

test('normalizeUsage reads disjoint DSH prompt and output buckets', () => {
  assert.deepEqual(
    normalizeUsage({
      inputTokens: 12,
      outputTokens: 34,
      cacheReadTokens: 56,
      cacheWriteTokens: 7,
      reasoningTokens: 20,
    }),
    {
      inputTokens: 12,
      outputTokens: 34,
      cacheReadTokens: 56,
      cacheWriteTokens: 7,
      totalTokens: 109,
    },
  )
  assert.deepEqual(
    normalizeUsage({ inputTokens: 3, outputTokens: 4 }),
    { inputTokens: 3, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  )
})

test('normalizeUsage and readUsage reject malformed or unsafe counts', () => {
  for (const raw of [
    null,
    undefined,
    'bad',
    [],
    {},
    { inputTokens: 1 },
    { outputTokens: 1 },
    { inputTokens: -1, outputTokens: 1 },
    { inputTokens: 1.5, outputTokens: 1 },
    { inputTokens: 1, outputTokens: 1, cacheReadTokens: 'x' },
    { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 10 },
  ]) {
    assert.equal(normalizeUsage(raw), null, 'normalizeUsage: ' + JSON.stringify(raw))
    assert.equal(readUsage(raw), null, 'readUsage: ' + JSON.stringify(raw))
  }
  assert.equal(readUsage({ calls: -1, inputTokens: 1, outputTokens: 1 }), null)
  assert.equal(readUsage({ calls: 1, reported: 2, inputTokens: 1, outputTokens: 1 }), null)
  assert.equal(readUsage({ calls: 2, reported: 0, inputTokens: 0, outputTokens: 0 }).calls, 2)
  assert.equal(readUsage({ calls: 2, inputTokens: 1, outputTokens: 1 }).reported, 1)
  assert.equal(readUsage({ calls: 0, reported: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 }).calls, 0)
})

test('usage aggregation counts calls, reported samples, and disjoint token buckets', () => {
  const usage = createEmptyUsage()
  noteUsageCall(usage)
  addUsageSample(usage, { inputTokens: 10, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 2 })
  noteUsageCall(usage)
  // Invalid samples are ignored and do not change reported or totals.
  addUsageSample(usage, { inputTokens: -1, outputTokens: 5 })
  noteUsageCall(usage)
  addUsageSample(usage, { inputTokens: 1, outputTokens: 3 })
  addUsageSample(usage, null)

  assert.deepEqual(usage, {
    calls: 3,
    reported: 2,
    inputTokens: 11,
    cacheReadTokens: 5,
    cacheWriteTokens: 2,
    outputTokens: 23,
    totalTokens: 41,
  })
  assert.deepEqual(snapshotUsage(usage), usage)
  // Snapshot is detached, and corrupt stored data degrades to an empty record.
  assert.notEqual(snapshotUsage(usage), usage)
  assert.deepEqual(snapshotUsage(null), createEmptyUsage())
  assert.deepEqual(snapshotUsage({ calls: 'x' }), createEmptyUsage())
})

test('formatTokenCount groups integers and ignores invalid values', () => {
  assert.equal(formatTokenCount(0), '0')
  assert.equal(formatTokenCount(999), '999')
  assert.equal(formatTokenCount(1234), '1,234')
  assert.equal(formatTokenCount(1234567), '1,234,567')
  assert.equal(formatTokenCount(undefined), '')
  assert.equal(formatTokenCount(null), '')
  assert.equal(formatTokenCount(NaN), '')
  assert.equal(formatTokenCount(-3), '')
  assert.equal(formatTokenCount(1.5), '')
})
