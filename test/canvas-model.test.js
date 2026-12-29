import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_CANVAS_NODES,
  MAX_CANVAS_EDGES,
  buildCanvasGraph,
} from '../src/client/canvas-model.js'

const T0 = 1_700_000_000_000

function pad(value, width = 2) {
  return String(value).padStart(width, '0')
}

function session(id, extra = {}) {
  return {
    id,
    title: 'Session ' + id,
    updatedAt: T0,
    qaCount: 0,
    topicIds: [],
    ...extra,
  }
}

function topic(id, extra = {}) {
  return { id: 'topic:' + id, name: 'Topic ' + id, qaCount: 0, ...extra }
}

function viewOf({ sessions = [], sessionEdges = [], topics = [], topicEdges = [] }) {
  return { graphSessions: sessions, sessionEdges, topics, topicEdges, listSessions: [] }
}

function ids(items) {
  return items.map(item => item.id)
}

function deepFreeze(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value
  seen.add(value)
  for (const key of Object.keys(value)) deepFreeze(value[key], seen)
  return Object.freeze(value)
}

function sortedCopy(items, compare) {
  return items.slice().sort(compare)
}

// Every kept edge must have kept endpoints and budgets must hold. Topic nodes
// and non-isolated session nodes must have at least one kept edge; session ids
// listed in `allowedIsolatedSessionIds` are input-isolated sessions that are
// allowed to have no edges. This invariant is reused everywhere.
function assertConsistent(result, allowedIsolatedSessionIds = []) {
  const allowedIsolated = new Set(allowedIsolatedSessionIds)
  assert.ok(Array.isArray(result.sessions))
  assert.ok(Array.isArray(result.topics))
  assert.ok(Array.isArray(result.edges))
  assert.ok(
    result.sessions.length + result.topics.length <= MAX_CANVAS_NODES,
    'node budget exceeded: ' + (result.sessions.length + result.topics.length),
  )
  assert.ok(
    result.edges.length <= MAX_CANVAS_EDGES,
    'edge budget exceeded: ' + result.edges.length,
  )
  const sessionIds = new Set(result.sessions.map(item => item.id))
  const topicIds = new Set(result.topics.map(item => item.id))
  assert.equal(sessionIds.size, result.sessions.length, 'duplicate session nodes')
  assert.equal(topicIds.size, result.topics.length, 'duplicate topic nodes')
  const seenEdges = new Set()
  const touchedSessions = new Set()
  const touchedTopics = new Set()
  for (const edge of result.edges) {
    assert.equal(seenEdges.has(edge.id), false, 'duplicate edge id ' + edge.id)
    seenEdges.add(edge.id)
    assert.ok(sessionIds.has(edge.from), 'edge.from has no kept node: ' + edge.id)
    touchedSessions.add(edge.from)
    assert.ok(topicIds.has(edge.to) || sessionIds.has(edge.to), 'edge.to has no kept node: ' + edge.id)
    if (result.mode === 'topics') {
      assert.ok(topicIds.has(edge.to), 'topic edge target has no kept topic node: ' + edge.id)
      touchedTopics.add(edge.to)
    } else {
      assert.ok(sessionIds.has(edge.to), 'session edge target has no kept session node: ' + edge.id)
      touchedSessions.add(edge.to)
    }
  }
  if (result.edges.length > 0) {
    for (const item of result.sessions) {
      if (allowedIsolated.has(item.id)) continue
      assert.ok(touchedSessions.has(item.id), 'kept session without a kept edge: ' + item.id)
    }
    if (result.mode === 'topics') {
      for (const item of result.topics) {
        assert.ok(touchedTopics.has(item.id), 'kept topic without a kept edge: ' + item.id)
      }
    }
  }
}

test('exports the canvas budgets and returns empty, non-limited results for empty input', () => {
  assert.equal(MAX_CANVAS_NODES, 150)
  assert.equal(MAX_CANVAS_EDGES, 300)

  const emptyInputs = [
    [null, 'sessions'],
    [undefined, 'topics'],
    [{}, 'sessions'],
    [{}, 'topics'],
    [viewOf({}), 'sessions'],
    [viewOf({}), 'topics'],
  ]
  for (const [view, mode] of emptyInputs) {
    const result = buildCanvasGraph(view, mode)
    assert.equal(result.mode, mode)
    assert.deepEqual(result.sessions, [])
    assert.deepEqual(result.topics, [])
    assert.deepEqual(result.edges, [])
    assert.equal(result.limited, false)
    assert.equal(result.truncatedNodes, false)
    assert.equal(result.truncatedEdges, false)
    assertConsistent(result)
  }
  // An unknown view mode falls back to the session relation view.
  assert.equal(buildCanvasGraph({}, 'bogus').mode, 'sessions')
})

test('session view: node cap keeps connected nodes first (even older ones), leaving newer isolated nodes outside the budget', () => {
  const chain = []
  const chainEdges = []
  for (let i = 0; i < 150; i += 1) {
    chain.push(session('c' + pad(i, 3), { updatedAt: T0 }))
    if (i > 0) {
      chainEdges.push({
        id: 'explicit:reference:c' + pad(i - 1, 3) + '->c' + pad(i, 3) + ':1',
        type: 'explicit',
        kind: 'reference',
        from: 'c' + pad(i - 1, 3),
        to: 'c' + pad(i, 3),
      })
    }
  }
  const isolated = []
  for (let i = 0; i < 10; i += 1) {
    isolated.push(
      session('z' + pad(i, 3), { updatedAt: T0 + 1_000_000 + i, qaCount: 99 }),
    )
  }
  const view = deepFreeze(viewOf({ sessions: [...isolated, ...chain], sessionEdges: chainEdges }))
  const before = JSON.stringify(view)

  const result = buildCanvasGraph(view, 'sessions')
  assert.equal(result.mode, 'sessions')
  assert.equal(result.sessions.length, 150)
  assert.equal(result.edges.length, 149)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedNodes, true)
  assert.equal(result.truncatedEdges, false)
  // Priority order: two incident edges (c001..c148) first, then the chain
  // endpoints c000/c149 (one edge each). Isolated newer sessions are dropped.
  const expectedOrder = []
  for (let i = 1; i <= 148; i += 1) expectedOrder.push('c' + pad(i, 3))
  expectedOrder.push('c000', 'c149')
  assert.deepEqual(ids(result.sessions), expectedOrder)
  for (const item of isolated) {
    assert.equal(result.sessions.some(node => node.id === item.id), false)
  }
  assert.deepEqual(result.topics, [])
  assertConsistent(result)
  assert.equal(JSON.stringify(view), before, 'input view must not be mutated')
  // Deterministic: repeating the call yields the same ids in the same order.
  assert.deepEqual(ids(buildCanvasGraph(view, 'sessions').sessions), expectedOrder)
})

test('session view: edge budget keeps manual before explicit before shared (strength desc) and stays within 300', () => {
  const sessions = []
  for (let i = 0; i < 30; i += 1) sessions.push(session('s' + pad(i, 2)))
  const edges = []
  // Hub edges carry the highest strength so all 30 nodes stay incident.
  for (let k = 1; k < 30; k += 1) {
    edges.push({
      id: 'shared:s00->s' + pad(k, 2),
      type: 'shared',
      from: 's00',
      to: 's' + pad(k, 2),
      strength: 0.9,
      topicIds: ['topic:t1'],
    })
  }
  // Complete graph among s01..s29 at a lower strength (406 more edges).
  for (let a = 1; a < 30; a += 1) {
    for (let b = a + 1; b < 30; b += 1) {
      edges.push({
        id: 'shared:s' + pad(a, 2) + '->s' + pad(b, 2),
        type: 'shared',
        from: 's' + pad(a, 2),
        to: 's' + pad(b, 2),
        strength: 0.5,
        topicIds: ['topic:t1'],
      })
    }
  }
  assert.equal(edges.length, 435)
  const view = deepFreeze(viewOf({ sessions, sessionEdges: edges }))

  const result = buildCanvasGraph(view, 'sessions')
  assert.equal(result.sessions.length, 30)
  assert.equal(result.edges.length, 300)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedEdges, true)
  assert.equal(result.truncatedNodes, false)
  // Highest-strength hub edges come first, then the 0.5 edges.
  for (let i = 0; i < 29; i += 1) {
    assert.equal(result.edges[i].strength, 0.9)
    assert.equal(result.edges[i].from, 's00')
  }
  for (let i = 29; i < 300; i += 1) assert.equal(result.edges[i].strength, 0.5)
  assertConsistent(result)

  // Edge type priority on a tiny graph: manual > explicit > shared, shared by strength.
  const pair = [session('a'), session('b')]
  const coloured = [
    { id: 'sh-low', type: 'shared', from: 'a', to: 'b', strength: 0.2, topicIds: [] },
    { id: 'sh-high', type: 'shared', from: 'a', to: 'b', strength: 0.8, topicIds: [] },
    { id: 'ex', type: 'explicit', kind: 'reference', from: 'a', to: 'b' },
    { id: 'man', type: 'manual', from: 'a', to: 'b', label: '', note: '' },
  ]
  const tiny = buildCanvasGraph(viewOf({ sessions: pair, sessionEdges: coloured }), 'sessions')
  assert.deepEqual(ids(tiny.edges), ['man', 'ex', 'sh-high', 'sh-low'])
  assert.equal(tiny.limited, false)
  assertConsistent(tiny)
  const reversed = buildCanvasGraph(
    viewOf({ sessions: pair.slice().reverse(), sessionEdges: coloured.slice().reverse() }),
    'sessions',
  )
  assert.deepEqual(ids(reversed.edges), ['man', 'ex', 'sh-high', 'sh-low'])
  assert.deepEqual(ids(reversed.sessions), ids(tiny.sessions))
})

test('session view: input-isolated sessions survive alongside edges; no-edge input keeps every isolated node', () => {
  const a = session('a', { updatedAt: T0 + 20 })
  const b = session('b', { updatedAt: T0 + 10 })
  const c = session('c', { updatedAt: T0 + 30 })
  const d = session('d', { updatedAt: T0 + 40 })
  const withEdge = buildCanvasGraph(
    viewOf({
      sessions: [a, b, c, d],
      sessionEdges: [{ id: 'e1', type: 'manual', from: 'a', to: 'b' }],
    }),
    'sessions',
  )
  // Connected nodes keep their priority (a, b); input-isolated nodes stay
  // visible even when they are newer, because connectivity is the primary key.
  assert.deepEqual(ids(withEdge.sessions), ['a', 'b', 'd', 'c'])
  assert.deepEqual(ids(withEdge.edges), ['e1'])
  assert.equal(withEdge.limited, false)
  assert.equal(withEdge.truncatedNodes, false)
  assert.equal(withEdge.truncatedEdges, false)
  assertConsistent(withEdge, ['c', 'd'])

  const noEdges = buildCanvasGraph(viewOf({ sessions: [a, b, c] }), 'sessions')
  assert.deepEqual(ids(noEdges.sessions), ['c', 'a', 'b'])
  assert.deepEqual(noEdges.edges, [])
  assert.equal(noEdges.limited, false)
  assert.equal(noEdges.truncatedNodes, false)
  assert.equal(noEdges.truncatedEdges, false)
  assertConsistent(noEdges)
})

test('session view: cap-induced edge-less nodes are pruned while input-isolated sessions within budget survive', () => {
  // 35 densely connected core sessions (595 edges) plus 5 input-isolated
  // sessions: the edge cap keeps 300 edges among the core, and the isolated
  // sessions stay because they fit the node budget.
  const core = []
  const coreEdges = []
  for (let i = 0; i < 35; i += 1) core.push(session('k' + pad(i), { updatedAt: T0 + i }))
  for (let a = 0; a < 35; a += 1) {
    for (let b = a + 1; b < 35; b += 1) {
      coreEdges.push({
        id: 'shared:k' + pad(a) + '->k' + pad(b),
        type: 'shared',
        from: 'k' + pad(a),
        to: 'k' + pad(b),
        strength: 0.5,
        topicIds: ['topic:t1'],
      })
    }
  }
  assert.equal(coreEdges.length, 595)
  const isolated = []
  for (let i = 0; i < 5; i += 1) {
    isolated.push(session('iso' + i, { updatedAt: T0 - 100 - i }))
  }
  const capped = buildCanvasGraph(
    viewOf({ sessions: [...isolated, ...core], sessionEdges: coreEdges }),
    'sessions',
  )
  assert.equal(capped.limited, true)
  assert.equal(capped.truncatedEdges, true)
  assert.equal(capped.truncatedNodes, false)
  assert.equal(capped.edges.length, 300)
  assert.equal(capped.sessions.length, 40, '35 core sessions plus 5 input-isolated sessions')
  const cappedIds = ids(capped.sessions)
  assert.deepEqual(cappedIds.slice(0, 35), core.map(item => item.id).reverse())
  assert.deepEqual(cappedIds.slice(35), isolated.map(item => item.id))
  assertConsistent(capped, isolated.map(item => item.id))

  // 148 connected sessions plus 2 input-isolated sessions exactly fill the node
  // budget: every node survives and no truncation is reported.
  const chain = []
  const chainEdges = []
  for (let i = 0; i < 148; i += 1) {
    chain.push(session('ch' + pad(i, 3)))
    if (i > 0) {
      chainEdges.push({
        id: 'explicit:reference:ch' + pad(i - 1, 3) + '->ch' + pad(i, 3) + ':1',
        type: 'explicit',
        kind: 'reference',
        from: 'ch' + pad(i - 1, 3),
        to: 'ch' + pad(i, 3),
      })
    }
  }
  const isoA = session('iso-a', { updatedAt: T0 - 900 })
  const isoB = session('iso-b', { updatedAt: T0 - 800 })
  const full = buildCanvasGraph(
    viewOf({ sessions: [...chain, isoA, isoB], sessionEdges: chainEdges }),
    'sessions',
  )
  assert.equal(full.sessions.length, 150)
  assert.equal(full.edges.length, 147)
  assert.equal(full.limited, false)
  assert.equal(full.truncatedNodes, false)
  assert.equal(full.truncatedEdges, false)
  assert.ok(ids(full.sessions).includes('iso-a'))
  assert.ok(ids(full.sessions).includes('iso-b'))
  assertConsistent(full, ['iso-a', 'iso-b'])

  // Hub with 150 strong leaves, 10 centres each with 2 weak leaves, and two old
  // isolated sessions: the node cap keeps the hub, the 10 centres and the 139
  // newest strong leaves. The centres had candidate edges but lose every kept
  // edge to the cap and are pruned; the weak leaves and old isolated sessions
  // do not fit the node budget and are dropped by the node cap.
  const hubSessions = []
  const hubEdges = []
  hubSessions.push(session('hub', { updatedAt: T0 }))
  for (let i = 0; i < 150; i += 1) {
    const arm = 'a' + pad(i, 3)
    hubSessions.push(session(arm, { updatedAt: T0 + 1000 + i }))
    hubEdges.push({ id: 'shared:hub->' + arm, type: 'shared', from: 'hub', to: arm, strength: 0.9 })
  }
  for (let i = 0; i < 10; i += 1) {
    const centre = 'c' + pad(i)
    hubSessions.push(session(centre, { updatedAt: T0 }))
    for (let k = 0; k < 2; k += 1) {
      const leaf = 'l' + pad(i * 2 + k)
      hubSessions.push(session(leaf, { updatedAt: T0 }))
      hubEdges.push({ id: 'shared:' + centre + '->' + leaf, type: 'shared', from: centre, to: leaf, strength: 0.1 })
    }
  }
  hubSessions.push(session('z-a', { updatedAt: T0 - 5000 }))
  hubSessions.push(session('z-b', { updatedAt: T0 - 6000 }))
  const pruned = buildCanvasGraph(viewOf({ sessions: hubSessions, sessionEdges: hubEdges }), 'sessions')
  const prunedIds = ids(pruned.sessions)
  assert.equal(pruned.edges.length, 139)
  assert.equal(prunedIds.length, 140)
  assert.ok(prunedIds.includes('hub'))
  for (let i = 0; i < 10; i += 1) {
    assert.equal(prunedIds.includes('c' + pad(i)), false, 'cap-induced edge-less centre is pruned')
  }
  assert.equal(prunedIds.includes('a149'), true)
  assert.equal(prunedIds.includes('a011'), true)
  assert.equal(prunedIds.includes('a010'), false, 'leaf beyond the node budget is cut')
  assert.equal(prunedIds.includes('z-a'), false, 'isolated session beyond the node budget is cut')
  assert.equal(pruned.truncatedNodes, true)
  assert.equal(pruned.truncatedEdges, false)
  assert.equal(pruned.limited, true)
  assertConsistent(pruned)
})

test('session view: never silently collapses to nothing when the node cap separates every endpoint', () => {
  const sessions = []
  const edges = []
  // 150 centres with two edges each, and 300 leaves with one edge each. The
  // node cap keeps the centres (2 incident edges) and drops all leaves, so a
  // purely independent cap would leave zero edges.
  for (let i = 0; i < 150; i += 1) {
    const centre = 'c' + pad(i, 3)
    sessions.push(session(centre))
    for (let k = 0; k < 2; k += 1) {
      const leafIndex = i * 2 + k
      const leaf = 'l' + pad(leafIndex, 3)
      sessions.push(session(leaf))
      edges.push({
        id: 'explicit:reference:' + centre + '->' + leaf + ':1',
        type: 'explicit',
        kind: 'reference',
        from: centre,
        to: leaf,
      })
    }
  }
  const result = buildCanvasGraph(viewOf({ sessions, sessionEdges: edges }), 'sessions')
  assert.ok(result.sessions.length >= 2, 'fallback keeps a connected seed edge')
  assert.ok(result.edges.length >= 1, 'fallback keeps at least one edge')
  assert.equal(result.limited, true)
  assert.equal(result.truncatedNodes, true)
  assertConsistent(result)
})

test('topic view: dense 150 sessions + 110 topics + 510 edges yields a bounded, connected, non-empty graph', () => {
  const sessions = []
  for (let i = 0; i < 150; i += 1) {
    sessions.push(
      session('s' + pad(i, 3), {
        qaCount: (i * 13) % 17,
        updatedAt: T0 + i * 10,
      }),
    )
  }
  const topics = []
  for (let j = 0; j < 110; j += 1) {
    topics.push(topic('t' + pad(j, 3), { name: 'Topic ' + pad(j, 3), qaCount: 1000 - j * 3 }))
  }
  const edges = []
  let edgeCount = 0
  for (let i = 0; i < 150 && edgeCount < 510; i += 1) {
    for (const offset of [0, 1, 2, 3]) {
      if (edgeCount >= 510) break
      const j = (i + offset) % 110
      const from = sessions[i].id
      const to = topics[j].id
      edges.push({ id: 'topic:' + from + '->' + to, type: 'topic', from, to })
      sessions[i].topicIds.push(to)
      edgeCount += 1
    }
  }
  assert.equal(edges.length, 510)
  const view = deepFreeze(viewOf({ sessions, topics, topicEdges: edges }))
  const before = JSON.stringify(view)

  const result = buildCanvasGraph(view, 'topics')
  assert.equal(result.mode, 'topics')
  const nodeCount = result.sessions.length + result.topics.length
  assert.ok(nodeCount > 0, 'dense topic graph must not collapse to zero nodes')
  assert.ok(result.edges.length > 0, 'dense topic graph must keep edges')
  assert.ok(nodeCount <= MAX_CANVAS_NODES, 'node count ' + nodeCount)
  assert.ok(result.edges.length <= MAX_CANVAS_EDGES, 'edge count ' + result.edges.length)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedNodes, true)
  assert.equal(result.limited, result.truncatedNodes || result.truncatedEdges)
  assertConsistent(result)
  // The highest-qaCount topic is the first seed and stays in the graph.
  assert.ok(result.topics.some(item => item.id === 'topic:t000'))
  assert.ok(result.sessions.length > 0)
  assert.equal(JSON.stringify(view), before, 'input view must not be mutated')

  // Deterministic across repeated calls and independent of input order.
  const again = buildCanvasGraph(view, 'topics')
  assert.deepEqual(ids(again.sessions), ids(result.sessions))
  assert.deepEqual(ids(again.topics), ids(result.topics))
  assert.deepEqual(ids(again.edges), ids(result.edges))
  const reversed = buildCanvasGraph(
    viewOf({
      sessions: sessions.slice().reverse(),
      topics: topics.slice().reverse(),
      topicEdges: edges.slice().reverse(),
    }),
    'topics',
  )
  assert.deepEqual(ids(reversed.sessions), ids(result.sessions))
  assert.deepEqual(ids(reversed.topics), ids(result.topics))
  assert.deepEqual(ids(reversed.edges), ids(result.edges))
  assert.equal(reversed.limited, result.limited)
})

test('topic view: connected greedy growth survives the disconnected-top-rank case that broke the old caps', () => {
  // 100 heavy sessions (3 topics each, low-qaCount topics L) and 40 light
  // sessions (1 topic each, high-qaCount topics H). Old independent caps kept
  // the top 90 heavy sessions and the top 60 H topics, which share no edges.
  const lowTopics = []
  for (let j = 0; j < 30; j += 1) {
    lowTopics.push(topic('l' + pad(j), { name: 'L' + pad(j), qaCount: 1 }))
  }
  const highTopics = []
  for (let j = 0; j < 60; j += 1) {
    highTopics.push(topic('h' + pad(j), { name: 'H' + pad(j), qaCount: 500 }))
  }
  const sessions = []
  const edges = []
  for (let i = 0; i < 100; i += 1) {
    const topicIds = [
      lowTopics[i % 30].id,
      lowTopics[(i + 1) % 30].id,
      lowTopics[(i + 2) % 30].id,
    ]
    const heavy = session('hvy' + pad(i, 3), {
      qaCount: 1000 - i,
      updatedAt: 500_000 - i,
      topicIds,
    })
    sessions.push(heavy)
    for (const topicId of topicIds) {
      edges.push({ id: 'topic:' + heavy.id + '->' + topicId, type: 'topic', from: heavy.id, to: topicId })
    }
  }
  for (let j = 0; j < 40; j += 1) {
    const topicId = highTopics[j % 60].id
    const light = session('lit' + pad(j, 3), {
      qaCount: 10,
      updatedAt: 900_000 - j,
      topicIds: [topicId],
    })
    sessions.push(light)
    edges.push({ id: 'topic:' + light.id + '->' + topicId, type: 'topic', from: light.id, to: topicId })
  }
  assert.equal(edges.length, 340)
  const view = deepFreeze(viewOf({ sessions, topics: [...lowTopics, ...highTopics], topicEdges: edges }))

  const result = buildCanvasGraph(view, 'topics')
  assert.ok(result.sessions.length > 0, 'must keep sessions')
  assert.ok(result.topics.length > 0, 'must keep topics')
  assert.ok(result.edges.length > 0, 'must keep edges between them')
  assert.ok(result.sessions.length + result.topics.length <= MAX_CANVAS_NODES)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedNodes, true)
  assertConsistent(result)
  // Every kept edge joins a kept session to a kept topic, and the selected
  // graph is non-empty even though the high-ranked sessions/topics are not
  // directly connected.
  for (const edge of result.edges) {
    assert.ok(result.sessions.some(item => item.id === edge.from))
    assert.ok(result.topics.some(item => item.id === edge.to))
  }
})

test('topic view: edge budget applies topic qaCount/session priority at 300 edges and prunes starved nodes', () => {
  const sessions = []
  const topics = []
  const edges = []
  for (let i = 0; i < 20; i += 1) sessions.push(session('s' + pad(i), { qaCount: 100 - i, updatedAt: T0 + i }))
  for (let j = 0; j < 30; j += 1) {
    topics.push(topic('t' + pad(j), { name: 'T' + pad(j), qaCount: 100 - j }))
  }
  for (const s of sessions) s.topicIds = topics.map(item => item.id)
  for (const s of sessions) {
    for (const t of topics) {
      edges.push({ id: 'topic:' + s.id + '->' + t.id, type: 'topic', from: s.id, to: t.id })
    }
  }
  assert.equal(edges.length, 600)
  const view = deepFreeze(viewOf({ sessions, topics, topicEdges: edges }))

  const result = buildCanvasGraph(view, 'topics')
  assert.equal(result.sessions.length, 20)
  assert.equal(result.topics.length, 15)
  assert.equal(result.edges.length, 300)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedEdges, true)
  assert.equal(result.truncatedNodes, false)
  assert.deepEqual(ids(result.topics), topics.slice(0, 15).map(item => item.id))
  assert.deepEqual(ids(result.sessions), sessions.map(item => item.id))
  // Topic qaCount is non-increasing across the kept edge list.
  const topicQa = new Map(topics.map(item => [item.id, item.qaCount]))
  for (let i = 1; i < result.edges.length; i += 1) {
    assert.ok(topicQa.get(result.edges[i - 1].to) >= topicQa.get(result.edges[i].to))
  }
  assertConsistent(result)
})

test('topic view: greedy growth is connected, priority-ordered per kind, and edge order follows the topic rules', () => {
  const sA = session('sA', { qaCount: 5, updatedAt: 200, topicIds: ['topic:t1', 'topic:t2'] })
  const sB = session('sB', { qaCount: 5, updatedAt: 100, topicIds: ['topic:t2', 'topic:t3'] })
  const sC = session('sC', { qaCount: 9, updatedAt: 300, topicIds: ['topic:t1'] })
  const t1 = topic('t1', { name: 'Alpha', qaCount: 10 })
  const t2 = topic('t2', { name: 'Beta', qaCount: 10 })
  const t3 = topic('t3', { name: 'Gamma', qaCount: 5 })
  const edges = [
    { id: 'e1', type: 'topic', from: 'sA', to: 'topic:t1' },
    { id: 'e2', type: 'topic', from: 'sA', to: 'topic:t2' },
    { id: 'e3', type: 'topic', from: 'sB', to: 'topic:t2' },
    { id: 'e4', type: 'topic', from: 'sB', to: 'topic:t3' },
    { id: 'e5', type: 'topic', from: 'sC', to: 'topic:t1' },
  ]
  const view = viewOf({ sessions: [sC, sB, sA], topics: [t3, t1, t2], topicEdges: edges.slice().reverse() })

  const result = buildCanvasGraph(view, 'topics')
  assert.deepEqual(ids(result.sessions), ['sA', 'sB', 'sC'])
  assert.deepEqual(ids(result.topics), ['topic:t1', 'topic:t2', 'topic:t3'])
  assert.deepEqual(ids(result.edges), ['e5', 'e1', 'e2', 'e3', 'e4'])
  assert.equal(result.limited, false)
  assert.equal(result.truncatedNodes, false)
  assert.equal(result.truncatedEdges, false)
  assertConsistent(result)

  // A topic view with no topic edges is empty (no floating nodes).
  const noEdges = buildCanvasGraph(
    viewOf({ sessions: [session('s1', { topicIds: ['topic:t1'] })], topics: [t1] }),
    'topics',
  )
  assert.deepEqual(noEdges.sessions, [])
  assert.deepEqual(noEdges.topics, [])
  assert.deepEqual(noEdges.edges, [])
  assert.equal(noEdges.limited, false)
})

test('topic view: node cap keeps a connected star bounded at 150 nodes and 149 edges', () => {
  const star = topic('t1', { name: 'Star', qaCount: 1000 })
  const sessions = []
  const edges = []
  for (let i = 0; i < 200; i += 1) {
    const s = session('s' + pad(i, 3), { qaCount: i, updatedAt: T0 + i, topicIds: [star.id] })
    sessions.push(s)
    edges.push({ id: 'topic:' + s.id + '->' + star.id, type: 'topic', from: s.id, to: star.id })
  }
  const result = buildCanvasGraph(
    viewOf({ sessions, topics: [star], topicEdges: edges }),
    'topics',
  )
  assert.equal(result.topics.length, 1)
  assert.equal(result.sessions.length, 149)
  assert.equal(result.sessions.length + result.topics.length, 150)
  assert.equal(result.edges.length, 149)
  assert.equal(result.limited, true)
  assert.equal(result.truncatedNodes, true)
  assert.equal(result.truncatedEdges, false)
  // Highest-qaCount sessions are added first: s199..s051.
  assert.equal(result.sessions[0].id, 's199')
  assert.equal(result.sessions[148].id, 's051')
  assertConsistent(result)
})
