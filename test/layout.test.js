import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { layoutGraph } from '../src/client/layout.js'

const WIDTH = 1200
const HEIGHT = 800
const PADDING = 70

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) deepFreeze(value[key])
  }
  return value
}

function assertInside(result, ids, { width = WIDTH, height = HEIGHT, padding = PADDING } = {}) {
  for (const id of ids) {
    const { x, y } = result[id]
    assert.ok(Number.isFinite(x), `${id} x should be finite`)
    assert.ok(Number.isFinite(y), `${id} y should be finite`)
    assert.ok(x >= padding && x <= width - padding, `${id} x=${x} outside [${padding}, ${width - padding}]`)
    assert.ok(y >= padding && y <= height - padding, `${id} y=${y} outside [${padding}, ${height - padding}]`)
  }
}

function assertDistinct(result, minimum = 0.001) {
  const entries = Object.entries(result)
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const [idA, a] = entries[i]
      const [idB, b] = entries[j]
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      assert.ok(distance > minimum, `${idA} and ${idB} are too close: ${distance}`)
    }
  }
}

test('layoutGraph returns an empty object for no nodes and ignores edges', () => {
  assert.deepEqual(layoutGraph([], []), {})
  assert.deepEqual(layoutGraph([], [{ from: 'a', to: 'b' }]), {})
})

test('layoutGraph centers a single node', () => {
  assert.deepEqual(layoutGraph([{ id: 'only' }], [], { width: 640, height: 480, padding: 40 }), {
    only: { x: 320, y: 240 },
  })
  assert.deepEqual(layoutGraph([{ id: 'only' }], [], { width: 1200, height: 800 }), {
    only: { x: 600, y: 400 },
  })
})

test('layoutGraph produces finite bounded plain positions for a connected graph and isolated nodes', () => {
  const nodes = [
    { id: 's1', type: 'session' },
    { id: 's2', type: 'session' },
    { id: 't1', type: 'topic' },
    { id: 's3', type: 'session' },
    { id: 'isolated-1' },
    { id: 'isolated-2' },
  ]
  const edges = [
    { from: 's1', to: 't1' },
    { from: 's2', to: 't1' },
    { from: 's1', to: 's2' },
  ]
  const result = layoutGraph(nodes, edges)
  assert.deepEqual(Object.keys(result).sort(), nodes.map(node => node.id).sort())
  assertInside(result, nodes.map(node => node.id))
  assertDistinct(result)
  for (const [id, position] of Object.entries(result)) {
    assert.equal(Object.getPrototypeOf(position), Object.prototype, `${id} position should be a plain object`)
    assert.deepEqual(Object.keys(position).sort(), ['x', 'y'])
  }
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
})

test('layoutGraph keeps isolated nodes inside bounds and gives them distinct positions', () => {
  const nodes = Array.from({ length: 8 }, (_, index) => ({ id: `iso-${index}` }))
  const result = layoutGraph(nodes, [])
  assert.deepEqual(Object.keys(result).sort(), nodes.map(node => node.id).sort())
  assertInside(result, nodes.map(node => node.id))
  assertDistinct(result)
})

test('layoutGraph gives every node in a larger fixture a distinct position', () => {
  const nodes = Array.from({ length: 12 }, (_, index) => ({ id: `node-${index}` }))
  const edges = [
    { from: 'node-0', to: 'node-1' },
    { from: 'node-1', to: 'node-2' },
    { from: 'node-2', to: 'node-3' },
    { from: 'node-4', to: 'node-5' },
    { from: 'node-5', to: 'node-6' },
    { from: 'node-7', to: 'node-8' },
    { from: 'node-8', to: 'node-9' },
    { from: 'node-9', to: 'node-10' },
    { from: 'node-10', to: 'node-11' },
  ]
  const result = layoutGraph(nodes, edges)
  assertInside(result, nodes.map(node => node.id))
  assertDistinct(result)
})

test('layoutGraph is deterministic and JSON-serializable', () => {
  const nodes = [
    { id: 'a' },
    { id: 'b' },
    { id: 'c' },
    { id: 'd' },
    { id: 'e' },
    { id: 'f' },
    { id: 'isolated' },
  ]
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'd' },
    { from: 'd', to: 'e' },
    { from: 'e', to: 'a' },
    { from: 'a', to: 'f' },
  ]
  const first = layoutGraph(nodes, edges)
  const second = layoutGraph(nodes, edges)
  assert.deepEqual(first, second)
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first)
})

test('layoutGraph respects custom width, height and padding', () => {
  const nodes = Array.from({ length: 6 }, (_, index) => ({ id: `n${index}` }))
  const edges = Array.from({ length: 5 }, (_, index) => ({ from: `n${index}`, to: `n${index + 1}` }))
  const small = layoutGraph(nodes, edges, { width: 500, height: 320, padding: 24 })
  assertInside(small, nodes.map(node => node.id), { width: 500, height: 320, padding: 24 })
  const large = layoutGraph(nodes, edges, { width: 900, height: 900, padding: 120 })
  assertInside(large, nodes.map(node => node.id), { width: 900, height: 900, padding: 120 })
  assert.notDeepEqual(small, large)
  assert.notDeepEqual(small, layoutGraph(nodes, edges))
})

test('layoutGraph ignores edges with missing endpoints, self-loops and malformed entries', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const baseEdges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ]
  const noisyEdges = [
    ...baseEdges,
    { from: 'a', to: 'a' },
    { from: 'a', to: 'missing' },
    { from: 'missing', to: 'b' },
    { from: null, to: 'b' },
    { from: 'b', to: undefined },
    null,
  ]
  const options = { width: 800, height: 600, padding: 50 }
  assert.deepEqual(layoutGraph(nodes, noisyEdges, options), layoutGraph(nodes, baseEdges, options))
})

test('layoutGraph does not mutate nodes, edges or options', () => {
  const nodes = [
    { id: 'a', meta: { label: 'A' } },
    { id: 'b', meta: { label: 'B' } },
    { id: 'c', meta: { label: 'C' } },
  ]
  const edges = [
    { from: 'a', to: 'b', weight: 2 },
    { from: 'b', to: 'c' },
  ]
  const options = { width: 700, height: 500, padding: 30, iterations: 60 }
  const nodesBefore = JSON.parse(JSON.stringify(nodes))
  const edgesBefore = JSON.parse(JSON.stringify(edges))
  const optionsBefore = { ...options }
  deepFreeze(nodes)
  deepFreeze(edges)
  deepFreeze(options)

  const result = layoutGraph(nodes, edges, options)
  assert.deepEqual(nodes, nodesBefore)
  assert.deepEqual(edges, edgesBefore)
  assert.deepEqual(options, optionsBefore)
  assertInside(result, ['a', 'b', 'c'], { width: 700, height: 500, padding: 30 })
})

test('layoutGraph uses edges to pull connected nodes closer than unconnected ones', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }]
  const options = { width: 800, height: 600, padding: 40 }
  const connected = layoutGraph(nodes, [{ from: 'a', to: 'b' }], options)
  const unconnected = layoutGraph(nodes, [], options)
  assert.notDeepEqual(connected, unconnected)
  const connectedDistance = Math.hypot(connected.a.x - connected.b.x, connected.a.y - connected.b.y)
  const unconnectedDistance = Math.hypot(unconnected.a.x - unconnected.b.x, unconnected.a.y - unconnected.b.y)
  assert.ok(
    connectedDistance < unconnectedDistance,
    `connected distance ${connectedDistance} should be smaller than unconnected distance ${unconnectedDistance}`,
  )
})

test('layoutGraph lays out 150 nodes in reasonable time', () => {
  const nodes = Array.from({ length: 150 }, (_, index) => ({ id: `n${index}` }))
  const edges = []
  for (let index = 0; index < 150; index += 1) {
    edges.push({ from: `n${index}`, to: `n${(index + 1) % 150}` })
    if (index % 7 === 0) edges.push({ from: `n${index}`, to: `n${(index + 13) % 150}` })
  }
  const start = performance.now()
  const result = layoutGraph(nodes, edges)
  const elapsed = performance.now() - start
  assert.equal(Object.keys(result).length, 150)
  assertInside(result, nodes.map(node => node.id))
  assertDistinct(result)
  assert.ok(elapsed < 2000, `layout of 150 nodes took ${elapsed.toFixed(1)}ms`)
})

test('layoutGraph stores prototype-like ids as own data properties in a normal object', () => {
  const ids = ['__proto__', 'constructor', 'prototype', '__proto__x', 'toString', 'hasOwnProperty']
  const nodes = ids.map(id => ({ id }))
  const edges = [
    { from: '__proto__', to: 'constructor' },
    { from: 'constructor', to: '__proto__x' },
    { from: 'toString', to: 'hasOwnProperty' },
  ]
  const options = { width: 800, height: 600, padding: 50 }
  const result = layoutGraph(nodes, edges, options)

  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.deepEqual(Object.keys(result).sort(), [...ids].sort())
  for (const id of ids) {
    assert.equal(Object.hasOwn(result, id), true, `${id} should be an own property`)
    const descriptor = Object.getOwnPropertyDescriptor(result, id)
    assert.equal(descriptor.enumerable, true, `${id} should be enumerable`)
    assert.equal(descriptor.writable, true, `${id} should be writable`)
    assert.equal(descriptor.configurable, true, `${id} should be configurable`)
    assert.equal(typeof descriptor.value.x, 'number')
    assert.equal(typeof descriptor.value.y, 'number')
  }
  assertInside(result, ids, options)
  assertDistinct(result)

  const roundTrip = JSON.parse(JSON.stringify(result))
  assert.deepEqual(roundTrip, result)
  assert.deepEqual(Object.keys(roundTrip).sort(), [...ids].sort())
})

test('layoutGraph centers a single node whose id is __proto__ without touching the prototype', () => {
  const result = layoutGraph([{ id: '__proto__' }], [], { width: 640, height: 480, padding: 40 })
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.deepEqual(Object.keys(result), ['__proto__'])
  assert.equal(Object.hasOwn(result, '__proto__'), true)
  assert.deepEqual(Object.getOwnPropertyDescriptor(result, '__proto__').value, { x: 320, y: 240 })
  assert.equal(Object.getOwnPropertyDescriptor(result, 'x'), undefined)
  assert.equal({}.x, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('layoutGraph collapses duplicate ids to one node, keeping the first occurrence', () => {
  const nodes = [
    { id: 'dup', label: 'first' },
    { id: 'other' },
    { id: 'dup', label: 'second' },
    { id: '1', label: 'string one' },
    { id: 1, label: 'number one' },
  ]
  const edges = [{ from: 'dup', to: 'other' }]
  const options = { width: 600, height: 400, padding: 40 }
  const result = layoutGraph(nodes, edges, options)

  assert.deepEqual(Object.keys(result).sort(), ['1', 'dup', 'other'])
  assertInside(result, ['1', 'dup', 'other'], options)
  assertDistinct(result)

  const deduped = layoutGraph([nodes[0], nodes[1], nodes[3]], edges, options)
  assert.deepEqual(result, deduped)
})
