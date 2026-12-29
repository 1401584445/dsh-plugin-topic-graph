const DAY_MS = 86_400_000

const TIME_RANGE_DAYS = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
}

export const DEFAULT_FILTERS = Object.freeze({
  sessionId: 'all',
  workspaceId: 'all',
  archive: 'active',
  kind: 'all',
  timeRange: 'all',
  edgeTypes: Object.freeze({ shared: true, explicit: true, manual: true }),
})

export function normalizeFilters(filters = {}) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const edgeSource =
    source.edgeTypes && typeof source.edgeTypes === 'object' && !Array.isArray(source.edgeTypes)
      ? source.edgeTypes
      : {}
  const edgeOverrides = Object.entries(edgeSource).filter(([, value]) => typeof value === 'boolean')
  // Object.fromEntries keeps later overrides, so callers can switch known edge
  // types on/off and opt unknown types in with an explicit boolean.
  const edgeTypes = Object.fromEntries([
    ...Object.entries(DEFAULT_FILTERS.edgeTypes),
    ...edgeOverrides,
  ])

  return {
    sessionId:
      typeof source.sessionId === 'string' && source.sessionId !== ''
        ? source.sessionId
        : DEFAULT_FILTERS.sessionId,
    workspaceId: source.workspaceId === undefined ? DEFAULT_FILTERS.workspaceId : source.workspaceId,
    archive: source.archive === undefined ? DEFAULT_FILTERS.archive : source.archive,
    kind: source.kind === undefined ? DEFAULT_FILTERS.kind : source.kind,
    timeRange: source.timeRange === undefined ? DEFAULT_FILTERS.timeRange : source.timeRange,
    edgeTypes,
  }
}

export function normalizeSearchText(value) {
  if (value === null || value === undefined) return ''
  return String(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function baseFiltersPass(session, normalized, now) {
  if (!session || typeof session !== 'object') return false

  const archive =
    normalized.archive === 'all' || normalized.archive === 'archived' ? normalized.archive : 'active'
  const archived = Boolean(session.archived)
  if (archive === 'active' && archived) return false
  if (archive === 'archived' && !archived) return false

  if (normalized.sessionId !== 'all' && session.id !== normalized.sessionId) {
    return false
  }
  if (normalized.workspaceId !== 'all' && session.workspaceId !== normalized.workspaceId) {
    return false
  }
  if (normalized.kind !== 'all' && session.kind !== normalized.kind) return false

  if (normalized.timeRange !== 'all') {
    const days = Object.hasOwn(TIME_RANGE_DAYS, normalized.timeRange)
      ? TIME_RANGE_DAYS[normalized.timeRange]
      : null
    if (days === null) return false
    const updatedAt = session.updatedAt
    if (typeof updatedAt !== 'number' || !(updatedAt >= now - days * DAY_MS)) return false
  }

  return true
}

export function applyBaseFilters(session, filters, now = Date.now()) {
  return baseFiltersPass(session, normalizeFilters(filters), now)
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function hasUsableId(value) {
  return typeof value === 'string' && value.length > 0
}

function readEntry(collection, key) {
  if (collection === null || collection === undefined) return undefined
  if (typeof collection.get === 'function') return collection.get(key)
  if (typeof collection === 'object' && Object.hasOwn(collection, key)) return collection[key]
  return undefined
}

function matchesNormalizedSearch(session, needle, topicById, originalMatches) {
  if (needle === '') return true
  if (!session || typeof session !== 'object') return false

  const matchesText = value => normalizeSearchText(value).includes(needle)

  if (matchesText(session.title) || matchesText(session.workspaceName)) return true

  const matchesTopicId = topicId => {
    if (topicId === null || topicId === undefined) return false
    const topic = readEntry(topicById, topicId)
    if (!topic || typeof topic !== 'object') return false
    if (matchesText(topic.name)) return true
    return asArray(topic.aliases).some(alias => matchesText(alias))
  }

  if (asArray(session.topicIds).some(matchesTopicId)) return true

  for (const qa of asArray(session.qa)) {
    if (!qa || typeof qa !== 'object') continue
    if (matchesText(qa.summary)) return true
    if (asArray(qa.topicIds).some(matchesTopicId)) return true
  }

  if (session.id !== null && session.id !== undefined) {
    const hits = readEntry(originalMatches, session.id)
    if (Array.isArray(hits) && hits.length > 0) return true
  }

  return false
}

export function sessionMatchesSearch(session, query, topicById, originalMatches) {
  return matchesNormalizedSearch(session, normalizeSearchText(query), topicById, originalMatches)
}

export function buildView(
  snapshot,
  filters = DEFAULT_FILTERS,
  query = '',
  originalMatches = {},
  options = {},
) {
  const { now = Date.now() } = options !== null && typeof options === 'object' ? options : {}
  const normalizedFilters = normalizeFilters(filters)
  const normalizedQuery = normalizeSearchText(query)

  const source = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const graph = source.graph && typeof source.graph === 'object' ? source.graph : {}
  const catalog = asArray(source.sessions)
  const graphSessionList = asArray(graph.sessions)
  const topicList = asArray(graph.topics)
  const sessionEdgeList = asArray(graph.sessionEdges)
  const topicEdgeList = asArray(graph.topicEdges)

  const graphSessionById = new Map()
  for (const session of graphSessionList) {
    if (!session || typeof session !== 'object' || !hasUsableId(session.id)) continue
    if (!graphSessionById.has(session.id)) graphSessionById.set(session.id, session)
  }
  const topicById = new Map()
  for (const topic of topicList) {
    if (!topic || typeof topic !== 'object' || !hasUsableId(topic.id)) continue
    if (!topicById.has(topic.id)) topicById.set(topic.id, topic)
  }

  // Graph sessions come only from the Host's graph. Excluded and unindexed
  // catalog rows never enter the graph here.
  const graphSessions = []
  const visibleSessionIds = new Set()
  for (const session of graphSessionList) {
    if (!session || typeof session !== 'object') continue
    if (!baseFiltersPass(session, normalizedFilters, now)) continue
    if (!matchesNormalizedSearch(session, normalizedQuery, topicById, originalMatches)) continue
    graphSessions.push(session)
    if (hasUsableId(session.id)) visibleSessionIds.add(session.id)
  }

  // Only topics referenced by a visible graph session are shown; an edge to
  // a topic that is not in graph.topics (no visible node) is hidden as well.
  const usedTopicIds = new Set()
  for (const session of graphSessions) {
    for (const topicId of asArray(session.topicIds)) {
      if (hasUsableId(topicId)) usedTopicIds.add(topicId)
    }
  }
  const topics = []
  const visibleTopicIds = new Set()
  for (const topic of topicList) {
    if (!topic || typeof topic !== 'object' || !hasUsableId(topic.id)) continue
    if (!usedTopicIds.has(topic.id)) continue
    topics.push(topic)
    visibleTopicIds.add(topic.id)
  }

  const edgeTypes = normalizedFilters.edgeTypes
  const sessionEdges = sessionEdgeList.filter(
    edge =>
      edge !== null &&
      typeof edge === 'object' &&
      visibleSessionIds.has(edge.from) &&
      visibleSessionIds.has(edge.to) &&
      edgeTypes[edge.type] === true,
  )
  const topicEdges = topicEdgeList.filter(
    edge =>
      edge !== null &&
      typeof edge === 'object' &&
      visibleSessionIds.has(edge.from) &&
      visibleTopicIds.has(edge.to),
  )

  // The catalog list keeps excluded and unindexed rows so the page can offer
  // restore/index actions. Search uses the graph session when one exists so
  // QA summaries, topics and originals are searchable; a row without graph
  // data is matched by its own title/workspace fields only.
  const listSessions = []
  for (const row of catalog) {
    if (!row || typeof row !== 'object') continue
    if (!baseFiltersPass(row, normalizedFilters, now)) continue
    const searchTarget = graphSessionById.get(row.id) ?? row
    if (!matchesNormalizedSearch(searchTarget, normalizedQuery, topicById, originalMatches)) continue
    listSessions.push(row)
  }

  return {
    graphSessions,
    sessionEdges,
    topics,
    topicEdges,
    listSessions,
    visibleSessionIds: [...visibleSessionIds],
    visibleTopicIds: [...visibleTopicIds],
    filters: normalizedFilters,
    query: normalizedQuery,
  }
}
