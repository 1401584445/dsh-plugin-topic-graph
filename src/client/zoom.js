export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2.5
export const ZOOM_STEP = 1.25

const WHEEL_SENSITIVITY = 0.0015
const WHEEL_FACTOR_MIN = 0.7
const WHEEL_FACTOR_MAX = 1.4
const LINE_DELTA = 16
const PAGE_DELTA = 400

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value, min, max) {
  const number = finiteOr(value, min)
  return number < min ? min : number > max ? max : number
}

/**
 * Convert one native wheel event's vertical delta into a bounded zoom factor.
 * Wheel-up zooms in; pixels, lines and pages are normalized to a common scale.
 */
export function wheelZoomFactor(deltaY, deltaMode = 0) {
  const raw = finiteOr(deltaY, 0)
  const unit = deltaMode === 1 ? LINE_DELTA : deltaMode === 2 ? PAGE_DELTA : 1
  const normalized = raw * unit
  if (normalized === 0) return 1
  return clamp(
    Math.exp(-normalized * WHEEL_SENSITIVITY),
    WHEEL_FACTOR_MIN,
    WHEEL_FACTOR_MAX,
  )
}

/**
 * Zoom a viewport around a canvas-local anchor. The world point under the
 * anchor stays fixed, and the result is clamped to the supported zoom range.
 * Returns the original view when nothing changes.
 */
export function zoomViewAt(view, factor, anchorX, anchorY) {
  const source = view && typeof view === 'object' ? view : {}
  const x = finiteOr(source.x, 0)
  const y = finiteOr(source.y, 0)
  const currentZoom = clamp(finiteOr(source.zoom, 1), MIN_ZOOM, MAX_ZOOM)
  const safeFactor = finiteOr(factor, 1)
  if (!(safeFactor > 0)) return view ?? { zoom: currentZoom, x, y }
  const nextZoom = clamp(currentZoom * safeFactor, MIN_ZOOM, MAX_ZOOM)
  if (nextZoom === currentZoom && source.zoom === currentZoom && source.x === x && source.y === y) {
    return view
  }
  if (nextZoom === currentZoom) return view ?? { zoom: currentZoom, x, y }
  const ax = finiteOr(anchorX, 0)
  const ay = finiteOr(anchorY, 0)
  const worldX = (ax - x) / currentZoom
  const worldY = (ay - y) / currentZoom
  return {
    zoom: nextZoom,
    x: ax - worldX * nextZoom,
    y: ay - worldY * nextZoom,
  }
}
