/**
 * Pure canvas selection model for the topic graph.
 *
 * Given the filtered view produced by `view-model.js` and the active view mode,
 * this module decides which sessions, topics, and edges actually reach the
 * canvas. It enforces the node and edge budgets, keeps the topic network
 * connected to a seed instead of capping sessions and topics independently,
 * and prunes nodes that would otherwise render without any edge.
 *
 * Nothing here depends on React, the DOM, or the active locale. Input objects
 * are never mutated; returned arrays and objects reference the raw input
 * items.
 */

export const MAX_CANVAS_NODES = 150
export const MAX_CANVAS_EDGES = 300

const SESSION_EDGE_TYPES = new Set(['shared', 'explicit', 'manual'])
// Lower rank wins when the edge budget has to cut edges.
const SESSION_EDGE_RANK = new Map([
  ['manual', 0],
  ['explicit', 1],
  ['shared', 2],
])
const ZERO_STATS = { count: 0, strength: 0 }

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== ''
}

function finiteNumberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function compareStrings(a, b) {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return left < right ? -1 : left > right ? 1 : 0
}

// Sort helper for "larger value first" numeric priorities.
function compareDesc(a, b) {
  return a === b ? 0 : a > b ? -1 : 1
}

function compareSessionPriority(a, b) {
  const aTopics = asArray(a.topicIds).length
  const bTopics = asArray(b.topicIds).length
  if (aTopics !== bTopics) return compareDesc(aTopics, bTopics)
  const aQa = finiteNumberOr(a.qaCount, 0)
  const bQa = finiteNumberOr(b.qaCount, 0)
  if (aQa !== bQa) return compareDesc(aQa, bQa)
  const aUpdated = finiteNumberOr(a.updatedAt, -Infinity)
  const bUpdated = finiteNumberOr(b.updatedAt, -Infinity)
  if (aUpdated !== bUpdated) return compareDesc(aUpdated, bUpdated)
  return compareStrings(a.id, b.id)
}

function compareTopicPriority(a, b) {
  const aQa = finiteNumberOr(a.qaCount, 0)
  const bQa = finiteNumberOr(b.qaCount, 0)
  if (aQa !== bQa) return compareDesc(aQa, bQa)
  const byName = compareStrings(a.name, b.name)
  if (byName !== 0) return byName
  return compareStrings(a.id, b.id)
}

function compareSessionEdgePriority(a, b) {
  const aRank = SESSION_EDGE_RANK.get(a.type)
  const bRank = SESSION_EDGE_RANK.get(b.type)
  if (aRank !== bRank) return aRank - bRank
  if (a.type === 'shared') {
    const aStrength = finiteNumberOr(a.strength, 0)
    const bStrength = finiteNumberOr(b.strength, 0)
    if (aStrength !== bStrength) return compareDesc(aStrength, bStrength)
  }
  const byFrom = compareStrings(a.from, b.from)
  if (byFrom !== 0) return byFrom
  const byTo = compareStrings(a.to, b.to)
  if (byTo !== 0) return byTo
  return compareStrings(a.id, b.id)
}

function emptyResult(mode) {
  return {
    mode,
    sessions: [],
    topics: [],
    edges: [],
    limited: false,
    truncatedNodes: false,
    truncatedEdges: false,
  }
}

/**
 * Session relations view.
 *
 * Nodes are ordered by incident edge count (desc), max edge strength (desc),
 * updatedAt (desc), then id. Edges are ordered manual -> explicit -> shared,
 * shared by strength (desc), then from/to/id. Neither budget can leave an
 * endpoint-less edge behind. Sessions that were already isolated in the input
 * (no candidate incident edges at all) are kept as selected nodes when they
 * fit the node budget; only sessions that had candidate edges but lost every
 * kept edge to the node/edge caps are pruned.
 */
function buildSessionGraph(view) {
  const source = view && typeof view === 'object' ? view : {}
  const sessionById = new Map()
  for (const session of asArray(source.graphSessions)) {
    if (!session || typeof session !== 'object') continue
    if (!isNonEmptyString(session.id) || sessionById.has(session.id)) continue
    sessionById.set(session.id, session)
  }
  if (sessionById.size === 0) return emptyResult('sessions')

  const edgeById = new Map()
  for (const edge of asArray(source.sessionEdges)) {
    if (!edge || typeof edge !== 'object') continue
    if (!SESSION_EDGE_TYPES.has(edge.type)) continue
    if (!isNonEmptyString(edge.id) || edgeById.has(edge.id)) continue
    if (!isNonEmptyString(edge.from) || !isNonEmptyString(edge.to)) continue
    if (edge.from === edge.to) continue
    if (!sessionById.has(edge.from) || !sessionById.has(edge.to)) continue
    edgeById.set(edge.id, edge)
  }
  const edgesAll = [...edgeById.values()]

  // Node priorities use every candidate edge, before any budget is applied.
  const stats = new Map()
  for (const edge of edgesAll) {
    const strength = finiteNumberOr(edge.strength, 0)
    for (const id of [edge.from, edge.to]) {
      let entry = stats.get(id)
      if (!entry) {
        entry = { count: 0, strength: 0 }
        stats.set(id, entry)
      }
      entry.count += 1
      if (strength > entry.strength) entry.strength = strength
    }
  }
  const sortedSessions = [...sessionById.values()].sort((a, b) => {
    const aStats = stats.get(a.id) || ZERO_STATS
    const bStats = stats.get(b.id) || ZERO_STATS
    if (bStats.count !== aStats.count) return bStats.count - aStats.count
    if (bStats.strength !== aStats.strength) return bStats.strength - aStats.strength
    const aUpdated = finiteNumberOr(a.updatedAt, -Infinity)
    const bUpdated = finiteNumberOr(b.updatedAt, -Infinity)
    if (aUpdated !== bUpdated) return compareDesc(aUpdated, bUpdated)
    return compareStrings(a.id, b.id)
  })

  const nodesTruncated = sortedSessions.length > MAX_CANVAS_NODES
  const chosen = sortedSessions.slice(0, MAX_CANVAS_NODES)
  // Sessions with no candidate incident edge at all. They are isolations of the
  // input, not artefacts of a budget, so they must survive within the node
  // budget instead of disappearing as soon as any relation exists elsewhere.
  const inputIsolated = new Set()
  for (const session of sortedSessions) {
    if (!stats.has(session.id)) inputIsolated.add(session.id)
  }

  // Deterministic edge selection for a given node set: keep only edges whose
  // endpoints are both in the set, rank them by the edge priority, then cap.
  function selectEdgesFor(nodeList) {
    const nodeIds = new Set(nodeList.map(session => session.id))
    const eligible = edgesAll.filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to))
    eligible.sort(compareSessionEdgePriority)
    return {
      edges: eligible.slice(0, MAX_CANVAS_EDGES),
      truncated: eligible.length > MAX_CANVAS_EDGES,
    }
  }

  let keptNodes = chosen
  let edgeSelection = selectEdgesFor(chosen)

  // If the node cap kept only endpoints whose neighbours were all cut, the
  // graph would silently collapse to nothing. Fall back to the endpoints of
  // the highest-priority edge (plus the next highest-priority nodes) so a
  // non-empty connected result is guaranteed whenever the input has edges.
  if (edgesAll.length > 0 && edgeSelection.edges.length === 0) {
    const sortedEdgesAll = edgesAll.slice().sort(compareSessionEdgePriority)
    const seed = sortedEdgesAll[0]
    const fallbackIds = new Set([seed.from, seed.to])
    // Fill the remaining node budget by the normal node priority, then emit
    // everything in that same canonical priority order.
    for (const session of sortedSessions) {
      if (fallbackIds.size >= MAX_CANVAS_NODES) break
      fallbackIds.add(session.id)
    }
    keptNodes = sortedSessions.filter(session => fallbackIds.has(session.id))
    edgeSelection = selectEdgesFor(keptNodes)
  }

  let finalSessions
  if (edgesAll.length === 0) {
    // The input really has no edges: isolated session nodes are informative.
    finalSessions = keptNodes
  } else {
    const connected = new Set()
    for (const edge of edgeSelection.edges) {
      connected.add(edge.from)
      connected.add(edge.to)
    }
    // Keep endpoints of kept edges plus input-isolated sessions that fit the
    // node budget. Sessions that had candidate edges but lost every kept edge
    // to the node/edge caps are the only ones pruned here.
    finalSessions = keptNodes.filter(
      session => connected.has(session.id) || inputIsolated.has(session.id),
    )
  }

  return {
    mode: 'sessions',
    sessions: finalSessions,
    topics: [],
    edges: edgeSelection.edges,
    limited: nodesTruncated || edgeSelection.truncated,
    truncatedNodes: nodesTruncated,
    truncatedEdges: edgeSelection.truncated,
  }
}

/**
 * Topic network view.
 *
 * Nodes are sessions and topics joined by topic membership edges. Selection is
 * a deterministic greedy connected growth: start from the highest-priority
 * unselected node with an edge, then repeatedly add the highest-priority
 * unselected neighbour of the selected set until the node budget is spent or
 * the component is exhausted; with budget left, seed another component.
 *
 * Cross-kind priority puts topics ahead of sessions, so the topic with the
 * highest qaCount is always the first seed. Within a kind, topics use
 * qaCount/name/id and sessions use topicCount/qaCount/updatedAt/id. Because
 * every added node is adjacent to the already selected set, the selected graph
 * is connected per component and is guaranteed non-empty whenever the input
 * has at least one valid topic edge.
 */
function buildTopicGraph(view) {
  const source = view && typeof view === 'object' ? view : {}
  const sessionById = new Map()
  for (const session of asArray(source.graphSessions)) {
    if (!session || typeof session !== 'object') continue
    if (!isNonEmptyString(session.id) || sessionById.has(session.id)) continue
    if (asArray(session.topicIds).length === 0) continue
    sessionById.set(session.id, session)
  }
  const topicById = new Map()
  for (const topic of asArray(source.topics)) {
    if (!topic || typeof topic !== 'object') continue
    if (!isNonEmptyString(topic.id) || topicById.has(topic.id)) continue
    topicById.set(topic.id, topic)
  }

  const edgeById = new Map()
  for (const edge of asArray(source.topicEdges)) {
    if (!edge || typeof edge !== 'object') continue
    if (!isNonEmptyString(edge.id) || edgeById.has(edge.id)) continue
    if (!isNonEmptyString(edge.from) || !isNonEmptyString(edge.to)) continue
    if (edge.from === edge.to) continue
    if (!sessionById.has(edge.from) || !topicById.has(edge.to)) continue
    edgeById.set(edge.id, edge)
  }
  const edgesAll = [...edgeById.values()]
  if (edgesAll.length === 0) return emptyResult('topics')

  // Node records keyed by kind + id so a session and topic can never collide.
  const nodes = new Map()
  const adjacency = new Map()
  function touch(kind, id) {
    const key = kind + ':' + id
    if (!nodes.has(key)) {
      nodes.set(key, {
        key,
        kind,
        id,
        raw: kind === 'session' ? sessionById.get(id) : topicById.get(id),
      })
      adjacency.set(key, new Set())
    }
    return key
  }
  for (const edge of edgesAll) {
    const sessionKey = touch('session', edge.from)
    const topicKey = touch('topic', edge.to)
    adjacency.get(sessionKey).add(topicKey)
    adjacency.get(topicKey).add(sessionKey)
  }

  // Total, input-order-independent ordering over mixed-kind nodes.
  function compareNodes(a, b) {
    if (a.kind !== b.kind) return a.kind === 'topic' ? -1 : 1
    if (a.kind === 'topic') return compareTopicPriority(a.raw, b.raw)
    return compareSessionPriority(a.raw, b.raw)
  }

  function pickBest(candidates) {
    let best = null
    for (const key of candidates) {
      if (selected.has(key)) continue
      const node = nodes.get(key)
      if (!node) continue
      if (best === null || compareNodes(node, best) < 0) best = node
    }
    return best
  }

  const selected = new Set()
  const selectedOrder = []
  const frontier = new Set()
  function addNode(key) {
    selected.add(key)
    selectedOrder.push(key)
    for (const neighbour of adjacency.get(key) || []) {
      if (!selected.has(neighbour)) frontier.add(neighbour)
    }
  }

  while (selectedOrder.length < MAX_CANVAS_NODES) {
    let next = pickBest(frontier)
    if (!next) {
      // Exhausted this component with budget left: seed the next component
      // from the highest-priority unselected node that still has an edge.
      next = pickBest(nodes.keys())
    }
    if (!next) break
    frontier.delete(next.key)
    addNode(next.key)
  }

  // Every node in `nodes` has degree >= 1, so node truncation happened exactly
  // when the connected candidate set was larger than what greedy selected.
  const nodesTruncated = nodes.size > selectedOrder.length

  // Topic edge priority: topic qaCount desc, session qaCount desc, session
  // updatedAt desc, then edge id.
  function compareTopicEdges(a, b) {
    const aTopicQa = finiteNumberOr(topicById.get(a.to)?.qaCount, 0)
    const bTopicQa = finiteNumberOr(topicById.get(b.to)?.qaCount, 0)
    if (aTopicQa !== bTopicQa) return compareDesc(aTopicQa, bTopicQa)
    const aSession = sessionById.get(a.from)
    const bSession = sessionById.get(b.from)
    const aSessionQa = finiteNumberOr(aSession?.qaCount, 0)
    const bSessionQa = finiteNumberOr(bSession?.qaCount, 0)
    if (aSessionQa !== bSessionQa) return compareDesc(aSessionQa, bSessionQa)
    const aUpdated = finiteNumberOr(aSession?.updatedAt, -Infinity)
    const bUpdated = finiteNumberOr(bSession?.updatedAt, -Infinity)
    if (aUpdated !== bUpdated) return compareDesc(aUpdated, bUpdated)
    return compareStrings(a.id, b.id)
  }

  const selectedSessions = new Set()
  const selectedTopics = new Set()
  for (const key of selectedOrder) {
    const node = nodes.get(key)
    if (node.kind === 'session') selectedSessions.add(node.id)
    else selectedTopics.add(node.id)
  }
  const eligibleEdges = edgesAll.filter(
    edge => selectedSessions.has(edge.from) && selectedTopics.has(edge.to),
  )
  eligibleEdges.sort(compareTopicEdges)
  const edgesTruncated = eligibleEdges.length > MAX_CANVAS_EDGES
  const keptEdges = eligibleEdges.slice(0, MAX_CANVAS_EDGES)

  // Drop any node that lost all of its edges to the edge budget. Endpoints of
  // kept edges always keep at least that edge, so no dangling edge can remain.
  const connectedSessions = new Set()
  const connectedTopics = new Set()
  for (const edge of keptEdges) {
    connectedSessions.add(edge.from)
    connectedTopics.add(edge.to)
  }
  const finalSessions = selectedOrder
    .map(key => nodes.get(key))
    .filter(node => node.kind === 'session' && connectedSessions.has(node.id))
    .map(node => node.raw)
    .sort(compareSessionPriority)
  const finalTopics = selectedOrder
    .map(key => nodes.get(key))
    .filter(node => node.kind === 'topic' && connectedTopics.has(node.id))
    .map(node => node.raw)
    .sort(compareTopicPriority)

  return {
    mode: 'topics',
    sessions: finalSessions,
    topics: finalTopics,
    edges: keptEdges,
    limited: nodesTruncated || edgesTruncated,
    truncatedNodes: nodesTruncated,
    truncatedEdges: edgesTruncated,
  }
}

/**
 * Build the canvas selection for `view` (the result of `buildView`).
 *
 * @param {object} view
 * @param {'sessions'|'topics'|string} viewMode
 * @returns {{
 *   mode: 'sessions'|'topics',
 *   sessions: Array<object>,
 *   topics: Array<object>,
 *   edges: Array<object>,
 *   limited: boolean,
 *   truncatedNodes: boolean,
 *   truncatedEdges: boolean,
 * }}
 */
export function buildCanvasGraph(view, viewMode) {
  const mode = viewMode === 'topics' ? 'topics' : 'sessions'
  if (!view || typeof view !== 'object') return emptyResult(mode)
  return mode === 'topics' ? buildTopicGraph(view) : buildSessionGraph(view)
}
