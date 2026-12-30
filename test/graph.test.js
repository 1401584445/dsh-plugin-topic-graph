import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildGraphSnapshot,
  computeSharedEdges,
  deriveStatus,
  pairKey,
  pruneMissingSessions,
} from '../src/host/graph.js'
import { STORE_VERSION } from '../src/shared/contract.js'

const emptyData = () => ({
  version: STORE_VERSION,
  topics: {},
  sessions: {},
  manualEdges: [],
  ignoredSharedPairs: [],
  excludedSessionIds: [],
})

const catalogItem = (id, extra = {}) => ({
  id,
  title: `Title ${id}`,
  workspaceId: 'ws-1',
  workspaceName: 'Workspace 1',
  archived: false,
  kind: 'local',
  createdAt: `${id}-created`,
  updatedAt: `${id}-updated`,
  excluded: false,
  ...extra,
})

const makeQa = (sessionId, turn, topicIds, extra = {}) => ({
  id: `${sessionId}#${turn}`,
  turn,
  summary: `Summary ${sessionId}#${turn}`,
  topicIds,
  contentHash: `hash-${sessionId}-${turn}`,
  generatedWith: 'model-test',
  truncated: false,
  questionMessageIds: [`${sessionId}-q${turn}`],
  answerMessageId: `${sessionId}-a${turn}`,
  questionSeqs: [turn * 2 - 1],
  answerSeq: turn * 2,
  createdAt: turn,
  updatedAt: turn + 1,
  ...extra,
})

const makeRecord = (sessionId, extra = {}) => ({
  sessionId,
  title: `Stored ${sessionId}`,
  kind: 'local',
  createdAt: 1,
  updatedAt: 2,
  qa: [],
  skipped: [],
  explicitEdges: [],
  sourceFingerprint: `fp-${sessionId}`,
  sourceEventCount: 1,
  sourceLastSeq: 1,
  indexedAt: 1,
  extractorMode: 'llm',
  lastAttempt: { status: 'success', at: 1 },
  ...extra,
})

const makeTopic = (id, name) => ({
  id,
  name,
  key: name.toLowerCase(),
  aliases: [],
  description: '',
  createdAt: 1,
  updatedAt: 1,
})

test('pairKey is deterministic, order-independent, and separator-safe', () => {
  assert.equal(pairKey('s2', 's1'), pairKey('s1', 's2'))
  assert.equal(pairKey('a', 'a'), pairKey('a', 'a'))
  assert.equal(pairKey('s2', 's1'), JSON.stringify(['s1', 's2']))
  assert.notEqual(pairKey('a|b', 'c'), pairKey('a', 'b|c'))
  assert.notEqual(pairKey('a:b', 'c'), pairKey('a', 'b:c'))
  assert.notEqual(pairKey('a->b', 'c'), pairKey('a', 'b->c'))
  assert.notEqual(pairKey('a","b', 'c'), pairKey('a', 'b","c'))
  assert.notEqual(pairKey('a', 'b'), pairKey('ab', ''))
})

test('computeSharedEdges emits one edge per session pair with all shared topics and normalized strength', () => {
  const sessions = [
    { id: 's1', topicIds: ['t1', 't2', 't3', 't1'] },
    { id: 's2', topicIds: ['t2', 't1', 't4', 't5'] },
    { id: 's3', topicIds: ['t9'] },
  ]
  const snapshot = structuredClone(sessions)

  const result = computeSharedEdges(sessions)

  assert.deepEqual(result.edges, [
    {
      id: 'shared:s1->s2',
      type: 'shared',
      from: 's1',
      to: 's2',
      topicIds: ['t1', 't2'],
      strength: 2 / 3,
      ignored: false,
    },
  ])
  assert.deepEqual(result.ignored, [])
  const [edge] = result.edges
  assert.ok(Number.isFinite(edge.strength))
  assert.ok(edge.strength > 0 && edge.strength <= 1)
  assert.deepEqual(sessions, snapshot)
  assert.deepEqual(computeSharedEdges([...sessions].reverse()), result)
})

test('computeSharedEdges sorts edges by from/to and counts unique topics per session', () => {
  const sessions = [
    { id: 's3', topicIds: ['x', 'w', 'v', 'x'] },
    { id: 's1', topicIds: ['x', 'y', 'z'] },
    { id: 's2', topicIds: ['x', 'y'] },
  ]

  const result = computeSharedEdges(sessions)

  assert.deepEqual(result.edges.map(edge => edge.id), [
    'shared:s1->s2',
    'shared:s1->s3',
    'shared:s2->s3',
  ])
  assert.deepEqual(result.edges.map(edge => edge.topicIds), [['x', 'y'], ['x'], ['x']])
  assert.deepEqual(result.edges.map(edge => edge.strength), [1, 1 / 3, 0.5])
})

test('computeSharedEdges routes ignored pairs only to ignored and accepts a Set of pair keys', () => {
  const sessions = [
    { id: 's1', topicIds: ['t1', 't2'] },
    { id: 's2', topicIds: ['t1', 't2'] },
    { id: 's3', topicIds: ['t1'] },
  ]
  const ignoredPairs = [{ a: 's2', b: 's1' }]
  const ignoredSnapshot = structuredClone(ignoredPairs)

  const result = computeSharedEdges(sessions, ignoredPairs)

  assert.deepEqual(result.edges, [
    {
      id: 'shared:s1->s3',
      type: 'shared',
      from: 's1',
      to: 's3',
      topicIds: ['t1'],
      strength: 1,
      ignored: false,
    },
    {
      id: 'shared:s2->s3',
      type: 'shared',
      from: 's2',
      to: 's3',
      topicIds: ['t1'],
      strength: 1,
      ignored: false,
    },
  ])
  assert.deepEqual(result.ignored, [
    {
      id: 'shared:s1->s2',
      type: 'shared',
      from: 's1',
      to: 's2',
      topicIds: ['t1', 't2'],
      strength: 1,
      ignored: true,
    },
  ])
  assert.deepEqual(ignoredPairs, ignoredSnapshot)
  assert.deepEqual(computeSharedEdges(sessions, new Set([pairKey('s1', 's2')])), result)
})

test('deriveStatus applies failed > empty > partial > success priority', () => {
  assert.equal(deriveStatus(null), 'not-generated')
  assert.equal(deriveStatus(undefined), 'not-generated')
  assert.equal(
    deriveStatus({
      lastAttempt: { status: 'failed' },
      qa: [{ id: 'qa-1' }],
      skipped: [{ turn: 1 }],
    }),
    'failed',
  )
  assert.equal(deriveStatus({ lastAttempt: { status: 'failed' }, qa: [], skipped: [] }), 'failed')
  assert.equal(
    deriveStatus({
      lastAttempt: { status: 'success' },
      qa: [{ id: 'qa-1' }],
      skipped: [{ turn: 1 }],
    }),
    'partial',
  )
  assert.equal(
    deriveStatus({ lastAttempt: { status: 'success' }, qa: [{ id: 'qa-1' }], skipped: [] }),
    'success',
  )
  assert.equal(deriveStatus({ qa: [{ id: 'qa-1' }] }), 'success')
  assert.equal(
    deriveStatus({ qa: [], skipped: [], lastAttempt: { status: 'success' } }),
    'empty',
  )
  // Zero QAs is empty even when skipped turns exist: only QA-bearing records
  // with skipped turns are partial.
  assert.equal(
    deriveStatus({
      lastAttempt: { status: 'success' },
      qa: [],
      skipped: [{ turn: 1, reason: 'no-final-answer' }],
    }),
    'empty',
  )
  assert.equal(deriveStatus({}), 'empty')
})

test('pruneMissingSessions removes stale sessions and references while preserving live data', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: {
      s1: makeRecord('s1', {
        explicitEdges: [
          {
            id: 'explicit:1',
            type: 'explicit',
            kind: 'fork',
            from: 's1',
            to: 's2',
            evidence: { keep: true },
          },
        ],
      }),
      s2: makeRecord('s2'),
      s3: makeRecord('s3'),
    },
    manualEdges: [
      { id: 'm1', from: 's1', to: 's2', label: 'keep', note: '', createdAt: 1, updatedAt: 1 },
      { id: 'm2', from: 's2', to: 's3', label: 'drop', note: '', createdAt: 1, updatedAt: 1 },
      { id: 'm3', from: 's3', to: 's1', label: 'drop', note: '', createdAt: 1, updatedAt: 1 },
      { id: 'm4', from: 's1', to: 'ghost', label: 'drop', note: '', createdAt: 1, updatedAt: 1 },
    ],
    ignoredSharedPairs: [
      { a: 's1', b: 's2' },
      { a: 's1', b: 's3' },
      { a: 's2', b: 'ghost' },
    ],
    excludedSessionIds: ['s3', 's1', 'ghost'],
  }
  const topicsSnapshot = structuredClone(data.topics)
  const liveEdgeSnapshot = structuredClone(data.sessions.s1.explicitEdges)

  const result = pruneMissingSessions(data, new Set(['s1', 's2']))

  assert.deepEqual(result, {
    removedSessions: ['s3'],
    removedManualEdges: 3,
    removedIgnoredPairs: 2,
    removedExcluded: 2,
  })
  assert.deepEqual(Object.keys(data.sessions), ['s1', 's2'])
  assert.deepEqual(data.manualEdges.map(edge => edge.id), ['m1'])
  assert.deepEqual(data.ignoredSharedPairs, [{ a: 's1', b: 's2' }])
  assert.deepEqual(data.excludedSessionIds, ['s1'])
  assert.deepEqual(data.topics, topicsSnapshot)
  assert.deepEqual(data.sessions.s1.explicitEdges, liveEdgeSnapshot)
})

test('pruneMissingSessions tolerates missing collections and accepts any iterable of ids', () => {
  const partial = { sessions: { s1: makeRecord('s1'), s2: makeRecord('s2') } }
  const result = pruneMissingSessions(partial, ['s1'])
  assert.deepEqual(result, {
    removedSessions: ['s2'],
    removedManualEdges: 0,
    removedIgnoredPairs: 0,
    removedExcluded: 0,
  })
  assert.deepEqual(partial, { sessions: { s1: makeRecord('s1') } })

  assert.deepEqual(pruneMissingSessions({}, ['s1']), {
    removedSessions: [],
    removedManualEdges: 0,
    removedIgnoredPairs: 0,
    removedExcluded: 0,
  })

  const loose = {
    manualEdges: [
      { id: 'm1', from: 's1', to: 's2', label: '', note: '', createdAt: 1, updatedAt: 1 },
    ],
    ignoredSharedPairs: [{ a: 's1', b: 's2' }],
    excludedSessionIds: ['s1', 'ghost'],
  }
  assert.deepEqual(pruneMissingSessions(loose, new Set(['s1'])), {
    removedSessions: [],
    removedManualEdges: 1,
    removedIgnoredPairs: 1,
    removedExcluded: 1,
  })
  assert.deepEqual(loose, {
    manualEdges: [],
    ignoredSharedPairs: [],
    excludedSessionIds: ['s1'],
  })
})

function integrationFixture() {
  const now = 1_712_345_678_901
  const topics = {
    t0: {
      id: 't0',
      name: 'Docker',
      key: 'docker-dup',
      aliases: [],
      description: 'Second Docker topic',
      createdAt: 1,
      updatedAt: 2,
    },
    t1: {
      id: 't1',
      name: 'Docker',
      key: 'docker',
      aliases: ['containers', 'docker'],
      description: 'Container runtime',
      createdAt: 1,
      updatedAt: 2,
    },
    t2: {
      id: 't2',
      name: 'Redis',
      key: 'redis',
      aliases: ['cache'],
      description: 'In-memory store',
      createdAt: 1,
      updatedAt: 2,
    },
    t3: {
      id: 't3',
      name: 'Networking',
      key: 'networking',
      aliases: [],
      description: '',
      createdAt: 1,
      updatedAt: 2,
    },
    t4: {
      id: 't4',
      name: 'Unused',
      key: 'unused',
      aliases: ['unused'],
      description: 'Never referenced',
      createdAt: 1,
      updatedAt: 2,
    },
    t5: {
      id: 't5',
      name: 'Excluded only',
      key: 'excluded-only',
      aliases: [],
      description: 'Only on an excluded session',
      createdAt: 1,
      updatedAt: 2,
    },
  }
  const catalog = [
    catalogItem('s1', {
      title: 'Alpha session',
      workspaceId: 'ws-a',
      workspaceName: 'Workspace A',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }),
    catalogItem('s2', {
      title: 'Beta session',
      workspaceId: 'ws-b',
      workspaceName: 'Workspace B',
      archived: true,
      kind: 'local',
      createdAt: '2026-01-03T00:00:00.000Z',
      updatedAt: '2026-01-04T00:00:00.000Z',
    }),
    catalogItem('s3', {
      title: 'Gamma explicit target',
      workspaceId: null,
      workspaceName: '',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-05T00:00:00.000Z',
      updatedAt: '2026-01-06T00:00:00.000Z',
    }),
    catalogItem('s4', {
      title: 'Delta excluded',
      workspaceId: 'ws-a',
      workspaceName: 'Workspace A',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-07T00:00:00.000Z',
      updatedAt: '2026-01-08T00:00:00.000Z',
    }),
    catalogItem('s5', {
      title: 'Epsilon skipped only',
      workspaceId: '',
      workspaceName: '',
      archived: false,
      kind: 'subagent',
      createdAt: '2026-01-09T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    }),
    catalogItem('s6', {
      title: 'Zeta shared',
      workspaceId: 'ws-c',
      workspaceName: 'Workspace C',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-11T00:00:00.000Z',
      updatedAt: '2026-01-12T00:00:00.000Z',
    }),
  ]
  const sessions = {
    s1: makeRecord('s1', {
      qa: [
        makeQa('s1', 1, ['t2', 't1', 'dangling-topic']),
        makeQa('s1', 2, ['t1']),
      ],
      explicitEdges: [
        {
          id: 'explicit:1',
          type: 'explicit',
          kind: 'subagent',
          from: 's1',
          to: 's3',
          evidence: { child: 's3' },
        },
        {
          id: 'explicit:2',
          type: 'explicit',
          kind: 'side',
          from: 's1',
          to: 's4',
          evidence: { child: 's4' },
        },
        {
          id: 'explicit:3',
          type: 'explicit',
          kind: 'fork',
          from: 's1',
          to: 'missing-session',
          evidence: {},
        },
      ],
    }),
    s2: makeRecord('s2', {
      qa: [makeQa('s2', 1, ['t1', 't2'])],
      explicitEdges: [
        {
          id: 'explicit:4',
          type: 'explicit',
          kind: 'reference',
          from: 's2',
          to: 's1',
          evidence: { ref: 's1' },
        },
      ],
    }),
    s4: makeRecord('s4', {
      qa: [makeQa('s4', 1, ['t1', 't5'])],
      explicitEdges: [
        {
          id: 'explicit:excluded-1',
          type: 'explicit',
          kind: 'subagent',
          from: 's4',
          to: 's1',
          evidence: {},
        },
        {
          id: 'explicit:excluded-2',
          type: 'explicit',
          kind: 'side',
          from: 's1',
          to: 's4',
          evidence: {},
        },
      ],
    }),
    s5: makeRecord('s5', {
      qa: [],
      skipped: [
        {
          turn: 1,
          reason: 'no-answer',
          questionMessageIds: ['s5-q1'],
          answerMessageId: null,
        },
      ],
    }),
    s6: makeRecord('s6', {
      qa: [makeQa('s6', 1, ['t2', 't3', 't0'])],
    }),
  }
  const manualEdges = [
    {
      id: 'manual:0',
      from: 's1',
      to: 's2',
      label: 'Manual link',
      note: 'S1 and S2',
      createdAt: 50,
      updatedAt: 60,
    },
    {
      id: 'manual:1',
      from: 's2',
      to: 's3',
      label: 'Related',
      note: 'S2 relates to S3',
      createdAt: 51,
      updatedAt: 61,
    },
    {
      id: 'manual:2',
      from: 's1',
      to: 's4',
      label: 'Drop excluded',
      note: '',
      createdAt: 52,
      updatedAt: 62,
    },
    {
      id: 'manual:3',
      from: 's3',
      to: 'missing-session',
      label: 'Drop missing',
      note: '',
      createdAt: 53,
      updatedAt: 63,
    },
    {
      id: 'manual:4',
      from: 's4',
      to: 's2',
      label: 'Drop excluded source',
      note: '',
      createdAt: 54,
      updatedAt: 64,
    },
  ]
  const data = {
    version: STORE_VERSION,
    topics,
    sessions,
    manualEdges,
    ignoredSharedPairs: [{ a: 's6', b: 's2' }],
    excludedSessionIds: ['s4'],
  }
  return {
    data,
    catalog,
    staleIds: ['s2', 's4'],
    job: { id: 'job-1', phase: 'indexing' },
    model: { provider: 'test', id: 'model-x' },
    warnings: ['fixture warning'],
    now,
  }
}

test('buildGraphSnapshot builds sessions, topics, and all edge kinds from the shared contract', () => {
  const { data, catalog, staleIds, job, model, warnings, now } = integrationFixture()
  const dataBefore = structuredClone(data)
  const catalogBefore = structuredClone(catalog)
  const staleBefore = [...staleIds]
  const warningsBefore = [...warnings]

  const snapshot = buildGraphSnapshot({ data, catalog, staleIds, job, model, warnings, now })

  // Purity: no input or nested array is mutated.
  assert.deepEqual(data, dataBefore)
  assert.deepEqual(catalog, catalogBefore)
  assert.deepEqual(staleIds, staleBefore)
  assert.deepEqual(warnings, warningsBefore)
  assert.equal(data.sessions.s1.qa[0].topicIds.includes('dangling-topic'), true)

  // Envelope pass-through.
  assert.equal(snapshot.generatedAt, now)
  assert.equal(snapshot.job, job)
  assert.equal(snapshot.model, model)
  assert.deepEqual(snapshot.warnings, ['fixture warning'])
  assert.notEqual(snapshot.warnings, warnings)

  // Top-level catalog augmentation preserves catalog order and flags.
  assert.deepEqual(snapshot.sessions, [
    { ...catalog[0], status: 'success', stale: false, usage: null, hasGraphData: true, qaCount: 2 },
    { ...catalog[1], status: 'success', stale: true, usage: null, hasGraphData: true, qaCount: 1 },
    { ...catalog[2], status: 'not-generated', stale: false, usage: null, hasGraphData: true, qaCount: 0 },
    { ...catalog[3], excluded: true, status: 'success', stale: true, usage: null, hasGraphData: false, qaCount: 1 },
    { ...catalog[4], status: 'empty', stale: false, usage: null, hasGraphData: false, qaCount: 0 },
    { ...catalog[5], status: 'success', stale: false, usage: null, hasGraphData: true, qaCount: 1 },
  ])

  // Graph sessions: s1, s2, s3 (seeded by a manual edge, and also an explicit
  // target), s6; excluded s4 and zero-QA s5 are absent.
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['s1', 's2', 's3', 's6'])
  const graphById = new Map(snapshot.graph.sessions.map(session => [session.id, session]))
  const s1 = graphById.get('s1')
  assert.deepEqual(
    {
      id: s1.id,
      title: s1.title,
      workspaceId: s1.workspaceId,
      workspaceName: s1.workspaceName,
      archived: s1.archived,
      kind: s1.kind,
      createdAt: s1.createdAt,
      updatedAt: s1.updatedAt,
      status: s1.status,
      stale: s1.stale,
      qaCount: s1.qaCount,
      topicIds: s1.topicIds,
      qaTopicIds: s1.qa.map(qa => qa.topicIds),
      skipped: s1.skipped,
    },
    {
      id: 's1',
      title: 'Alpha session',
      workspaceId: 'ws-a',
      workspaceName: 'Workspace A',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      status: 'success',
      stale: false,
      qaCount: 2,
      topicIds: ['t1', 't2'],
      qaTopicIds: [['t2', 't1'], ['t1']],
      skipped: [],
    },
  )
  assert.notEqual(s1.qa, data.sessions.s1.qa)
  assert.notEqual(s1.qa[0], data.sessions.s1.qa[0])
  assert.notEqual(s1.qa[0].topicIds, data.sessions.s1.qa[0].topicIds)
  assert.deepEqual(s1.qa[1], data.sessions.s1.qa[1])
  assert.equal(s1.updatedAt, catalog[0].updatedAt)
  assert.equal(s1.updatedAt === data.sessions.s1.updatedAt, false)

  const s2 = graphById.get('s2')
  assert.deepEqual(
    {
      archived: s2.archived,
      status: s2.status,
      stale: s2.stale,
      qaCount: s2.qaCount,
      topicIds: s2.topicIds,
    },
    { archived: true, status: 'success', stale: true, qaCount: 1, topicIds: ['t1', 't2'] },
  )

  const s3 = graphById.get('s3')
  assert.deepEqual(
    {
      id: s3.id,
      title: s3.title,
      workspaceId: s3.workspaceId,
      workspaceName: s3.workspaceName,
      archived: s3.archived,
      kind: s3.kind,
      createdAt: s3.createdAt,
      updatedAt: s3.updatedAt,
      status: s3.status,
      stale: s3.stale,
      qa: s3.qa,
      skipped: s3.skipped,
      topicIds: s3.topicIds,
      qaCount: s3.qaCount,
    },
    {
      id: 's3',
      title: 'Gamma explicit target',
      workspaceId: null,
      workspaceName: '',
      archived: false,
      kind: 'local',
      createdAt: '2026-01-05T00:00:00.000Z',
      updatedAt: '2026-01-06T00:00:00.000Z',
      status: 'not-generated',
      stale: false,
      qa: [],
      skipped: [],
      topicIds: [],
      qaCount: 0,
    },
  )

  const s6 = graphById.get('s6')
  assert.deepEqual(s6.qa.map(qa => qa.topicIds), [['t2', 't3', 't0']])
  assert.deepEqual(s6.topicIds, ['t0', 't2', 't3'])
  assert.equal(graphById.has('s4'), false)
  assert.equal(graphById.has('s5'), false)

  // Only used known topics, sorted by name then id, with membership and QA counts.
  assert.deepEqual(snapshot.graph.topics, [
    {
      id: 't0',
      name: 'Docker',
      aliases: [],
      description: 'Second Docker topic',
      sessionIds: ['s6'],
      qaCount: 1,
    },
    {
      id: 't1',
      name: 'Docker',
      aliases: ['containers', 'docker'],
      description: 'Container runtime',
      sessionIds: ['s1', 's2'],
      qaCount: 3,
    },
    {
      id: 't3',
      name: 'Networking',
      aliases: [],
      description: '',
      sessionIds: ['s6'],
      qaCount: 1,
    },
    {
      id: 't2',
      name: 'Redis',
      aliases: ['cache'],
      description: 'In-memory store',
      sessionIds: ['s1', 's2', 's6'],
      qaCount: 3,
    },
  ])
  assert.notEqual(snapshot.graph.topics[1].aliases, data.topics.t1.aliases)

  const sharedEdges = [
    {
      id: 'shared:s1->s2',
      type: 'shared',
      from: 's1',
      to: 's2',
      topicIds: ['t1', 't2'],
      strength: 1,
      ignored: false,
    },
    {
      id: 'shared:s1->s6',
      type: 'shared',
      from: 's1',
      to: 's6',
      topicIds: ['t2'],
      strength: 0.5,
      ignored: false,
    },
  ]
  const explicitEdges = [
    {
      id: 'explicit:1',
      type: 'explicit',
      kind: 'subagent',
      from: 's1',
      to: 's3',
      evidence: { child: 's3' },
    },
    {
      id: 'explicit:4',
      type: 'explicit',
      kind: 'reference',
      from: 's2',
      to: 's1',
      evidence: { ref: 's1' },
    },
  ]
  const manualEdges = [
    {
      id: 'manual:0',
      type: 'manual',
      from: 's1',
      to: 's2',
      label: 'Manual link',
      note: 'S1 and S2',
      createdAt: 50,
      updatedAt: 60,
    },
    {
      id: 'manual:1',
      type: 'manual',
      from: 's2',
      to: 's3',
      label: 'Related',
      note: 'S2 relates to S3',
      createdAt: 51,
      updatedAt: 61,
    },
  ]
  assert.deepEqual(snapshot.graph.sessionEdges, [
    ...sharedEdges,
    ...explicitEdges,
    ...manualEdges,
  ])
  assert.deepEqual(snapshot.graph.ignoredSharedEdges, [
    {
      id: 'shared:s2->s6',
      type: 'shared',
      from: 's2',
      to: 's6',
      topicIds: ['t2'],
      strength: 0.5,
      ignored: true,
    },
  ])
  assert.equal(
    snapshot.graph.sessionEdges.some(edge => edge.from === 's4' || edge.to === 's4'),
    false,
  )
  assert.equal(
    snapshot.graph.sessionEdges.some(
      edge => edge.from === 'missing-session' || edge.to === 'missing-session',
    ),
    false,
  )

  assert.deepEqual(snapshot.graph.topicEdges, [
    { id: 'topic:s1->t1', type: 'topic', from: 's1', to: 't1' },
    { id: 'topic:s1->t2', type: 'topic', from: 's1', to: 't2' },
    { id: 'topic:s2->t1', type: 'topic', from: 's2', to: 't1' },
    { id: 'topic:s2->t2', type: 'topic', from: 's2', to: 't2' },
    { id: 'topic:s6->t0', type: 'topic', from: 's6', to: 't0' },
    { id: 'topic:s6->t2', type: 'topic', from: 's6', to: 't2' },
    { id: 'topic:s6->t3', type: 'topic', from: 's6', to: 't3' },
  ])
  assert.equal(snapshot.graph.topicEdges.some(edge => edge.to === 'dangling-topic'), false)
  assert.equal(
    snapshot.graph.topicEdges.some(edge => edge.to === 't4' || edge.to === 't5'),
    false,
  )

  // All outputs are plain JSON-serializable data.
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
})

test('buildGraphSnapshot excludes catalog-flagged sessions and seeds manual-only endpoints', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: {
      a: makeRecord('a', {
        qa: [makeQa('a', 1, ['t1'])],
        explicitEdges: [
          { id: 'explicit:a-c', type: 'explicit', kind: 'fork', from: 'a', to: 'c', evidence: {} },
        ],
      }),
      b: makeRecord('b', { qa: [makeQa('b', 1, ['t1'])] }),
      idle: makeRecord('idle', { qa: [], skipped: [] }),
    },
    manualEdges: [
      {
        id: 'manual:ab',
        from: 'a',
        to: 'b',
        label: 'drop excluded',
        note: '',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'manual:bc',
        from: 'b',
        to: 'c',
        label: 'keep',
        note: '',
        createdAt: 2,
        updatedAt: 2,
      },
    ],
    ignoredSharedPairs: [{ a: 'a', b: 'b' }],
  }
  const catalog = [
    catalogItem('a', { excluded: true }),
    catalogItem('b'),
    catalogItem('c', { title: 'Manual target', workspaceId: null, workspaceName: '' }),
    catalogItem('idle'),
  ]
  const before = structuredClone({ data, catalog })

  const snapshot = buildGraphSnapshot({ data, catalog, now: 123 })

  assert.deepEqual({ data, catalog }, before)
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), ['b', 'c'])
  const c = snapshot.graph.sessions[1]
  assert.deepEqual(
    {
      status: c.status,
      qa: c.qa,
      skipped: c.skipped,
      topicIds: c.topicIds,
      qaCount: c.qaCount,
      stale: c.stale,
    },
    {
      status: 'not-generated',
      qa: [],
      skipped: [],
      topicIds: [],
      qaCount: 0,
      stale: false,
    },
  )
  assert.deepEqual(snapshot.graph.topics, [
    { id: 't1', name: 'Docker', aliases: [], description: '', sessionIds: ['b'], qaCount: 1 },
  ])
  assert.deepEqual(snapshot.graph.sessionEdges, [
    {
      id: 'manual:bc',
      type: 'manual',
      from: 'b',
      to: 'c',
      label: 'keep',
      note: '',
      createdAt: 2,
      updatedAt: 2,
    },
  ])
  assert.deepEqual(snapshot.graph.ignoredSharedEdges, [])
  assert.deepEqual(snapshot.graph.topicEdges, [
    { id: 'topic:b->t1', type: 'topic', from: 'b', to: 't1' },
  ])
  assert.deepEqual(
    snapshot.sessions.map(({ id, excluded, status, hasGraphData, qaCount }) => ({
      id,
      excluded,
      status,
      hasGraphData,
      qaCount,
    })),
    [
      { id: 'a', excluded: true, status: 'success', hasGraphData: false, qaCount: 1 },
      { id: 'b', excluded: false, status: 'success', hasGraphData: true, qaCount: 1 },
      { id: 'c', excluded: false, status: 'not-generated', hasGraphData: true, qaCount: 0 },
      { id: 'idle', excluded: false, status: 'empty', hasGraphData: false, qaCount: 0 },
    ],
  )
  assert.equal(snapshot.sessions[0].title, 'Title a')
})

test('buildGraphSnapshot emits duplicate catalog rows in order but only one graph node per id', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: {
      s1: makeRecord('s1', { qa: [makeQa('s1', 1, ['t1'])] }),
      s2: makeRecord('s2', { qa: [makeQa('s2', 1, ['t1'])] }),
    },
  }
  const firstS2 = catalogItem('s2', { title: 'First S2' })
  const catalog = [firstS2, catalogItem('s1'), { ...firstS2 }]

  const snapshot = buildGraphSnapshot({ data, catalog, now: 1 })

  assert.deepEqual(snapshot.sessions.map(item => item.id), ['s2', 's1', 's2'])
  assert.deepEqual(snapshot.sessions.map(item => item.hasGraphData), [true, true, true])
  assert.deepEqual(snapshot.sessions.map(item => item.qaCount), [1, 1, 1])
  assert.deepEqual(snapshot.graph.sessions.map(item => item.id), ['s2', 's1'])
  assert.deepEqual(snapshot.graph.topicEdges.map(edge => edge.id), [
    'topic:s1->t1',
    'topic:s2->t1',
  ])
  assert.deepEqual(snapshot.graph.sessionEdges.map(edge => edge.id), ['shared:s1->s2'])
  assert.deepEqual(snapshot.graph.topics, [
    { id: 't1', name: 'Docker', aliases: [], description: '', sessionIds: ['s1', 's2'], qaCount: 2 },
  ])
})

test('buildGraphSnapshot reports duplicate catalog rows consistently when exclusion flags conflict', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: {
      s1: makeRecord('s1', { qa: [makeQa('s1', 1, ['t1'])] }),
      s2: makeRecord('s2', { qa: [makeQa('s2', 1, ['t1'])] }),
    },
  }
  const cases = [
    { flags: [true, false], excluded: true, graphIds: ['s2'] },
    { flags: [false, true], excluded: true, graphIds: ['s2'] },
    { flags: [false, false], excluded: false, graphIds: ['s1', 's2'] },
  ]

  for (const { flags, excluded, graphIds } of cases) {
    const catalog = [
      catalogItem('s1', { title: 'first', excluded: flags[0] }),
      catalogItem('s2', { title: 'other', excluded: false }),
      catalogItem('s1', { title: 'second', excluded: flags[1] }),
    ]

    const snapshot = buildGraphSnapshot({ data, catalog, now: 7 })

    assert.deepEqual(
      snapshot.sessions.map(({ id, title, excluded: rowExcluded, hasGraphData }) => ({
        id,
        title,
        excluded: rowExcluded,
        hasGraphData,
      })),
      [
        { id: 's1', title: 'first', excluded, hasGraphData: !excluded },
        { id: 's2', title: 'other', excluded: false, hasGraphData: true },
        { id: 's1', title: 'second', excluded, hasGraphData: !excluded },
      ],
      `flags ${JSON.stringify(flags)}`,
    )
    assert.deepEqual(
      snapshot.graph.sessions.map(session => session.id),
      graphIds,
      `flags ${JSON.stringify(flags)}`,
    )
  }
})

test('buildGraphSnapshot draws explicit edges only between graph nodes without seeding endpoints', () => {
  const data = {
    ...emptyData(),
    sessions: {
      orphan: makeRecord('orphan', {
        qa: [makeQa('orphan', 1, ['t1'])],
        explicitEdges: [
          { id: 'e-orphan', kind: 'reference', from: 'a', to: 'b', evidence: { via: 'orphan' } },
          { id: 'e-dead', kind: 'reference', from: 'a', to: 'gone', evidence: {} },
          { id: 'e-zero', kind: 'side', from: 'a', to: 'zero', evidence: {} },
          { id: 'e-manual', kind: 'fork', from: 'a', to: 'manual-target', evidence: {} },
        ],
      }),
      zero: makeRecord('zero', {
        qa: [],
        skipped: [{ turn: 1, reason: 'no-final-answer' }],
        explicitEdges: [
          { id: 'e-self', kind: 'rewind', from: 'zero', to: 'zero', evidence: { turn: 2 } },
        ],
      }),
      a: makeRecord('a', { qa: [makeQa('a', 1, [])] }),
      b: makeRecord('b', { qa: [makeQa('b', 1, [])] }),
      'manual-target': makeRecord('manual-target', { qa: [] }),
    },
    manualEdges: [
      {
        id: 'manual:b->manual-target',
        from: 'b',
        to: 'manual-target',
        label: 'Keep',
        note: '',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  }
  const catalog = [
    catalogItem('a'),
    catalogItem('b'),
    catalogItem('zero'),
    catalogItem('manual-target'),
    catalogItem('plain'),
  ]

  const snapshot = buildGraphSnapshot({ data, catalog, now: 5 })

  // zero is a zero-QA catalog row: explicit edges never seed it, so it is not a
  // graph node. manual-target is seeded by the manual edge even without QAs.
  assert.deepEqual(snapshot.graph.sessions.map(session => session.id), [
    'a',
    'b',
    'manual-target',
  ])
  assert.deepEqual(
    snapshot.graph.sessions.map(session => [session.id, session.status, session.qaCount]),
    [
      ['a', 'success', 1],
      ['b', 'success', 1],
      ['manual-target', 'empty', 0],
    ],
  )
  assert.deepEqual(snapshot.graph.sessionEdges, [
    {
      id: 'e-orphan',
      type: 'explicit',
      kind: 'reference',
      from: 'a',
      to: 'b',
      evidence: { via: 'orphan' },
    },
    {
      id: 'e-manual',
      type: 'explicit',
      kind: 'fork',
      from: 'a',
      to: 'manual-target',
      evidence: {},
    },
    {
      id: 'manual:b->manual-target',
      type: 'manual',
      from: 'b',
      to: 'manual-target',
      label: 'Keep',
      note: '',
      createdAt: 1,
      updatedAt: 1,
    },
  ])
  // No-QA rows stay in the catalog; only manually seeded rows have graph data.
  assert.deepEqual(
    snapshot.sessions.map(({ id, status, hasGraphData, qaCount }) => ({
      id,
      status,
      hasGraphData,
      qaCount,
    })),
    [
      { id: 'a', status: 'success', hasGraphData: true, qaCount: 1 },
      { id: 'b', status: 'success', hasGraphData: true, qaCount: 1 },
      { id: 'zero', status: 'empty', hasGraphData: false, qaCount: 0 },
      { id: 'manual-target', status: 'empty', hasGraphData: true, qaCount: 0 },
      { id: 'plain', status: 'not-generated', hasGraphData: false, qaCount: 0 },
    ],
  )
  assert.deepEqual(snapshot.graph.sessions.find(session => session.id === 'zero'), undefined)
  assert.deepEqual(snapshot.graph.topics, [])
  assert.deepEqual(snapshot.graph.topicEdges, [])
})

test('buildGraphSnapshot keeps an explicit-edge-only subagent out until a manual link seeds it', () => {
  const data = {
    ...emptyData(),
    sessions: {
      parent: makeRecord('parent', {
        qa: [makeQa('parent', 1, [])],
        explicitEdges: [
          {
            id: 'explicit:parent->child',
            type: 'explicit',
            kind: 'subagent',
            from: 'parent',
            to: 'child',
            evidence: {},
          },
        ],
      }),
      child: makeRecord('child', {
        qa: [],
        skipped: [{ turn: 1, reason: 'no-final-answer' }],
      }),
    },
  }
  const catalog = [catalogItem('parent'), catalogItem('child')]

  const withoutManual = buildGraphSnapshot({ data, catalog, now: 1 })
  assert.deepEqual(withoutManual.graph.sessions.map(session => session.id), ['parent'])
  assert.deepEqual(withoutManual.graph.sessionEdges, [])
  assert.deepEqual(
    withoutManual.sessions.map(({ id, status, hasGraphData }) => ({ id, status, hasGraphData })),
    [
      { id: 'parent', status: 'success', hasGraphData: true },
      { id: 'child', status: 'empty', hasGraphData: false },
    ],
  )

  // A manual link still seeds the zero-QA child; once both endpoints are
  // graph participants, the explicit edge recorded by the parent is drawn.
  const withManual = buildGraphSnapshot({
    data: {
      ...data,
      manualEdges: [
        {
          id: 'manual:parent->child',
          from: 'parent',
          to: 'child',
          label: '',
          note: '',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    },
    catalog,
    now: 1,
  })
  assert.deepEqual(withManual.graph.sessions.map(session => session.id), ['parent', 'child'])
  assert.deepEqual(
    withManual.graph.sessionEdges.map(edge => [edge.type, edge.from, edge.to]),
    [
      ['explicit', 'parent', 'child'],
      ['manual', 'parent', 'child'],
    ],
  )
  assert.equal(withManual.sessions.find(row => row.id === 'child').hasGraphData, true)
  assert.equal(withManual.sessions.find(row => row.id === 'child').status, 'empty')
})

test('buildGraphSnapshot fills string and timestamp fallbacks for sparse catalog items', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: { s1: makeRecord('s1', { qa: [makeQa('s1', 1, ['t1'])] }) },
  }

  const snapshot = buildGraphSnapshot({ data, catalog: [{ id: 's1' }], now: 9 })

  assert.deepEqual(snapshot.sessions, [
    {
      id: 's1',
      title: '',
      workspaceId: null,
      workspaceName: '',
      archived: false,
      kind: '',
      createdAt: null,
      updatedAt: null,
      excluded: false,
      status: 'success',
      stale: false,
      usage: null,
      hasGraphData: true,
      qaCount: 1,
    },
  ])
  const [graphSession] = snapshot.graph.sessions
  assert.deepEqual(
    {
      id: graphSession.id,
      title: graphSession.title,
      workspaceId: graphSession.workspaceId,
      workspaceName: graphSession.workspaceName,
      archived: graphSession.archived,
      kind: graphSession.kind,
      createdAt: graphSession.createdAt,
      updatedAt: graphSession.updatedAt,
    },
    {
      id: 's1',
      title: '',
      workspaceId: null,
      workspaceName: '',
      archived: false,
      kind: '',
      createdAt: null,
      updatedAt: null,
    },
  )
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
})

test('buildGraphSnapshot keeps old graph data while reporting a failed last attempt', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: {
      s1: makeRecord('s1', {
        qa: [makeQa('s1', 1, ['t1'])],
        lastAttempt: { status: 'failed', at: 99, error: 'network failed' },
      }),
    },
  }

  const snapshot = buildGraphSnapshot({ data, catalog: [catalogItem('s1')], now: 10 })

  assert.equal(snapshot.sessions[0].status, 'failed')
  assert.equal(snapshot.sessions[0].hasGraphData, true)
  assert.equal(snapshot.sessions[0].qaCount, 1)
  assert.equal(snapshot.graph.sessions[0].status, 'failed')
  assert.deepEqual(snapshot.graph.sessions[0].qa.map(qa => qa.id), ['s1#1'])
  assert.deepEqual(snapshot.graph.topicEdges.map(edge => edge.id), ['topic:s1->t1'])
  assert.deepEqual(snapshot.graph.topics.map(topic => topic.id), ['t1'])
})

test('buildGraphSnapshot ignores stored sessions that are absent from the catalog', () => {
  const data = {
    ...emptyData(),
    topics: { t1: makeTopic('t1', 'Docker') },
    sessions: { ghost: makeRecord('ghost', { qa: [makeQa('ghost', 1, ['t1'])] }) },
    manualEdges: [
      { id: 'm-ghost', from: 'ghost', to: 'ghost', label: '', note: '', createdAt: 1, updatedAt: 1 },
    ],
  }

  const snapshot = buildGraphSnapshot({ data, catalog: [], now: 3 })

  assert.equal(snapshot.generatedAt, 3)
  assert.equal(snapshot.job, null)
  assert.equal(snapshot.model, null)
  assert.deepEqual(snapshot.warnings, [])
  assert.deepEqual(snapshot.sessions, [])
  assert.deepEqual(snapshot.graph, {
    sessions: [],
    topics: [],
    sessionEdges: [],
    ignoredSharedEdges: [],
    topicEdges: [],
  })
})
