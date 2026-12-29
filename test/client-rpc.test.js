import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport } from '../src/client/rpc.js'
import { CHANNEL } from '../src/shared/contract.js'

const METHODS = [
  'addManualEdge',
  'cancelJob',
  'clearAll',
  'ignoreSharedPair',
  'jobStatus',
  'mergeTopics',
  'pauseJob',
  'readQaOriginal',
  'removeManualEdge',
  'removeSessionData',
  'renameTopic',
  'restoreSharedPair',
  'resumeJob',
  'searchOriginals',
  'setSessionExcluded',
  'snapshot',
  'updateSessions',
]

function setup(responder = () => ({ ok: true, value: undefined })) {
  const calls = []
  const connection = {
    rpc: {
      async call(...args) {
        calls.push(args)
        return responder(...args)
      },
    },
  }
  return { transport: createTransport(connection), calls }
}

function assertCall(call, endpoint, payload, signal) {
  assert.ok(Array.isArray(call), 'call captured')
  assert.equal(call.length, 4)
  assert.equal(call[0], CHANNEL)
  assert.equal(call[1], endpoint)
  assert.deepEqual(call[2], payload)
  assert.equal(call[3], signal)
}

test('createTransport exposes exactly the documented RPC methods and calls nothing eagerly', () => {
  const { transport, calls } = setup()
  assert.deepEqual(Object.keys(transport).sort(), [...METHODS].sort())
  for (const name of METHODS) assert.equal(typeof transport[name], 'function', name)
  assert.equal(calls.length, 0)
})

test('snapshot calls the topic-graph channel with an empty payload and forwards the signal', async () => {
  const snapshot = { generatedAt: 1, model: { available: true }, job: null, warnings: [], sessions: [], graph: {} }
  const signal = new AbortController().signal
  const { transport, calls } = setup(() => ({ ok: true, value: snapshot }))
  const value = await transport.snapshot(signal)
  assert.equal(value, snapshot)
  assert.equal(calls.length, 1)
  assertCall(calls[0], 'snapshot', {}, signal)
})

test('jobStatus and updateSessions forward payloads and signals', async () => {
  const signal = { label: 'signal-token' }
  const payload = { sessionIds: ['s2', 's1'], mode: 'rebuild' }
  const status = { job: { id: 'job-1', status: 'running' } }
  const updated = { job: { id: 'job-2', status: 'queued' } }
  const { transport, calls } = setup((_channel, endpoint) => ({
    ok: true,
    value: endpoint === 'jobStatus' ? status : updated,
  }))
  assert.equal(await transport.jobStatus(signal), status)
  assert.equal(await transport.updateSessions(payload, signal), updated)
  assert.equal(calls.length, 2)
  assertCall(calls[0], 'jobStatus', {}, signal)
  assertCall(calls[1], 'updateSessions', payload, signal)
  assert.equal(calls[1][2], payload)
})

test('pauseJob, resumeJob and cancelJob wrap the jobId', async () => {
  const { transport, calls } = setup()
  await transport.pauseJob('job-1')
  await transport.resumeJob('job-2')
  await transport.cancelJob('job-3')
  assert.equal(calls.length, 3)
  assertCall(calls[0], 'pauseJob', { jobId: 'job-1' }, undefined)
  assertCall(calls[1], 'resumeJob', { jobId: 'job-2' }, undefined)
  assertCall(calls[2], 'cancelJob', { jobId: 'job-3' }, undefined)
})

test('readQaOriginal and searchOriginals forward their payloads and signals', async () => {
  const signal = { label: 'signal-token' }
  const readPayload = { sessionId: 's1', qaId: 's1#1' }
  const searchPayload = { query: 'deploy', sessionIds: ['s1', 's2'] }
  const readValue = { questionText: 'How do we ship?', answerText: 'Carefully.' }
  const searchValue = { matches: { s1: ['s1#1'] } }
  const { transport, calls } = setup((_channel, endpoint) => ({
    ok: true,
    value: endpoint === 'readQaOriginal' ? readValue : searchValue,
  }))
  assert.equal(await transport.readQaOriginal(readPayload, signal), readValue)
  assert.equal(await transport.searchOriginals(searchPayload, signal), searchValue)
  assert.equal(calls.length, 2)
  assertCall(calls[0], 'readQaOriginal', readPayload, signal)
  assertCall(calls[1], 'searchOriginals', searchPayload, signal)
  assert.equal(calls[0][2], readPayload)
  assert.equal(calls[1][2], searchPayload)
})

test('manual edge methods map endpoints and payloads', async () => {
  const addPayload = { fromSessionId: 's1', toSessionId: 's2', label: 'Related', note: 'Shared launch' }
  const added = { edge: { id: 'manual:1', type: 'manual', ...addPayload } }
  const { transport, calls } = setup((_channel, endpoint) => ({
    ok: true,
    value: endpoint === 'addManualEdge' ? added : { removed: true },
  }))
  assert.equal(await transport.addManualEdge(addPayload), added)
  assert.deepEqual(await transport.removeManualEdge('manual:1'), { removed: true })
  assert.equal(calls.length, 2)
  assertCall(calls[0], 'addManualEdge', addPayload, undefined)
  assertCall(calls[1], 'removeManualEdge', { id: 'manual:1' }, undefined)
})

test('shared-pair and topic methods map endpoints and payloads', async () => {
  const pair = { aSessionId: 's1', bSessionId: 's2' }
  const rename = { topicId: 't1', name: 'Operations', description: 'Ops work' }
  const merge = { sourceTopicId: 't1', targetTopicId: 't2' }
  const { transport, calls } = setup((_channel, endpoint) => ({
    ok: true,
    value: { endpoint },
  }))
  assert.deepEqual(await transport.ignoreSharedPair(pair), { endpoint: 'ignoreSharedPair' })
  assert.deepEqual(await transport.restoreSharedPair(pair), { endpoint: 'restoreSharedPair' })
  assert.deepEqual(await transport.renameTopic(rename), { endpoint: 'renameTopic' })
  assert.deepEqual(await transport.mergeTopics(merge), { endpoint: 'mergeTopics' })
  assert.equal(calls.length, 4)
  assertCall(calls[0], 'ignoreSharedPair', pair, undefined)
  assertCall(calls[1], 'restoreSharedPair', pair, undefined)
  assertCall(calls[2], 'renameTopic', rename, undefined)
  assertCall(calls[3], 'mergeTopics', merge, undefined)
})

test('session maintenance and clearAll map endpoints and payloads', async () => {
  const exclude = { sessionId: 's1', excluded: true }
  const { transport, calls } = setup((_channel, endpoint) => ({
    ok: true,
    value: { endpoint },
  }))
  assert.deepEqual(await transport.removeSessionData('s1'), { endpoint: 'removeSessionData' })
  assert.deepEqual(await transport.setSessionExcluded(exclude), { endpoint: 'setSessionExcluded' })
  assert.deepEqual(await transport.clearAll(), { endpoint: 'clearAll' })
  assert.equal(calls.length, 3)
  assertCall(calls[0], 'removeSessionData', { sessionId: 's1' }, undefined)
  assertCall(calls[1], 'setSessionExcluded', exclude, undefined)
  assertCall(calls[2], 'clearAll', {}, undefined)
})

test('RPC failure results become Errors carrying message, code and details', async () => {
  const failure = {
    ok: false,
    error: {
      code: 'topic-graph/forbidden',
      message: '话题图谱请求被拒绝',
      details: { reason: 'forbidden' },
    },
  }
  const { transport } = setup(() => failure)
  await assert.rejects(transport.renameTopic({ topicId: 't1', name: 'x', description: '' }), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, '话题图谱请求被拒绝')
    assert.equal(error.code, 'topic-graph/forbidden')
    assert.deepEqual(error.details, { reason: 'forbidden' })
    return true
  })
})

test('RPC failure results without a message use the fallback message', async () => {
  const { transport } = setup(() => ({ ok: false, error: { code: 'internal' } }))
  await assert.rejects(transport.clearAll(), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, '话题图谱请求失败')
    assert.equal(error.code, 'internal')
    return true
  })
  const bare = setup(() => ({ ok: false }))
  await assert.rejects(bare.transport.pauseJob('job-1'), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, '话题图谱请求失败')
    assert.equal(error.code, undefined)
    return true
  })
})

test('transport errors propagate unchanged', async () => {
  const boom = new Error('connection closed')
  const { transport, calls } = setup(() => {
    throw boom
  })
  await assert.rejects(transport.snapshot(), error => error === boom)
  await assert.rejects(transport.searchOriginals({ query: 'x', sessionIds: [] }), error => error === boom)
  assert.equal(calls.length, 2)
  assert.equal(calls[1][1], 'searchOriginals')
})
