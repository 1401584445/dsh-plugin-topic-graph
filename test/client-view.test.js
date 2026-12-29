import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraphSnapshot } from '../src/host/graph.js'
import {
  DEFAULT_FILTERS,
  applyBaseFilters,
  buildView,
  normalizeFilters,
  normalizeSearchText,
  sessionMatchesSearch,
} from '../src/client/view-model.js'
import { STORE_VERSION } from '../src/shared/contract.js'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0)

const DEFAULT_VIEW_FILTERS = {
  sessionId: 'all',
  workspaceId: 'all',
  archive: 'active',
  kind: 'all',
  timeRange: 'all',
  edgeTypes: { shared: true, explicit: true, manual: true },
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) deepFreeze(value[key])
  }
  return value
}

function ids(items) {
  return items.map(item => item.id)
}

function makeSnapshot() {
  const row = (id, extra = {}) => ({
    id,
    title: `Session ${id}`,
    workspaceId: 'ws-1',
    workspaceName: 'Studio One',
    archived: false,
    kind: 'local',
    createdAt: NOW - 100 * DAY,
    updatedAt: NOW - 1 * DAY,
    excluded: false,
    status: 'indexed',
    stale: false,
    hasGraphData: true,
    qaCount: 1,
    ...extra,
  })

  const s1 = row('s1', { title: 'Alpha Project Plan', qaCount: 2 })
  const s2 = row('s2', {
    title: 'Beta Review',
    workspaceId: 'ws-2',
    workspaceName: 'Lab Two',
    kind: 'cloud',
    updatedAt: NOW - 20 * DAY,
  })
  const s3 = row('s3', {
    title: 'Gamma Notes',
    updatedAt: NOW - 60 * DAY,
    status: 'idle',
    hasGraphData: false,
    qaCount: 0,
  })
  const s4 = row('s4', {
    title: 'Delta Excluded',
    workspaceId: 'ws-2',
    workspaceName: 'Lab Two',
    kind: 'cloud',
    updatedAt: NOW - 3 * DAY,
    excluded: true,
    status: 'idle',
    hasGraphData: false,
    qaCount: 0,
  })
  const s5 = row('s5', {
    title: 'Epsilon Archive',
    archived: true,
    updatedAt: NOW - 200 * DAY,
  })

  const graphSession = (source, qa, topicIds) => ({
    id: source.id,
    title: source.title,
    workspaceId: source.workspaceId,
    workspaceName: source.workspaceName,
    archived: source.archived,
    kind: source.kind,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    status: source.status,
    stale: source.stale,
    qa,
    skipped: [],
    topicIds,
    qaCount: qa.length,
  })

  // Host order intentionally differs from catalog order so tests can prove
  // that both orders are preserved independently.
  const graphSessions = [
    graphSession(
      s2,
      [{ id: 's2#1', turn: 1, summary: 'Deployment checklist for release', topicIds: ['t-deploy'] }],
      ['t-deploy'],
    ),
    graphSession(
      s1,
      [
        { id: 's1#1', turn: 1, summary: 'Initial architecture discussion', topicIds: ['t-deploy'] },
        { id: 's1#2', turn: 2, summary: 'Spending review', topicIds: ['t-budget'] },
      ],
      ['t-deploy', 't-budget'],
    ),
    graphSession(
      s5,
      [{ id: 's5#1', turn: 1, summary: 'Old roadmap', topicIds: ['t-roadmap'] }],
      ['t-roadmap'],
    ),
  ]

  const sessionEdges = [
    {
      id: 'shared:s1|s2',
      type: 'shared',
      from: 's1',
      to: 's2',
      topicIds: ['t-deploy'],
      strength: 0.8,
      ignored: false,
    },
    {
      id: 'explicit:s2->s5',
      type: 'explicit',
      kind: 'follow-up',
      from: 's2',
      to: 's5',
      evidence: { qaIds: ['s5#1'], note: 'continued later' },
    },
    { id: 'auto:s1->s2', type: 'auto', from: 's1', to: 's2' },
    {
      id: 'manual:s2->s1',
      type: 'manual',
      from: 's2',
      to: 's1',
      label: 'Related work',
      note: 'manual link',
      createdAt: NOW - 2 * DAY,
      updatedAt: NOW - 2 * DAY,
    },
    {
      id: 'manual:s1->ghost',
      type: 'manual',
      from: 's1',
      to: 'ghost',
      label: 'Ghost link',
      note: '',
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'manual:s4->s1',
      type: 'manual',
      from: 's4',
      to: 's1',
      label: 'Excluded link',
      note: '',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]

  const topics = [
    {
      id: 't-deploy',
      name: 'Deployment',
      aliases: ['Release  Rollout', '上线'],
      description: 'Shipping things',
      sessionIds: ['s1', 's2'],
      qaCount: 2,
    },
    {
      id: 't-unused',
      name: 'Unused Topic',
      aliases: ['Ghost'],
      description: 'No graph session references this topic',
      sessionIds: ['s4'],
      qaCount: 0,
    },
    {
      id: 't-budget',
      name: 'Budget',
      aliases: ['Finance', '费用'],
      description: 'Money matters',
      sessionIds: ['s1'],
      qaCount: 1,
    },
    {
      id: 't-roadmap',
      name: 'Roadmap',
      aliases: ['Plan 2026'],
      description: 'Future work',
      sessionIds: ['s5'],
      qaCount: 1,
    },
  ]

  const topicEdges = [
    { id: 'topic:s1->t-deploy', type: 'topic', from: 's1', to: 't-deploy' },
    { id: 'topic:s2->t-deploy', type: 'topic', from: 's2', to: 't-deploy' },
    { id: 'topic:s1->t-budget', type: 'topic', from: 's1', to: 't-budget' },
    { id: 'topic:s5->t-roadmap', type: 'topic', from: 's5', to: 't-roadmap' },
  ]

  return {
    generatedAt: NOW,
    model: { available: true, provider: 'test', model: 'test-model' },
    job: null,
    warnings: [],
    sessions: [s1, s2, s3, s4, s5],
    graph: {
      sessions: graphSessions,
      topics,
      sessionEdges,
      ignoredSharedEdges: [],
      topicEdges,
    },
  }
}

function makeHostSnapshot() {
  const qa = (sessionId, turn, summary, topicIds) => ({
    id: `${sessionId}#${turn}`,
    turn,
    summary,
    topicIds,
    contentHash: `hash-${sessionId}-${turn}`,
    generatedWith: 'test-model',
    truncated: false,
    questionMessageIds: [`${sessionId}-q${turn}`],
    answerMessageId: `${sessionId}-a${turn}`,
    questionSeqs: [turn * 2 - 1],
    answerSeq: turn * 2,
    createdAt: turn,
    updatedAt: turn + 1,
  })

  const record = (sessionId, extra = {}) => ({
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

  const catalogRow = (id, extra = {}) => ({
    id,
    title: `Host ${id}`,
    workspaceId: 'ws-1',
    workspaceName: 'Workspace One',
    archived: false,
    kind: 'local',
    createdAt: NOW - 30 * DAY,
    updatedAt: NOW - 1 * DAY,
    excluded: false,
    ...extra,
  })

  const catalog = [
    catalogRow('s1', { title: 'Alpha Host Session', updatedAt: NOW - 1 * DAY }),
    catalogRow('s2', {
      title: 'Beta Host Session',
      workspaceId: null,
      workspaceName: '',
      kind: 'cloud',
      updatedAt: NOW - 2 * DAY,
    }),
    catalogRow('s3', {
      title: 'Gamma Host Session',
      workspaceId: 'ws-2',
      workspaceName: 'Workspace Two',
      updatedAt: NOW - 20 * DAY,
    }),
    catalogRow('s4', { title: 'Delta Host Excluded', updatedAt: NOW - 3 * DAY }),
    catalogRow('s5', { title: 'Epsilon Host Unindexed', updatedAt: NOW - 5 * DAY }),
    catalogRow('s6', {
      title: 'Zeta Host Archived',
      archived: true,
      workspaceId: 'ws-2',
      workspaceName: 'Workspace Two',
      updatedAt: NOW - 200 * DAY,
    }),
  ]

  const data = {
    version: STORE_VERSION,
    topics: {
      't-alpha': {
        id: 't-alpha',
        name: 'Alpha Topic',
        key: 'alpha topic',
        aliases: ['Release  2026'],
        description: 'alpha',
        createdAt: 1,
        updatedAt: 1,
      },
      't-beta': {
        id: 't-beta',
        name: 'Beta Topic',
        key: 'beta topic',
        aliases: [],
        description: 'beta',
        createdAt: 1,
        updatedAt: 1,
      },
      't-gamma': {
        id: 't-gamma',
        name: 'Gamma Topic',
        key: 'gamma topic',
        aliases: [],
        description: 'gamma',
        createdAt: 1,
        updatedAt: 1,
      },
      't-shared': {
        id: 't-shared',
        name: 'Shared Topic',
        key: 'shared topic',
        aliases: ['Common Alias'],
        description: 'shared',
        createdAt: 1,
        updatedAt: 1,
      },
    },
    sessions: {
      s1: record('s1', {
        qa: [qa('s1', 1, 'Host summary shared rollout', ['t-shared', 't-alpha'])],
        explicitEdges: [
          {
            id: 'explicit:s1->s3',
            type: 'explicit',
            kind: 'subagent',
            from: 's1',
            to: 's3',
            evidence: { child: 's3' },
          },
        ],
      }),
      s2: record('s2', {
        qa: [qa('s2', 1, 'Host summary shared beta', ['t-shared', 't-beta'])],
        skipped: [
          { turn: 2, reason: 'no-answer', questionMessageIds: ['s2-q2'], answerMessageId: null },
        ],
      }),
      s3: record('s3', { qa: [qa('s3', 1, 'Host summary gamma', ['t-gamma'])] }),
      s4: record('s4', { qa: [qa('s4', 1, 'Excluded summary unique', ['t-gamma'])] }),
      s6: record('s6', { qa: [qa('s6', 1, 'Host summary archived', ['t-gamma'])] }),
    },
    manualEdges: [
      {
        id: 'manual:s2->s3',
        from: 's2',
        to: 's3',
        label: 'Cross link',
        note: 'synthetic manual edge',
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'manual:s1->s4',
        from: 's1',
        to: 's4',
        label: 'Excluded link',
        note: '',
        createdAt: 100,
        updatedAt: 200,
      },
    ],
    ignoredSharedPairs: [],
    excludedSessionIds: ['s4'],
  }

  return buildGraphSnapshot({ data, catalog, now: NOW })
}

test('normalizeFilters fills defaults with fresh objects and does not mutate its input', () => {
  assert.deepEqual(DEFAULT_FILTERS, DEFAULT_VIEW_FILTERS)

  const input = { archive: 'all', edgeTypes: { shared: false } }
  const inputBefore = clone(input)
  const normalized = normalizeFilters(input)
  assert.deepEqual(normalized, {
    sessionId: 'all',
    workspaceId: 'all',
    archive: 'all',
    kind: 'all',
    timeRange: 'all',
    edgeTypes: { shared: false, explicit: true, manual: true },
  })
  assert.deepEqual(input, inputBefore)
  assert.notEqual(normalized, input)
  assert.notEqual(normalized.edgeTypes, input.edgeTypes)

  normalized.archive = 'active'
  normalized.edgeTypes.shared = true
  assert.equal(input.archive, 'all')
  assert.equal(input.edgeTypes.shared, false)

  const defaults = normalizeFilters()
  assert.deepEqual(defaults, DEFAULT_VIEW_FILTERS)
  assert.notEqual(defaults, DEFAULT_FILTERS)
  assert.notEqual(defaults.edgeTypes, DEFAULT_FILTERS.edgeTypes)
  assert.deepEqual(normalizeFilters({ workspaceId: 'ws-2', kind: 'cloud', timeRange: '7d' }), {
    sessionId: 'all',
    workspaceId: 'ws-2',
    archive: 'active',
    kind: 'cloud',
    timeRange: '7d',
    edgeTypes: { shared: true, explicit: true, manual: true },
  })
  assert.deepEqual(normalizeFilters({ edgeTypes: { explicit: false, manual: false } }).edgeTypes, {
    shared: true,
    explicit: false,
    manual: false,
  })
  assert.equal(normalizeFilters({ sessionId: '' }).sessionId, 'all')
  assert.equal(normalizeFilters({ sessionId: 's1' }).sessionId, 's1')
  assert.equal(normalizeFilters({ sessionId: null }).sessionId, 'all')
  assert.deepEqual(DEFAULT_FILTERS, DEFAULT_VIEW_FILTERS)
})

test('normalizeFilters carries unknown boolean edge-type switches and ignores non-boolean ones', () => {
  const normalized = normalizeFilters({
    edgeTypes: { auto: true, custom: false, shared: 'no', explicit: 1, manual: false },
  })
  assert.deepEqual(normalized.edgeTypes, {
    shared: true,
    explicit: true,
    manual: false,
    auto: true,
    custom: false,
  })
})

test('normalizeSearchText applies NFKC, lowercasing and whitespace collapsing', () => {
  assert.equal(normalizeSearchText('  Hello   WORLD  '), 'hello world')
  assert.equal(normalizeSearchText('ＡＢＣ　１２３'), 'abc 123')
  assert.equal(normalizeSearchText('Ｒｅｌｅａｓｅ　Ｒｏｌｌｏｕｔ'), 'release rollout')
  assert.equal(normalizeSearchText('A\t\nB'), 'a b')
  assert.equal(normalizeSearchText('e\u0301'), 'é')
  assert.equal(normalizeSearchText(null), '')
  assert.equal(normalizeSearchText(undefined), '')
  assert.equal(normalizeSearchText(' \t\n '), '')
  assert.equal(normalizeSearchText(2026), '2026')
})

test('applyBaseFilters enforces archive, workspace and kind filters', () => {
  const active = { archived: false, workspaceId: 'ws-1', kind: 'local', updatedAt: NOW - 5 * DAY }
  const archived = { ...active, archived: true }
  assert.equal(applyBaseFilters(active, {}), true)
  assert.equal(applyBaseFilters(active, undefined), true)
  assert.equal(applyBaseFilters(active, null), true)
  assert.equal(applyBaseFilters(active, { archive: 'all' }), true)
  assert.equal(applyBaseFilters(active, { archive: 'archived' }), false)
  assert.equal(applyBaseFilters(archived, {}), false)
  assert.equal(applyBaseFilters(archived, { archive: 'active' }), false)
  assert.equal(applyBaseFilters(archived, { archive: 'archived' }), true)
  assert.equal(applyBaseFilters(archived, { archive: 'all' }), true)
  assert.equal(applyBaseFilters(active, { archive: 'unexpected' }), true)
  assert.equal(applyBaseFilters(archived, { archive: 'unexpected' }), false)

  assert.equal(applyBaseFilters(active, { workspaceId: 'ws-1' }), true)
  assert.equal(applyBaseFilters(active, { workspaceId: 'ws-2' }), false)
  assert.equal(applyBaseFilters(active, { workspaceId: 'all' }), true)
  assert.equal(applyBaseFilters(active, { workspaceId: undefined }), true)
  assert.equal(applyBaseFilters({ ...active, workspaceId: null }, { workspaceId: null }), true)
  assert.equal(applyBaseFilters(active, { workspaceId: null }), false)
  assert.equal(applyBaseFilters(active, { kind: 'local' }), true)
  assert.equal(applyBaseFilters(active, { kind: 'cloud' }), false)
  assert.equal(applyBaseFilters(active, { workspaceId: 'ws-1', kind: 'local', archive: 'all' }), true)
  assert.equal(applyBaseFilters(active, { workspaceId: 'ws-1', kind: 'cloud', archive: 'all' }), false)
  assert.equal(applyBaseFilters(null, {}), false)
})

test('applyBaseFilters enforces known time ranges using numeric updatedAt and a fixed now', () => {
  const session = { archived: false, workspaceId: 'ws-1', kind: 'local', updatedAt: NOW - 5 * DAY }
  assert.equal(applyBaseFilters(session, { timeRange: '7d' }, NOW), true)
  assert.equal(applyBaseFilters(session, { timeRange: '30d' }, NOW), true)
  assert.equal(applyBaseFilters(session, { timeRange: '90d' }, NOW), true)
  assert.equal(applyBaseFilters(session, { timeRange: 'all' }, NOW), true)
  assert.equal(applyBaseFilters(session, { timeRange: undefined }, NOW), true)

  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 8 * DAY }, { timeRange: '7d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 31 * DAY }, { timeRange: '30d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 91 * DAY }, { timeRange: '90d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 7 * DAY }, { timeRange: '7d' }, NOW), true)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 7 * DAY - 1 }, { timeRange: '7d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 30 * DAY }, { timeRange: '30d' }, NOW), true)
  assert.equal(applyBaseFilters({ ...session, updatedAt: NOW - 90 * DAY }, { timeRange: '90d' }, NOW), true)

  assert.equal(applyBaseFilters({ ...session, updatedAt: undefined }, { timeRange: '7d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: undefined }, { timeRange: 'all' }, NOW), true)
  assert.equal(applyBaseFilters({ ...session, updatedAt: String(NOW) }, { timeRange: '7d' }, NOW), false)
  assert.equal(applyBaseFilters({ ...session, updatedAt: Number.NaN }, { timeRange: '7d' }, NOW), false)
  assert.equal(applyBaseFilters(session, { timeRange: '1y' }, NOW), false)
  assert.equal(applyBaseFilters(session, { timeRange: '7d', workspaceId: 'ws-2' }, NOW), false)
  assert.equal(applyBaseFilters(session, { timeRange: '7d', archive: 'archived' }, NOW), false)
})

test('sessionMatchesSearch checks title, workspace, QA summaries, referenced topics and original hits', () => {
  const session = {
    id: 'x1',
    title: 'Topic Graph Notes',
    workspaceName: 'Research Lab',
    topicIds: ['t-alpha'],
    qa: [
      { summary: 'Discussed Deployment  Pipeline', topicIds: ['t-beta'] },
      null,
    ],
  }
  const topicById = {
    't-alpha': { name: 'Alpha', aliases: ['ＡＬＰＨＡ  Alias'] },
    't-beta': { name: 'Beta', aliases: [] },
    't-unused': { name: 'Gamma', aliases: ['Hidden'] },
  }
  assert.equal(sessionMatchesSearch(session, '', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, '   \t ', null, null), true)
  assert.equal(sessionMatchesSearch(session, 'topic graph', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, 'research', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, 'deployment pipeline', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, 'alpha alias', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, 'beta', topicById, null), true)
  assert.equal(sessionMatchesSearch(session, 'gamma', topicById, null), false)
  assert.equal(sessionMatchesSearch(session, 'hidden', topicById, null), false)
  assert.equal(sessionMatchesSearch(session, 'nothing-matches', topicById, null), false)
  assert.equal(sessionMatchesSearch(session, 'nothing-matches', topicById, { x1: ['x1#1'] }), true)
  assert.equal(sessionMatchesSearch(session, 'nothing-matches', topicById, { x1: [] }), false)
  assert.equal(sessionMatchesSearch(session, 'nothing-matches', topicById, null), false)

  const topicMap = new Map(Object.entries(topicById))
  assert.equal(sessionMatchesSearch(session, 'alpha alias', topicMap, null), true)
  assert.equal(sessionMatchesSearch(session, 'beta', topicMap, null), true)
  assert.equal(sessionMatchesSearch(session, 'gamma', topicMap, null), false)
})

test('sessionMatchesSearch tolerates missing fields and ignores unknown topic ids', () => {
  const topicById = new Map([['t-known', { name: 'Known', aliases: ['Known Alias'] }]])
  const session = {
    id: 's9',
    title: 'Plain Title',
    workspaceName: 'Plain Workspace',
    topicIds: ['t-missing', null],
    qa: [
      { summary: 'Summary without topics' },
      { summary: 'Summary with missing topic', topicIds: ['t-missing-2'] },
      'not-an-object',
    ],
  }
  assert.equal(sessionMatchesSearch(session, 'unknown', topicById, {}), false)
  assert.equal(sessionMatchesSearch(session, 'known', topicById, {}), false)
  assert.equal(sessionMatchesSearch(session, 'plain', topicById, {}), true)
  assert.equal(sessionMatchesSearch(session, 'plain workspace', topicById, {}), true)
  assert.equal(sessionMatchesSearch(session, 'summary with missing', topicById, {}), true)
  assert.equal(sessionMatchesSearch({ id: 's9', title: 'Solo' }, 'known', topicById, undefined), false)
  assert.equal(
    sessionMatchesSearch({ id: 's9', title: 'Solo', qa: 'not-an-array', topicIds: null }, 'solo', topicById, null),
    true,
  )
  assert.equal(sessionMatchesSearch(null, 'anything', topicById, {}), false)
  assert.equal(
    sessionMatchesSearch(
      { id: 's9', topicIds: ['t-known'] },
      'known alias',
      { 't-known': { name: 'Known', aliases: ['Known Alias'] } },
      {},
    ),
    true,
  )
})

test('sessionMatchesSearch on a catalog-only row uses only the fields that row has', () => {
  const topicById = new Map([['t-deploy', { name: 'Deployment', aliases: ['Release Rollout'] }]])
  const row = {
    id: 's3',
    title: 'Gamma Notes',
    workspaceName: 'Studio One',
    archived: false,
    workspaceId: 'ws-1',
    kind: 'local',
    updatedAt: NOW,
    excluded: false,
    hasGraphData: false,
  }
  assert.equal(sessionMatchesSearch(row, 'gamma', topicById, {}), true)
  assert.equal(sessionMatchesSearch(row, 'studio one', topicById, {}), true)
  assert.equal(sessionMatchesSearch(row, 'deployment', topicById, {}), false)
  assert.equal(sessionMatchesSearch(row, 'release rollout', topicById, {}), false)
})

test('buildView applies default filters and preserves host and catalog order', () => {
  const snapshot = makeSnapshot()
  const view = buildView(snapshot, undefined, undefined, undefined, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(view.listSessions), ['s1', 's2', 's3', 's4'])
  assert.deepEqual(view.visibleSessionIds, ['s2', 's1'])
  assert.deepEqual(ids(view.sessionEdges), ['shared:s1|s2', 'manual:s2->s1'])
  assert.deepEqual(ids(view.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(view.visibleTopicIds, ['t-deploy', 't-budget'])
  assert.deepEqual(ids(view.topicEdges), [
    'topic:s1->t-deploy',
    'topic:s2->t-deploy',
    'topic:s1->t-budget',
  ])
  assert.deepEqual(view.filters, DEFAULT_VIEW_FILTERS)
  assert.equal(view.query, '')

  // The graph is the Host's graph only: no excluded and no unindexed catalog rows.
  assert.ok(!view.graphSessions.some(session => session.id === 's4' || session.id === 's3'))
  // The catalog list keeps excluded rows so the page can restore them.
  assert.ok(view.listSessions.some(row => row.id === 's4' && row.excluded === true))
  // Hidden endpoints and unknown edge types are gone from the default view.
  const hiddenEdgeIds = [
    'explicit:s2->s5',
    'auto:s1->s2',
    'manual:s1->ghost',
    'manual:s4->s1',
  ]
  for (const hiddenId of hiddenEdgeIds) {
    assert.ok(!view.sessionEdges.some(edge => edge.id === hiddenId), hiddenId)
  }

  assert.deepEqual(JSON.parse(JSON.stringify(view)), view)
  assert.deepEqual(DEFAULT_FILTERS, DEFAULT_VIEW_FILTERS)
})

test('buildView archive all includes archived sessions and their graph data', () => {
  const view = buildView(makeSnapshot(), { archive: 'all' }, '', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s2', 's1', 's5'])
  assert.deepEqual(ids(view.listSessions), ['s1', 's2', 's3', 's4', 's5'])
  assert.deepEqual(view.visibleSessionIds, ['s2', 's1', 's5'])
  assert.deepEqual(ids(view.sessionEdges), ['shared:s1|s2', 'explicit:s2->s5', 'manual:s2->s1'])
  assert.deepEqual(ids(view.topics), ['t-deploy', 't-budget', 't-roadmap'])
  assert.deepEqual(view.visibleTopicIds, ['t-deploy', 't-budget', 't-roadmap'])
  assert.deepEqual(ids(view.topicEdges), [
    'topic:s1->t-deploy',
    'topic:s2->t-deploy',
    'topic:s1->t-budget',
    'topic:s5->t-roadmap',
  ])
})

test('buildView archive archived keeps only archived sessions', () => {
  const view = buildView(makeSnapshot(), { archive: 'archived' }, '', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s5'])
  assert.deepEqual(ids(view.listSessions), ['s5'])
  assert.deepEqual(view.visibleSessionIds, ['s5'])
  assert.deepEqual(view.sessionEdges, [])
  assert.deepEqual(ids(view.topics), ['t-roadmap'])
  assert.deepEqual(view.visibleTopicIds, ['t-roadmap'])
  assert.deepEqual(ids(view.topicEdges), ['topic:s5->t-roadmap'])
})

test('buildView treats unknown archive values as active', () => {
  const view = buildView(makeSnapshot(), { archive: 'bogus' }, '', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(view.listSessions), ['s1', 's2', 's3', 's4'])
  assert.deepEqual(view.visibleSessionIds, ['s2', 's1'])
})

test('buildView filters by workspace on both graph sessions and catalog rows', () => {
  const snapshot = makeSnapshot()
  const ws1 = buildView(snapshot, { workspaceId: 'ws-1' }, '', {}, { now: NOW })
  assert.deepEqual(ids(ws1.graphSessions), ['s1'])
  assert.deepEqual(ids(ws1.listSessions), ['s1', 's3'])
  assert.deepEqual(ws1.visibleSessionIds, ['s1'])
  assert.deepEqual(ws1.sessionEdges, [])
  assert.deepEqual(ids(ws1.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ws1.visibleTopicIds, ['t-deploy', 't-budget'])
  assert.deepEqual(ids(ws1.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])

  const ws2 = buildView(snapshot, { workspaceId: 'ws-2' }, '', {}, { now: NOW })
  assert.deepEqual(ids(ws2.graphSessions), ['s2'])
  assert.deepEqual(ids(ws2.listSessions), ['s2', 's4'])
  assert.deepEqual(ws2.visibleSessionIds, ['s2'])
  assert.deepEqual(ws2.sessionEdges, [])
  assert.deepEqual(ids(ws2.topics), ['t-deploy'])
  assert.deepEqual(ws2.visibleTopicIds, ['t-deploy'])
  assert.deepEqual(ids(ws2.topicEdges), ['topic:s2->t-deploy'])
})

test('buildView filters to one session on both graph sessions and catalog rows', () => {
  const snapshot = makeSnapshot()
  const filtered = buildView(snapshot, { sessionId: 's1' }, '', {}, { now: NOW })
  assert.deepEqual(ids(filtered.graphSessions), ['s1'])
  assert.deepEqual(ids(filtered.listSessions), ['s1'])
  assert.deepEqual(filtered.visibleSessionIds, ['s1'])
  assert.deepEqual(filtered.sessionEdges, [])
  assert.deepEqual(ids(filtered.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(filtered.visibleTopicIds, ['t-deploy', 't-budget'])
  assert.deepEqual(ids(filtered.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])

  const unindexed = buildView(snapshot, { sessionId: 's3' }, '', {}, { now: NOW })
  assert.deepEqual(unindexed.graphSessions, [])
  assert.deepEqual(ids(unindexed.listSessions), ['s3'])
  assert.deepEqual(unindexed.topics, [])
  assert.deepEqual(unindexed.sessionEdges, [])

  const mismatch = buildView(
    snapshot,
    { sessionId: 's1', workspaceId: 'ws-2' },
    '',
    {},
    { now: NOW },
  )
  assert.deepEqual(mismatch.graphSessions, [])
  assert.deepEqual(mismatch.listSessions, [])
})

test('buildView filters by kind on both graph sessions and catalog rows', () => {
  const snapshot = makeSnapshot()
  const local = buildView(snapshot, { kind: 'local' }, '', {}, { now: NOW })
  assert.deepEqual(ids(local.graphSessions), ['s1'])
  assert.deepEqual(ids(local.listSessions), ['s1', 's3'])
  assert.deepEqual(local.sessionEdges, [])
  assert.deepEqual(ids(local.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(local.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])

  const cloud = buildView(snapshot, { kind: 'cloud' }, '', {}, { now: NOW })
  assert.deepEqual(ids(cloud.graphSessions), ['s2'])
  assert.deepEqual(ids(cloud.listSessions), ['s2', 's4'])
  assert.deepEqual(cloud.sessionEdges, [])
  assert.deepEqual(ids(cloud.topics), ['t-deploy'])
  assert.deepEqual(ids(cloud.topicEdges), ['topic:s2->t-deploy'])
})

test('buildView timeRange filters use the fixed now for 7d, 30d and 90d', () => {
  const snapshot = makeSnapshot()

  const week = buildView(snapshot, { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(ids(week.graphSessions), ['s1'])
  assert.deepEqual(ids(week.listSessions), ['s1', 's4'])
  assert.deepEqual(week.visibleSessionIds, ['s1'])
  assert.deepEqual(week.sessionEdges, [])
  assert.deepEqual(ids(week.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(week.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])

  const month = buildView(snapshot, { timeRange: '30d' }, '', {}, { now: NOW })
  assert.deepEqual(ids(month.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(month.listSessions), ['s1', 's2', 's4'])
  assert.deepEqual(month.visibleSessionIds, ['s2', 's1'])
  assert.deepEqual(ids(month.sessionEdges), ['shared:s1|s2', 'manual:s2->s1'])
  assert.deepEqual(ids(month.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(month.topicEdges), [
    'topic:s1->t-deploy',
    'topic:s2->t-deploy',
    'topic:s1->t-budget',
  ])

  const quarter = buildView(snapshot, { timeRange: '90d' }, '', {}, { now: NOW })
  assert.deepEqual(ids(quarter.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(quarter.listSessions), ['s1', 's2', 's3', 's4'])
  assert.deepEqual(ids(quarter.sessionEdges), ['shared:s1|s2', 'manual:s2->s1'])
  assert.deepEqual(ids(quarter.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(quarter.topicEdges), [
    'topic:s1->t-deploy',
    'topic:s2->t-deploy',
    'topic:s1->t-budget',
  ])

  const combined = buildView(snapshot, { workspaceId: 'ws-2', timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(combined.graphSessions, [])
  assert.deepEqual(ids(combined.listSessions), ['s4'])
  assert.deepEqual(combined.sessionEdges, [])
  assert.deepEqual(combined.topics, [])
  assert.deepEqual(combined.topicEdges, [])
  assert.deepEqual(combined.visibleSessionIds, [])
  assert.deepEqual(combined.visibleTopicIds, [])
})

test('buildView timeRange rejects old, unknown and non-numeric timestamps at the boundary', () => {
  const minimalSnapshot = updatedAt => {
    const fields = {
      id: 'edge',
      title: 'Edge Case',
      workspaceId: 'ws-1',
      workspaceName: 'Studio One',
      archived: false,
      kind: 'local',
      createdAt: NOW - 10 * DAY,
      updatedAt,
      excluded: false,
      status: 'indexed',
      stale: false,
      hasGraphData: true,
      qaCount: 0,
    }
    return {
      sessions: [fields],
      graph: {
        sessions: [{ ...fields, qa: [], skipped: [], topicIds: [] }],
        topics: [],
        sessionEdges: [],
        topicEdges: [],
      },
    }
  }

  const atBoundary = buildView(minimalSnapshot(NOW - 7 * DAY), { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(ids(atBoundary.graphSessions), ['edge'])
  assert.deepEqual(ids(atBoundary.listSessions), ['edge'])

  const justOutside = buildView(minimalSnapshot(NOW - 7 * DAY - 1), { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(justOutside.graphSessions, [])
  assert.deepEqual(justOutside.listSessions, [])

  const missing = minimalSnapshot(undefined)
  const missingWeek = buildView(missing, { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(missingWeek.graphSessions, [])
  assert.deepEqual(missingWeek.listSessions, [])
  const missingAll = buildView(missing, { timeRange: 'all' }, '', {}, { now: NOW })
  assert.deepEqual(ids(missingAll.graphSessions), ['edge'])
  assert.deepEqual(ids(missingAll.listSessions), ['edge'])

  const stringTime = buildView(minimalSnapshot(String(NOW)), { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(stringTime.graphSessions, [])
  assert.deepEqual(stringTime.listSessions, [])

  const unknownRange = buildView(minimalSnapshot(NOW), { timeRange: '1y' }, '', {}, { now: NOW })
  assert.deepEqual(unknownRange.graphSessions, [])
  assert.deepEqual(unknownRange.listSessions, [])
})

test('buildView search matches titles and workspaces with normalized text', () => {
  const snapshot = makeSnapshot()

  const title = buildView(snapshot, {}, '  ＡＬＰＨＡ   Project ', {}, { now: NOW })
  assert.deepEqual(ids(title.graphSessions), ['s1'])
  assert.deepEqual(ids(title.listSessions), ['s1'])
  assert.deepEqual(title.visibleSessionIds, ['s1'])
  assert.deepEqual(ids(title.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(title.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])
  assert.deepEqual(title.sessionEdges, [])
  assert.equal(title.query, 'alpha project')

  const workspace = buildView(snapshot, {}, '  STUDIO   one ', {}, { now: NOW })
  assert.deepEqual(ids(workspace.graphSessions), ['s1'])
  assert.deepEqual(ids(workspace.listSessions), ['s1', 's3'])
  assert.deepEqual(workspace.visibleSessionIds, ['s1'])
  assert.deepEqual(ids(workspace.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(workspace.sessionEdges, [])
  assert.equal(workspace.query, 'studio one')

  const lab = buildView(snapshot, {}, 'lab two', {}, { now: NOW })
  assert.deepEqual(ids(lab.graphSessions), ['s2'])
  assert.deepEqual(ids(lab.listSessions), ['s2', 's4'])
  assert.deepEqual(lab.visibleSessionIds, ['s2'])
  assert.deepEqual(ids(lab.topics), ['t-deploy'])
  assert.deepEqual(ids(lab.topicEdges), ['topic:s2->t-deploy'])

  const nullMatches = buildView(snapshot, {}, 'alpha', null, { now: NOW })
  assert.deepEqual(ids(nullMatches.listSessions), ['s1'])
})

test('buildView search matches QA summaries, topic names and topic aliases', () => {
  const snapshot = makeSnapshot()

  const summary = buildView(snapshot, {}, 'checklist', {}, { now: NOW })
  assert.deepEqual(ids(summary.graphSessions), ['s2'])
  assert.deepEqual(ids(summary.listSessions), ['s2'])
  assert.deepEqual(summary.visibleSessionIds, ['s2'])
  assert.deepEqual(summary.sessionEdges, [])
  assert.deepEqual(ids(summary.topics), ['t-deploy'])
  assert.deepEqual(ids(summary.topicEdges), ['topic:s2->t-deploy'])

  const spending = buildView(snapshot, {}, 'SPENDING   review', {}, { now: NOW })
  assert.deepEqual(ids(spending.graphSessions), ['s1'])
  assert.deepEqual(ids(spending.listSessions), ['s1'])
  assert.deepEqual(ids(spending.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(spending.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])

  // "budget" appears only in the topic name, not in s1's title, workspace or QA summaries.
  const topicName = buildView(snapshot, {}, 'budget', {}, { now: NOW })
  assert.deepEqual(ids(topicName.graphSessions), ['s1'])
  assert.deepEqual(ids(topicName.listSessions), ['s1'])

  const deployment = buildView(snapshot, {}, 'Deployment', {}, { now: NOW })
  assert.deepEqual(ids(deployment.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(deployment.listSessions), ['s1', 's2'])

  for (const query of ['release   rollout', 'Ｒｅｌｅａｓｅ　Ｒｏｌｌｏｕｔ']) {
    const alias = buildView(snapshot, {}, query, {}, { now: NOW })
    assert.deepEqual(ids(alias.graphSessions), ['s2', 's1'], `graph for ${query}`)
    assert.deepEqual(ids(alias.listSessions), ['s1', 's2'], `list for ${query}`)
  }

  for (const query of ['finance', '费用']) {
    const alias = buildView(snapshot, {}, query, {}, { now: NOW })
    assert.deepEqual(ids(alias.graphSessions), ['s1'], `graph for ${query}`)
    assert.deepEqual(ids(alias.listSessions), ['s1'], `list for ${query}`)
  }
})

test('buildView search uses originalMatches from the supplied plain map', () => {
  const snapshot = makeSnapshot()

  const original = buildView(snapshot, {}, 'quantum', { s1: ['s1#2'] }, { now: NOW })
  assert.deepEqual(ids(original.graphSessions), ['s1'])
  assert.deepEqual(ids(original.listSessions), ['s1'])
  assert.deepEqual(original.visibleSessionIds, ['s1'])
  assert.deepEqual(original.sessionEdges, [])
  assert.deepEqual(ids(original.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(original.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])
  assert.equal(original.query, 'quantum')

  const emptyHits = buildView(snapshot, {}, 'quantum', { s1: [], s2: [] }, { now: NOW })
  assert.deepEqual(emptyHits.graphSessions, [])
  assert.deepEqual(emptyHits.listSessions, [])

  const other = buildView(snapshot, {}, 'opaque-token', { s2: ['s2#9'] }, { now: NOW })
  assert.deepEqual(ids(other.graphSessions), ['s2'])
  assert.deepEqual(ids(other.listSessions), ['s2'])
  assert.deepEqual(ids(other.topics), ['t-deploy'])
  assert.deepEqual(ids(other.topicEdges), ['topic:s2->t-deploy'])
})

test('buildView search matches unindexed and excluded catalog rows by title or workspace only', () => {
  const snapshot = makeSnapshot()

  const gamma = buildView(snapshot, {}, 'gamma', {}, { now: NOW })
  assert.deepEqual(gamma.graphSessions, [])
  assert.deepEqual(ids(gamma.listSessions), ['s3'])
  assert.deepEqual(gamma.visibleSessionIds, [])
  assert.deepEqual(gamma.sessionEdges, [])
  assert.deepEqual(gamma.topics, [])
  assert.deepEqual(gamma.topicEdges, [])
  assert.deepEqual(gamma.visibleTopicIds, [])

  const excluded = buildView(snapshot, {}, 'delta excluded', {}, { now: NOW })
  assert.deepEqual(excluded.graphSessions, [])
  assert.deepEqual(ids(excluded.listSessions), ['s4'])

  // s3 and s4 have no graph session, so graph-only data such as a QA summary
  // can only match through s2, the one session that actually has it.
  const summaryOnly = buildView(snapshot, {}, 'checklist', {}, { now: NOW })
  assert.deepEqual(ids(summaryOnly.listSessions), ['s2'])
  assert.deepEqual(summaryOnly.visibleSessionIds, ['s2'])
})

test('buildView returns empty collections when nothing matches', () => {
  const view = buildView(makeSnapshot(), {}, 'zzz-no-such-thing', {}, { now: NOW })
  assert.deepEqual(view.graphSessions, [])
  assert.deepEqual(view.sessionEdges, [])
  assert.deepEqual(view.topics, [])
  assert.deepEqual(view.topicEdges, [])
  assert.deepEqual(view.listSessions, [])
  assert.deepEqual(view.visibleSessionIds, [])
  assert.deepEqual(view.visibleTopicIds, [])
  assert.deepEqual(view.filters, DEFAULT_VIEW_FILTERS)
  assert.equal(view.query, 'zzz-no-such-thing')
})

test('buildView search ignores topics that no graph session references', () => {
  for (const query of ['ghost', 'unused topic']) {
    const view = buildView(makeSnapshot(), {}, query, {}, { now: NOW })
    assert.deepEqual(view.graphSessions, [], query)
    assert.deepEqual(view.listSessions, [], query)
    assert.deepEqual(view.topics, [], query)
    assert.deepEqual(view.topicEdges, [], query)
  }
})

test('buildView edgeTypes hide only matching edges and leave nodes in place', () => {
  const snapshot = makeSnapshot()

  const noShared = buildView(snapshot, { edgeTypes: { shared: false } }, '', {}, { now: NOW })
  assert.deepEqual(ids(noShared.graphSessions), ['s2', 's1'])
  assert.deepEqual(ids(noShared.sessionEdges), ['manual:s2->s1'])
  assert.deepEqual(ids(noShared.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(noShared.listSessions), ['s1', 's2', 's3', 's4'])

  const none = buildView(
    snapshot,
    { edgeTypes: { shared: false, explicit: false, manual: false } },
    '',
    {},
    { now: NOW },
  )
  assert.deepEqual(ids(none.graphSessions), ['s2', 's1'])
  assert.deepEqual(none.sessionEdges, [])
  assert.deepEqual(ids(none.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(none.listSessions), ['s1', 's2', 's3', 's4'])

  const explicitOnly = buildView(
    snapshot,
    { archive: 'all', edgeTypes: { shared: false, explicit: true, manual: false } },
    '',
    {},
    { now: NOW },
  )
  assert.deepEqual(ids(explicitOnly.graphSessions), ['s2', 's1', 's5'])
  assert.deepEqual(ids(explicitOnly.sessionEdges), ['explicit:s2->s5'])
})

test('buildView shows unknown edge types only when explicitly enabled as true', () => {
  const snapshot = makeSnapshot()

  const defaults = buildView(snapshot, {}, '', {}, { now: NOW })
  assert.ok(!defaults.sessionEdges.some(edge => edge.type === 'auto'))

  const enabled = buildView(snapshot, { edgeTypes: { auto: true } }, '', {}, { now: NOW })
  assert.deepEqual(ids(enabled.sessionEdges), ['shared:s1|s2', 'auto:s1->s2', 'manual:s2->s1'])
  assert.deepEqual(ids(enabled.graphSessions), ['s2', 's1'])

  const disabled = buildView(snapshot, { edgeTypes: { auto: false } }, '', {}, { now: NOW })
  assert.ok(!disabled.sessionEdges.some(edge => edge.type === 'auto'))
  assert.deepEqual(ids(disabled.sessionEdges), ['shared:s1|s2', 'manual:s2->s1'])
})

test('buildView hides edges whose endpoints are not visible graph sessions', () => {
  const view = buildView(makeSnapshot(), {}, '', {}, { now: NOW })
  assert.deepEqual(ids(view.sessionEdges), ['shared:s1|s2', 'manual:s2->s1'])
  assert.ok(!view.sessionEdges.some(edge => edge.to === 'ghost'))
  assert.ok(!view.sessionEdges.some(edge => edge.from === 's4'))
  assert.ok(!view.sessionEdges.some(edge => edge.to === 's5'))

  const narrowed = buildView(makeSnapshot(), {}, 'alpha project', {}, { now: NOW })
  assert.deepEqual(narrowed.sessionEdges, [])
})

test('buildView exposes only topics used by visible graph sessions and their edges', () => {
  const snapshot = makeSnapshot()

  const all = buildView(snapshot, { archive: 'all' }, '', {}, { now: NOW })
  assert.deepEqual(ids(all.topics), ['t-deploy', 't-budget', 't-roadmap'])
  assert.ok(!all.topics.some(topic => topic.id === 't-unused'))
  assert.deepEqual(all.visibleTopicIds, ['t-deploy', 't-budget', 't-roadmap'])
  assert.deepEqual(ids(all.topicEdges), [
    'topic:s1->t-deploy',
    'topic:s2->t-deploy',
    'topic:s1->t-budget',
    'topic:s5->t-roadmap',
  ])

  const s1Only = buildView(snapshot, {}, 'alpha project', {}, { now: NOW })
  assert.deepEqual(ids(s1Only.topics), ['t-deploy', 't-budget'])
  assert.deepEqual(ids(s1Only.topicEdges), ['topic:s1->t-deploy', 'topic:s1->t-budget'])
})

test('buildView ignores topic ids missing from graph.topics and their edges', () => {
  const snapshot = {
    sessions: [
      {
        id: 's1',
        title: 'Dangling Topic',
        workspaceId: 'ws',
        workspaceName: 'WS',
        archived: false,
        kind: 'local',
        updatedAt: NOW,
        excluded: false,
      },
    ],
    graph: {
      sessions: [
        {
          id: 's1',
          title: 'Dangling Topic',
          workspaceId: 'ws',
          workspaceName: 'WS',
          archived: false,
          kind: 'local',
          updatedAt: NOW,
          qa: [{ id: 's1#1', turn: 1, summary: 'Orphan summary', topicIds: ['t-missing'] }],
          skipped: [],
          topicIds: ['t-missing'],
          qaCount: 1,
        },
      ],
      topics: [],
      sessionEdges: [],
      topicEdges: [{ id: 'topic:s1->t-missing', type: 'topic', from: 's1', to: 't-missing' }],
    },
  }

  const view = buildView(snapshot, {}, '', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s1'])
  assert.deepEqual(ids(view.listSessions), ['s1'])
  assert.deepEqual(view.topics, [])
  assert.deepEqual(view.visibleTopicIds, [])
  assert.deepEqual(view.topicEdges, [])

  const searched = buildView(snapshot, {}, 'orphan', {}, { now: NOW })
  assert.deepEqual(ids(searched.graphSessions), ['s1'])
  assert.deepEqual(ids(searched.listSessions), ['s1'])
})

test('buildView does not mutate snapshot, filters, originalMatches or query inputs', () => {
  const snapshot = deepFreeze(makeSnapshot())
  const snapshotBefore = clone(snapshot)
  const filters = deepFreeze({
    workspaceId: 'ws-1',
    archive: 'all',
    kind: 'local',
    timeRange: '90d',
    edgeTypes: { shared: false, auto: true },
  })
  const filtersBefore = clone(filters)
  const originalMatches = deepFreeze({ s1: ['s1#1'], s3: [] })
  const matchesBefore = clone(originalMatches)

  const view = buildView(snapshot, filters, '  Alpha  ', originalMatches, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s1'])
  assert.deepEqual(ids(view.listSessions), ['s1'])
  assert.equal(view.query, 'alpha')
  assert.deepEqual(view.filters.edgeTypes, {
    shared: false,
    explicit: true,
    manual: true,
    auto: true,
  })
  assert.notEqual(view.filters, filters)
  assert.notEqual(view.filters.edgeTypes, filters.edgeTypes)

  assert.deepEqual(snapshot, snapshotBefore)
  assert.deepEqual(filters, filtersBefore)
  assert.deepEqual(originalMatches, matchesBefore)
})

test('buildView tolerates missing snapshot and graph fields', () => {
  const emptyViews = [
    buildView(undefined, {}, '', {}, { now: NOW }),
    buildView(null, undefined, null, null, { now: NOW }),
    buildView({}, undefined, undefined, undefined, { now: NOW }),
    buildView({ sessions: null, graph: {} }, {}, '', {}, { now: NOW }),
    buildView(
      { sessions: [], graph: { sessions: null, topics: null, sessionEdges: null, topicEdges: null } },
      {},
      '',
      {},
      { now: NOW },
    ),
  ]
  for (const view of emptyViews) {
    assert.deepEqual(view.graphSessions, [])
    assert.deepEqual(view.sessionEdges, [])
    assert.deepEqual(view.topics, [])
    assert.deepEqual(view.topicEdges, [])
    assert.deepEqual(view.listSessions, [])
    assert.deepEqual(view.visibleSessionIds, [])
    assert.deepEqual(view.visibleTopicIds, [])
    assert.equal(view.query, '')
    assert.deepEqual(view.filters, DEFAULT_VIEW_FILTERS)
  }
})

test('buildView tolerates graph sessions with missing qa, topicIds and edge types', () => {
  const snapshot = {
    sessions: [
      {
        id: 's1',
        title: 'Sparse Session',
        workspaceId: 'ws',
        workspaceName: 'WS',
        archived: false,
        kind: 'local',
        updatedAt: NOW,
        excluded: false,
      },
      {
        id: 's2',
        title: 'Other Sparse',
        workspaceId: 'ws',
        workspaceName: 'WS',
        archived: false,
        kind: 'local',
        updatedAt: NOW,
        excluded: false,
      },
    ],
    graph: {
      sessions: [
        {
          id: 's1',
          title: 'Sparse Session',
          workspaceId: 'ws',
          workspaceName: 'WS',
          archived: false,
          kind: 'local',
          updatedAt: NOW,
        },
        {
          id: 's2',
          title: 'Other Sparse',
          workspaceId: 'ws',
          workspaceName: 'WS',
          archived: false,
          kind: 'local',
          updatedAt: NOW,
          qa: null,
          topicIds: null,
        },
      ],
      topics: [],
      sessionEdges: [
        { id: 'no-type', from: 's1', to: 's2' },
        { id: 'null-type', type: null, from: 's1', to: 's2' },
        null,
      ],
      topicEdges: [null, { id: 'bad-topic-edge', from: 's1', to: 'missing' }],
    },
  }

  const view = buildView(snapshot, {}, 'sparse', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s1', 's2'])
  assert.deepEqual(ids(view.listSessions), ['s1', 's2'])
  assert.deepEqual(view.sessionEdges, [])
  assert.deepEqual(view.topics, [])
  assert.deepEqual(view.topicEdges, [])
  assert.deepEqual(view.visibleTopicIds, [])

  const miss = buildView(snapshot, {}, 'nothing-else', {}, { now: NOW })
  assert.deepEqual(miss.graphSessions, [])
  assert.deepEqual(miss.listSessions, [])
})

test('sessionMatchesSearch only counts actual non-empty arrays from originalMatches', () => {
  const session = { id: 's1', title: 'Plain Title', workspaceName: 'WS', topicIds: [], qa: [] }
  const topicById = new Map()

  // Strings, array-like objects and nested wrappers are not match lists.
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, { s1: 's1#1' }), false)
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, { s1: { 0: 's1#1', length: 1 } }), false)
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, { s1: { matches: ['s1#1'] } }), false)
  assert.equal(
    sessionMatchesSearch(session, 'needle', topicById, { matches: { s1: ['s1#1'] } }),
    false,
  )
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, { s1: ['s1#1'] }), true)
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, { s1: [] }), false)
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, new Map([['s1', ['s1#1']]])), true)
  assert.equal(sessionMatchesSearch(session, 'needle', topicById, new Map([['s1', 's1#1']])), false)

  // Even when a session id collides with the wrapper key, the wrapper object is
  // not itself an array of hits.
  const wrapperSession = { id: 'matches', title: 'Wrapper Session', workspaceName: 'WS' }
  assert.equal(
    sessionMatchesSearch(wrapperSession, 'needle', topicById, { matches: { matches: ['x#1'] } }),
    false,
  )

  const snapshot = makeSnapshot()
  const wrapperAsMatches = buildView(
    snapshot,
    {},
    'quantum',
    { matches: { s1: ['s1#2'] } },
    { now: NOW },
  )
  assert.deepEqual(wrapperAsMatches.graphSessions, [])
  assert.deepEqual(wrapperAsMatches.listSessions, [])
  const properMap = buildView(snapshot, {}, 'quantum', { s1: ['s1#2'] }, { now: NOW })
  assert.deepEqual(ids(properMap.graphSessions), ['s1'])
  assert.deepEqual(ids(properMap.listSessions), ['s1'])
})

test('buildView treats null and non-object options as an empty options object', () => {
  const snapshot = makeSnapshot()
  const expected = buildView(snapshot, { archive: 'all' }, '', {}, { now: NOW })
  for (const options of [null, undefined, 0, 42, 'options', true, () => {}]) {
    const view = buildView(snapshot, { archive: 'all' }, '', {}, options)
    const label = String(options)
    assert.deepEqual(ids(view.graphSessions), ids(expected.graphSessions), `graph ${label}`)
    assert.deepEqual(ids(view.listSessions), ids(expected.listSessions), `list ${label}`)
    assert.deepEqual(ids(view.sessionEdges), ids(expected.sessionEdges), `edges ${label}`)
    assert.deepEqual(ids(view.topics), ids(expected.topics), `topics ${label}`)
    assert.deepEqual(ids(view.topicEdges), ids(expected.topicEdges), `topicEdges ${label}`)
    assert.deepEqual(view.visibleSessionIds, expected.visibleSessionIds)
    assert.deepEqual(view.visibleTopicIds, expected.visibleTopicIds)
    assert.deepEqual(view.filters, expected.filters)
    assert.equal(view.query, expected.query)
  }
})

test('buildView exposes only non-empty string ids in its visible id lists and edge sets', () => {
  const base = {
    title: 'Id Edge',
    workspaceId: 'ws',
    workspaceName: 'WS',
    archived: false,
    kind: 'local',
    updatedAt: NOW,
  }
  const graphSession = (id, topicIds = []) => ({ ...base, id, qa: [], topicIds })
  const snapshot = {
    sessions: [],
    graph: {
      sessions: [
        graphSession('s-ok', ['t-ok', null, undefined, 7, '']),
        graphSession('s-ok2', ['t-ok2']),
        graphSession(null),
        graphSession(undefined),
        graphSession(42),
        graphSession(''),
      ],
      topics: [
        { id: 't-ok', name: 'Ok Topic', aliases: [] },
        { id: 't-ok2', name: 'Second Topic', aliases: [] },
        { id: null, name: 'Null Topic', aliases: [] },
        { id: 7, name: 'Number Topic', aliases: [] },
        { id: '', name: 'Empty Topic', aliases: [] },
      ],
      sessionEdges: [
        { id: 'edge-valid', type: 'shared', from: 's-ok', to: 's-ok2' },
        { id: 'edge-null', type: 'shared', from: null, to: 's-ok' },
        { id: 'edge-number', type: 'shared', from: 42, to: 's-ok' },
        { id: 'edge-empty', type: 'shared', from: '', to: 's-ok' },
      ],
      topicEdges: [
        { id: 'te-valid-a', from: 's-ok', to: 't-ok' },
        { id: 'te-valid-b', from: 's-ok2', to: 't-ok2' },
        { id: 'te-null', from: 's-ok', to: null },
        { id: 'te-number', from: 's-ok', to: 7 },
        { id: 'te-empty', from: 's-ok', to: '' },
      ],
    },
  }

  const view = buildView(snapshot, {}, '', {}, { now: NOW })
  assert.deepEqual(view.visibleSessionIds, ['s-ok', 's-ok2'])
  assert.deepEqual(view.visibleTopicIds, ['t-ok', 't-ok2'])
  assert.deepEqual(ids(view.topics), ['t-ok', 't-ok2'])
  assert.deepEqual(ids(view.sessionEdges), ['edge-valid'])
  assert.deepEqual(ids(view.topicEdges), ['te-valid-a', 'te-valid-b'])
})

test('buildView projects a snapshot built by the real Host buildGraphSnapshot end to end', () => {
  const snapshot = makeHostSnapshot()

  // Sanity: this fixture is Host-shaped (statuses, null workspace, three edge types).
  assert.deepEqual(
    snapshot.graph.sessions.map(session => [session.id, session.status, session.workspaceId]),
    [
      ['s1', 'success', 'ws-1'],
      ['s2', 'partial', null],
      ['s3', 'success', 'ws-2'],
      ['s6', 'success', 'ws-2'],
    ],
  )
  assert.deepEqual(
    snapshot.graph.sessionEdges.map(edge => [edge.type, edge.from, edge.to]),
    [
      ['shared', 's1', 's2'],
      ['shared', 's3', 's6'],
      ['explicit', 's1', 's3'],
      ['manual', 's2', 's3'],
    ],
  )
  const excludedRow = snapshot.sessions.find(row => row.id === 's4')
  assert.equal(excludedRow.excluded, true)
  assert.equal(excludedRow.hasGraphData, false)
  assert.equal(snapshot.sessions.find(row => row.id === 's5').hasGraphData, false)

  const view = buildView(snapshot, {}, '', {}, { now: NOW })
  assert.deepEqual(ids(view.graphSessions), ['s1', 's2', 's3'])
  assert.deepEqual(view.visibleSessionIds, ['s1', 's2', 's3'])
  assert.deepEqual(ids(view.sessionEdges), [
    'shared:s1->s2',
    'explicit:s1->s3',
    'manual:s2->s3',
  ])
  assert.deepEqual(ids(view.topics), ['t-alpha', 't-beta', 't-gamma', 't-shared'])
  assert.deepEqual(view.visibleTopicIds, ['t-alpha', 't-beta', 't-gamma', 't-shared'])
  assert.deepEqual(ids(view.topicEdges), [
    'topic:s1->t-alpha',
    'topic:s1->t-shared',
    'topic:s2->t-beta',
    'topic:s2->t-shared',
    'topic:s3->t-gamma',
  ])
  assert.deepEqual(ids(view.listSessions), ['s1', 's2', 's3', 's4', 's5'])
  assert.ok(!view.graphSessions.some(session => session.id === 's4' || session.id === 's5'))
  assert.equal(view.listSessions.find(row => row.id === 's4').excluded, true)
  assert.equal(view.listSessions.find(row => row.id === 's5').hasGraphData, false)
  assert.equal(view.graphSessions.find(session => session.id === 's2').status, 'partial')
  assert.equal(view.graphSessions.find(session => session.id === 's2').workspaceId, null)
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view)

  const archived = buildView(snapshot, { archive: 'all' }, '', {}, { now: NOW })
  assert.deepEqual(ids(archived.graphSessions), ['s1', 's2', 's3', 's6'])
  assert.deepEqual(ids(archived.sessionEdges), [
    'shared:s1->s2',
    'shared:s3->s6',
    'explicit:s1->s3',
    'manual:s2->s3',
  ])
  assert.deepEqual(ids(archived.listSessions), ['s1', 's2', 's3', 's4', 's5', 's6'])
  assert.deepEqual(ids(archived.topicEdges), [
    'topic:s1->t-alpha',
    'topic:s1->t-shared',
    'topic:s2->t-beta',
    'topic:s2->t-shared',
    'topic:s3->t-gamma',
    'topic:s6->t-gamma',
  ])

  const noShared = buildView(snapshot, { edgeTypes: { shared: false } }, '', {}, { now: NOW })
  assert.deepEqual(ids(noShared.graphSessions), ['s1', 's2', 's3'])
  assert.deepEqual(ids(noShared.sessionEdges), ['explicit:s1->s3', 'manual:s2->s3'])

  const manualOnly = buildView(
    snapshot,
    { archive: 'all', edgeTypes: { shared: false, explicit: false, manual: true } },
    '',
    {},
    { now: NOW },
  )
  assert.deepEqual(ids(manualOnly.sessionEdges), ['manual:s2->s3'])

  // Host metadata feeds the base filters, including a null workspaceId and
  // numeric updatedAt values.
  const nullWorkspace = buildView(snapshot, { workspaceId: null }, '', {}, { now: NOW })
  assert.deepEqual(ids(nullWorkspace.graphSessions), ['s2'])
  assert.deepEqual(ids(nullWorkspace.listSessions), ['s2'])

  const cloud = buildView(snapshot, { kind: 'cloud' }, '', {}, { now: NOW })
  assert.deepEqual(ids(cloud.graphSessions), ['s2'])
  assert.deepEqual(ids(cloud.listSessions), ['s2'])

  const week = buildView(snapshot, { timeRange: '7d' }, '', {}, { now: NOW })
  assert.deepEqual(ids(week.graphSessions), ['s1', 's2'])
  assert.deepEqual(ids(week.listSessions), ['s1', 's2', 's4', 's5'])
  assert.deepEqual(ids(week.sessionEdges), ['shared:s1->s2'])
})

test('buildView search works on Host-shaped summaries, aliases, originals and catalog-only rows', () => {
  const snapshot = makeHostSnapshot()

  const summary = buildView(snapshot, {}, 'shared rollout', {}, { now: NOW })
  assert.deepEqual(ids(summary.graphSessions), ['s1'])
  assert.deepEqual(ids(summary.listSessions), ['s1'])
  assert.deepEqual(ids(summary.topics), ['t-alpha', 't-shared'])

  const alias = buildView(snapshot, {}, '  Common   Alias ', {}, { now: NOW })
  assert.deepEqual(ids(alias.graphSessions), ['s1', 's2'])
  assert.deepEqual(ids(alias.listSessions), ['s1', 's2'])

  const topicName = buildView(snapshot, {}, 'beta topic', {}, { now: NOW })
  assert.deepEqual(ids(topicName.graphSessions), ['s2'])
  assert.deepEqual(ids(topicName.listSessions), ['s2'])

  const original = buildView(snapshot, {}, 'opaque-original', { s3: ['s3#1'] }, { now: NOW })
  assert.deepEqual(ids(original.graphSessions), ['s3'])
  assert.deepEqual(ids(original.listSessions), ['s3'])

  // Excluded catalog rows keep their row fields for search but expose no
  // graph-only data (their stored QA summaries and topics do not match).
  const excludedTitle = buildView(snapshot, {}, 'delta host excluded', {}, { now: NOW })
  assert.deepEqual(excludedTitle.graphSessions, [])
  assert.deepEqual(ids(excludedTitle.listSessions), ['s4'])
  const excludedSummary = buildView(snapshot, {}, 'excluded summary unique', {}, { now: NOW })
  assert.deepEqual(excludedSummary.graphSessions, [])
  assert.deepEqual(excludedSummary.listSessions, [])

  // Unindexed rows are list-only and searchable by title or workspace.
  const unindexedTitle = buildView(snapshot, {}, 'epsilon host', {}, { now: NOW })
  assert.deepEqual(unindexedTitle.graphSessions, [])
  assert.deepEqual(ids(unindexedTitle.listSessions), ['s5'])
  const unindexedWorkspace = buildView(snapshot, {}, 'workspace one', {}, { now: NOW })
  assert.deepEqual(ids(unindexedWorkspace.graphSessions), ['s1'])
  assert.deepEqual(ids(unindexedWorkspace.listSessions), ['s1', 's4', 's5'])
})
