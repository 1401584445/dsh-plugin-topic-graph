import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { TopicGraphService, createRpcHandler, RpcError } from '../src/host/service.js'
import { JsonGraphStore, createEmptyData } from '../src/host/store.js'
import { STORE_VERSION, CHANNEL } from '../src/shared/contract.js'
import {
  QA_ANSWER_LIMIT,
  QA_QUESTION_LIMIT,
  extractKeywords,
} from '../src/host/extractor.js'
import {
  apply as applyPlugin,
  inject as pluginInject,
  resolveStorePath,
} from '../src/host/plugin.js'
import { createEmptyUsage, addUsageSample, noteUsageCall } from '../src/shared/usage.js'

const OWNER = { principal: { kind: 'owner' } }
const DEFAULT_MODEL = { provider: 'fake-provider', model: 'fake-model' }
const DEFAULT_REPLY = {
  summary: '测试摘要',
  topics: [{ name: 'Docker', description: '容器话题' }],
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function abortError(message = 'aborted') {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

function createClock(start = 1_700_000_000_000) {
  const clock = {
    value: start,
    now: () => clock.value,
    advance(ms = 1000) {
      clock.value += ms
      return clock.value
    },
  }
  return clock
}

async function waitFor(predicate, { timeout = 3000, interval = 5, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, interval))
  }
}

async function withTimeout(promise, ms = 1000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out waiting for promise')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function expectRpcError(fn, code, message) {
  await assert.rejects(
    async () => fn(),
    error => {
      assert.ok(error instanceof RpcError, `expected RpcError, got ${error?.name}: ${error?.message}`)
      assert.equal(error.code, code)
      if (message !== undefined) assert.equal(error.message, message)
      return true
    },
  )
}

function createGate({ open = false } = {}) {
  let resolveGate
  let isOpen = open
  const promise = new Promise(resolve => {
    resolveGate = resolve
  })
  if (open) resolveGate()
  return {
    get opened() {
      return isOpen
    },
    open() {
      if (isOpen) return
      isOpen = true
      resolveGate()
    },
    wait(signal) {
      if (isOpen) return Promise.resolve()
      if (signal?.aborted) return Promise.resolve()
      return new Promise(resolve => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          signal?.removeEventListener?.('abort', onAbort)
          resolve()
        }
        const onAbort = () => finish()
        signal?.addEventListener?.('abort', onAbort, { once: true })
        promise.then(finish)
      })
    },
  }
}

/**
 * Builds a DSH-like session log snapshot. Turn specs support:
 * { turn, question | questions, answer, reasoning, toolTexts, interrupted,
 *   incomplete, reason }
 */
function makeSession({
  id,
  createdAt = 1000,
  cwd = 'C:\\work',
  origin,
  parentSession,
  turns = [],
}) {
  const session = { id, createdAt, cwd }
  if (origin !== undefined) session.origin = origin
  if (parentSession !== undefined) session.parentSession = parentSession
  const events = []
  let seq = 1
  let time = createdAt
  for (const spec of turns) {
    time += 1000
    events.push({ type: 'turn/start', seq: seq++, time, data: { turn: spec.turn } })
    const questions = Array.isArray(spec.questions) ? spec.questions : [spec.question]
    for (const question of questions) {
      if (question === undefined || question === null) continue
      const messageSeq = seq++
      time += 1000
      events.push({
        type: 'user/message',
        seq: messageSeq,
        time,
        data: {
          id: `${id}-q${spec.turn}-${messageSeq}`,
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: question }],
        },
      })
    }
    if (Array.isArray(spec.toolTexts)) {
      for (const toolText of spec.toolTexts) {
        const toolSeq = seq++
        time += 1000
        events.push({
          type: 'tool/result',
          seq: toolSeq,
          time,
          data: {
            turn: spec.turn,
            step: 1,
            message: {
              id: `${id}-tool${spec.turn}-${toolSeq}`,
              role: 'tool',
              source: { kind: 'tool', callId: `${id}-call-${toolSeq}` },
              content: [{ type: 'text', text: toolText }],
            },
          },
        })
      }
    }
    if (spec.answer !== undefined) {
      time += 1000
      const content = []
      if (spec.reasoning !== undefined) content.push({ type: 'reasoning', text: spec.reasoning })
      content.push({ type: 'text', text: spec.answer })
      const data = {
        turn: spec.turn,
        step: 1,
        message: { id: `${id}-a${spec.turn}`, role: 'assistant', content },
      }
      if (spec.interrupted === true) data.interrupted = true
      events.push({ type: 'assistant/message', seq: seq++, time, data })
    }
    if (spec.incomplete !== true) {
      time += 1000
      events.push({
        type: 'turn/end',
        seq: seq++,
        time,
        data: { turn: spec.turn, reason: { kind: spec.reason ?? 'completed' } },
      })
    }
  }
  return { session, events }
}

function appendTurn(snapshot, spec) {
  const events = snapshot.events
  const baseSeq = events.length > 0 ? events[events.length - 1].seq : 0
  const baseTime = events.length > 0 ? events[events.length - 1].time : snapshot.session.createdAt
  const extra = makeSession({ id: snapshot.session.id, createdAt: baseTime, turns: [spec] }).events
  for (const event of extra) events.push({ ...event, seq: baseSeq + event.seq })
  return snapshot
}

class FakeSessionQuery {
  constructor() {
    this.sessions = new Map()
    this.order = []
    this.titles = new Map()
    this.rejectedTitleIds = new Set()
    this.titleError = null
    this.listSessionsError = null
    this.listEventsError = null
    this.readSessionError = null
    this.eventsErrors = new Set()
    this.readSessionErrors = new Map()
    this.listSessionsCalls = 0
    this.readSessionCalls = 0
    this.readSessionIds = []
    this.readTitleCalls = 0
    this.listEventsCalls = 0
    this.listEventsIds = []
  }

  addSession(snapshot, { title } = {}) {
    const id = snapshot.session.id
    const isNew = !this.sessions.has(id)
    this.sessions.set(id, snapshot)
    if (isNew) this.order.unshift(id)
    if (title !== undefined) this.titles.set(id, title)
    return this
  }

  deleteSession(id) {
    this.sessions.delete(id)
    this.order = this.order.filter(item => item !== id)
    this.titles.delete(id)
    return this
  }

  setTitle(id, title) {
    this.titles.set(id, title)
    return this
  }

  async listSessions(signal) {
    this.listSessionsCalls += 1
    if (signal?.aborted) throw abortError('listSessions')
    if (this.listSessionsError) throw this.listSessionsError
    return this.order.map(id => ({
      header: { ...this.sessions.get(id).session },
      live: true,
      persisted: true,
    }))
  }

  async readSession(id) {
    this.readSessionCalls += 1
    this.readSessionIds.push(id)
    if (this.readSessionErrors.has(id)) throw this.readSessionErrors.get(id)
    if (this.readSessionError) throw this.readSessionError
    const snapshot = this.sessions.get(id)
    if (!snapshot) throw new Error(`Session not found: ${id}`)
    return {
      session: { ...snapshot.session },
      events: structuredClone(snapshot.events),
      inheritedEventCount: 0,
    }
  }

  async readTitleSnapshots(ids, signal) {
    this.readTitleCalls += 1
    if (signal?.aborted) throw abortError('readTitleSnapshots')
    if (this.titleError) throw this.titleError
    const unique = []
    for (const id of Array.isArray(ids) ? ids : []) {
      if (!unique.includes(id)) unique.push(id)
    }
    return unique.map(id => {
      if (this.rejectedTitleIds.has(id)) {
        return { sessionId: id, status: 'rejected', reason: new Error('title unavailable') }
      }
      const snapshot = this.sessions.get(id)
      if (!snapshot) {
        return { sessionId: id, status: 'rejected', reason: new Error('missing session') }
      }
      const value = { session: { ...snapshot.session } }
      if (this.titles.has(id)) {
        value.title = {
          title: this.titles.get(id),
          messageSeqs: [],
          source: { kind: 'user' },
          eventSeq: 1,
          updatedAt: snapshot.session.createdAt,
        }
      }
      return { sessionId: id, status: 'fulfilled', value }
    })
  }

  async listEvents(id) {
    this.listEventsCalls += 1
    this.listEventsIds.push(id)
    if (this.eventsErrors.has(id) || this.listEventsError) {
      throw new Error(`events unavailable: ${id}`)
    }
    const snapshot = this.sessions.get(id)
    if (!snapshot) throw new Error(`Session not found: ${id}`)
    return snapshot.events.map(event => ({
      sessionId: id,
      seq: event.seq,
      type: event.type,
      time: event.time,
      surface: 'current',
    }))
  }
}

function createFakeSearch(options = {}) {
  const state = {
    capabilities: options.capabilities ?? {
      enabled: true,
      indexedFields: ['title', 'prompt', 'response'],
      maxLimit: 200,
    },
    result: options.result ?? { items: [], hasMore: false, complete: true },
    capabilitiesError: options.capabilitiesError ?? null,
    searchError: options.searchError ?? null,
  }
  return {
    state,
    calls: [],
    capabilities() {
      if (state.capabilitiesError) throw state.capabilitiesError
      return typeof state.capabilities === 'function' ? state.capabilities() : state.capabilities
    },
    async search(query, searchOptions) {
      this.calls.push({ query, options: searchOptions })
      if (state.searchError) throw state.searchError
      return typeof state.result === 'function'
        ? await state.result({ query, options: searchOptions, callIndex: this.calls.length - 1 })
        : state.result
    },
  }
}

function createFakeLlm(options = {}) {
  const state = {
    calls: [],
    replyFor: options.replyFor ?? (() => DEFAULT_REPLY),
    beforeReply: options.beforeReply ?? null,
  }
  const llm = {
    state,
    get calls() {
      return state.calls
    },
    async *stream(request) {
      const messages = Array.isArray(request?.messages) ? request.messages : []
      let userText = ''
      for (const block of Array.isArray(messages[0]?.content) ? messages[0].content : []) {
        if (block && block.type === 'text' && typeof block.text === 'string') userText += block.text
      }
      let prompt = {}
      try {
        prompt = JSON.parse(userText)
      } catch {
        prompt = {}
      }
      const call = { index: state.calls.length, request, prompt, userText }
      state.calls.push(call)
      if (state.beforeReply) await state.beforeReply({ call, request, signal: request?.signal, prompt })
      if (request?.signal?.aborted) throw abortError()
      const spec = await state.replyFor({ call, index: call.index, prompt, request, signal: request?.signal })
      if (request?.signal?.aborted) throw abortError()
      if (spec instanceof Error) throw spec
      const body = typeof spec === 'string' ? spec : JSON.stringify(spec)
      const middle = Math.max(1, Math.floor(body.length / 2))
      yield { type: 'text-delta', text: body.slice(0, middle) }
      yield { type: 'text-delta', text: body.slice(middle) }
      if (request?.signal?.aborted) throw abortError()
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  return llm
}

async function makeHarness(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-topic-graph-service-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  const file = options.file ?? join(dir, 'plugin-data', 'topic-graph', 'index.json')
  const clock = options.clock ?? createClock()
  if (options.fileIsDirectory) await mkdir(file, { recursive: true })
  if (options.initialData !== undefined) {
    await mkdir(dirname(file), { recursive: true })
    const content = typeof options.initialData === 'string'
      ? options.initialData
      : JSON.stringify(options.initialData, null, 2)
    await writeFile(file, content, 'utf8')
  }
  const store = options.store ?? new JsonGraphStore(file, {
    now: clock.now,
    warn: options.storeWarn ?? (() => {}),
  })
  const backend = options.backend ?? new FakeSessionQuery()
  const llmRef = { current: options.llm === undefined ? createFakeLlm() : options.llm }
  const registryRef = { current: options.workspaceRegistry }
  const searchRef = { current: options.sessionSearch }
  const warnings = []
  const service = new TopicGraphService({
    sessionQuery: backend,
    llm: () => llmRef.current,
    getModel: options.getModel ?? (() => DEFAULT_MODEL),
    workspaceRegistry: () => registryRef.current,
    sessionSearch: () => searchRef.current,
    store,
    now: clock.now,
    warn: options.warn ?? (message => warnings.push(message)),
  })
  return {
    dir,
    file,
    store,
    backend,
    service,
    clock,
    llmRef,
    registryRef,
    searchRef,
    warnings,
    setLlm(llm) {
      llmRef.current = llm
    },
    setWorkspaceRegistry(registry) {
      registryRef.current = registry
    },
    setSessionSearch(search) {
      searchRef.current = search
    },
    async readStore() {
      return JSON.parse(await readFile(file, 'utf8'))
    },
  }
}

function storedRecord(id, overrides = {}) {
  return {
    sessionId: id,
    title: `Stored ${id}`,
    kind: 'ordinary',
    createdAt: 1,
    updatedAt: 2,
    qa: [],
    skipped: [],
    explicitEdges: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 1-6: indexing, reuse, failures, truncation, skipped sessions
// ---------------------------------------------------------------------------

test('updateSessions indexes sessions, shares a topic edge, and persists only safe QA fields', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    createdAt: 1000,
    turns: [{ turn: 1, question: 'How do I install Docker?', answer: 'Install Docker Engine from the official repository.' }],
  })
  const s2 = makeSession({
    id: 's2',
    createdAt: 2000,
    turns: [{ turn: 1, question: 'How do I debug Docker containers?', answer: 'Use docker logs and docker exec for debugging.' }],
  })
  backend.addSession(s1, { title: 'Docker 安装' })
  backend.addSession(s2, { title: 'Docker 调试' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const service = h.service

  const accepted = await service.updateSessions({ sessionIds: ['s1', 's2', 's1'], mode: 'model' })
  assert.equal(accepted.job.mode, 'model')
  assert.equal(accepted.job.status, 'running')
  assert.equal(accepted.job.running, true)
  assert.equal(accepted.job.total, 2)
  assert.equal(accepted.job.completed, 0)
  assert.deepEqual(accepted.job.sessionIds, ['s1', 's2'])
  assert.equal(accepted.job.finishedAt, null)
  assert.deepEqual(accepted.job.errors, [])

  await service.waitForIdle()
  const { job: finalJob } = await service.jobStatus()
  assert.equal(finalJob.id, accepted.job.id)
  assert.equal(finalJob.status, 'done')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.total, 2)
  assert.equal(finalJob.completed, 2)
  assert.equal(finalJob.succeeded, 2)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(finalJob.currentSessionId, null)
  assert.equal(finalJob.currentSessionTitle, '')
  assert.equal(finalJob.phase, 'idle')
  assert.equal(finalJob.pauseRequested, false)
  assert.equal(finalJob.cancelRequested, false)
  assert.ok(Number.isFinite(finalJob.startedAt))
  assert.ok(Number.isFinite(finalJob.finishedAt) && finalJob.finishedAt >= finalJob.startedAt)

  assert.equal(llm.calls.length, 2)
  assert.equal(llm.calls[0].prompt.question, 'How do I install Docker?')
  assert.equal(llm.calls[0].prompt.answer, 'Install Docker Engine from the official repository.')
  assert.deepEqual(llm.calls[0].prompt.existingTopics, [])
  assert.deepEqual(llm.calls[1].prompt.existingTopics, ['Docker'])

  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.model, { available: true, provider: 'fake-provider', model: 'fake-model' })
  assert.deepEqual(snapshot.warnings, [])
  assert.deepEqual(snapshot.job, finalJob)
  assert.deepEqual(snapshot.sessions.map(session => session.id), ['s2', 's1'])
  const byId = new Map(snapshot.sessions.map(session => [session.id, session]))
  assert.equal(byId.get('s1').title, 'Docker 安装')
  assert.equal(byId.get('s1').status, 'success')
  assert.equal(byId.get('s1').qaCount, 1)
  assert.equal(byId.get('s1').hasGraphData, true)
  assert.equal(byId.get('s1').stale, false)
  assert.equal(byId.get('s1').workspaceId, null)
  assert.equal(byId.get('s1').workspaceName, 'C:\\work')
  assert.equal(byId.get('s1').archived, false)
  assert.equal(byId.get('s1').kind, 'ordinary')
  assert.equal(byId.get('s1').createdAt, 1000)
  assert.equal(byId.get('s1').updatedAt, s1.events[s1.events.length - 1].time)
  assert.equal(byId.get('s1').excluded, false)

  const graph = snapshot.graph
  assert.deepEqual(graph.sessions.map(session => session.id), ['s2', 's1'])
  assert.equal(graph.sessions[0].topicIds.length, 1)
  assert.equal(graph.sessions[0].topicIds[0], graph.sessions[1].topicIds[0])
  assert.equal(graph.topics.length, 1)
  const topicId = graph.topics[0].id
  assert.equal(graph.topics[0].name, 'Docker')
  assert.equal(graph.topics[0].description, '容器话题')
  assert.deepEqual(graph.topics[0].sessionIds, ['s1', 's2'])
  assert.equal(graph.topics[0].qaCount, 2)
  assert.equal(graph.sessionEdges.length, 1)
  assert.deepEqual(graph.sessionEdges[0], {
    id: 'shared:s1->s2',
    type: 'shared',
    from: 's1',
    to: 's2',
    topicIds: [topicId],
    strength: 1,
    ignored: false,
  })
  assert.deepEqual(graph.ignoredSharedEdges, [])
  assert.deepEqual(graph.topicEdges.map(edge => edge.from).sort(), ['s1', 's2'])

  const stored = await h.readStore()
  assert.equal(stored.version, STORE_VERSION)
  assert.deepEqual(stored.manualEdges, [])
  assert.deepEqual(stored.ignoredSharedPairs, [])
  assert.deepEqual(stored.excludedSessionIds, [])
  const storedTopic = stored.topics[topicId]
  assert.equal(storedTopic.id, topicId)
  assert.equal(storedTopic.name, 'Docker')
  assert.equal(storedTopic.key, 'docker')
  assert.deepEqual(storedTopic.aliases, [])
  assert.equal(storedTopic.description, '容器话题')
  assert.ok(Number.isFinite(storedTopic.createdAt))
  assert.equal(storedTopic.createdAt, storedTopic.updatedAt)

  const record = stored.sessions.s1
  assert.deepEqual(Object.keys(record).sort(), [
    'createdAt',
    'explicitEdges',
    'extractorMode',
    'indexedAt',
    'kind',
    'lastAttempt',
    'lastUsage',
    'qa',
    'sessionId',
    'skipped',
    'sourceEventCount',
    'sourceFingerprint',
    'sourceLastSeq',
    'title',
    'updatedAt',
  ])
  assert.equal(record.sessionId, 's1')
  assert.equal(record.title, 'Docker 安装')
  assert.equal(record.kind, 'ordinary')
  assert.equal(record.createdAt, 1000)
  assert.equal(record.updatedAt, s1.events[s1.events.length - 1].time)
  assert.equal(record.sourceEventCount, s1.events.length)
  assert.equal(record.sourceLastSeq, s1.events[s1.events.length - 1].seq)
  assert.match(record.sourceFingerprint, /^[0-9a-f]{64}$/)
  assert.equal(record.indexedAt, record.lastAttempt.at)
  assert.equal(record.extractorMode, 'model')
  assert.deepEqual(record.lastAttempt, { status: 'success', at: record.indexedAt })
  assert.deepEqual(record.explicitEdges, [])
  assert.deepEqual(record.skipped, [])
  assert.equal(record.qa.length, 1)
  const qa = record.qa[0]
  assert.deepEqual(Object.keys(qa).sort(), [
    'answerMessageId',
    'answerSeq',
    'contentHash',
    'createdAt',
    'generatedWith',
    'id',
    'questionMessageIds',
    'questionSeqs',
    'summary',
    'topicIds',
    'truncated',
    'turn',
    'updatedAt',
  ])
  assert.equal(qa.id, 's1#1')
  assert.equal(qa.turn, 1)
  assert.equal(qa.summary, '测试摘要')
  assert.deepEqual(qa.topicIds, [topicId])
  assert.equal(qa.generatedWith, 'model')
  assert.equal(qa.truncated, false)
  assert.deepEqual(qa.questionMessageIds, [s1.events[1].data.id])
  assert.equal(qa.answerMessageId, s1.events[2].data.message.id)
  assert.deepEqual(qa.questionSeqs, [s1.events[1].seq])
  assert.equal(qa.answerSeq, s1.events[2].seq)
  assert.equal(qa.createdAt, record.indexedAt)
  assert.equal(qa.updatedAt, record.indexedAt)
  assert.equal(stored.sessions.s2.title, 'Docker 调试')
  assert.equal(stored.sessions.s2.qa[0].id, 's2#1')
  assert.deepEqual(stored.sessions.s2.qa[0].topicIds, [topicId])

  const raw = await readFile(h.file, 'utf8')
  assert.equal(raw.includes('How do I install Docker?'), false)
  assert.equal(raw.includes('Install Docker Engine from the official repository.'), false)
  assert.equal(raw.includes('"questionText"'), false)
  assert.equal(raw.includes('"answerText"'), false)
})

test('a second update with unchanged sources and mode performs no model calls or writes', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({ id: 's1', turns: [{ turn: 1, question: 'Q one', answer: 'A one' }] }), { title: 'One' })
  backend.addSession(makeSession({ id: 's2', turns: [{ turn: 1, question: 'Q two', answer: 'A two' }] }), { title: 'Two' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['s1', 's2'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  const beforeFile = await readFile(h.file, 'utf8')
  const beforeSnapshot = await h.service.snapshot()

  h.clock.advance(5000)
  const second = await h.service.updateSessions({ sessionIds: ['s1', 's2', 'not-live'], mode: 'model' })
  assert.equal(second.job.total, 2)
  assert.deepEqual(second.job.sessionIds, ['s1', 's2'])
  await h.service.waitForIdle()

  assert.equal(llm.calls.length, 2)
  assert.equal(await readFile(h.file, 'utf8'), beforeFile)
  const afterSnapshot = await h.service.snapshot()
  assert.deepEqual(afterSnapshot.sessions, beforeSnapshot.sessions)
  assert.deepEqual(afterSnapshot.graph, beforeSnapshot.graph)
  const job = (await h.service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.completed, 2)
  assert.equal(job.succeeded, 2)
  assert.equal(job.failed, 0)
})

test('fast path refreshes explicit relations and recovers a failed lastAttempt without extraction', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({ id: 's1', turns: [{ turn: 1, question: 'Q one', answer: 'A one' }] })
  const s2 = makeSession({ id: 's2', turns: [{ turn: 1, question: 'Q two', answer: 'A two' }] })
  backend.addSession(s1, { title: 'One' })
  backend.addSession(s2, { title: 'Two' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['s1', 's2'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  const before = await h.readStore()
  const qaBefore = structuredClone(before.sessions.s1.qa)

  h.clock.advance(1000)
  s1.session.parentSession = 's2'
  s1.session.origin = 'subagent'
  await h.service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  let stored = await h.readStore()
  assert.equal(stored.sessions.s1.explicitEdges.length, 1)
  const [explicit] = stored.sessions.s1.explicitEdges
  assert.equal(explicit.id, 'explicit:subagent:s2->s1:header.parentSession')
  assert.equal(explicit.type, 'explicit')
  assert.equal(explicit.kind, 'subagent')
  assert.equal(explicit.from, 's2')
  assert.equal(explicit.to, 's1')
  assert.deepEqual(explicit.evidence, {
    source: 'header',
    field: 'parentSession',
    parentSession: 's2',
    origin: 'subagent',
    kind: 'subagent',
    seq: null,
  })
  assert.deepEqual(stored.sessions.s1.qa, qaBefore)
  assert.deepEqual(stored.topics, before.topics)
  assert.equal(stored.sessions.s1.indexedAt, h.clock.value)
  const snapshot = await h.service.snapshot()
  const explicitEdges = snapshot.graph.sessionEdges.filter(edge => edge.type === 'explicit')
  assert.equal(explicitEdges.length, 1)
  assert.equal(explicitEdges[0].from, 's2')
  assert.equal(explicitEdges[0].to, 's1')
  assert.equal(explicitEdges[0].kind, 'subagent')

  await h.service.recordFailure('s1', '模型响应失败')
  stored = await h.readStore()
  assert.equal(stored.sessions.s1.lastAttempt.status, 'failed')
  assert.equal((await h.service.snapshot()).sessions.find(session => session.id === 's1').status, 'failed')
  h.clock.advance(1000)
  const retry = await h.service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  assert.equal(retry.job.total, 1)
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  stored = await h.readStore()
  assert.equal(stored.sessions.s1.lastAttempt.status, 'success')
  assert.equal(stored.sessions.s1.indexedAt, h.clock.value)
  assert.deepEqual(stored.sessions.s1.qa, qaBefore)
  assert.equal((await h.service.snapshot()).sessions.find(session => session.id === 's1').status, 'success')
})

test('model failures preserve the old index, record a safe failed state, and recover on retry', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({ id: 's1', turns: [{ turn: 1, question: 'Q s1', answer: 'A s1' }] })
  const s2 = makeSession({ id: 's2', turns: [{ turn: 1, question: 'Q s2 first', answer: 'A s2 first' }] })
  backend.addSession(s1, { title: 'S1' })
  backend.addSession(s2, { title: 'S2' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['s1', 's2'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  const before = await h.readStore()
  assert.equal(Object.keys(before.topics).length, 1)

  appendTurn(s2, { turn: 2, question: 'SECRET question text in log', answer: 'SECRET answer text in log' })
  llm.state.replyFor = ({ prompt }) => {
    if (prompt.question.includes('SECRET')) {
      throw new Error('provider failed while handling SECRET question text')
    }
    return DEFAULT_REPLY
  }
  const failedJob = await h.service.updateSessions({ sessionIds: ['s2'], mode: 'model' })
  await h.service.waitForIdle()
  const failedStatus = (await h.service.jobStatus()).job
  assert.equal(failedStatus.id, failedJob.job.id)
  assert.equal(failedStatus.status, 'done')
  assert.equal(failedStatus.running, false)
  assert.equal(failedStatus.total, 1)
  assert.equal(failedStatus.completed, 1)
  assert.equal(failedStatus.succeeded, 0)
  assert.equal(failedStatus.failed, 1)
  assert.deepEqual(failedStatus.errors, [{ sessionId: 's2', message: '模型响应失败' }])
  assert.equal(JSON.stringify(failedStatus).includes('SECRET'), false)
  assert.equal(llm.calls.length, 3)
  assert.equal(llm.calls[2].prompt.question, 'SECRET question text in log')
  assert.equal(llm.calls[2].prompt.existingTopics.includes('Docker'), true)

  const afterFailure = await h.readStore()
  assert.deepEqual(afterFailure.topics, before.topics)
  assert.deepEqual(afterFailure.sessions.s2.qa, before.sessions.s2.qa)
  assert.equal(afterFailure.sessions.s2.sourceFingerprint, before.sessions.s2.sourceFingerprint)
  assert.equal(afterFailure.sessions.s2.sourceEventCount, before.sessions.s2.sourceEventCount)
  assert.equal(afterFailure.sessions.s2.sourceLastSeq, before.sessions.s2.sourceLastSeq)
  assert.deepEqual(afterFailure.sessions.s2.explicitEdges, before.sessions.s2.explicitEdges)
  assert.equal(afterFailure.sessions.s2.extractorMode, 'model')
  assert.equal(afterFailure.sessions.s2.lastAttempt.status, 'failed')
  assert.equal(afterFailure.sessions.s2.lastAttempt.error, '模型响应失败')
  assert.ok(Number.isFinite(afterFailure.sessions.s2.lastAttempt.at))
  assert.equal(JSON.stringify(afterFailure.sessions.s2.lastAttempt).includes('SECRET'), false)

  const failedSnapshot = await h.service.snapshot()
  const s2Top = failedSnapshot.sessions.find(session => session.id === 's2')
  assert.equal(s2Top.status, 'failed')
  assert.equal(s2Top.stale, true)
  assert.equal(s2Top.hasGraphData, true)
  assert.equal(s2Top.qaCount, 1)
  const s2Graph = failedSnapshot.graph.sessions.find(session => session.id === 's2')
  assert.ok(s2Graph)
  assert.equal(s2Graph.status, 'failed')
  assert.equal(s2Graph.qa.length, 1)
  assert.equal(s2Graph.qa[0].id, 's2#1')
  assert.equal(
    failedSnapshot.graph.sessionEdges.some(edge => edge.type === 'shared' && edge.from === 's1' && edge.to === 's2'),
    true,
  )
  assert.equal(failedSnapshot.graph.topics.length, 1)

  const s3 = makeSession({ id: 's3', turns: [{ turn: 1, question: 'Q s3 new', answer: 'A s3 new' }] })
  backend.addSession(s3, { title: 'S3' })
  llm.state.replyFor = ({ prompt }) => {
    if (prompt.question === 'Q s3 new') throw new Error('provider down')
    return DEFAULT_REPLY
  }
  await h.service.updateSessions({ sessionIds: ['s3'], mode: 'model' })
  await h.service.waitForIdle()
  const afterNewFailure = await h.readStore()
  assert.deepEqual(afterNewFailure.sessions.s3, {
    sessionId: 's3',
    qa: [],
    skipped: [],
    explicitEdges: [],
    lastUsage: {
      calls: 1,
      reported: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    },
    lastAttempt: { status: 'failed', at: h.clock.value, error: '模型响应失败' },
  })
  const afterNewFailureJob = (await h.service.jobStatus()).job
  assert.equal(afterNewFailureJob.failed, 1)
  assert.deepEqual(afterNewFailureJob.errors, [{ sessionId: 's3', message: '模型响应失败' }])
  const newFailureSnapshot = await h.service.snapshot()
  const s3Top = newFailureSnapshot.sessions.find(session => session.id === 's3')
  assert.equal(s3Top.status, 'failed')
  assert.equal(s3Top.hasGraphData, false)
  // A brand-new failure-only record has no indexed counters and must not be stale.
  assert.equal(s3Top.stale, false)
  assert.equal(newFailureSnapshot.graph.sessions.some(session => session.id === 's3'), false)
  assert.equal(newFailureSnapshot.graph.topics.length, 1)

  llm.state.replyFor = () => ({ summary: '恢复摘要', topics: [{ name: 'Redis', description: '缓存' }] })
  const callsBeforeRetry = llm.calls.length
  await h.service.updateSessions({ sessionIds: ['s2', 's3'], mode: 'model' })
  await h.service.waitForIdle()
  const retryJob = (await h.service.jobStatus()).job
  assert.equal(retryJob.status, 'done')
  assert.equal(retryJob.total, 2)
  assert.equal(retryJob.completed, 2)
  assert.equal(retryJob.succeeded, 2)
  assert.equal(retryJob.failed, 0)
  assert.deepEqual(retryJob.errors, [])
  assert.equal(llm.calls.length, callsBeforeRetry + 2)
  assert.equal(llm.calls[callsBeforeRetry].prompt.question, 'SECRET question text in log')
  assert.equal(llm.calls[callsBeforeRetry + 1].prompt.question, 'Q s3 new')
  const recovered = await h.readStore()
  assert.equal(recovered.sessions.s2.lastAttempt.status, 'success')
  assert.equal(recovered.sessions.s2.qa.length, 2)
  assert.equal(recovered.sessions.s2.qa[0].id, 's2#1')
  assert.equal(recovered.sessions.s2.qa[1].id, 's2#2')
  assert.equal(recovered.sessions.s2.qa[0].summary, '测试摘要')
  assert.equal(recovered.sessions.s2.qa[1].summary, '恢复摘要')
  assert.equal(recovered.sessions.s3.lastAttempt.status, 'success')
  assert.equal(recovered.sessions.s3.qa.length, 1)
  assert.equal(Object.keys(recovered.topics).length, 2)
  const recoveredSnapshot = await h.service.snapshot()
  assert.equal(recoveredSnapshot.sessions.find(session => session.id === 's2').status, 'success')
  assert.equal(recoveredSnapshot.sessions.find(session => session.id === 's2').stale, false)
  assert.equal(recoveredSnapshot.sessions.find(session => session.id === 's3').status, 'success')
  assert.equal(recoveredSnapshot.graph.sessions.some(session => session.id === 's3'), true)
  assert.equal(recoveredSnapshot.graph.topics.some(topic => topic.name === 'Redis'), true)
})

test('a failure part way through a session discards all new QAs and topics from that attempt', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({ id: 's1', turns: [{ turn: 1, question: 'Q old', answer: 'A old' }] })
  backend.addSession(s1, { title: 'S1' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  await h.service.waitForIdle()
  const before = await h.readStore()
  assert.equal(Object.keys(before.topics).length, 1)

  appendTurn(s1, { turn: 2, question: 'Q fresh one', answer: 'A fresh one' })
  appendTurn(s1, { turn: 3, question: 'Q fresh two', answer: 'A fresh two' })
  llm.state.replyFor = ({ prompt }) => {
    if (prompt.question === 'Q fresh one') {
      return { summary: '新摘要一', topics: [{ name: 'FreshTopic', description: '仅草稿' }] }
    }
    if (prompt.question === 'Q fresh two') throw new Error('second extraction fails')
    return DEFAULT_REPLY
  }
  await h.service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  await h.service.waitForIdle()
  const job = (await h.service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.completed, 1)
  assert.equal(job.failed, 1)
  assert.equal(job.succeeded, 0)
  assert.deepEqual(job.errors, [{ sessionId: 's1', message: '模型响应失败' }])
  assert.equal(llm.calls.length, 3)
  assert.deepEqual(llm.calls.map(call => call.prompt.question), ['Q old', 'Q fresh one', 'Q fresh two'])

  const after = await h.readStore()
  assert.deepEqual(after.topics, before.topics)
  assert.equal(after.topics.FreshTopic, undefined)
  assert.equal(Object.values(after.topics).some(topic => topic.name === 'FreshTopic'), false)
  assert.deepEqual(after.sessions.s1.qa, before.sessions.s1.qa)
  assert.equal(after.sessions.s1.sourceFingerprint, before.sessions.s1.sourceFingerprint)
  assert.equal(after.sessions.s1.lastAttempt.status, 'failed')
  assert.equal(after.sessions.s1.lastAttempt.error, '模型响应失败')
  const snapshot = await h.service.snapshot()
  assert.equal(snapshot.graph.topics.some(topic => topic.name === 'FreshTopic'), false)
  assert.equal(snapshot.graph.sessions.find(session => session.id === 's1').qaCount, 1)
  assert.equal(snapshot.graph.sessions.find(session => session.id === 's1').topicIds.length, 1)
})

test('keyword mode indexes locally, truncates oversized Q&A by code point, and persists keywords metadata', async t => {
  const backend = new FakeSessionQuery()
  const firstQuestion = 'How do I configure Docker bridge networking in detail?'
  const firstAnswer = 'Docker bridge networking uses iptables rules and virtual interfaces.'
  const hugeQuestion = `Docker ${'汉'.repeat(QA_QUESTION_LIMIT)} RedisAfterQuestionLimitToken`
  const hugeAnswer = `Redis ${'汉'.repeat(QA_ANSWER_LIMIT)} TailAfterAnswerLimitToken`
  const k1 = makeSession({
    id: 'k1',
    turns: [
      { turn: 1, question: firstQuestion, answer: firstAnswer },
      { turn: 2, question: hugeQuestion, answer: hugeAnswer },
    ],
  })
  backend.addSession(k1, { title: '关键词会话' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const accepted = await h.service.updateSessions({ sessionIds: ['k1'], mode: 'keywords' })
  assert.equal(accepted.job.mode, 'keywords')
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 0)
  const job = (await h.service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.succeeded, 1)
  assert.equal(job.failed, 0)

  const stored = await h.readStore()
  const qa = stored.sessions.k1.qa
  assert.equal(qa.length, 2)
  for (const item of qa) {
    assert.equal(item.generatedWith, 'keywords')
    assert.equal(item.truncated, item.id === 'k1#2')
    assert.ok(item.topicIds.length > 0)
    for (const topicId of item.topicIds) assert.ok(stored.topics[topicId])
  }
  const expectedFirst = extractKeywords({ question: firstQuestion, answer: firstAnswer, existingTopics: [] })
  assert.equal(qa[0].summary, expectedFirst.summary)
  assert.deepEqual(
    qa[0].topicIds.map(id => stored.topics[id].name),
    expectedFirst.topics.map(topic => topic.name),
  )
  const dockerTopic = Object.values(stored.topics).find(
    topic => topic.name.toLowerCase() === 'docker',
  )
  assert.ok(dockerTopic)
  assert.ok(qa[0].topicIds.includes(dockerTopic.id))

  const hugeStored = qa[1]
  assert.ok(Array.from(hugeStored.summary).length <= 120)
  assert.equal(hugeStored.summary.includes('RedisAfterQuestionLimitToken'), false)
  assert.equal(hugeStored.summary.includes('TailAfterAnswerLimitToken'), false)
  const hugeTopicNames = hugeStored.topicIds.map(id => stored.topics[id].name)
  assert.equal(hugeTopicNames.some(name => name.includes('AfterQuestionLimitToken') || name.includes('AfterAnswerLimitToken')), false)
  assert.equal(
    Object.values(stored.topics).some(topic => topic.name.includes('AfterQuestionLimitToken') || topic.name.includes('AfterAnswerLimitToken')),
    false,
  )
  const raw = await readFile(h.file, 'utf8')
  assert.equal(raw.includes('AfterQuestionLimitToken'), false)
  assert.equal(raw.includes('"questionText"'), false)
  assert.equal(raw.includes('"answerText"'), false)
  const snapshot = await h.service.snapshot()
  const top = snapshot.sessions.find(session => session.id === 'k1')
  assert.equal(top.status, 'success')
  assert.equal(top.qaCount, 2)
  assert.equal(snapshot.job.mode, 'keywords')
  assert.equal(snapshot.job.succeeded, 1)
})

test('model mode truncates oversized Q&A at code-point limits before calling the model', async t => {
  const backend = new FakeSessionQuery()
  const prefixQuestion = `${'a'.repeat(QA_QUESTION_LIMIT - 1)}😀`
  const prefixAnswer = `${'b'.repeat(QA_ANSWER_LIMIT - 1)}😀`
  const question = `${prefixQuestion} QUESTION_TAIL`
  const answer = `${prefixAnswer} ANSWER_TAIL`
  backend.addSession(makeSession({ id: 'm1', turns: [{ turn: 1, question, answer }] }), { title: 'Model Large' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['m1'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 1)
  const { prompt } = llm.calls[0]
  assert.equal(prompt.question, prefixQuestion)
  assert.equal(prompt.answer, prefixAnswer)
  assert.equal(Array.from(prompt.question).length, QA_QUESTION_LIMIT)
  assert.equal(Array.from(prompt.answer).length, QA_ANSWER_LIMIT)
  assert.equal(prompt.question.isWellFormed(), true)
  assert.equal(prompt.answer.isWellFormed(), true)
  assert.equal(prompt.question.includes('QUESTION_TAIL'), false)
  assert.equal(prompt.answer.includes('ANSWER_TAIL'), false)
  const stored = await h.readStore()
  assert.equal(stored.sessions.m1.qa[0].truncated, true)
  const raw = await readFile(h.file, 'utf8')
  assert.equal(raw.includes('QUESTION_TAIL'), false)
  assert.equal(raw.includes('"questionText"'), false)
})

test('sessions with no successful QAs are stored without model calls and never become graph nodes unless manually seeded', async t => {
  const backend = new FakeSessionQuery()
  const empty = makeSession({ id: 'sEmpty', turns: [] })
  const skipped = makeSession({
    id: 'sSkip',
    turns: [
      { turn: 1, question: 'Interrupted question text', answer: 'partial interrupted answer text', interrupted: true },
      { turn: 2, question: 'In-progress question text', answer: 'in-progress answer text', incomplete: true },
      { turn: 3, question: 'Aborted question text', answer: 'aborted answer text', reason: 'aborted' },
      { turn: 4, question: 'No final answer question text' },
    ],
  })
  backend.addSession(empty, { title: 'Empty' })
  backend.addSession(skipped, { title: 'Skipped' })
  const llm = createFakeLlm({
    replyFor: () => {
      throw new Error('model must not be called')
    },
  })
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['sEmpty', 'sSkip'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 0)
  const job = (await h.service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.total, 2)
  assert.equal(job.succeeded, 2)
  assert.equal(job.failed, 0)
  assert.deepEqual(job.errors, [])

  const stored = await h.readStore()
  assert.deepEqual(stored.sessions.sEmpty.qa, [])
  assert.deepEqual(stored.sessions.sEmpty.skipped, [])
  assert.equal(stored.sessions.sEmpty.lastAttempt.status, 'success')
  assert.equal(stored.sessions.sEmpty.sourceEventCount, 0)
  assert.equal(stored.sessions.sEmpty.sourceLastSeq, -1)
  assert.equal(stored.sessions.sEmpty.sourceFingerprint.length, 64)
  assert.equal(stored.sessions.sSkip.qa.length, 0)
  assert.equal(stored.sessions.sSkip.skipped.length, 4)
  assert.deepEqual(
    stored.sessions.sSkip.skipped.map(item => item.reason),
    ['no-final-answer', 'in-progress', 'turn-aborted', 'no-final-answer'],
  )
  for (const item of stored.sessions.sSkip.skipped) {
    assert.deepEqual(Object.keys(item).sort(), ['answerMessageId', 'questionMessageIds', 'reason', 'turn'])
  }
  const raw = await readFile(h.file, 'utf8')
  assert.equal(raw.includes('Interrupted question text'), false)
  assert.equal(raw.includes('partial interrupted answer text'), false)
  assert.equal(raw.includes('No final answer question text'), false)
  assert.equal(raw.includes('questionText'), false)

  const snapshot = await h.service.snapshot()
  const emptyTop = snapshot.sessions.find(session => session.id === 'sEmpty')
  const skipTop = snapshot.sessions.find(session => session.id === 'sSkip')
  assert.equal(emptyTop.status, 'empty')
  // Zero QAs is empty even though turns were skipped; only QA-bearing records
  // with skipped turns are partial.
  assert.equal(skipTop.status, 'empty')
  for (const top of [emptyTop, skipTop]) {
    assert.equal(top.hasGraphData, false)
    assert.equal(top.qaCount, 0)
    assert.equal(top.stale, false)
  }
  assert.deepEqual(snapshot.graph.sessions, [])
  assert.deepEqual(snapshot.graph.topics, [])
  assert.deepEqual(snapshot.graph.sessionEdges, [])
  assert.equal(snapshot.sessions.length, 2)
})

// ---------------------------------------------------------------------------
// 7-9: manual edges, ignored pairs, topic maintenance
// ---------------------------------------------------------------------------

test('manual edges upsert by unordered pair, survive re-indexing, and enforce validation limits', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['s1', 's2', 's3', 's4']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['s1', 's2', 's3'], mode: 'keywords' })
  await service.waitForIdle()
  await service.setSessionExcluded({ sessionId: 's4', excluded: true })
  const initialSnapshot = await service.snapshot()
  assert.equal(initialSnapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)

  h.clock.advance(1000)
  const added = await service.addManualEdge({
    fromSessionId: 's1',
    toSessionId: 's2',
    label: '  相关  ',
    note: ' 备注 ',
  })
  assert.match(added.edge.id, /^manual:/)
  assert.equal(added.edge.from, 's1')
  assert.equal(added.edge.to, 's2')
  assert.equal(added.edge.label, '相关')
  assert.equal(added.edge.note, '备注')
  assert.equal(added.edge.createdAt, h.clock.value)
  assert.equal(added.edge.updatedAt, h.clock.value)
  let stored = await h.readStore()
  assert.deepEqual(stored.manualEdges, [added.edge])
  let snapshot = await service.snapshot()
  let manualEdges = snapshot.graph.sessionEdges.filter(edge => edge.type === 'manual')
  assert.equal(manualEdges.length, 1)
  assert.equal(manualEdges[0].id, added.edge.id)
  assert.equal(manualEdges[0].label, '相关')
  assert.equal(manualEdges[0].note, '备注')
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)

  h.clock.advance(1000)
  const upserted = await service.addManualEdge({
    fromSessionId: 's2',
    toSessionId: 's1',
    label: '新标签',
    note: '',
  })
  assert.equal(upserted.edge.id, added.edge.id)
  assert.equal(upserted.edge.from, 's1')
  assert.equal(upserted.edge.to, 's2')
  assert.equal(upserted.edge.label, '新标签')
  assert.equal(upserted.edge.note, '')
  assert.equal(upserted.edge.createdAt, added.edge.createdAt)
  assert.equal(upserted.edge.updatedAt, h.clock.value)
  stored = await h.readStore()
  assert.equal(stored.manualEdges.length, 1)
  assert.deepEqual(stored.manualEdges[0], upserted.edge)

  // Re-indexing an endpoint keeps manual relationships.
  appendTurn(backend.sessions.get('s1'), {
    turn: 2,
    question: 'Docker networking follow-up',
    answer: 'Docker bridge networking again',
  })
  await service.updateSessions({ sessionIds: ['s1'], mode: 'keywords' })
  await service.waitForIdle()
  assert.deepEqual((await h.readStore()).manualEdges, [upserted.edge])
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'manual').length, 1)
  assert.equal(snapshot.graph.sessionEdges.find(edge => edge.type === 'manual').id, upserted.edge.id)

  const lengthBeforeRejects = (await h.readStore()).manualEdges.length
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 's3', label: 'x'.repeat(81), note: '' }),
    'input/invalid',
    '标签不能超过80个字符',
  )
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 's3', label: '', note: 'y'.repeat(501) }),
    'input/invalid',
    '备注不能超过500个字符',
  )
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 's3', label: 123, note: '' }),
    'input/invalid',
    '标签必须是文本',
  )
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 's1', label: '', note: '' }),
    'input/invalid',
    '不能关联会话自身',
  )
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 'missing', label: '', note: '' }),
    'not-found',
    '会话不存在',
  )
  await expectRpcError(
    () => service.addManualEdge({ fromSessionId: 's1', toSessionId: 's4', label: '', note: '' }),
    'input/invalid',
    '会话已排除',
  )
  assert.equal((await h.readStore()).manualEdges.length, lengthBeforeRejects)

  h.clock.advance(1000)
  const boundary = await service.addManualEdge({
    fromSessionId: 's1',
    toSessionId: 's3',
    label: 'x'.repeat(80),
    note: 'y'.repeat(500),
  })
  assert.equal(boundary.edge.label.length, 80)
  assert.equal(boundary.edge.note.length, 500)
  stored = await h.readStore()
  assert.equal(stored.manualEdges.length, 2)

  const removed = await service.removeManualEdge({ id: upserted.edge.id })
  assert.deepEqual(removed, { removed: true })
  stored = await h.readStore()
  assert.equal(stored.manualEdges.some(edge => edge.id === upserted.edge.id), false)
  assert.equal(stored.manualEdges.length, 1)
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessionEdges.some(edge => edge.type === 'manual' && edge.id === upserted.edge.id), false)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)
  await expectRpcError(() => service.removeManualEdge({ id: upserted.edge.id }), 'not-found', '未找到手动关联')
  await expectRpcError(() => service.removeManualEdge({ id: '' }), 'input/invalid', '关联标识无效')
  await expectRpcError(() => service.removeManualEdge({}), 'input/invalid', '关联标识无效')
})

test('ignored shared pairs hide only shared edges and restore idempotently', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['s1', 's2', 's3']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['s1', 's2', 's3'], mode: 'keywords' })
  await service.waitForIdle()
  await service.addManualEdge({ fromSessionId: 's1', toSessionId: 's2', label: '手动', note: '' })
  let snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)

  assert.deepEqual(await service.ignoreSharedPair({ aSessionId: 's2', bSessionId: 's1' }), { changed: true })
  assert.deepEqual((await h.readStore()).ignoredSharedPairs, [{ a: 's1', b: 's2' }])
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 2)
  assert.equal(
    snapshot.graph.sessionEdges.some(edge => edge.type === 'shared' && edge.from === 's1' && edge.to === 's2'),
    false,
  )
  assert.equal(
    snapshot.graph.sessionEdges.some(edge => edge.type === 'manual' && edge.from === 's1' && edge.to === 's2'),
    true,
  )
  assert.equal(snapshot.graph.ignoredSharedEdges.length, 1)
  assert.equal(snapshot.graph.ignoredSharedEdges[0].type, 'shared')
  assert.equal(snapshot.graph.ignoredSharedEdges[0].ignored, true)
  assert.equal(snapshot.graph.ignoredSharedEdges[0].from, 's1')
  assert.equal(snapshot.graph.ignoredSharedEdges[0].to, 's2')
  assert.equal(snapshot.graph.sessions.length, 3)

  assert.deepEqual(await service.ignoreSharedPair({ aSessionId: 's1', bSessionId: 's2' }), { changed: false })
  assert.equal((await h.readStore()).ignoredSharedPairs.length, 1)
  assert.deepEqual(await service.restoreSharedPair({ aSessionId: 's1', bSessionId: 's2' }), { changed: true })
  assert.deepEqual((await h.readStore()).ignoredSharedPairs, [])
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.ignoredSharedEdges.length, 0)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)
  assert.deepEqual(await service.restoreSharedPair({ aSessionId: 's2', bSessionId: 's1' }), { changed: false })
  assert.deepEqual(await service.restoreSharedPair({ aSessionId: 's2', bSessionId: 's1' }), { changed: false })

  await expectRpcError(() => service.ignoreSharedPair({ aSessionId: 's1', bSessionId: 's1' }), 'input/invalid')
  await expectRpcError(() => service.ignoreSharedPair({ aSessionId: 's1', bSessionId: 'missing' }), 'not-found', '会话不存在')
  await expectRpcError(() => service.restoreSharedPair({ aSessionId: 'missing', bSessionId: 's1' }), 'not-found', '会话不存在')
  await service.setSessionExcluded({ sessionId: 's3', excluded: true })
  await expectRpcError(
    () => service.ignoreSharedPair({ aSessionId: 's1', bSessionId: 's3' }),
    'input/invalid',
    '会话已排除',
  )
  await expectRpcError(
    () => service.restoreSharedPair({ aSessionId: 's1', bSessionId: 's3' }),
    'input/invalid',
    '会话已排除',
  )
})

test('renameTopic and mergeTopics maintain topic records and every QA reference', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    turns: [
      { turn: 1, question: 'Q alpha beta', answer: 'A alpha beta' },
      { turn: 2, question: 'Q alpha only', answer: 'A alpha only' },
    ],
  })
  const s2 = makeSession({
    id: 's2',
    turns: [{ turn: 1, question: 'Q s2 alpha', answer: 'A s2 alpha' }],
  })
  backend.addSession(s1, { title: 'S1' })
  backend.addSession(s2, { title: 'S2' })
  const llm = createFakeLlm({
    replyFor: ({ prompt }) => {
      if (prompt.question === 'Q alpha beta') {
        return {
          summary: 'first',
          topics: [{ name: 'Old Topic', description: '旧' }, { name: 'Other', description: '其他' }],
        }
      }
      if (prompt.question === 'Q alpha only') {
        return { summary: 'second', topics: [{ name: 'Old Topic' }] }
      }
      if (prompt.question === 'Q s2 alpha') {
        return { summary: 'third', topics: [{ name: 'Old Topic' }] }
      }
      if (prompt.question === 'Q s2 alias') {
        return { summary: 'alias', topics: [{ name: 'Old Topic', description: '别名解析' }] }
      }
      return DEFAULT_REPLY
    },
  })
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  await service.updateSessions({ sessionIds: ['s1', 's2'], mode: 'model' })
  await service.waitForIdle()

  let stored = await h.readStore()
  const alphaId = Object.values(stored.topics).find(topic => topic.name === 'Old Topic').id
  const betaId = Object.values(stored.topics).find(topic => topic.name === 'Other').id
  assert.equal(Object.keys(stored.topics).length, 2)
  assert.deepEqual(stored.sessions.s1.qa[0].topicIds, [alphaId, betaId])
  assert.deepEqual(stored.sessions.s1.qa[1].topicIds, [alphaId])
  assert.deepEqual(stored.sessions.s2.qa[0].topicIds, [alphaId])

  h.clock.advance(1000)
  const renamed = await service.renameTopic({
    topicId: alphaId,
    name: '  Renamed Topic ',
    description: ' 新描述 ',
  })
  assert.equal(renamed.topic.id, alphaId)
  assert.equal(renamed.topic.name, 'Renamed Topic')
  assert.equal(renamed.topic.key, 'renamed topic')
  assert.deepEqual(renamed.topic.aliases, ['Old Topic'])
  assert.equal(renamed.topic.description, '新描述')
  assert.equal(renamed.topic.updatedAt, h.clock.value)
  stored = await h.readStore()
  assert.deepEqual(stored.topics[alphaId], renamed.topic)
  assert.deepEqual(stored.sessions.s1.qa[0].topicIds, [alphaId, betaId])
  assert.deepEqual(stored.sessions.s2.qa[0].topicIds, [alphaId])
  let snapshot = await service.snapshot()
  const alphaNode = snapshot.graph.topics.find(topic => topic.id === alphaId)
  assert.equal(alphaNode.name, 'Renamed Topic')
  assert.deepEqual(alphaNode.aliases, ['Old Topic'])
  assert.deepEqual(alphaNode.sessionIds, ['s1', 's2'])

  const unchanged = await readFile(h.file, 'utf8')
  await expectRpcError(
    () => service.renameTopic({ topicId: betaId, name: 'Renamed Topic', description: '' }),
    'conflict',
    '该话题已存在，请改为合并话题',
  )
  await expectRpcError(
    () => service.renameTopic({ topicId: alphaId, name: 'Other', description: '' }),
    'conflict',
    '该话题已存在，请改为合并话题',
  )
  await expectRpcError(
    () => service.renameTopic({ topicId: 'topic:missing', name: 'X', description: '' }),
    'input/invalid',
    '话题不存在',
  )
  await expectRpcError(
    () => service.renameTopic({ topicId: alphaId, name: '   ', description: '' }),
    'input/invalid',
    '话题名称不能为空',
  )
  await expectRpcError(
    () => service.renameTopic({ topicId: alphaId, name: 123, description: '' }),
    'input/invalid',
    '话题名称无效',
  )
  await expectRpcError(
    () => service.renameTopic({ topicId: alphaId, name: 'Valid', description: 123 }),
    'input/invalid',
    '话题描述无效',
  )
  assert.equal(await readFile(h.file, 'utf8'), unchanged)

  h.clock.advance(1000)
  assert.deepEqual(
    await service.mergeTopics({ sourceTopicId: alphaId, targetTopicId: betaId }),
    { targetTopicId: betaId },
  )
  stored = await h.readStore()
  assert.equal(Object.hasOwn(stored.topics, alphaId), false)
  assert.equal(Object.keys(stored.topics).length, 1)
  const mergedTarget = stored.topics[betaId]
  assert.equal(mergedTarget.name, 'Other')
  assert.deepEqual(mergedTarget.aliases, ['Renamed Topic', 'Old Topic'])
  assert.equal(mergedTarget.updatedAt, h.clock.value)
  assert.deepEqual(stored.sessions.s1.qa[0].topicIds, [betaId])
  assert.deepEqual(stored.sessions.s1.qa[1].topicIds, [betaId])
  assert.deepEqual(stored.sessions.s2.qa[0].topicIds, [betaId])
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.topics.length, 1)
  assert.equal(snapshot.graph.topics[0].id, betaId)
  assert.equal(snapshot.graph.topics[0].name, 'Other')
  assert.deepEqual(snapshot.graph.topics[0].aliases, ['Renamed Topic', 'Old Topic'])
  assert.deepEqual(snapshot.graph.topics[0].sessionIds, ['s1', 's2'])

  // A later model reply using the old name resolves to the merged target.
  appendTurn(s2, { turn: 2, question: 'Q s2 alias', answer: 'A s2 alias' })
  await service.updateSessions({ sessionIds: ['s2'], mode: 'model' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 4)
  assert.equal(llm.calls[3].prompt.question, 'Q s2 alias')
  assert.deepEqual(llm.calls[3].prompt.existingTopics, ['Other'])
  stored = await h.readStore()
  assert.equal(Object.keys(stored.topics).length, 1)
  assert.equal(Object.keys(stored.topics)[0], betaId)
  assert.equal(stored.topics[betaId].description, '其他')
  assert.equal(stored.sessions.s2.qa.length, 2)
  assert.deepEqual(stored.sessions.s2.qa[1].topicIds, [betaId])
  assert.equal(stored.sessions.s2.qa[0].summary, 'third')
  assert.equal(stored.sessions.s2.qa[1].summary, 'alias')

  const beforeInvalidMerge = await readFile(h.file, 'utf8')
  await expectRpcError(
    () => service.mergeTopics({ sourceTopicId: betaId, targetTopicId: betaId }),
    'input/invalid',
    '不能将话题合并到自身',
  )
  await expectRpcError(
    () => service.mergeTopics({ sourceTopicId: 'topic:missing', targetTopicId: betaId }),
    'input/invalid',
    '源话题不存在',
  )
  await expectRpcError(
    () => service.mergeTopics({ sourceTopicId: betaId, targetTopicId: 'topic:missing' }),
    'input/invalid',
    '目标话题不存在',
  )
  assert.equal(await readFile(h.file, 'utf8'), beforeInvalidMerge)
})

// ---------------------------------------------------------------------------
// 10-11: original Q&A reads and search
// ---------------------------------------------------------------------------

test('searchOriginals matches current question and final answer text, ignoring reasoning and tool text', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    turns: [
      {
        turn: 1,
        question: 'How do I fix Docker networking?',
        answer: 'Use the bridge network.',
        reasoning: 'ZEBRA_REASONING private chain of thought',
      },
      { turn: 2, question: 'Tell me about Redis persistence', answer: 'Redis persists with snapshots.' },
    ],
  })
  const s2 = makeSession({
    id: 's2',
    turns: [
      {
        turn: 1,
        question: 'Docker compose tips',
        answer: 'Use volumes for compose.',
        reasoning: 'ZEBRA_REASONING more private thought',
        toolTexts: ['ZEBRA_TOOL tool output text'],
      },
      { turn: 2, question: 'Compose networking', answer: 'Compose creates a default network.' },
    ],
  })
  const s3 = makeSession({
    id: 's3',
    turns: [{ turn: 1, question: 'Kubernetes ingress', answer: 'Ingress routes HTTP traffic.' }],
  })
  backend.addSession(s1, { title: 'S1' })
  backend.addSession(s2, { title: 'S2' })
  backend.addSession(s3, { title: 'S3' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['s1', 's2', 's3'], mode: 'keywords' })
  await h.service.waitForIdle()
  assert.equal(llm.calls.length, 0)

  assert.deepEqual(
    await h.service.searchOriginals({ query: '  docker   NETWORKING  ', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s1: ['s1#1'] } },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'BRIDGE', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s1: ['s1#1'] } },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'snapshots', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s1: ['s1#2'] } },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'ＤＯＣＫＥＲ', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s1: ['s1#1'], s2: ['s2#1'] } },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'volumes', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s2: ['s2#1'] } },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'ZEBRA_REASONING', sessionIds: ['s1', 's2', 's3'] }),
    { matches: {} },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'ZEBRA_TOOL', sessionIds: ['s1', 's2', 's3'] }),
    { matches: {} },
  )
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'docker', sessionIds: ['s1'] }),
    { matches: { s1: ['s1#1'] } },
  )

  const readsBefore = backend.readSessionCalls
  assert.deepEqual(await h.service.searchOriginals({ query: '', sessionIds: ['s1', 's2'] }), { matches: {} })
  assert.deepEqual(await h.service.searchOriginals({ query: '   ', sessionIds: ['s1', 's2'] }), { matches: {} })
  assert.deepEqual(await h.service.searchOriginals({ query: 'docker', sessionIds: [] }), { matches: {} })
  assert.deepEqual(await h.service.searchOriginals({ query: 'docker', sessionIds: 's1' }), { matches: {} })
  assert.deepEqual(await h.service.searchOriginals({ query: 'docker' }), { matches: {} })
  assert.equal(backend.readSessionCalls, readsBefore)
  await expectRpcError(() => h.service.searchOriginals({ query: 123, sessionIds: ['s1'] }), 'input/invalid')

  // Unreadable stored candidates are skipped without failing the whole search.
  backend.readSessionErrors.set('s3', new Error('disk offline'))
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'ingress', sessionIds: ['s1', 's2', 's3'] }),
    { matches: {} },
  )
  backend.readSessionErrors.delete('s3')

  await h.service.setSessionExcluded({ sessionId: 's2', excluded: true })
  assert.deepEqual(
    await h.service.searchOriginals({ query: 'docker', sessionIds: ['s1', 's2', 's3'] }),
    { matches: { s1: ['s1#1'] } },
  )
  assert.equal(llm.calls.length, 0)

  const original = await h.service.readQaOriginal({ sessionId: 's1', qaId: 's1#1' })
  assert.deepEqual(original, {
    questionText: 'How do I fix Docker networking?',
    answerText: 'Use the bridge network.',
  })
  assert.deepEqual(await h.service.readQaOriginal({ sessionId: 's2', qaId: 's2#2' }), {
    questionText: 'Compose networking',
    answerText: 'Compose creates a default network.',
  })
  await expectRpcError(
    () => h.service.readQaOriginal({ sessionId: 's1', qaId: 's1#999' }),
    'not-found',
    '没有可显示的问答原文',
  )
  await expectRpcError(
    () => h.service.readQaOriginal({ sessionId: 'missing', qaId: 'missing#1' }),
    'not-found',
    '没有可显示的问答原文',
  )
  await expectRpcError(
    () => h.service.readQaOriginal({ sessionId: 's1', qaId: '' }),
    'input/invalid',
  )
})

test('searchOriginals narrows reads with complete search hits and falls back when search is unusable', async t => {
  const backend = new FakeSessionQuery()
  for (const [id, question, answer] of [
    ['s1', 'Needle in question', 'plain answer'],
    ['s2', 'plain question', 'needle in answer'],
    ['s3', 'nothing here', 'nothing either'],
  ]) {
    backend.addSession(makeSession({ id, turns: [{ turn: 1, question, answer }] }), { title: id })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['s1', 's2', 's3'], mode: 'keywords' })
  await service.waitForIdle()
  const sessionIds = ['s1', 's2', 's3']
  const expectedMatches = { s1: ['s1#1'], s2: ['s2#1'] }

  async function searchWith() {
    const before = backend.readSessionCalls
    const result = await service.searchOriginals({ query: 'needle', sessionIds })
    return { result, reads: backend.readSessionCalls - before }
  }

  // Enabled, complete hits narrow reads to the candidate hit sessions.
  const search = createFakeSearch({
    result: {
      complete: true,
      hasMore: false,
      items: [
        { sessionId: 's1', match: {} },
        { sessionId: 's3', match: {} },
        { sessionId: 'ghost', match: {} },
      ],
    },
  })
  h.setSessionSearch(search)
  let outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: { s1: ['s1#1'] } })
  assert.equal(outcome.reads, 2)
  assert.equal(search.calls.length, 1)
  assert.deepEqual(search.calls[0].query, {
    query: 'needle',
    fields: ['prompt', 'response'],
    includeSessionIds: sessionIds,
    limit: 200,
  })
  assert.equal(search.calls[0].options.signal, undefined)

  // A signal is forwarded to the search backend.
  const controller = new AbortController()
  const searchWithSignal = createFakeSearch({
    result: {
      complete: true,
      hasMore: false,
      items: sessionIds.map(sessionId => ({ sessionId })),
    },
  })
  h.setSessionSearch(searchWithSignal)
  assert.deepEqual(
    await service.searchOriginals({ query: 'needle', sessionIds }, controller.signal),
    { matches: expectedMatches },
  )
  assert.equal(searchWithSignal.calls[0].options.signal, controller.signal)
  h.setSessionSearch(search)

  // Disabled search: no search call and every candidate is scanned.
  search.state.capabilities = { enabled: false, indexedFields: ['prompt', 'response'], maxLimit: 200 }
  search.calls.length = 0
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, 0)

  // Indexing only unrelated fields cannot narrow the search either.
  search.state.capabilities = { enabled: true, indexedFields: ['title'], maxLimit: 200 }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, 0)

  // Enabled search that throws falls back to scanning.
  search.state.capabilities = { enabled: true, indexedFields: ['prompt', 'response'], maxLimit: 200 }
  search.state.searchError = new Error('search backend down')
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, 1)
  search.state.searchError = null

  // Incomplete search results are not trusted.
  search.state.result = { complete: false, hasMore: true, items: [{ sessionId: 's1' }] }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, 2)

  // Malformed items behave like an incomplete result.
  search.state.result = { complete: true, hasMore: false, items: null }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)

  // A complete result containing an item without a recognizable sessionId
  // shape must fall back to scanning every candidate instead of narrowing.
  let callsBeforeUnrecognized = search.calls.length
  search.state.result = {
    complete: true,
    hasMore: false,
    items: [{ sessionId: 's1' }, { id: 's2' }, null],
  }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, callsBeforeUnrecognized + 1)
  // Even when every item is unrecognized, zeroing the scan set is not allowed.
  callsBeforeUnrecognized = search.calls.length
  search.state.result = { complete: true, hasMore: false, items: [{ id: 's2' }] }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  assert.equal(search.calls.length, callsBeforeUnrecognized + 1)

  // A complete result with no hits trusts the backend and reads nothing.
  search.state.result = { complete: true, hasMore: false, items: [] }
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: {} })
  assert.equal(outcome.reads, 0)

  // Capabilities failure and a missing service both fall back.
  search.state.result = { complete: true, hasMore: false, items: [{ sessionId: 's1' }] }
  search.state.capabilitiesError = new Error('capabilities unavailable')
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)
  search.state.capabilitiesError = null

  h.setSessionSearch(undefined)
  outcome = await searchWith()
  assert.deepEqual(outcome.result, { matches: expectedMatches })
  assert.equal(outcome.reads, 3)

  // An already-aborted signal cancels before any read.
  const aborted = new AbortController()
  aborted.abort()
  const readsBeforeAbort = backend.readSessionCalls
  await assert.rejects(
    () => service.searchOriginals({ query: 'needle', sessionIds }, aborted.signal),
    error => error?.name === 'AbortError',
  )
  assert.equal(backend.readSessionCalls, readsBeforeAbort)
})

// ---------------------------------------------------------------------------
// 12-13: deletion cleanup and deletion during an update job
// ---------------------------------------------------------------------------

test('handleSessionsDeleted cleans records, edges, ignored pairs, exclusions, and explicit links', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    parentSession: 's2',
    origin: 'subagent',
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  })
  const s2 = makeSession({
    id: 's2',
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  })
  const s3 = makeSession({
    id: 's3',
    parentSession: 's2',
    origin: 'subagent',
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  })
  backend.addSession(s1, { title: 'S1' })
  backend.addSession(s2, { title: 'S2' })
  backend.addSession(s3, { title: 'S3' })
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['s1', 's2', 's3'], mode: 'keywords' })
  await service.waitForIdle()
  await service.addManualEdge({ fromSessionId: 's1', toSessionId: 's2', label: 'a', note: '' })
  await service.addManualEdge({ fromSessionId: 's2', toSessionId: 's3', label: 'b', note: '' })
  await service.ignoreSharedPair({ aSessionId: 's1', bSessionId: 's2' })
  await service.setSessionExcluded({ sessionId: 's2', excluded: true })

  const before = await h.readStore()
  assert.equal(before.manualEdges.length, 2)
  assert.equal(before.ignoredSharedPairs.length, 1)
  assert.deepEqual(before.excludedSessionIds, ['s2'])
  assert.equal(before.sessions.s1.explicitEdges.length, 1)
  assert.equal(before.sessions.s1.explicitEdges[0].from, 's2')
  assert.equal(before.sessions.s3.explicitEdges.length, 1)
  assert.equal(before.sessions.s3.explicitEdges[0].from, 's2')

  backend.deleteSession('s2')
  await service.handleSessionsDeleted(new Set(['s2']))
  const after = await h.readStore()
  assert.deepEqual(Object.keys(after.sessions).sort(), ['s1', 's3'])
  assert.equal(Object.hasOwn(after.sessions, 's2'), false)
  assert.deepEqual(after.manualEdges, [])
  assert.deepEqual(after.ignoredSharedPairs, [])
  assert.deepEqual(after.excludedSessionIds, [])
  assert.deepEqual(after.sessions.s1.explicitEdges, [])
  assert.deepEqual(after.sessions.s3.explicitEdges, [])
  assert.deepEqual(after.sessions.s1.qa, before.sessions.s1.qa)
  assert.deepEqual(after.sessions.s3.qa, before.sessions.s3.qa)
  assert.deepEqual(after.topics, before.topics)

  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id).sort(), ['s1', 's3'])
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id).sort(), ['s1', 's3'])
  assert.equal(snapshot.graph.sessionEdges.some(edge => edge.from === 's2' || edge.to === 's2'), false)
  assert.equal(snapshot.graph.sessionEdges.some(edge => edge.type === 'manual'), false)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 1)

  // Unknown ids are harmless and leave stored data semantically unchanged.
  const beforeUnknown = await h.readStore()
  await service.handleSessionsDeleted(['does-not-exist'])
  assert.deepEqual(await h.readStore(), beforeUnknown)
  await service.handleSessionsDeleted([])
  await service.handleSessionsDeleted(null)
  assert.deepEqual(await h.readStore(), beforeUnknown)
})

test('a session deleted while its update is in flight is not recreated and the job continues', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'j1',
    turns: [{ turn: 1, question: 'Question j1', answer: 'Answer j1' }],
  }), { title: 'J1' })
  backend.addSession(makeSession({
    id: 'j2',
    turns: [{ turn: 1, question: 'Question j2', answer: 'Answer j2' }],
  }), { title: 'J2' })
  let h
  let deleted = false
  const llm = createFakeLlm({
    replyFor: async ({ prompt }) => {
      if (prompt.question === 'Question j1') {
        backend.deleteSession('j1')
        deleted = true
        await h.service.handleSessionsDeleted(['j1'])
      }
      return { summary: `摘要 ${prompt.question}`, topics: [{ name: 'Docker', description: '' }] }
    },
  })
  h = await makeHarness(t, { backend, llm })
  const accepted = await h.service.updateSessions({ sessionIds: ['j1', 'j2'], mode: 'model' })
  await h.service.waitForIdle()
  assert.equal(deleted, true)

  const job = (await h.service.jobStatus()).job
  assert.equal(job.id, accepted.job.id)
  assert.equal(job.status, 'done')
  assert.equal(job.running, false)
  assert.equal(job.total, 2)
  assert.equal(job.completed, 2)
  assert.equal(job.succeeded, 1)
  assert.equal(job.failed, 1)
  assert.deepEqual(job.errors, [{ sessionId: 'j1', message: '会话已删除，取消本次提交' }])
  assert.equal(job.currentSessionId, null)
  assert.equal(llm.calls.length, 2)

  const stored = await h.readStore()
  assert.equal(Object.hasOwn(stored.sessions, 'j1'), false)
  assert.equal(Object.keys(stored.sessions).join(','), 'j2')
  assert.equal(stored.sessions.j2.lastAttempt.status, 'success')
  assert.equal(stored.sessions.j2.qa.length, 1)
  assert.equal(Object.values(stored.topics).length, 1)
  assert.equal(Object.values(stored.topics)[0].name, 'Docker')

  const snapshot = await h.service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id), ['j2'])
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['j2'])
  assert.equal(snapshot.graph.sessions[0].status, 'success')
  assert.equal(snapshot.graph.topics.length, 1)
  assert.equal(snapshot.job.status, 'done')
})

// ---------------------------------------------------------------------------
// 14-16: job control
// ---------------------------------------------------------------------------

test('job control: pauses at a session boundary, resumes, rejects overlap, blocks maintenance, and keeps reads available', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['p1', 'p2', 'p3']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates = [createGate(), createGate({ open: true }), createGate({ open: true })]
  const llm = createFakeLlm()
  llm.state.beforeReply = ({ call, signal }) => {
    const gate = gates[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const accepted = await service.updateSessions({ sessionIds: ['p1', 'p2', 'p3'], mode: 'model' })
  const jobId = accepted.job.id
  await waitFor(() => llm.calls.length === 1, { label: 'first model call' })
  assert.equal(llm.calls[0].prompt.question, 'Question p1')

  const pause = await service.pauseJob({ jobId })
  assert.equal(pause.job.id, jobId)
  assert.equal(pause.job.pauseRequested, true)
  assert.equal(pause.job.status, 'running')
  assert.equal(pause.job.running, true)
  assert.equal(pause.job.currentSessionId, 'p1')

  // Resuming before the boundary clears a pending pause request.
  const earlyResume = await service.resumeJob({ jobId })
  assert.equal(earlyResume.job.pauseRequested, false)
  assert.equal(earlyResume.job.status, 'running')
  assert.notEqual(earlyResume.job.phase, 'paused')
  const pausedAgain = await service.pauseJob({ jobId })
  assert.equal(pausedAgain.job.pauseRequested, true)
  assert.equal(pausedAgain.job.status, 'running')

  await expectRpcError(
    () => service.updateSessions({ sessionIds: ['p2'], mode: 'model' }),
    'job/running',
    '图谱正在更新，请稍等当前任务完成',
  )

  const blockedCalls = [
    () => service.addManualEdge({ fromSessionId: 'p1', toSessionId: 'p2', label: '', note: '' }),
    () => service.removeManualEdge({ id: 'manual:missing' }),
    () => service.ignoreSharedPair({ aSessionId: 'p1', bSessionId: 'p2' }),
    () => service.restoreSharedPair({ aSessionId: 'p1', bSessionId: 'p2' }),
    () => service.renameTopic({ topicId: 'topic:missing', name: 'X', description: '' }),
    () => service.mergeTopics({ sourceTopicId: 'topic:a', targetTopicId: 'topic:b' }),
    () => service.removeSessionData({ sessionId: 'p1' }),
    () => service.setSessionExcluded({ sessionId: 'p1', excluded: true }),
    () => service.clearAll({}),
  ]
  for (const call of blockedCalls) {
    await expectRpcError(call, 'job/running', '图谱正在更新，请等待当前任务完成')
  }

  // Reads stay available while the job holds a model call open.
  const runningSnapshot = await service.snapshot()
  assert.equal(runningSnapshot.job.id, jobId)
  assert.equal(runningSnapshot.job.running, true)
  assert.deepEqual(runningSnapshot.graph.sessions, [])
  assert.deepEqual(await service.readQaOriginal({ sessionId: 'p1', qaId: 'p1#1' }), {
    questionText: 'Question p1',
    answerText: 'Answer p1',
  })
  assert.deepEqual(await service.searchOriginals({ query: 'Question p1', sessionIds: ['p1'] }), { matches: {} })
  assert.equal(llm.calls.length, 1)

  gates[0].open()
  await waitFor(async () => (await service.jobStatus()).job.status === 'paused', { label: 'paused job' })
  const pausedJob = (await service.jobStatus()).job
  assert.equal(pausedJob.status, 'paused')
  assert.equal(pausedJob.running, true)
  assert.equal(pausedJob.phase, 'paused')
  assert.equal(pausedJob.total, 3)
  assert.equal(pausedJob.completed, 1)
  assert.equal(pausedJob.succeeded, 1)
  assert.equal(pausedJob.failed, 0)
  assert.equal(pausedJob.currentSessionId, null)
  assert.equal(pausedJob.currentSessionTitle, '')
  assert.equal(pausedJob.pauseRequested, true)
  assert.equal(llm.calls.length, 1)

  await expectRpcError(
    () => service.pauseJob({ jobId: 'wrong-job' }),
    'job/not-active',
    '当前没有可暂停的更新任务',
  )
  await expectRpcError(
    () => service.resumeJob({ jobId: 'wrong-job' }),
    'job/not-active',
    '当前没有可继续的更新任务',
  )
  await expectRpcError(
    () => service.cancelJob({ jobId: 'wrong-job' }),
    'job/not-active',
    '当前没有可取消的更新任务',
  )
  assert.equal((await service.jobStatus()).job.status, 'paused')
  assert.equal((await service.jobStatus()).job.pauseRequested, true)
  await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(llm.calls.length, 1, 'no session starts while paused')

  const pausedSnapshot = await service.snapshot()
  assert.equal(pausedSnapshot.job.status, 'paused')
  assert.equal(pausedSnapshot.job.running, true)
  assert.deepEqual(pausedSnapshot.graph.sessions.map(session => session.id), ['p1'])
  assert.equal(pausedSnapshot.sessions.find(session => session.id === 'p1').status, 'success')
  assert.equal(pausedSnapshot.sessions.find(session => session.id === 'p2').status, 'not-generated')
  assert.deepEqual(
    await service.searchOriginals({ query: 'Question p1', sessionIds: ['p1', 'p2', 'p3'] }),
    { matches: { p1: ['p1#1'] } },
  )
  const p1Stored = (await h.readStore()).sessions.p1
  assert.equal(p1Stored.title, 'Title p1')
  assert.equal(p1Stored.qa.length, 1)

  const resumed = await service.resumeJob({ jobId })
  assert.equal(resumed.job.id, jobId)
  assert.equal(resumed.job.status, 'running')
  assert.equal(resumed.job.running, true)
  assert.equal(resumed.job.phase, 'idle')
  assert.equal(resumed.job.pauseRequested, false)
  await service.waitForIdle()

  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.id, jobId)
  assert.equal(finalJob.status, 'done')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.total, 3)
  assert.equal(finalJob.completed, 3)
  assert.equal(finalJob.succeeded, 3)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(finalJob.pauseRequested, false)
  assert.equal(finalJob.cancelRequested, false)
  assert.equal(llm.calls.length, 3)
  assert.deepEqual(
    llm.calls.map(call => call.prompt.question),
    ['Question p1', 'Question p2', 'Question p3'],
  )
  const finalSnapshot = await service.snapshot()
  assert.deepEqual(finalSnapshot.graph.sessions.map(session => session.id), ['p3', 'p2', 'p1'])
  assert.equal(finalSnapshot.graph.sessions.every(session => session.status === 'success'), true)
  assert.equal(finalSnapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 3)
  assert.equal(finalSnapshot.job.status, 'done')

  await expectRpcError(
    () => service.pauseJob({ jobId }),
    'job/not-active',
    '当前没有可暂停的更新任务',
  )
  await expectRpcError(
    () => service.resumeJob({ jobId }),
    'job/not-active',
    '当前没有可继续的更新任务',
  )
  await expectRpcError(
    () => service.cancelJob({ jobId }),
    'job/not-active',
    '当前没有可取消的更新任务',
  )
  assert.equal((await service.jobStatus()).job.id, jobId)
  assert.equal((await service.jobStatus()).job.status, 'done')
})

test('cancelling mid-session keeps committed sessions, records no failure, and cancels the job', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['c1', 'c2', 'c3']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates = [createGate({ open: true }), createGate(), createGate({ open: true })]
  const llm = createFakeLlm()
  llm.state.beforeReply = ({ call, signal }) => {
    const gate = gates[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const accepted = await service.updateSessions({ sessionIds: ['c1', 'c2', 'c3'], mode: 'model' })
  const jobId = accepted.job.id
  await waitFor(() => llm.calls.length === 2, { label: 'second model call' })
  await waitFor(() => service.data?.sessions?.c1?.qa?.length === 1, { label: 'first session commit' })
  assert.equal(Object.hasOwn(service.data.sessions, 'c2'), false)

  const cancelled = await service.cancelJob({ jobId })
  assert.equal(cancelled.job.id, jobId)
  assert.equal(cancelled.job.cancelRequested, true)
  assert.equal(cancelled.job.pauseRequested, false)
  assert.equal(cancelled.job.running, true)
  await service.waitForIdle()

  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.id, jobId)
  assert.equal(finalJob.status, 'cancelled')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.cancelRequested, true)
  assert.equal(finalJob.pauseRequested, false)
  assert.equal(finalJob.total, 3)
  assert.equal(finalJob.completed, 1)
  assert.equal(finalJob.succeeded, 1)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(finalJob.currentSessionId, null)
  assert.equal(finalJob.currentSessionTitle, '')
  assert.equal(finalJob.phase, 'idle')
  assert.ok(Number.isFinite(finalJob.finishedAt))
  assert.equal(llm.calls.length, 2)
  assert.deepEqual(llm.calls.map(call => call.prompt.question), ['Question c1', 'Question c2'])

  const stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions), ['c1'])
  assert.equal(Object.hasOwn(stored.sessions, 'c2'), false)
  assert.equal(Object.hasOwn(stored.sessions, 'c3'), false)
  assert.equal(stored.sessions.c1.lastAttempt.status, 'success')
  assert.equal(stored.sessions.c1.qa.length, 1)
  assert.deepEqual(stored.sessions.c1.qa[0].topicIds, Object.keys(stored.topics))
  assert.equal(Object.keys(stored.topics).length, 1)
  assert.equal(stored.cancelRequested, undefined)

  const snapshot = await service.snapshot()
  assert.equal(snapshot.job.status, 'cancelled')
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['c1'])
  assert.deepEqual(snapshot.graph.sessionEdges, [])
  assert.equal(snapshot.sessions.find(session => session.id === 'c2').status, 'not-generated')
  assert.equal(snapshot.sessions.find(session => session.id === 'c2').hasGraphData, false)
  assert.equal(snapshot.sessions.find(session => session.id === 'c3').status, 'not-generated')
})

test('cancelling while paused releases the pause waiter and never starts the next session', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['q1', 'q2']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates = [createGate(), createGate({ open: true })]
  const llm = createFakeLlm()
  llm.state.beforeReply = ({ call, signal }) => {
    const gate = gates[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const accepted = await service.updateSessions({ sessionIds: ['q1', 'q2'], mode: 'model' })
  const jobId = accepted.job.id
  await waitFor(() => llm.calls.length === 1, { label: 'first model call' })
  await service.pauseJob({ jobId })
  gates[0].open()
  await waitFor(async () => (await service.jobStatus()).job.status === 'paused', { label: 'paused job' })

  const cancelled = await service.cancelJob({ jobId })
  assert.equal(cancelled.job.cancelRequested, true)
  assert.equal(cancelled.job.pauseRequested, false)
  await service.waitForIdle()

  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.status, 'cancelled')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.total, 2)
  assert.equal(finalJob.completed, 1)
  assert.equal(finalJob.succeeded, 1)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(llm.calls.length, 1)
  assert.equal(finalJob.finishedAt >= finalJob.startedAt, true)
  const stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions), ['q1'])
  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['q1'])
})

// ---------------------------------------------------------------------------
// 17-18: catalog metadata, stale detection, model availability
// ---------------------------------------------------------------------------

test('catalog combines title snapshots, workspaces, archive flags, stored update times, and safe stale detection', async t => {
  const backend = new FakeSessionQuery()
  const a = makeSession({
    id: 'a',
    createdAt: 1000,
    cwd: 'C:\\a',
    turns: [{ turn: 1, question: 'a q', answer: 'a a' }],
  })
  const b = makeSession({
    id: 'b',
    createdAt: 2000,
    cwd: 'C:\\b',
    origin: 'subagent',
    turns: [{ turn: 1, question: 'b q', answer: 'b a' }],
  })
  const c = makeSession({ id: 'c', createdAt: 3000, cwd: 'C:\\c', origin: 'side', turns: [] })
  const d = makeSession({
    id: 'd',
    createdAt: 4000,
    cwd: 'C:\\d',
    turns: [{ turn: 1, question: 'd q', answer: 'd a' }],
  })
  const e = makeSession({
    id: 'e',
    createdAt: 5000,
    cwd: 'C:\\e',
    turns: [{ turn: 1, question: 'e q', answer: 'e a' }],
  })
  backend.addSession(a, { title: 'Alpha Title' })
  backend.addSession(b)
  backend.addSession(c)
  backend.addSession(d, { title: '' })
  backend.addSession(e, { title: 'Echo Title' })
  backend.rejectedTitleIds.add('c')
  backend.eventsErrors.add('e')

  const registry = {
    archivedSessionIds: new Set(['b', 'e']),
    list: () => [
      { id: 'ws1', title: 'Workspace One', sessionIds: ['a', 'd', 'e'] },
      { id: 'ws2', title: '', sessionIds: ['b'] },
      { id: 'ws3', title: 'Workspace Three', sessionIds: [] },
    ],
  }
  const data = {
    ...createEmptyData(),
    sessions: {
      a: storedRecord('a', { title: 'Stored A', createdAt: 10, updatedAt: 5000, sourceEventCount: 4, sourceLastSeq: 4 }),
      b: storedRecord('b', { title: 'Stored B', kind: 'subagent', createdAt: 20, updatedAt: 6000, sourceEventCount: 3, sourceLastSeq: 3 }),
      d: storedRecord('d', { title: 'Stored D', createdAt: 40, updatedAt: 4444, sourceEventCount: 4, sourceLastSeq: 3 }),
      e: storedRecord('e', { title: 'Stored E', createdAt: 50, updatedAt: 5555, sourceEventCount: 999, sourceLastSeq: 999 }),
    },
    excludedSessionIds: ['d'],
  }
  const h = await makeHarness(t, { backend, workspaceRegistry: registry, initialData: data })
  const service = h.service

  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id), ['e', 'd', 'c', 'b', 'a'])
  assert.deepEqual(snapshot.warnings, [])
  assert.deepEqual(snapshot.graph.sessions, [])
  assert.deepEqual(snapshot.graph.topics, [])
  assert.deepEqual(snapshot.graph.sessionEdges, [])
  const byId = new Map(snapshot.sessions.map(session => [session.id, session]))

  assert.deepEqual(
    {
      title: byId.get('a').title,
      workspaceId: byId.get('a').workspaceId,
      workspaceName: byId.get('a').workspaceName,
      archived: byId.get('a').archived,
      kind: byId.get('a').kind,
      createdAt: byId.get('a').createdAt,
      updatedAt: byId.get('a').updatedAt,
      excluded: byId.get('a').excluded,
      stale: byId.get('a').stale,
      status: byId.get('a').status,
      hasGraphData: byId.get('a').hasGraphData,
      qaCount: byId.get('a').qaCount,
    },
    {
      title: 'Alpha Title',
      workspaceId: 'ws1',
      workspaceName: 'Workspace One',
      archived: false,
      kind: 'ordinary',
      createdAt: 1000,
      updatedAt: 5000,
      excluded: false,
      stale: false,
      status: 'empty',
      hasGraphData: false,
      qaCount: 0,
    },
  )
  assert.deepEqual(
    {
      title: byId.get('b').title,
      workspaceId: byId.get('b').workspaceId,
      workspaceName: byId.get('b').workspaceName,
      archived: byId.get('b').archived,
      kind: byId.get('b').kind,
      createdAt: byId.get('b').createdAt,
      updatedAt: byId.get('b').updatedAt,
      excluded: byId.get('b').excluded,
      stale: byId.get('b').stale,
      status: byId.get('b').status,
    },
    {
      title: 'Stored B',
      workspaceId: 'ws2',
      workspaceName: 'C:\\b',
      archived: true,
      kind: 'subagent',
      createdAt: 2000,
      updatedAt: 6000,
      excluded: false,
      stale: true,
      status: 'empty',
    },
  )
  assert.deepEqual(
    {
      title: byId.get('c').title,
      workspaceId: byId.get('c').workspaceId,
      workspaceName: byId.get('c').workspaceName,
      archived: byId.get('c').archived,
      kind: byId.get('c').kind,
      createdAt: byId.get('c').createdAt,
      updatedAt: byId.get('c').updatedAt,
      excluded: byId.get('c').excluded,
      stale: byId.get('c').stale,
      status: byId.get('c').status,
      hasGraphData: byId.get('c').hasGraphData,
    },
    {
      title: '',
      workspaceId: null,
      workspaceName: 'C:\\c',
      archived: false,
      kind: 'side',
      createdAt: 3000,
      updatedAt: 3000,
      excluded: false,
      stale: false,
      status: 'not-generated',
      hasGraphData: false,
    },
  )
  assert.deepEqual(
    {
      title: byId.get('d').title,
      workspaceId: byId.get('d').workspaceId,
      workspaceName: byId.get('d').workspaceName,
      archived: byId.get('d').archived,
      createdAt: byId.get('d').createdAt,
      updatedAt: byId.get('d').updatedAt,
      excluded: byId.get('d').excluded,
      stale: byId.get('d').stale,
      status: byId.get('d').status,
    },
    {
      title: 'Stored D',
      workspaceId: 'ws1',
      workspaceName: 'Workspace One',
      archived: false,
      createdAt: 4000,
      updatedAt: 4444,
      excluded: true,
      stale: true,
      status: 'empty',
    },
  )
  assert.deepEqual(
    {
      title: byId.get('e').title,
      workspaceId: byId.get('e').workspaceId,
      workspaceName: byId.get('e').workspaceName,
      archived: byId.get('e').archived,
      updatedAt: byId.get('e').updatedAt,
      stale: byId.get('e').stale,
      status: byId.get('e').status,
    },
    {
      title: 'Echo Title',
      workspaceId: 'ws1',
      workspaceName: 'Workspace One',
      archived: true,
      updatedAt: 5555,
      stale: false,
      status: 'empty',
    },
  )

  // Stale checks run only for stored sessions present in the catalog.
  assert.deepEqual([...backend.listEventsIds].sort(), ['a', 'b', 'd', 'e'])
  assert.equal(backend.listEventsIds.includes('c'), false)
  assert.equal(backend.listEventsCalls, 4)

  // Title snapshot failures fall back to stored titles without failing the snapshot.
  backend.titleError = new Error('title index unavailable')
  const fallback = await service.snapshot()
  const fallbackById = new Map(fallback.sessions.map(session => [session.id, session]))
  assert.equal(fallbackById.get('a').title, 'Stored A')
  assert.equal(fallbackById.get('b').title, 'Stored B')
  assert.equal(fallbackById.get('c').title, '')
  assert.equal(fallbackById.get('d').title, 'Stored D')
  assert.equal(fallbackById.get('e').title, 'Stored E')
  assert.deepEqual(fallback.warnings, [])
  assert.equal(fallbackById.get('a').workspaceName, 'Workspace One')
  assert.equal(fallbackById.get('a').stale, false)
  assert.equal(fallbackById.get('b').stale, true)
  backend.titleError = null

  // Without a workspace registry, workspace metadata degrades gracefully.
  h.setWorkspaceRegistry(undefined)
  const bare = await service.snapshot()
  for (const session of bare.sessions) {
    assert.equal(session.workspaceId, null)
    assert.equal(session.workspaceName, session.id === 'a' ? 'C:\\a' : session.id === 'b' ? 'C:\\b' : session.id === 'c' ? 'C:\\c' : session.id === 'd' ? 'C:\\d' : 'C:\\e')
    assert.equal(session.archived, false)
  }
})

test('snapshot reports model availability and updateSessions rejects an unavailable model before creating a job', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'm1',
    turns: [{ turn: 1, question: 'Q m1', answer: 'A m1' }],
  }), { title: 'M1' })
  let selection = DEFAULT_MODEL
  let selectionError = null
  const getModel = () => {
    if (selectionError) throw selectionError
    return selection
  }
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm, getModel })
  const service = h.service

  assert.deepEqual((await service.snapshot()).model, { available: true, provider: 'fake-provider', model: 'fake-model' })
  selection = null
  assert.deepEqual((await service.snapshot()).model, { available: false, provider: null, model: null })
  selection = { provider: '', model: 'x' }
  assert.deepEqual((await service.snapshot()).model, { available: false, provider: null, model: null })
  selection = { provider: 'p', model: 42 }
  assert.deepEqual((await service.snapshot()).model, { available: false, provider: null, model: null })
  selection = { provider: 'p', model: 'm' }
  selectionError = new Error('model provider lookup down')
  assert.deepEqual((await service.snapshot()).model, { available: false, provider: null, model: null })
  assert.equal(llm.calls.length, 0)
  assert.deepEqual(await service.jobStatus(), { job: null })

  const readsBefore = backend.readSessionCalls
  await expectRpcError(
    () => service.updateSessions({ sessionIds: ['m1'], mode: 'model' }),
    'model/unavailable',
    '没有可用的默认模型，请先配置模型或改用关键词模式',
  )
  assert.deepEqual(await service.jobStatus(), { job: null })
  assert.equal(service.job, null)
  assert.equal(backend.readSessionCalls, readsBefore)
  assert.equal(llm.calls.length, 0)

  // Keyword mode does not need a model at all.
  selectionError = null
  selection = null
  const accepted = await service.updateSessions({ sessionIds: ['m1'], mode: 'keywords' })
  assert.equal(accepted.job.mode, 'keywords')
  await service.waitForIdle()
  let job = (await service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.succeeded, 1)
  assert.equal(job.failed, 0)
  assert.equal(llm.calls.length, 0)
  assert.equal((await h.readStore()).sessions.m1.qa[0].generatedWith, 'keywords')

  // A later valid selection starts a model job normally.
  selection = { provider: 'other', model: 'other-model' }
  const callsBefore = llm.calls.length
  await service.updateSessions({ sessionIds: ['m1'], mode: 'model' })
  await service.waitForIdle()
  job = (await service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.succeeded, 1)
  assert.equal(llm.calls.length, callsBefore + 1)
  assert.equal(llm.calls[callsBefore].request.provider, 'other')
  assert.equal(llm.calls[callsBefore].request.model, 'other-model')
  assert.equal((await service.snapshot()).model.available, true)
})

// ---------------------------------------------------------------------------
// 19: RPC handler
// ---------------------------------------------------------------------------

test('RPC handler enforces ownership, validates payloads, maps errors safely, and serves every endpoint', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'r1',
    turns: [
      { turn: 1, question: 'RPC Docker question', answer: 'RPC Docker answer one' },
      { turn: 2, question: 'RPC Beta question', answer: 'RPC Beta answer' },
    ],
  }), { title: 'RPC One' })
  backend.addSession(makeSession({
    id: 'r2',
    turns: [{ turn: 1, question: 'RPC Alpha question', answer: 'RPC Alpha answer' }],
  }), { title: 'RPC Two' })
  const llm = createFakeLlm({
    replyFor: ({ prompt }) => {
      if (prompt.question === 'RPC Beta question') {
        return { summary: 'beta', topics: [{ name: 'Beta', description: '贝塔' }] }
      }
      if (prompt.question === 'RPC Alpha question') {
        return { summary: 'alpha two', topics: [{ name: 'Alpha', description: '阿尔法' }] }
      }
      return { summary: 'alpha one', topics: [{ name: 'Alpha', description: '阿尔法' }] }
    },
  })
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const handler = createRpcHandler(service)
  const owner = OWNER
  const forbidden = {
    ok: false,
    error: { code: 'topic-graph/forbidden', message: '仅本机所有者可使用话题图谱', details: {} },
  }
  const notFound = {
    ok: false,
    error: { code: 'topic-graph/not-found', message: '未知操作', details: {} },
  }
  const invalidPayload = {
    ok: false,
    error: { code: 'topic-graph/input/invalid', message: '请求参数无效', details: {} },
  }

  const listCallsBefore = backend.listSessionsCalls
  assert.deepEqual(await handler('snapshot', {}, undefined, undefined), forbidden)
  assert.deepEqual(await handler('snapshot', {}, undefined, null), forbidden)
  assert.deepEqual(await handler('snapshot', {}, undefined, { principal: { kind: 'guest' } }), forbidden)
  assert.deepEqual(await handler('snapshot', {}, undefined, { principal: {} }), forbidden)
  assert.deepEqual(await handler('updateSessions', { sessionIds: ['r1'], mode: 'keywords' }, undefined, { principal: { kind: 'guest' } }), forbidden)
  assert.equal(backend.listSessionsCalls, listCallsBefore)
  assert.equal(service.job, null)

  assert.deepEqual(await handler('no-such-endpoint', {}, undefined, owner), notFound)
  assert.deepEqual(await handler('toString', {}, undefined, owner), notFound)
  assert.deepEqual(await handler('__proto__', {}, undefined, owner), notFound)
  assert.deepEqual(await handler('updateSessions', 'not-an-object', undefined, owner), invalidPayload)
  assert.deepEqual(await handler('snapshot', [], undefined, owner), invalidPayload)
  assert.deepEqual(await handler('removeManualEdge', 42, undefined, owner), invalidPayload)
  assert.deepEqual(await handler('updateSessions', {}, undefined, owner), {
    ok: false,
    error: { code: 'topic-graph/input/invalid', message: '不支持的抽取方式', details: {} },
  })
  assert.deepEqual(await handler('updateSessions', { sessionIds: [], mode: 'model' }, undefined, owner), {
    ok: false,
    error: { code: 'topic-graph/input/invalid', message: '请选择至少一个本地会话', details: {} },
  })

  const initial = await handler('snapshot', {}, undefined, owner)
  assert.equal(initial.ok, true)
  assert.equal(initial.value.job, null)
  assert.deepEqual(initial.value.model, { available: true, provider: 'fake-provider', model: 'fake-model' })
  assert.deepEqual(initial.value.warnings, [])
  assert.deepEqual(initial.value.sessions.map(session => session.id), ['r2', 'r1'])
  assert.deepEqual(await handler('jobStatus', {}, undefined, owner), { ok: true, value: { job: null } })

  const rpcController = new AbortController()
  const updateResult = await handler(
    'updateSessions',
    { sessionIds: ['r1', 'r2'], mode: 'model' },
    rpcController.signal,
    owner,
  )
  assert.equal(updateResult.ok, true)
  assert.equal(updateResult.value.job.status, 'running')
  assert.equal(updateResult.value.job.running, true)
  assert.equal(updateResult.value.job.total, 2)
  // The RPC signal belongs to the request, not to the background job.
  rpcController.abort()
  await service.waitForIdle()
  const statusResult = await handler('jobStatus', {}, undefined, owner)
  assert.equal(statusResult.ok, true)
  assert.equal(statusResult.value.job.status, 'done')
  assert.equal(statusResult.value.job.succeeded, 2)
  assert.equal(statusResult.value.job.failed, 0)
  assert.equal(statusResult.value.job.cancelRequested, false)
  assert.equal((await service.jobStatus()).job.status, 'done')

  let stored = await h.readStore()
  const alphaId = Object.values(stored.topics).find(topic => topic.name === 'Alpha').id
  const betaId = Object.values(stored.topics).find(topic => topic.name === 'Beta').id
  assert.deepEqual(stored.sessions.r1.qa.map(qa => qa.topicIds), [[alphaId], [betaId]])
  assert.deepEqual(stored.sessions.r2.qa.map(qa => qa.topicIds), [[alphaId]])

  const snapshotResult = await handler('snapshot', {}, undefined, owner)
  assert.equal(snapshotResult.ok, true)
  assert.equal(snapshotResult.value.job.id, updateResult.value.job.id)
  assert.equal(snapshotResult.value.graph.sessions.length, 2)
  assert.equal(snapshotResult.value.graph.topics.length, 2)

  assert.deepEqual(
    await handler('readQaOriginal', { sessionId: 'r1', qaId: 'r1#1' }, undefined, owner),
    {
      ok: true,
      value: { questionText: 'RPC Docker question', answerText: 'RPC Docker answer one' },
    },
  )
  assert.deepEqual(
    await handler('searchOriginals', { query: 'Docker', sessionIds: ['r1', 'r2'] }, undefined, owner),
    { ok: true, value: { matches: { r1: ['r1#1'] } } },
  )
  assert.deepEqual(
    await handler('readQaOriginal', { sessionId: 'missing', qaId: 'missing#1' }, undefined, owner),
    {
      ok: false,
      error: { code: 'topic-graph/not-found', message: '没有可显示的问答原文', details: {} },
    },
  )

  const edgeResult = await handler(
    'addManualEdge',
    { fromSessionId: 'r1', toSessionId: 'r2', label: 'rpc', note: 'note' },
    undefined,
    owner,
  )
  assert.equal(edgeResult.ok, true)
  assert.match(edgeResult.value.edge.id, /^manual:/)
  assert.equal(edgeResult.value.edge.label, 'rpc')
  assert.equal(edgeResult.value.edge.note, 'note')
  const manualId = edgeResult.value.edge.id

  assert.deepEqual(
    await handler('ignoreSharedPair', { aSessionId: 'r2', bSessionId: 'r1' }, undefined, owner),
    { ok: true, value: { changed: true } },
  )
  let rpcSnapshot = await handler('snapshot', {}, undefined, owner)
  assert.equal(rpcSnapshot.value.graph.ignoredSharedEdges.length, 1)
  assert.equal(rpcSnapshot.value.graph.sessionEdges.some(edge => edge.type === 'manual' && edge.id === manualId), true)
  assert.deepEqual(
    await handler('restoreSharedPair', { aSessionId: 'r1', bSessionId: 'r2' }, undefined, owner),
    { ok: true, value: { changed: true } },
  )
  rpcSnapshot = await handler('snapshot', {}, undefined, owner)
  assert.equal(rpcSnapshot.value.graph.ignoredSharedEdges.length, 0)

  h.clock.advance(1000)
  const renameResult = await handler(
    'renameTopic',
    { topicId: alphaId, name: 'Alpha Renamed', description: '描述' },
    undefined,
    owner,
  )
  assert.equal(renameResult.ok, true)
  assert.equal(renameResult.value.topic.id, alphaId)
  assert.equal(renameResult.value.topic.name, 'Alpha Renamed')
  assert.deepEqual(renameResult.value.topic.aliases, ['Alpha'])
  assert.equal(renameResult.value.topic.description, '描述')
  assert.deepEqual(
    await handler('mergeTopics', { sourceTopicId: alphaId, targetTopicId: betaId }, undefined, owner),
    { ok: true, value: { targetTopicId: betaId } },
  )
  stored = await h.readStore()
  assert.equal(Object.hasOwn(stored.topics, alphaId), false)
  assert.deepEqual(stored.sessions.r1.qa.map(qa => qa.topicIds), [[betaId], [betaId]])
  assert.deepEqual(stored.sessions.r2.qa.map(qa => qa.topicIds), [[betaId]])

  assert.deepEqual(
    await handler('removeManualEdge', { id: manualId }, undefined, owner),
    { ok: true, value: { removed: true } },
  )
  assert.deepEqual(
    await handler('setSessionExcluded', { sessionId: 'r2', excluded: true }, undefined, owner),
    { ok: true, value: { excluded: true } },
  )
  rpcSnapshot = await handler('snapshot', {}, undefined, owner)
  assert.equal(rpcSnapshot.value.sessions.find(session => session.id === 'r2').excluded, true)
  assert.equal(rpcSnapshot.value.graph.sessions.some(session => session.id === 'r2'), false)
  assert.equal(rpcSnapshot.value.graph.sessionEdges.length, 0)
  assert.deepEqual(
    await handler('setSessionExcluded', { sessionId: 'r2', excluded: false }, undefined, owner),
    { ok: true, value: { excluded: false } },
  )
  assert.deepEqual(
    await handler('removeSessionData', { sessionId: 'r2' }, undefined, owner),
    { ok: true, value: { removed: true } },
  )
  stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions), ['r1'])
  assert.equal(Object.hasOwn(stored.sessions, 'r2'), false)

  assert.deepEqual(await handler('clearAll', {}, undefined, owner), { ok: true, value: { cleared: true } })
  assert.deepEqual(await h.readStore(), createEmptyData())
  rpcSnapshot = await handler('snapshot', {}, undefined, owner)
  assert.equal(rpcSnapshot.ok, true)
  assert.deepEqual(rpcSnapshot.value.graph.sessions, [])
  assert.deepEqual(rpcSnapshot.value.graph.topics, [])
  assert.equal(rpcSnapshot.value.graph.sessionEdges.length, 0)
  assert.equal(rpcSnapshot.value.sessions.find(session => session.id === 'r1').status, 'not-generated')
  assert.equal(rpcSnapshot.value.sessions.find(session => session.id === 'r2').status, 'not-generated')
  assert.equal(rpcSnapshot.value.job.status, 'done')

  assert.deepEqual(
    await handler('updateSessions', { sessionIds: ['r1'], mode: 'bogus' }, undefined, owner),
    {
      ok: false,
      error: { code: 'topic-graph/input/invalid', message: '不支持的抽取方式', details: {} },
    },
  )
  assert.deepEqual(
    await handler('removeManualEdge', { id: 'manual:none' }, undefined, owner),
    {
      ok: false,
      error: { code: 'topic-graph/not-found', message: '未找到手动关联', details: {} },
    },
  )
  assert.deepEqual(
    await handler('pauseJob', { jobId: 'missing-job' }, undefined, owner),
    {
      ok: false,
      error: {
        code: 'topic-graph/job/not-active',
        message: '当前没有可暂停的更新任务',
        details: {},
      },
    },
  )
  assert.deepEqual(
    await handler('resumeJob', { jobId: 'missing-job' }, undefined, owner),
    {
      ok: false,
      error: {
        code: 'topic-graph/job/not-active',
        message: '当前没有可继续的更新任务',
        details: {},
      },
    },
  )
  assert.deepEqual(
    await handler('cancelJob', { jobId: 'missing-job' }, undefined, owner),
    {
      ok: false,
      error: {
        code: 'topic-graph/job/not-active',
        message: '当前没有可取消的更新任务',
        details: {},
      },
    },
  )

  // Unexpected failures never expose raw internal or session text.
  backend.listSessionsError = new Error('SECRET raw session log text must not leak')
  const internal = await handler('snapshot', {}, undefined, owner)
  assert.deepEqual(internal, {
    ok: false,
    error: { code: 'topic-graph/internal', message: '话题图谱操作失败', details: {} },
  })
  assert.equal(JSON.stringify(internal).includes('SECRET'), false)
  backend.listSessionsError = null
  assert.equal((await handler('snapshot', {}, undefined, owner)).ok, true)

  const known = new RpcError('input/invalid', '消息')
  assert.ok(known instanceof Error)
  assert.equal(known.name, 'RpcError')
  assert.equal(known.code, 'input/invalid')
  assert.equal(known.message, '消息')

  // Model unavailability is reported through the generic RpcError mapping.
  const backend2 = new FakeSessionQuery()
  backend2.addSession(makeSession({
    id: 'u1',
    turns: [{ turn: 1, question: 'Q u1', answer: 'A u1' }],
  }), { title: 'U1' })
  const h2 = await makeHarness(t, { backend: backend2, getModel: () => null })
  const handler2 = createRpcHandler(h2.service)
  const unavailableSnapshot = await handler2('snapshot', {}, undefined, owner)
  assert.equal(unavailableSnapshot.ok, true)
  assert.deepEqual(unavailableSnapshot.value.model, { available: false, provider: null, model: null })
  assert.deepEqual(
    await handler2('updateSessions', { sessionIds: ['u1'], mode: 'model' }, undefined, owner),
    {
      ok: false,
      error: {
        code: 'topic-graph/model/unavailable',
        message: '没有可用的默认模型，请先配置模型或改用关键词模式',
        details: {},
      },
    },
  )
  assert.deepEqual(await handler2('jobStatus', {}, undefined, owner), { ok: true, value: { job: null } })
  const keywordAccepted = await handler2('updateSessions', { sessionIds: ['u1'], mode: 'keywords' }, undefined, owner)
  assert.equal(keywordAccepted.ok, true)
  await h2.service.waitForIdle()
  assert.equal((await handler2('jobStatus', {}, undefined, owner)).value.job.status, 'done')
})

// ---------------------------------------------------------------------------
// 20-21: clearAll, warnings, removeSessionData, setSessionExcluded
// ---------------------------------------------------------------------------

test('clearAll resets data but keeps store warnings without duplicating them', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['s1', 's2']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const storeWarnings = []
  const h = await makeHarness(t, {
    backend,
    initialData: '{ this is not valid json',
    storeWarn: message => storeWarnings.push(message),
  })
  const service = h.service
  await service.ensureLoaded()
  assert.equal(h.store.warnings.length, 1)
  assert.equal(storeWarnings.length, 1)
  assert.equal(storeWarnings[0], h.store.warnings[0])
  const [warning] = h.store.warnings
  let snapshot = await service.snapshot()
  assert.deepEqual(snapshot.warnings, [warning])
  assert.deepEqual(snapshot.graph.sessions, [])

  await service.updateSessions({ sessionIds: ['s1', 's2'], mode: 'keywords' })
  await service.waitForIdle()
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessions.length, 2)
  assert.equal(snapshot.graph.sessionEdges.length, 1)
  assert.deepEqual(snapshot.warnings, [warning])
  assert.equal(h.store.warnings.length, 1)
  assert.equal(storeWarnings.length, 1)

  let job = (await service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.succeeded, 2)
  assert.deepEqual(await service.clearAll({}), { cleared: true })
  assert.deepEqual(await h.readStore(), createEmptyData())
  snapshot = await service.snapshot()
  assert.deepEqual(snapshot.graph.sessions, [])
  assert.deepEqual(snapshot.graph.topics, [])
  assert.deepEqual(snapshot.graph.sessionEdges, [])
  assert.equal(snapshot.sessions.find(session => session.id === 's1').status, 'not-generated')
  assert.equal(snapshot.sessions.find(session => session.id === 's2').status, 'not-generated')
  assert.deepEqual(snapshot.warnings, [warning])
  assert.equal(snapshot.warnings.length, 1)
  assert.equal(h.store.warnings.length, 1)
  assert.equal(storeWarnings.length, 1)
  // The previous finished job stays visible until a new job replaces it.
  assert.equal(snapshot.job.id, job.id)
  assert.equal(snapshot.job.status, 'done')
  job = (await service.jobStatus()).job
  assert.equal(job.id, snapshot.job.id)
  const again = await service.snapshot()
  assert.equal(again.warnings.length, 1)
  assert.equal(again.warnings[0], warning)
})

test('setSessionExcluded hides data without deleting it and removeSessionData strips related derived data', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['x1', 'x2', 'x3']) {
    backend.addSession(makeSession({
      id,
      parentSession: id === 'x3' ? 'x2' : undefined,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['x1', 'x2', 'x3'], mode: 'keywords' })
  await service.waitForIdle()
  const before = await h.readStore()
  assert.equal(before.sessions.x3.explicitEdges.length, 1)
  assert.deepEqual(before.sessions.x3.explicitEdges[0].from, 'x2')
  await service.addManualEdge({ fromSessionId: 'x2', toSessionId: 'x1', label: 'a', note: '' })
  await service.addManualEdge({ fromSessionId: 'x2', toSessionId: 'x3', label: 'b', note: '' })
  await service.ignoreSharedPair({ aSessionId: 'x1', bSessionId: 'x2' })

  let snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessions.length, 3)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 2)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'manual').length, 2)
  assert.equal(snapshot.graph.ignoredSharedEdges.length, 1)
  const explicitEdges = snapshot.graph.sessionEdges.filter(edge => edge.type === 'explicit')
  assert.equal(explicitEdges.length, 1)
  assert.equal(explicitEdges[0].from, 'x2')
  assert.equal(explicitEdges[0].to, 'x3')

  assert.deepEqual(await service.setSessionExcluded({ sessionId: 'x2', excluded: true }), { excluded: true })
  let stored = await h.readStore()
  assert.deepEqual(stored.excludedSessionIds, ['x2'])
  assert.deepEqual(stored.sessions.x2, before.sessions.x2)
  assert.equal(stored.sessions.x2.qa.length, 1)
  snapshot = await service.snapshot()
  const x2Top = snapshot.sessions.find(session => session.id === 'x2')
  assert.equal(x2Top.excluded, true)
  assert.equal(x2Top.hasGraphData, false)
  assert.equal(x2Top.qaCount, 1)
  assert.equal(x2Top.status, 'success')
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['x3', 'x1'])
  assert.equal(snapshot.graph.sessionEdges.some(edge => edge.from === 'x2' || edge.to === 'x2'), false)
  assert.equal(snapshot.graph.sessionEdges.some(edge => edge.type === 'manual'), false)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 1)

  // Excluded sessions are rejected by updateSessions and filtered out of batches.
  await expectRpcError(
    () => service.updateSessions({ sessionIds: ['x2'], mode: 'keywords' }),
    'input/invalid',
    '请选择至少一个有效的本地会话',
  )
  const batch = await service.updateSessions({ sessionIds: ['x1', 'x2', 'not-live'], mode: 'keywords' })
  assert.equal(batch.job.total, 1)
  assert.deepEqual(batch.job.sessionIds, ['x1'])
  await service.waitForIdle()
  assert.equal((await service.jobStatus()).job.status, 'done')
  assert.deepEqual((await h.readStore()).excludedSessionIds, ['x2'])
  assert.equal((await h.readStore()).sessions.x2.qa.length, 1)

  assert.deepEqual(await service.setSessionExcluded({ sessionId: 'x2', excluded: true }), { excluded: true })
  assert.deepEqual((await h.readStore()).excludedSessionIds, ['x2'])
  assert.deepEqual(await service.setSessionExcluded({ sessionId: 'x2', excluded: false }), { excluded: false })
  assert.deepEqual((await h.readStore()).excludedSessionIds, [])
  snapshot = await service.snapshot()
  assert.equal(snapshot.graph.sessions.length, 3)
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'manual').length, 2)
  assert.equal(snapshot.graph.ignoredSharedEdges.length, 1)

  await expectRpcError(
    () => service.setSessionExcluded({ sessionId: 'missing', excluded: true }),
    'not-found',
    '会话不存在',
  )
  await expectRpcError(
    () => service.setSessionExcluded({ sessionId: 'x2', excluded: 'yes' }),
    'input/invalid',
    '排除状态无效',
  )

  // Remove x2's derived data while x3 is excluded: exclusion flags stay intact.
  await service.setSessionExcluded({ sessionId: 'x3', excluded: true })
  const beforeRemoval = await h.readStore()
  assert.deepEqual(await service.removeSessionData({ sessionId: 'x2' }), { removed: true })
  stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions).sort(), ['x1', 'x3'])
  assert.equal(Object.hasOwn(stored.sessions, 'x2'), false)
  assert.deepEqual(stored.manualEdges, [])
  assert.deepEqual(stored.ignoredSharedPairs, [])
  assert.deepEqual(stored.excludedSessionIds, ['x3'])
  assert.deepEqual(stored.sessions.x3.explicitEdges, [])
  assert.deepEqual(stored.sessions.x1.explicitEdges, [])
  assert.deepEqual(stored.sessions.x1.qa, beforeRemoval.sessions.x1.qa)
  assert.deepEqual(stored.sessions.x3.qa, beforeRemoval.sessions.x3.qa)
  assert.deepEqual(stored.topics, beforeRemoval.topics)

  snapshot = await service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id).sort(), ['x1', 'x2', 'x3'])
  const x2AfterRemoval = snapshot.sessions.find(session => session.id === 'x2')
  assert.equal(x2AfterRemoval.status, 'not-generated')
  assert.equal(x2AfterRemoval.hasGraphData, false)
  assert.equal(x2AfterRemoval.excluded, false)
  assert.equal(snapshot.sessions.find(session => session.id === 'x3').excluded, true)
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['x1'])
  assert.deepEqual(snapshot.graph.sessionEdges, [])
  assert.equal(snapshot.graph.sessions.some(session => session.id === 'x2' || session.id === 'x3'), false)

  const afterRemoval = await readFile(h.file, 'utf8')
  assert.deepEqual(await service.removeSessionData({ sessionId: 'x2' }), { removed: true })
  assert.equal(await readFile(h.file, 'utf8'), afterRemoval)
  await expectRpcError(() => service.removeSessionData({ sessionId: '' }), 'input/invalid', '会话标识无效')

  // Unexcluding x3 after removing x2 works and its stored data was never deleted.
  assert.deepEqual(await service.setSessionExcluded({ sessionId: 'x3', excluded: false }), { excluded: false })
  stored = await h.readStore()
  assert.equal(stored.sessions.x3.qa.length, 1)
  snapshot = await service.snapshot()
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['x3', 'x1'])
  assert.equal(snapshot.graph.sessionEdges.filter(edge => edge.type === 'shared').length, 1)
})

// ---------------------------------------------------------------------------
// 22: loading and reconciliation
// ---------------------------------------------------------------------------

test('ensureLoaded reconciles missing sessions once when the live listing succeeds', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'live1',
    turns: [{ turn: 1, question: 'Q live', answer: 'A live' }],
  }), { title: 'Live' })
  const initial = {
    ...createEmptyData(),
    sessions: {
      live1: storedRecord('live1'),
      gone1: storedRecord('gone1'),
    },
    manualEdges: [
      { id: 'manual:1', from: 'live1', to: 'gone1', label: '', note: '', createdAt: 1, updatedAt: 1 },
      { id: 'manual:2', from: 'gone1', to: 'gone2', label: '', note: '', createdAt: 1, updatedAt: 1 },
    ],
    ignoredSharedPairs: [{ a: 'live1', b: 'gone1' }, { a: 'gone1', b: 'gone2' }],
    excludedSessionIds: ['gone1', 'live1', 'gone2'],
  }
  const h = await makeHarness(t, { backend, initialData: initial })
  const service = h.service
  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id), ['live1'])
  const stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions), ['live1'])
  assert.deepEqual(stored.manualEdges, [])
  assert.deepEqual(stored.ignoredSharedPairs, [])
  assert.deepEqual(stored.excludedSessionIds, ['live1'])
  assert.deepEqual(Object.keys(service.data.sessions), ['live1'])
  await service.ensureLoaded()
  await service.snapshot()
  assert.equal(backend.listSessionsCalls, 3)
})

test('a failed session listing during load never deletes stored data', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({ id: 'live1', turns: [] }), { title: 'Live' })
  backend.listSessionsError = new Error('listing unavailable')
  const initial = {
    ...createEmptyData(),
    sessions: {
      live1: storedRecord('live1'),
      gone1: storedRecord('gone1'),
    },
    manualEdges: [
      { id: 'manual:1', from: 'live1', to: 'gone1', label: '', note: '', createdAt: 1, updatedAt: 1 },
    ],
    ignoredSharedPairs: [{ a: 'live1', b: 'gone1' }],
    excludedSessionIds: ['gone1'],
  }
  const h = await makeHarness(t, { backend, initialData: initial })
  const service = h.service

  await service.ensureLoaded()
  assert.deepEqual(Object.keys(service.data.sessions).sort(), ['gone1', 'live1'])
  assert.equal(service.data.manualEdges.length, 1)
  assert.equal(service.data.ignoredSharedPairs.length, 1)
  assert.deepEqual(service.data.excludedSessionIds, ['gone1'])
  assert.deepEqual(await h.readStore(), initial)

  await assert.rejects(() => service.snapshot(), /listing unavailable/)
  assert.deepEqual(Object.keys(service.data.sessions).sort(), ['gone1', 'live1'])
  assert.equal(service.data.manualEdges.length, 1)
  assert.deepEqual(await h.readStore(), initial)

  backend.listSessionsError = null
  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.sessions.map(session => session.id), ['live1'])
  // Reconciliation only happens during load; stored removed-session data is not
  // silently rewritten by a later read.
  assert.deepEqual(Object.keys(service.data.sessions).sort(), ['gone1', 'live1'])
  assert.equal(service.data.manualEdges.length, 1)
})

test('store load failures propagate without fabricating data, while deletion cleanup only warns', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({ id: 's1', turns: [] }), { title: 'S1' })
  const h = await makeHarness(t, { backend, fileIsDirectory: true })
  const service = h.service

  let firstError
  await assert.rejects(
    () => service.ensureLoaded(),
    error => {
      firstError = error
      return error?.code === 'EISDIR'
    },
  )
  assert.equal(service.data, null)
  await assert.rejects(() => service.snapshot(), error => error === firstError)
  assert.equal(backend.listSessionsCalls, 0)
  await assert.rejects(
    () => service.updateSessions({ sessionIds: ['s1'], mode: 'keywords' }),
    error => error === firstError,
  )
  await assert.rejects(() => service.clearAll(), error => error === firstError)
  assert.equal(service.data, null)
  assert.equal(service.job, null)
  assert.equal(backend.listSessionsCalls, 0)

  // Cleanup from the deletion event must never produce an unhandled rejection.
  await service.handleSessionsDeleted(['s1'])
  assert.equal(h.warnings.length, 1)
  assert.match(h.warnings[0], /deleted session data/)
  assert.equal(service.data, null)
  await assert.rejects(() => service.snapshot(), error => error === firstError)
  assert.equal(backend.listSessionsCalls, 0)
})

// ---------------------------------------------------------------------------
// 23-24: idle waiting, restart, and disposal
// ---------------------------------------------------------------------------

test('waitForIdle resolves with no job and after a finished job, and jobs are not persisted across restarts', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'w1',
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  }), { title: 'W1' })
  const h = await makeHarness(t, { backend })
  const service = h.service

  await withTimeout(service.waitForIdle())
  assert.deepEqual(await service.jobStatus(), { job: null })
  assert.equal((await service.snapshot()).job, null)
  assert.equal(backend.readSessionCalls, 0)

  const accepted = await service.updateSessions({ sessionIds: ['w1'], mode: 'keywords' })
  await withTimeout(service.waitForIdle())
  const finished = (await service.jobStatus()).job
  assert.equal(finished.id, accepted.job.id)
  assert.equal(finished.status, 'done')
  await withTimeout(service.waitForIdle())
  assert.deepEqual(await service.jobStatus(), { job: finished })
  assert.deepEqual((await service.snapshot()).job, finished)
  assert.equal(backend.readSessionCalls, 1)

  const restarted = new TopicGraphService({
    sessionQuery: backend,
    llm: () => undefined,
    getModel: () => null,
    workspaceRegistry: () => undefined,
    sessionSearch: () => undefined,
    store: new JsonGraphStore(h.file),
    now: h.clock.now,
  })
  assert.deepEqual(await restarted.jobStatus(), { job: null })
  const restartedSnapshot = await restarted.snapshot()
  assert.equal(restartedSnapshot.job, null)
  assert.equal(restartedSnapshot.sessions.length, 1)
  assert.equal(restartedSnapshot.sessions[0].id, 'w1')
  assert.equal(restartedSnapshot.sessions[0].status, 'success')
  assert.equal(restartedSnapshot.sessions[0].qaCount, 1)
  assert.deepEqual(restartedSnapshot.model, { available: false, provider: null, model: null })
  restarted.dispose()
})

test('dispose cancels an active job without committing, resolves pause waiters, and is safe without a job', async t => {
  const idleBackend = new FakeSessionQuery()
  idleBackend.addSession(makeSession({ id: 'idle1', turns: [] }), { title: 'Idle' })
  const idle = await makeHarness(t, { backend: idleBackend })
  idle.service.dispose()
  idle.service.dispose()
  assert.deepEqual(await idle.service.jobStatus(), { job: null })
  assert.equal((await idle.service.snapshot()).graph.sessions.length, 0)

  const backend = new FakeSessionQuery()
  for (const id of ['d1', 'd2']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates = [createGate(), createGate({ open: true })]
  const llm = createFakeLlm()
  llm.state.beforeReply = ({ call, signal }) => {
    const gate = gates[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const accepted = await service.updateSessions({ sessionIds: ['d1', 'd2'], mode: 'model' })
  await waitFor(() => llm.calls.length === 1, { label: 'first model call' })

  service.dispose()
  const afterDispose = (await service.jobStatus()).job
  assert.equal(afterDispose.id, accepted.job.id)
  assert.equal(afterDispose.cancelRequested, true)
  assert.equal(afterDispose.pauseRequested, false)
  await withTimeout(service.waitForIdle())

  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.status, 'cancelled')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.total, 2)
  assert.equal(finalJob.completed, 0)
  assert.equal(finalJob.succeeded, 0)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(llm.calls.length, 1)
  assert.deepEqual(service.data.sessions, {})
  assert.deepEqual(service.data.topics, {})
  const snapshot = await service.snapshot()
  assert.equal(snapshot.job.status, 'cancelled')
  assert.deepEqual(snapshot.graph.sessions, [])
  assert.equal(snapshot.sessions.find(session => session.id === 'd1').status, 'not-generated')
  service.dispose()

  // Disposal while paused also releases the pause waiter and ends the job.
  const backend2 = new FakeSessionQuery()
  for (const id of ['e1', 'e2']) {
    backend2.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates2 = [createGate(), createGate({ open: true })]
  const llm2 = createFakeLlm()
  llm2.state.beforeReply = ({ call, signal }) => {
    const gate = gates2[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h2 = await makeHarness(t, { backend: backend2, llm: llm2 })
  const service2 = h2.service
  const accepted2 = await service2.updateSessions({ sessionIds: ['e1', 'e2'], mode: 'model' })
  await waitFor(() => llm2.calls.length === 1, { label: 'first model call (second job)' })
  await service2.pauseJob({ jobId: accepted2.job.id })
  gates2[0].open()
  await waitFor(async () => (await service2.jobStatus()).job.status === 'paused', { label: 'paused job before dispose' })
  service2.dispose()
  await withTimeout(service2.waitForIdle())
  const finalJob2 = (await service2.jobStatus()).job
  assert.equal(finalJob2.status, 'cancelled')
  assert.equal(finalJob2.running, false)
  assert.equal(finalJob2.total, 2)
  assert.equal(finalJob2.completed, 1)
  assert.equal(finalJob2.succeeded, 1)
  assert.equal(finalJob2.failed, 0)
  assert.deepEqual(finalJob2.errors, [])
  assert.equal(llm2.calls.length, 1)
  assert.deepEqual(Object.keys(service2.data.sessions), ['e1'])
  assert.deepEqual(Object.keys((await h2.readStore()).sessions), ['e1'])
})

// ---------------------------------------------------------------------------
// 25: plugin wiring
// ---------------------------------------------------------------------------

test('plugin wires the RPC channel, deletion event, store path, model selection, and disposer', async t => {
  const savedProfile = process.env.DSH_PROFILE_DIR
  const savedHome = process.env.DSH_HOME
  t.after(() => {
    if (savedProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = savedProfile
    if (savedHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = savedHome
  })
  assert.equal(
    resolveStorePath({ DSH_PROFILE_DIR: 'P', DSH_HOME: 'H' }, 'C:\\Users\\demo'),
    join('P', 'plugin-data', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({ DSH_HOME: 'H' }, 'C:\\Users\\demo'),
    join('H', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({ DSH_PROFILE_DIR: ' P ' }, 'C:\\Users\\demo'),
    join(' P ', 'plugin-data', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({ DSH_PROFILE_DIR: '', DSH_HOME: 'H' }, 'C:\\Users\\demo'),
    join('H', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({ DSH_PROFILE_DIR: '   ', DSH_HOME: '\t' }, 'C:\\Users\\demo'),
    join('C:\\Users\\demo', '.dsh', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({ DSH_HOME: '   ' }, 'C:\\Users\\demo'),
    join('C:\\Users\\demo', '.dsh', 'topic-graph', 'index.json'),
  )
  assert.equal(
    resolveStorePath({}, 'C:\\Users\\demo'),
    join('C:\\Users\\demo', '.dsh', 'topic-graph', 'index.json'),
  )
  // HostConnectionService resolves webServer from the context that registers
  // an RPC channel, so the plugin must inject it to activate after the carrier.
  assert.deepEqual(pluginInject, ['connection', 'webServer', 'sessionQuery'])

  function makePluginContext(llmService, getSelection) {
    const state = { handlers: new Map(), events: [], disposers: [], warns: [] }
    const services = {
      get llm() {
        return llmService
      },
      get agentDefaultModel() {
        const selection = getSelection()
        return selection === undefined ? undefined : { currentSelection: () => selection }
      },
    }
    const ctx = {
      sessionQuery: backend,
      connection: { rpc: { handle: (channel, handler) => state.handlers.set(channel, handler) } },
      get: name => services[name],
      on: (event, listener) => state.events.push({ event, listener }),
      effect: fn => {
        state.disposers.push(fn())
      },
      logger: { warn: message => state.warns.push(message) },
    }
    return { ctx, state }
  }

  const dir = await mkdtemp(join(tmpdir(), 'dsh-topic-graph-plugin-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  process.env.DSH_PROFILE_DIR = dir
  delete process.env.DSH_HOME

  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 's1',
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  }), { title: 'S1' })
  const llm = createFakeLlm({
    replyFor: () => {
      throw new Error('keywords mode must not call the model')
    },
  })
  const first = makePluginContext(llm, () => ({ provider: 'default-provider', model: 'default-model' }))
  applyPlugin(first.ctx, { provider: 'cfg-provider', model: 'cfg-model' })
  assert.deepEqual([...first.state.handlers.keys()], [CHANNEL])
  assert.equal(first.state.events.length, 1)
  assert.equal(first.state.events[0].event, 'workspace/session-deleted')
  assert.equal(typeof first.state.events[0].listener, 'function')
  assert.equal(first.state.disposers.length, 1)
  assert.equal(typeof first.state.disposers[0], 'function')
  assert.equal(first.state.warns.length, 0)

  const handler = first.state.handlers.get(CHANNEL)
  let result = await handler('snapshot', {}, undefined, OWNER)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.model, { available: true, provider: 'cfg-provider', model: 'cfg-model' })
  assert.deepEqual(result.value.warnings, [])
  assert.equal(result.value.job, null)
  assert.equal((await handler('snapshot', {}, undefined, { principal: { kind: 'guest' } })).error.code, 'topic-graph/forbidden')

  const update = await handler('updateSessions', { sessionIds: ['s1'], mode: 'keywords' }, undefined, OWNER)
  assert.equal(update.ok, true)
  const storeFile = join(dir, 'plugin-data', 'topic-graph', 'index.json')
  await waitFor(async () => {
    try {
      const data = JSON.parse(await readFile(storeFile, 'utf8'))
      return data.sessions?.s1?.qa?.length === 1
    } catch {
      return false
    }
  }, { label: 'plugin store write' })
  await waitFor(async () => {
    const status = await handler('jobStatus', {}, undefined, OWNER)
    return status.value?.job?.status === 'done'
  }, { label: 'plugin job completion' })
  assert.equal(llm.calls.length, 0)

  // The deletion event is fired-and-forgotten but still cleans stored data.
  assert.equal(first.state.events[0].listener({ sessionIds: ['s1'] }), undefined)
  await waitFor(async () => {
    try {
      const data = JSON.parse(await readFile(storeFile, 'utf8'))
      return !Object.hasOwn(data.sessions, 's1')
    } catch {
      return false
    }
  }, { label: 'plugin deletion cleanup' })
  first.state.disposers[0]()

  // Empty config uses the live default selection, and an invalid store warns through ctx.logger.
  const dir2 = await mkdtemp(join(tmpdir(), 'dsh-topic-graph-plugin-'))
  t.after(async () => {
    await rm(dir2, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  process.env.DSH_PROFILE_DIR = dir2
  const storeFile2 = join(dir2, 'plugin-data', 'topic-graph', 'index.json')
  await mkdir(dirname(storeFile2), { recursive: true })
  await writeFile(storeFile2, '{ bad json', 'utf8')
  let selection = { provider: 'default-provider', model: 'default-model' }
  const second = makePluginContext(llm, () => selection)
  applyPlugin(second.ctx)
  const handler2 = second.state.handlers.get(CHANNEL)
  result = await handler2('snapshot', {}, undefined, OWNER)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.model, { available: true, provider: 'default-provider', model: 'default-model' })
  assert.equal(result.value.warnings.length, 1)
  assert.equal(second.state.warns.length, 1)
  assert.equal(second.state.warns[0], result.value.warnings[0])
  assert.match(result.value.warnings[0], /Invalid topic graph store/)

  selection = undefined
  result = await handler2('snapshot', {}, undefined, OWNER)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.model, { available: false, provider: null, model: null })
  second.state.disposers[0]()
})

// ---------------------------------------------------------------------------
// 26: spec-review regressions
// ---------------------------------------------------------------------------

test('reused QAs keep their stored timestamps while new QAs get the new indexing time', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    createdAt: 1000,
    turns: [{ turn: 1, question: 'Q old', answer: 'A old' }],
  })
  backend.addSession(s1, { title: 'Timestamps' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const t1 = h.clock.value

  await service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  await service.waitForIdle()
  let stored = await h.readStore()
  assert.equal(stored.sessions.s1.qa.length, 1)
  assert.equal(stored.sessions.s1.qa[0].createdAt, t1)
  assert.equal(stored.sessions.s1.qa[0].updatedAt, t1)
  assert.equal(stored.sessions.s1.indexedAt, t1)
  const firstQa = structuredClone(stored.sessions.s1.qa[0])

  const t2 = h.clock.advance(5000)
  appendTurn(s1, { turn: 2, question: 'Q new', answer: 'A new' })
  await service.updateSessions({ sessionIds: ['s1'], mode: 'model' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 2)
  assert.deepEqual(llm.calls.map(call => call.prompt.question), ['Q old', 'Q new'])

  stored = await h.readStore()
  assert.equal(stored.sessions.s1.qa.length, 2)
  const [oldQa, newQa] = stored.sessions.s1.qa
  assert.equal(oldQa.id, 's1#1')
  assert.equal(oldQa.createdAt, t1)
  assert.equal(oldQa.updatedAt, t1)
  assert.equal(oldQa.summary, firstQa.summary)
  assert.deepEqual(oldQa.topicIds, firstQa.topicIds)
  assert.equal(oldQa.contentHash, firstQa.contentHash)
  assert.equal(oldQa.generatedWith, 'model')
  assert.equal(oldQa.truncated, false)
  assert.deepEqual(oldQa.questionMessageIds, [s1.events[1].data.id])
  assert.equal(oldQa.answerMessageId, firstQa.answerMessageId)

  assert.equal(newQa.id, 's1#2')
  assert.equal(newQa.turn, 2)
  assert.equal(newQa.createdAt, t2)
  assert.equal(newQa.updatedAt, t2)
  assert.equal(newQa.summary, '测试摘要')
  assert.equal(stored.sessions.s1.indexedAt, t2)
  assert.equal(stored.sessions.s1.lastAttempt.at, t2)
  assert.equal(stored.sessions.s1.updatedAt, s1.events[s1.events.length - 1].time)
  const snapshot = await service.snapshot()
  const top = snapshot.sessions.find(session => session.id === 's1')
  assert.equal(top.status, 'success')
  assert.equal(top.stale, false)
})

test('job failures redact low-level errors but keep sanitized model messages', async t => {
  const backend = new FakeSessionQuery()
  const secret = 'SENTINEL_SECRET_QA_TEXT_7f3a'
  const sBad = makeSession({
    id: 'sBad',
    turns: [{ turn: 1, question: `secret question ${secret}`, answer: `secret answer ${secret}` }],
  })
  const sModel = makeSession({
    id: 'sModel',
    turns: [{ turn: 1, question: 'Q model fail', answer: 'A model fail' }],
  })
  backend.addSession(sBad, { title: 'Bad Read' })
  backend.addSession(sModel, { title: 'Model Fail' })
  backend.readSessionErrors.set('sBad', new Error(`failed to read log containing ${secret}`))
  const llm = createFakeLlm({
    replyFor: () => {
      throw new Error(`provider failure with ${secret}`)
    },
  })
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['sBad', 'sModel'], mode: 'model' })
  await h.service.waitForIdle()

  const job = (await h.service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.running, false)
  assert.equal(job.total, 2)
  assert.equal(job.completed, 2)
  assert.equal(job.succeeded, 0)
  assert.equal(job.failed, 2)
  assert.deepEqual(job.errors, [
    { sessionId: 'sBad', message: '更新失败，请稍后重试' },
    { sessionId: 'sModel', message: '模型响应失败' },
  ])
  assert.match(job.errors[1].message, /^模型/)
  for (const error of job.errors) {
    assert.equal(JSON.stringify(error).includes(secret), false)
    assert.ok(Array.from(error.message).length <= 300)
  }
  assert.equal(llm.calls.length, 1)

  const stored = await h.readStore()
  assert.equal(JSON.stringify(stored).includes(secret), false)
  assert.deepEqual(stored.sessions.sBad.qa, [])
  assert.equal(stored.sessions.sBad.sourceFingerprint, undefined)
  assert.equal(stored.sessions.sBad.lastAttempt.status, 'failed')
  assert.equal(stored.sessions.sBad.lastAttempt.error, '更新失败，请稍后重试')
  assert.deepEqual(stored.sessions.sModel.qa, [])
  assert.equal(stored.sessions.sModel.lastAttempt.status, 'failed')
  assert.equal(stored.sessions.sModel.lastAttempt.error, '模型响应失败')
  assert.match(stored.sessions.sModel.lastAttempt.error, /^模型/)
  assert.equal((await h.service.snapshot()).graph.sessions.length, 0)
})

test('a fast-path metadata update does not commit for a session deleted at the commit point', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'f1',
    turns: [{ turn: 1, question: 'Q f1', answer: 'A f1' }],
  }), { title: 'F1' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  await service.updateSessions({ sessionIds: ['f1'], mode: 'model' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 1)
  // Force the fast path to write metadata by marking the last attempt failed.
  await service.recordFailure('f1', '模型响应失败')
  assert.equal((await h.readStore()).sessions.f1.lastAttempt.status, 'failed')

  const originalListSessions = backend.listSessions.bind(backend)
  let listCalls = 0
  let cleanup = null
  backend.listSessions = async signal => {
    listCalls += 1
    if (listCalls === 3) {
      // Call 1 is updateSessions catalog validation, call 2 is the known-ids
      // listing in updateOneSession, and call 3 is the fast-path liveness check
      // inside the serialized commit.
      backend.deleteSession('f1')
      cleanup = service.handleSessionsDeleted(['f1'])
    }
    return originalListSessions(signal)
  }
  try {
    const accepted = await service.updateSessions({ sessionIds: ['f1'], mode: 'model' })
    await service.waitForIdle()
    await cleanup
    assert.equal(listCalls, 3)

    const job = (await service.jobStatus()).job
    assert.equal(job.id, accepted.job.id)
    assert.equal(job.status, 'done')
    assert.equal(job.running, false)
    assert.equal(job.total, 1)
    assert.equal(job.completed, 1)
    assert.equal(job.succeeded, 0)
    assert.equal(job.failed, 1)
    assert.deepEqual(job.errors, [{ sessionId: 'f1', message: '会话已删除，取消本次提交' }])
    assert.equal(llm.calls.length, 1)

    const stored = await h.readStore()
    assert.equal(Object.hasOwn(stored.sessions, 'f1'), false)
    assert.deepEqual(Object.keys(stored.sessions), [])
    assert.equal(service.data.sessions.f1, undefined)
    const snapshot = await service.snapshot()
    assert.deepEqual(snapshot.sessions, [])
    assert.deepEqual(snapshot.graph.sessions, [])
    assert.equal(snapshot.job.status, 'done')
  } finally {
    backend.listSessions = originalListSessions
  }
})

test('a fast-path metadata update is rejected when commit-time liveness cannot be checked', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'f2',
    turns: [{ turn: 1, question: 'Q f2', answer: 'A f2' }],
  }), { title: 'F2' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  await service.updateSessions({ sessionIds: ['f2'], mode: 'model' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 1)
  const before = await h.readStore()
  await service.recordFailure('f2', '模型响应失败')

  const originalListSessions = backend.listSessions.bind(backend)
  let listCalls = 0
  backend.listSessions = async signal => {
    listCalls += 1
    if (listCalls === 3) throw new Error('listing failed for SENTINEL_SECRET_LIST_TEXT')
    return originalListSessions(signal)
  }
  try {
    const accepted = await service.updateSessions({ sessionIds: ['f2'], mode: 'model' })
    await service.waitForIdle()
    assert.equal(listCalls, 3)

    const job = (await service.jobStatus()).job
    assert.equal(job.id, accepted.job.id)
    assert.equal(job.status, 'done')
    assert.equal(job.total, 1)
    assert.equal(job.completed, 1)
    assert.equal(job.succeeded, 0)
    assert.equal(job.failed, 1)
    assert.deepEqual(job.errors, [{ sessionId: 'f2', message: '更新失败，请稍后重试' }])
    assert.equal(JSON.stringify(job).includes('SENTINEL_SECRET_LIST_TEXT'), false)
    assert.equal(llm.calls.length, 1)

    const stored = await h.readStore()
    assert.deepEqual(Object.keys(stored.sessions), ['f2'])
    assert.deepEqual(stored.sessions.f2.qa, before.sessions.f2.qa)
    assert.equal(stored.sessions.f2.sourceFingerprint, before.sessions.f2.sourceFingerprint)
    assert.equal(stored.sessions.f2.extractorMode, before.sessions.f2.extractorMode)
    assert.equal(stored.sessions.f2.indexedAt, before.sessions.f2.indexedAt)
    assert.equal(stored.sessions.f2.lastAttempt.status, 'failed')
    assert.equal(stored.sessions.f2.lastAttempt.error, '更新失败，请稍后重试')
    assert.equal(JSON.stringify(stored).includes('SENTINEL_SECRET_LIST_TEXT'), false)
  } finally {
    backend.listSessions = originalListSessions
  }
})

test('recordFailure creates a new failure record only when liveness is confirmed', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(makeSession({
    id: 'r1',
    turns: [{ turn: 1, question: 'Q r1', answer: 'A r1' }],
  }), { title: 'R1' })
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['r1'], mode: 'keywords' })
  await service.waitForIdle()
  const before = await h.readStore()
  const existingRecord = structuredClone(before.sessions.r1)

  backend.listSessionsError = new Error('listing unavailable')
  // Existing records still get lastAttempt updated without needing a listing.
  await service.recordFailure('r1', '更新失败，请稍后重试')
  let stored = await h.readStore()
  assert.equal(stored.sessions.r1.lastAttempt.status, 'failed')
  assert.equal(stored.sessions.r1.lastAttempt.error, '更新失败，请稍后重试')
  assert.equal(stored.sessions.r1.lastAttempt.at, h.clock.value)
  assert.deepEqual(stored.sessions.r1.qa, existingRecord.qa)
  assert.equal(stored.sessions.r1.sourceFingerprint, existingRecord.sourceFingerprint)
  assert.equal(stored.sessions.r1.extractorMode, existingRecord.extractorMode)

  // No fresh record may be created while liveness cannot be confirmed, even
  // for an id that is actually live in the backend.
  backend.addSession(makeSession({
    id: 'new1',
    turns: [{ turn: 1, question: 'Q new1', answer: 'A new1' }],
  }), { title: 'New1' })
  await service.recordFailure('new1', '更新失败，请稍后重试')
  await service.recordFailure('ghost', '更新失败，请稍后重试')
  stored = await h.readStore()
  assert.equal(Object.hasOwn(stored.sessions, 'new1'), false)
  assert.equal(Object.hasOwn(stored.sessions, 'ghost'), false)
  assert.equal(Object.hasOwn(service.data.sessions, 'new1'), false)
  assert.equal(Object.hasOwn(service.data.sessions, 'ghost'), false)

  // Once liveness can be confirmed, live sessions get a minimal failure record
  // and unknown sessions still do not.
  backend.listSessionsError = null
  await service.recordFailure('new1', '更新失败，请稍后重试')
  await service.recordFailure('ghost', '更新失败，请稍后重试')
  stored = await h.readStore()
  assert.deepEqual(stored.sessions.new1, {
    sessionId: 'new1',
    qa: [],
    skipped: [],
    explicitEdges: [],
    lastAttempt: { status: 'failed', at: h.clock.value, error: '更新失败，请稍后重试' },
  })
  assert.equal(Object.hasOwn(stored.sessions, 'ghost'), false)
  assert.equal(Object.hasOwn(service.data.sessions, 'ghost'), false)
})

test('once cancellation is requested, pause and resume reject while cancelJob stays idempotent', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['k1', 'k2']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: `Question ${id}`, answer: `Answer ${id}` }],
    }), { title: `Title ${id}` })
  }
  const gates = [createGate(), createGate({ open: true })]
  const llm = createFakeLlm()
  llm.state.beforeReply = ({ call, signal }) => {
    const gate = gates[call.index]
    return gate ? gate.wait(signal) : Promise.resolve()
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service
  const accepted = await service.updateSessions({ sessionIds: ['k1', 'k2'], mode: 'model' })
  const jobId = accepted.job.id
  await waitFor(() => llm.calls.length === 1, { label: 'first model call' })
  await service.pauseJob({ jobId })
  gates[0].open()
  await waitFor(async () => (await service.jobStatus()).job.status === 'paused', { label: 'paused job' })

  // All four calls happen in the same tick, before the paused runner resumes.
  const firstCancel = service.cancelJob({ jobId })
  const secondCancel = service.cancelJob({ jobId })
  const pauseAttempt = service.pauseJob({ jobId })
  const resumeAttempt = service.resumeJob({ jobId })
  await expectRpcError(
    () => pauseAttempt,
    'job/not-active',
    '当前没有可暂停的更新任务',
  )
  await expectRpcError(
    () => resumeAttempt,
    'job/not-active',
    '当前没有可继续的更新任务',
  )
  const [first, second] = await Promise.all([firstCancel, secondCancel])
  assert.equal(first.job.id, jobId)
  assert.equal(first.job.cancelRequested, true)
  assert.equal(second.job.id, jobId)
  assert.equal(second.job.cancelRequested, true)
  await service.waitForIdle()

  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.status, 'cancelled')
  assert.equal(finalJob.running, false)
  assert.equal(finalJob.total, 2)
  assert.equal(finalJob.completed, 1)
  assert.equal(finalJob.succeeded, 1)
  assert.equal(finalJob.failed, 0)
  assert.deepEqual(finalJob.errors, [])
  assert.equal(llm.calls.length, 1)
  const stored = await h.readStore()
  assert.deepEqual(Object.keys(stored.sessions), ['k1'])
})

test('a non-Q&A event update clears staleness without changing QAs or calling extractors', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 's1',
    createdAt: 1000,
    turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
  })
  backend.addSession(s1, { title: 'Stale Session' })
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm })
  const service = h.service

  await service.updateSessions({ sessionIds: ['s1'], mode: 'keywords' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 0)
  const before = await h.readStore()
  const beforeRecord = structuredClone(before.sessions.s1)
  assert.equal(beforeRecord.qa.length, 1)
  assert.equal(beforeRecord.lastAttempt.status, 'success')
  const beforeSnapshot = await service.snapshot()
  assert.equal(beforeSnapshot.sessions.find(session => session.id === 's1').stale, false)

  // Append a tool result and a non-user runtime-context message. The QA
  // fingerprint ignores both events, but they grow the event count and last seq.
  const lastSeq = s1.events[s1.events.length - 1].seq
  const lastTime = s1.events[s1.events.length - 1].time
  s1.events.push({
    type: 'tool/result',
    seq: lastSeq + 1,
    time: lastTime + 1000,
    data: {
      turn: 1,
      step: 1,
      message: {
        id: 's1-tool-after-index',
        role: 'tool',
        source: { kind: 'tool', callId: 'call-after-index' },
        content: [{ type: 'text', text: 'tool output appended after indexing' }],
      },
    },
  })
  s1.events.push({
    type: 'user/message',
    seq: lastSeq + 2,
    time: lastTime + 2000,
    data: {
      id: 's1-runtime-context',
      role: 'user',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: 'runtime context that is not a user question' }],
    },
  })
  backend.setTitle('s1', 'Stale Session Updated')
  const t2 = h.clock.advance(7000)

  const staleBefore = await service.snapshot()
  const staleTopBefore = staleBefore.sessions.find(session => session.id === 's1')
  assert.equal(staleTopBefore.stale, true)
  assert.equal(staleTopBefore.status, 'success')
  assert.equal(staleTopBefore.qaCount, 1)
  const readsBefore = backend.readSessionCalls

  const accepted = await service.updateSessions({ sessionIds: ['s1'], mode: 'keywords' })
  await service.waitForIdle()
  assert.equal(accepted.job.mode, 'keywords')
  assert.equal(llm.calls.length, 0)
  assert.equal(backend.readSessionCalls, readsBefore + 1)
  const job = (await service.jobStatus()).job
  assert.equal(job.status, 'done')
  assert.equal(job.total, 1)
  assert.equal(job.completed, 1)
  assert.equal(job.succeeded, 1)
  assert.equal(job.failed, 0)
  assert.deepEqual(job.errors, [])

  const after = await h.readStore()
  const afterRecord = after.sessions.s1
  assert.deepEqual(afterRecord.qa, beforeRecord.qa)
  assert.deepEqual(after.topics, before.topics)
  assert.equal(afterRecord.extractorMode, beforeRecord.extractorMode)
  assert.equal(afterRecord.sourceFingerprint, beforeRecord.sourceFingerprint)
  assert.equal(afterRecord.sourceEventCount, s1.events.length)
  assert.equal(afterRecord.sourceLastSeq, s1.events[s1.events.length - 1].seq)
  assert.equal(afterRecord.sourceEventCount, beforeRecord.sourceEventCount + 2)
  assert.equal(afterRecord.sourceLastSeq, beforeRecord.sourceLastSeq + 2)
  assert.equal(afterRecord.indexedAt, t2)
  assert.deepEqual(afterRecord.lastAttempt, { status: 'success', at: t2 })
  assert.equal(afterRecord.updatedAt, s1.events[s1.events.length - 1].time)
  assert.equal(afterRecord.updatedAt, lastTime + 2000)
  assert.equal(afterRecord.title, 'Stale Session Updated')

  const staleAfter = await service.snapshot()
  const topAfter = staleAfter.sessions.find(session => session.id === 's1')
  assert.equal(topAfter.stale, false)
  assert.equal(topAfter.status, 'success')
  assert.equal(topAfter.qaCount, 1)
  assert.equal(topAfter.title, 'Stale Session Updated')
  assert.equal(staleAfter.graph.sessions.find(session => session.id === 's1').qaCount, 1)

  // A truly unchanged follow-up update still writes nothing.
  const fileBeforeNoop = await readFile(h.file, 'utf8')
  h.clock.advance(1000)
  await service.updateSessions({ sessionIds: ['s1'], mode: 'keywords' })
  await service.waitForIdle()
  assert.equal(await readFile(h.file, 'utf8'), fileBeforeNoop)
  assert.equal(llm.calls.length, 0)
})

test('a model selection that disappears mid-job reports the controlled no-model message', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 'g1',
    turns: [{ turn: 1, question: 'Q g1', answer: 'A g1' }],
  })
  backend.addSession(s1, { title: 'G1' })
  let selection = DEFAULT_MODEL
  const llm = createFakeLlm()
  const h = await makeHarness(t, { backend, llm, getModel: () => selection })
  const service = h.service
  await service.updateSessions({ sessionIds: ['g1'], mode: 'model' })
  await service.waitForIdle()
  assert.equal(llm.calls.length, 1)
  const before = await h.readStore()
  const beforeQa = structuredClone(before.sessions.g1.qa)

  appendTurn(s1, { turn: 2, question: 'Q g1 second', answer: 'A g1 second' })
  const originalReadSession = backend.readSession.bind(backend)
  backend.readSession = async id => {
    const snapshot = await originalReadSession(id)
    // The model was valid when updateSessions validated it, then disappeared
    // before the extractor asked for it again.
    selection = null
    return snapshot
  }
  try {
    const accepted = await service.updateSessions({ sessionIds: ['g1'], mode: 'model' })
    await service.waitForIdle()
    const job = (await service.jobStatus()).job
    assert.equal(job.id, accepted.job.id)
    assert.equal(job.status, 'done')
    assert.equal(job.total, 1)
    assert.equal(job.completed, 1)
    assert.equal(job.succeeded, 0)
    assert.equal(job.failed, 1)
    assert.deepEqual(job.errors, [{ sessionId: 'g1', message: '没有可用的默认模型' }])
    assert.equal(llm.calls.length, 1)
    const stored = await h.readStore()
    assert.equal(stored.sessions.g1.lastAttempt.status, 'failed')
    assert.equal(stored.sessions.g1.lastAttempt.error, '没有可用的默认模型')
    assert.deepEqual(stored.sessions.g1.qa, beforeQa)
    assert.equal(stored.sessions.g1.sourceFingerprint, before.sessions.g1.sourceFingerprint)
    const snapshot = await service.snapshot()
    assert.equal(snapshot.sessions.find(session => session.id === 'g1').status, 'failed')
    assert.equal(snapshot.graph.sessions.find(session => session.id === 'g1').qaCount, 1)
  } finally {
    backend.readSession = originalReadSession
  }
})

test('addManualEdge re-checks liveness inside the serialized mutation after a deletion cleanup', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['m1', 'm2']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['m1', 'm2'], mode: 'keywords' })
  await service.waitForIdle()

  const originalListLiveIds = service.listLiveIds.bind(service)
  let liveCalls = 0
  let cleanup = null
  service.listLiveIds = async () => {
    liveCalls += 1
    if (liveCalls === 1) {
      // The pre-check sees m2 live, then deletion cleanup completes before
      // addManualEdge's serialized mutation runs.
      const staleLiveIds = await originalListLiveIds()
      backend.deleteSession('m2')
      cleanup = service.handleSessionsDeleted(['m2'])
      await cleanup
      return staleLiveIds
    }
    return originalListLiveIds()
  }
  try {
    await expectRpcError(
      () => service.addManualEdge({ fromSessionId: 'm1', toSessionId: 'm2', label: 'orphan', note: '' }),
      'not-found',
      '会话不存在',
    )
    assert.equal(liveCalls, 2)
    assert.ok(cleanup)
    const stored = await h.readStore()
    assert.deepEqual(stored.manualEdges, [])
    assert.deepEqual(Object.keys(stored.sessions), ['m1'])
    assert.equal(service.data.sessions.m2, undefined)
    const snapshot = await service.snapshot()
    assert.equal(snapshot.graph.sessionEdges.some(edge => edge.type === 'manual'), false)
  } finally {
    service.listLiveIds = originalListLiveIds
  }
})

test('ignore, restore, and exclusion mutations re-check liveness and fail safely inside the mutation', async t => {
  const backend = new FakeSessionQuery()
  for (const id of ['n1', 'n2', 'n3']) {
    backend.addSession(makeSession({
      id,
      turns: [{ turn: 1, question: 'Docker networking guide', answer: 'Docker bridge networking' }],
    }), { title: `会话 ${id}` })
  }
  const h = await makeHarness(t, { backend })
  const service = h.service
  await service.updateSessions({ sessionIds: ['n1', 'n2', 'n3'], mode: 'keywords' })
  await service.waitForIdle()
  const originalListLiveIds = service.listLiveIds.bind(service)
  const allIds = new Set(['n1', 'n2', 'n3'])
  const withoutN2 = new Set(['n1', 'n3'])

  // ignoreSharedPair: n2 disappears between the pre-check and the mutation.
  let liveCalls = 0
  service.listLiveIds = async () => {
    liveCalls += 1
    return liveCalls === 1 ? new Set(allIds) : new Set(withoutN2)
  }
  try {
    await expectRpcError(
      () => service.ignoreSharedPair({ aSessionId: 'n1', bSessionId: 'n2' }),
      'not-found',
      '会话不存在',
    )
    assert.equal(liveCalls, 2)
    assert.deepEqual((await h.readStore()).ignoredSharedPairs, [])
  } finally {
    service.listLiveIds = originalListLiveIds
  }

  // restoreSharedPair: an existing ignored pair must survive a failed restore.
  await service.ignoreSharedPair({ aSessionId: 'n1', bSessionId: 'n2' })
  liveCalls = 0
  service.listLiveIds = async () => {
    liveCalls += 1
    return liveCalls === 1 ? new Set(allIds) : new Set(withoutN2)
  }
  try {
    await expectRpcError(
      () => service.restoreSharedPair({ aSessionId: 'n1', bSessionId: 'n2' }),
      'not-found',
      '会话不存在',
    )
    assert.equal(liveCalls, 2)
    assert.deepEqual((await h.readStore()).ignoredSharedPairs, [{ a: 'n1', b: 'n2' }])
  } finally {
    service.listLiveIds = originalListLiveIds
  }
  await service.restoreSharedPair({ aSessionId: 'n1', bSessionId: 'n2' })

  // setSessionExcluded: a dead session must not gain an orphan exclusion flag.
  liveCalls = 0
  service.listLiveIds = async () => {
    liveCalls += 1
    return liveCalls === 1 ? new Set(allIds) : new Set(withoutN2)
  }
  try {
    await expectRpcError(
      () => service.setSessionExcluded({ sessionId: 'n2', excluded: true }),
      'not-found',
      '会话不存在',
    )
    assert.equal(liveCalls, 2)
    assert.deepEqual((await h.readStore()).excludedSessionIds, [])
  } finally {
    service.listLiveIds = originalListLiveIds
  }

  // A liveness listing failure inside the mutation rejects safely without writing.
  liveCalls = 0
  service.listLiveIds = async () => {
    liveCalls += 1
    if (liveCalls === 1) return new Set(allIds)
    throw new Error('liveness listing failed with SENTINEL_SECRET_MAINTENANCE')
  }
  try {
    await expectRpcError(
      () => service.addManualEdge({ fromSessionId: 'n1', toSessionId: 'n2', label: 'x', note: '' }),
      'session/unavailable',
      '无法确认会话状态，请稍后重试',
    )
    assert.equal(liveCalls, 2)
    const stored = await h.readStore()
    assert.deepEqual(stored.manualEdges, [])
    assert.deepEqual(stored.ignoredSharedPairs, [])
    assert.deepEqual(stored.excludedSessionIds, [])
  } finally {
    service.listLiveIds = originalListLiveIds
  }
})

test('updateSessions accumulates model usage in the job and persists last per-session usage', async t => {
  const backend = new FakeSessionQuery()
  const s1 = makeSession({
    id: 'u1',
    turns: [
      { turn: 1, question: 'Q1', answer: 'A1' },
      { turn: 2, question: 'Q2', answer: 'A2' },
    ],
  })
  const s2 = makeSession({ id: 'u2', turns: [{ turn: 1, question: 'Q3', answer: 'A3' }] })
  backend.addSession(s1, { title: 'Usage One' })
  backend.addSession(s2, { title: 'Usage Two' })

  const samples = [
    { inputTokens: 100, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 5 },
    { inputTokens: 200, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0 },
    { inputTokens: 50, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  ]
  const llm = {
    async *stream() {
      const sample = samples.shift()
      yield { type: 'text-delta', text: JSON.stringify(DEFAULT_REPLY) }
      yield { type: 'usage', usage: sample }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const h = await makeHarness(t, { backend, llm })
  const service = h.service

  const accepted = await service.updateSessions({ sessionIds: ['u1', 'u2'], mode: 'model' })
  assert.deepEqual(accepted.job.usage, createEmptyUsage())
  await service.waitForIdle()
  const finalJob = (await service.jobStatus()).job
  assert.equal(finalJob.status, 'done')
  assert.equal(finalJob.succeeded, 2)
  assert.deepEqual(finalJob.usage, {
    calls: 3,
    reported: 3,
    inputTokens: 350,
    cacheReadTokens: 10,
    cacheWriteTokens: 5,
    outputTokens: 70,
    totalTokens: 435,
  })

  const stored = await h.readStore()
  assert.deepEqual(stored.sessions.u1.lastUsage, {
    calls: 2,
    reported: 2,
    inputTokens: 300,
    cacheReadTokens: 10,
    cacheWriteTokens: 5,
    outputTokens: 60,
    totalTokens: 375,
  })
  assert.deepEqual(stored.sessions.u2.lastUsage, {
    calls: 1,
    reported: 1,
    inputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 10,
    totalTokens: 60,
  })

  const snapshot = await service.snapshot()
  assert.deepEqual(snapshot.job, finalJob)
  const u1 = snapshot.sessions.find(row => row.id === 'u1')
  assert.deepEqual(u1.usage, stored.sessions.u1.lastUsage)
  const graphU1 = snapshot.graph.sessions.find(row => row.id === 'u1')
  assert.deepEqual(graphU1.usage, stored.sessions.u1.lastUsage)

  // Keyword mode does not make model calls and records no usage.
  const keywordJob = await service.updateSessions({ sessionIds: ['u1'], mode: 'keywords' })
  await service.waitForIdle()
  assert.deepEqual((await service.jobStatus()).job.usage, createEmptyUsage())
  assert.equal(keywordJob.job.mode, 'keywords')
})

test('a failed model call still records its reported usage on the session and job', async t => {
  const backend = new FakeSessionQuery()
  backend.addSession(
    makeSession({ id: 'f1', turns: [{ turn: 1, question: 'Q', answer: 'A' }] }),
    { title: 'Failed Usage' },
  )
  const llm = {
    async *stream() {
      yield { type: 'usage', usage: { inputTokens: 90, outputTokens: 0 } }
      yield { type: 'finish', reason: { kind: 'error' } }
    },
  }
  const h = await makeHarness(t, { backend, llm })
  await h.service.updateSessions({ sessionIds: ['f1'], mode: 'model' })
  await h.service.waitForIdle()

  const job = (await h.service.jobStatus()).job
  assert.equal(job.failed, 1)
  assert.deepEqual(job.usage, {
    calls: 1,
    reported: 1,
    inputTokens: 90,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 90,
  })
  const stored = (await h.readStore()).sessions.f1
  assert.equal(stored.lastAttempt.status, 'failed')
  assert.deepEqual(stored.lastUsage, job.usage)
  const snapshot = await h.service.snapshot()
  assert.deepEqual(snapshot.sessions.find(row => row.id === 'f1').usage, job.usage)
  assert.equal(snapshot.graph.sessions.some(row => row.id === 'f1'), false)
})
