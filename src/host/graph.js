const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

import { readUsage } from '../shared/usage.js'

const compareStrings = (a, b) => {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return left < right ? -1 : left > right ? 1 : 0
}

const compareByFromTo = (a, b) =>
  compareStrings(a.from, b.from) || compareStrings(a.to, b.to)

const compareByFromToId = (a, b) => compareByFromTo(a, b) || compareStrings(a.id, b.id)

const sortIds = ids => [...ids].sort(compareStrings)

export function pairKey(a, b) {
  return JSON.stringify([a, b].sort())
}

function toIgnoredKeySet(ignoredPairs) {
  if (ignoredPairs instanceof Set) return ignoredPairs
  const keys = new Set()
  if (Array.isArray(ignoredPairs)) {
    for (const pair of ignoredPairs) {
      if (!pair || typeof pair !== 'object') continue
      if (
        pair.a === undefined ||
        pair.a === null ||
        pair.b === undefined ||
        pair.b === null
      ) {
        continue
      }
      keys.add(pairKey(pair.a, pair.b))
    }
  }
  return keys
}

export function computeSharedEdges(sessions, ignoredPairs = []) {
  const ignoredKeys = toIgnoredKeySet(ignoredPairs)

  // Dedupe topic ids per session id; input arrays are never sorted or mutated.
  const topicsBySession = new Map()
  if (Array.isArray(sessions)) {
    for (const session of sessions) {
      if (!session || typeof session !== 'object') continue
      const id = session.id
      if (id === undefined || id === null) continue
      let topicSet = topicsBySession.get(id)
      if (!topicSet) {
        topicSet = new Set()
        topicsBySession.set(id, topicSet)
      }
      if (Array.isArray(session.topicIds)) {
        for (const topicId of session.topicIds) {
          if (typeof topicId === 'string') topicSet.add(topicId)
        }
      }
    }
  }

  const sessionsByTopic = new Map()
  for (const [sessionId, topicSet] of topicsBySession) {
    for (const topicId of topicSet) {
      let ids = sessionsByTopic.get(topicId)
      if (!ids) {
        ids = []
        sessionsByTopic.set(topicId, ids)
      }
      ids.push(sessionId)
    }
  }

  // One aggregate entry per unordered session pair, no matter how many topics are shared.
  const sharedByPair = new Map()
  for (const [topicId, ids] of sessionsByTopic) {
    for (let left = 0; left < ids.length; left += 1) {
      for (let right = left + 1; right < ids.length; right += 1) {
        const a = ids[left]
        const b = ids[right]
        const [from, to] = compareStrings(a, b) <= 0 ? [a, b] : [b, a]
        const key = pairKey(from, to)
        let shared = sharedByPair.get(key)
        if (!shared) {
          shared = { from, to, topicIds: new Set() }
          sharedByPair.set(key, shared)
        }
        shared.topicIds.add(topicId)
      }
    }
  }

  const edges = []
  const ignored = []
  for (const shared of sharedByPair.values()) {
    const { from, to } = shared
    const topicIds = sortIds(shared.topicIds)
    const topicCount = Math.min(
      topicsBySession.get(from).size,
      topicsBySession.get(to).size,
    )
    const edge = {
      id: `shared:${from}->${to}`,
      type: 'shared',
      from,
      to,
      topicIds,
      strength: topicIds.length / topicCount,
      ignored: false,
    }
    if (ignoredKeys.has(pairKey(from, to))) {
      ignored.push({ ...edge, ignored: true })
    } else {
      edges.push(edge)
    }
  }

  edges.sort(compareByFromTo)
  ignored.sort(compareByFromTo)
  return { edges, ignored }
}

export function pruneMissingSessions(data, currentIds) {
  const live = currentIds instanceof Set ? currentIds : new Set(currentIds ?? [])
  const result = {
    removedSessions: [],
    removedManualEdges: 0,
    removedIgnoredPairs: 0,
    removedExcluded: 0,
  }
  if (!data || typeof data !== 'object') return result

  if (isRecord(data.sessions)) {
    for (const sessionId of Object.keys(data.sessions)) {
      if (live.has(sessionId)) continue
      delete data.sessions[sessionId]
      result.removedSessions.push(sessionId)
    }
  }

  if (Array.isArray(data.manualEdges)) {
    const kept = data.manualEdges.filter(
      edge => edge && live.has(edge.from) && live.has(edge.to),
    )
    result.removedManualEdges = data.manualEdges.length - kept.length
    data.manualEdges = kept
  }

  if (Array.isArray(data.ignoredSharedPairs)) {
    const kept = data.ignoredSharedPairs.filter(
      pair => pair && live.has(pair.a) && live.has(pair.b),
    )
    result.removedIgnoredPairs = data.ignoredSharedPairs.length - kept.length
    data.ignoredSharedPairs = kept
  }

  if (Array.isArray(data.excludedSessionIds)) {
    const kept = data.excludedSessionIds.filter(sessionId => live.has(sessionId))
    result.removedExcluded = data.excludedSessionIds.length - kept.length
    data.excludedSessionIds = kept
  }

  return result
}

export function deriveStatus(record) {
  if (record === null || record === undefined) return 'not-generated'
  if (record.lastAttempt?.status === 'failed') return 'failed'
  if (!(record.qa?.length > 0)) return 'empty'
  if (record.skipped?.length > 0) return 'partial'
  return 'success'
}

function readCatalogMetadata(item) {
  const source = item && typeof item === 'object' ? item : {}
  return {
    id: source.id ?? '',
    title: source.title ?? '',
    workspaceId: source.workspaceId ?? null,
    workspaceName: source.workspaceName ?? '',
    archived: source.archived === true,
    kind: source.kind ?? '',
    createdAt: source.createdAt ?? null,
    updatedAt: source.updatedAt ?? null,
  }
}

function copyQa(qa, knownTopicIds) {
  const source = qa && typeof qa === 'object' ? qa : {}
  const topicIds = []
  if (Array.isArray(source.topicIds)) {
    for (const topicId of source.topicIds) {
      if (knownTopicIds.has(topicId)) topicIds.push(topicId)
    }
  }
  return { ...source, topicIds }
}

function copySkipped(skipped) {
  return skipped && typeof skipped === 'object' ? { ...skipped } : {}
}

function buildGraphSession(metadata, record, stale, knownTopicIds) {
  const rawQa = Array.isArray(record?.qa) ? record.qa : []
  const rawSkipped = Array.isArray(record?.skipped) ? record.skipped : []
  const qa = rawQa.map(item => copyQa(item, knownTopicIds))
  const skipped = rawSkipped.map(copySkipped)
  const topicSet = new Set()
  for (const item of qa) {
    for (const topicId of item.topicIds) topicSet.add(topicId)
  }
  return {
    ...metadata,
    status: deriveStatus(record),
    stale,
    usage: readUsage(record?.lastUsage),
    qa,
    skipped,
    topicIds: sortIds(topicSet),
    qaCount: rawQa.length,
  }
}

export function buildGraphSnapshot({
  data,
  catalog = [],
  staleIds = [],
  job = null,
  model = null,
  warnings = [],
  now = Date.now(),
} = {}) {
  const catalogList = Array.isArray(catalog) ? catalog : []
  const catalogEntries = catalogList.map(item => ({
    metadata: readCatalogMetadata(item),
    excludedFlag: item?.excluded === true,
  }))
  // Duplicate catalog ids are ignored for lookups; the first item wins.
  const catalogById = new Map()
  for (const entry of catalogEntries) {
    if (!catalogById.has(entry.metadata.id)) {
      catalogById.set(entry.metadata.id, entry.metadata)
    }
  }

  const topics = isRecord(data?.topics) ? data.topics : {}
  const topicsById = new Map(Object.entries(topics))
  const knownTopicIds = new Set(topicsById.keys())
  const sessions = isRecord(data?.sessions) ? data.sessions : {}
  const getRecord = id => (Object.hasOwn(sessions, id) ? sessions[id] : undefined)
  const dataExcludedIds = new Set(
    Array.isArray(data?.excludedSessionIds) ? data.excludedSessionIds : [],
  )
  const excludedCatalogIds = new Set(
    catalogEntries
      .filter(entry => entry.excludedFlag)
      .map(entry => entry.metadata.id),
  )
  const isExcludedId = id => dataExcludedIds.has(id) || excludedCatalogIds.has(id)
  const staleSet = staleIds instanceof Set ? staleIds : new Set(staleIds ?? [])
  const ignoredPairs = Array.isArray(data?.ignoredSharedPairs) ? data.ignoredSharedPairs : []
  const manualEdgeInput = Array.isArray(data?.manualEdges) ? data.manualEdges : []

  const graphIds = new Set()

  // Catalog sessions with stored QAs are graph nodes unless excluded.
  for (const entry of catalogEntries) {
    const id = entry.metadata.id
    if (isExcludedId(id)) continue
    const record = getRecord(id)
    if (Array.isArray(record?.qa) && record.qa.length > 0) graphIds.add(id)
  }

  // Manual edges seed their live, non-excluded endpoints.
  const manualEdges = []
  for (const edge of manualEdgeInput) {
    if (!edge || typeof edge !== 'object') continue
    if (!catalogById.has(edge.from) || !catalogById.has(edge.to)) continue
    if (isExcludedId(edge.from) || isExcludedId(edge.to)) continue
    manualEdges.push({ ...edge, type: 'manual' })
    graphIds.add(edge.from)
    graphIds.add(edge.to)
  }
  manualEdges.sort(compareByFromToId)

  // Explicit edges from every stored record are drawn only between sessions
  // that are already graph nodes (seeded by catalog QA sessions or manual
  // edges). They never seed endpoints by themselves, so empty subagent
  // sessions do not appear as orphan nodes.
  const explicitEdges = []
  for (const record of Object.values(sessions)) {
    if (!Array.isArray(record?.explicitEdges)) continue
    for (const edge of record.explicitEdges) {
      if (!edge || typeof edge !== 'object') continue
      if (!catalogById.has(edge.from) || !catalogById.has(edge.to)) continue
      if (isExcludedId(edge.from) || isExcludedId(edge.to)) continue
      if (!graphIds.has(edge.from) || !graphIds.has(edge.to)) continue
      explicitEdges.push({ ...edge, type: 'explicit' })
    }
  }
  explicitEdges.sort(compareByFromToId)

  // One graph node per id, in catalog order.
  const graphSessions = []
  const emittedIds = new Set()
  for (const entry of catalogEntries) {
    const id = entry.metadata.id
    if (!graphIds.has(id) || emittedIds.has(id)) continue
    emittedIds.add(id)
    graphSessions.push(
      buildGraphSession(
        catalogById.get(id),
        getRecord(id),
        staleSet.has(id),
        knownTopicIds,
      ),
    )
  }

  // A topic is used when at least one graph QA references it.
  const topicUsage = new Map()
  for (const session of graphSessions) {
    for (const qa of session.qa) {
      for (const topicId of new Set(qa.topicIds)) {
        let usage = topicUsage.get(topicId)
        if (!usage) {
          usage = { sessionIds: new Set(), qaCount: 0 }
          topicUsage.set(topicId, usage)
        }
        usage.sessionIds.add(session.id)
        usage.qaCount += 1
      }
    }
  }

  const topicNodes = [...topicUsage.entries()].map(([topicId, usage]) => {
    const topic = topicsById.get(topicId)
    const source = topic && typeof topic === 'object' ? topic : {}
    return {
      id: topicId,
      name: source.name ?? '',
      aliases: Array.isArray(source.aliases) ? [...source.aliases] : [],
      description: source.description ?? '',
      sessionIds: sortIds(usage.sessionIds),
      qaCount: usage.qaCount,
    }
  })
  topicNodes.sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id))

  const topicEdges = []
  for (const session of graphSessions) {
    for (const topicId of session.topicIds) {
      topicEdges.push({
        id: `topic:${session.id}->${topicId}`,
        type: 'topic',
        from: session.id,
        to: topicId,
      })
    }
  }
  topicEdges.sort(compareByFromTo)

  const shared = computeSharedEdges(
    graphSessions.map(session => ({ id: session.id, topicIds: session.topicIds })),
    ignoredPairs,
  )

  const topLevelSessions = catalogEntries.map(entry => {
    const { metadata } = entry
    const id = metadata.id
    const record = getRecord(id)
    return {
      ...metadata,
      // Every duplicate catalog row for an id shares the id-wide exclusion
      // policy used by the graph, regardless of which row set the flag.
      excluded: isExcludedId(id),
      status: deriveStatus(record),
      stale: staleSet.has(id),
      usage: readUsage(record?.lastUsage),
      hasGraphData: graphIds.has(id),
      qaCount: Array.isArray(record?.qa) ? record.qa.length : 0,
    }
  })

  return {
    generatedAt: now,
    model,
    job,
    warnings: [...(warnings ?? [])],
    sessions: topLevelSessions,
    graph: {
      sessions: graphSessions,
      topics: topicNodes,
      sessionEdges: [...shared.edges, ...explicitEdges, ...manualEdges],
      ignoredSharedEdges: shared.ignored,
      topicEdges,
    },
  }
}
