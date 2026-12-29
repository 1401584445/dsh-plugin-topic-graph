import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_ZOOM,
  MIN_ZOOM,
  wheelZoomFactor,
  zoomViewAt,
} from '../src/client/zoom.js'

function closeTo(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be close to ${expected}`)
}

test('wheelZoomFactor zooms in on wheel up and out on wheel down', () => {
  assert.ok(wheelZoomFactor(-100) > 1)
  assert.ok(wheelZoomFactor(100) < 1)
  assert.ok(wheelZoomFactor(-100) < 1.4)
  assert.ok(wheelZoomFactor(100) > 0.7)
})

test('wheelZoomFactor ignores zero and invalid deltas', () => {
  assert.equal(wheelZoomFactor(0), 1)
  assert.equal(wheelZoomFactor(undefined), 1)
  assert.equal(wheelZoomFactor(Number.NaN), 1)
  assert.equal(wheelZoomFactor(Infinity), 1)
})

test('wheelZoomFactor normalizes line and page delta modes', () => {
  closeTo(wheelZoomFactor(3, 1), wheelZoomFactor(48, 0))
  closeTo(wheelZoomFactor(1, 2), wheelZoomFactor(400, 0))
  assert.equal(wheelZoomFactor(100, 99), wheelZoomFactor(100, 0))
})

test('wheelZoomFactor bounds very large wheel deltas', () => {
  assert.equal(wheelZoomFactor(-100000), 1.4)
  assert.equal(wheelZoomFactor(100000), 0.7)
})

test('zoomViewAt keeps the world point under the anchor fixed', () => {
  const view = { zoom: 1, x: 20, y: -10 }
  const anchorX = 300
  const anchorY = 200
  const worldXBefore = (anchorX - view.x) / view.zoom
  const worldYBefore = (anchorY - view.y) / view.zoom
  const next = zoomViewAt(view, 1.25, anchorX, anchorY)
  assert.ok(next.zoom > view.zoom)
  closeTo((anchorX - next.x) / next.zoom, worldXBefore)
  closeTo((anchorY - next.y) / next.zoom, worldYBefore)
  assert.deepEqual(view, { zoom: 1, x: 20, y: -10 })
})

test('zoomViewAt clamps to the supported zoom range and returns the same view at limits', () => {
  const maxView = { zoom: MAX_ZOOM, x: 10, y: 20 }
  assert.equal(zoomViewAt(maxView, 2, 100, 100), maxView)
  const minView = { zoom: MIN_ZOOM, x: 10, y: 20 }
  assert.equal(zoomViewAt(minView, 0.5, 100, 100), minView)
  assert.equal(zoomViewAt({ zoom: 2, x: 0, y: 0 }, 2, 50, 50).zoom, MAX_ZOOM)
  assert.equal(zoomViewAt({ zoom: 0.5, x: 0, y: 0 }, 0.25, 50, 50).zoom, MIN_ZOOM)
})

test('zoomViewAt handles invalid or missing inputs defensively', () => {
  assert.deepEqual(zoomViewAt(null, 1, 0, 0), { zoom: 1, x: 0, y: 0 })
  const view = { zoom: 1, x: 0, y: 0 }
  assert.equal(zoomViewAt(view, 0, 50, 50), view)
  assert.equal(zoomViewAt(view, -1, 50, 50), view)
  const next = zoomViewAt({}, 1.2, Number.NaN, Infinity)
  assert.ok(Number.isFinite(next.zoom) && Number.isFinite(next.x) && Number.isFinite(next.y))
})
