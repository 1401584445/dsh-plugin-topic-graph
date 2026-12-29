const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

// Force-layout tuning. Repulsion and attraction follow the classic
// Fruchterman-Reingold forms (k^2 / d and d^2 / k); gravity keeps disconnected
// components from drifting onto the canvas walls.
const REPULSION = 1
const ATTRACTION = 1
const GRAVITY = 5

function finiteNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value
}

/**
 * Deterministic force-directed layout for graph nodes.
 *
 * `nodes` is an array of objects with unique `id`s; `edges` is an array of
 * `{ from, to }` ids. Returns a plain `{ [id]: { x, y } }` map. Positions are
 * seeded on a golden-angle spiral and kept inside
 * `[padding, width - padding] x [padding, height - padding]`.
 */
export function layoutGraph(nodes, edges, options = {}) {
  const nodeList = Array.isArray(nodes) ? nodes : []
  const edgeList = Array.isArray(edges) ? edges : []
  const settings = options && typeof options === 'object' ? options : {}

  const width = Math.max(0, finiteNumber(settings.width, 1200))
  const height = Math.max(0, finiteNumber(settings.height, 800))
  const requestedPadding = finiteNumber(settings.padding, 70)
  // Padding can never be more than half of either dimension; clamping keeps
  // the bounds valid and coordinates finite even for tiny canvases.
  const padding = Math.min(Math.max(0, requestedPadding), width / 2, height / 2)
  const iterationCount = Math.max(0, Math.floor(finiteNumber(settings.iterations, 180)))

  const keys = []
  const seen = new Set()
  for (const node of nodeList) {
    if (!node || typeof node !== 'object') continue
    if (node.id === undefined || node.id === null) continue
    const key = String(node.id)
    if (seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }

  const count = keys.length
  if (count === 0) return {}

  const centerX = width / 2
  const centerY = height / 2
  const minX = padding
  const maxX = width - padding
  const minY = padding
  const maxY = height - padding

  if (count === 1) {
    return Object.fromEntries([
      [keys[0], { x: clamp(centerX, minX, maxX), y: clamp(centerY, minY, maxY) }],
    ])
  }

  const usableWidth = Math.max(0, width - 2 * padding)
  const usableHeight = Math.max(0, height - 2 * padding)

  const x = new Float64Array(count)
  const y = new Float64Array(count)
  for (let index = 0; index < count; index += 1) {
    const fraction = Math.sqrt((index + 0.5) / count)
    const angle = index * GOLDEN_ANGLE
    x[index] = clamp(centerX + Math.cos(angle) * fraction * 0.48 * usableWidth, minX, maxX)
    y[index] = clamp(centerY + Math.sin(angle) * fraction * 0.48 * usableHeight, minY, maxY)
  }

  const indexById = new Map()
  for (let index = 0; index < count; index += 1) indexById.set(keys[index], index)

  const links = []
  for (const edge of edgeList) {
    if (!edge || typeof edge !== 'object') continue
    if (edge.from === undefined || edge.from === null) continue
    if (edge.to === undefined || edge.to === null) continue
    const from = indexById.get(String(edge.from))
    const to = indexById.get(String(edge.to))
    if (from === undefined || to === undefined || from === to) continue
    links.push(from, to)
  }

  const area = usableWidth * usableHeight
  const k = Math.sqrt((area > 0 ? area : 1) / count)
  const startTemperature = Math.max(usableWidth, usableHeight) / 10
  const cooling = iterationCount > 0 ? Math.pow(0.01, 1 / iterationCount) : 0
  let temperature = startTemperature

  const dispX = new Float64Array(count)
  const dispY = new Float64Array(count)

  for (let iteration = 0; iteration < iterationCount; iteration += 1) {
    dispX.fill(0)
    dispY.fill(0)

    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        let dx = x[a] - x[b]
        let dy = y[a] - y[b]
        let distance = Math.sqrt(dx * dx + dy * dy)
        if (distance < 1e-6) {
          // Deterministic pseudo-direction for coincident nodes; there is no
          // randomness anywhere in this layout.
          const angle = ((a * 131 + b * 71) % 360) * (Math.PI / 180)
          dx = Math.cos(angle)
          dy = Math.sin(angle)
          distance = 1e-6
        }
        const force = (REPULSION * k * k) / distance
        const ux = dx / distance
        const uy = dy / distance
        dispX[a] += ux * force
        dispY[a] += uy * force
        dispX[b] -= ux * force
        dispY[b] -= uy * force
      }
    }

    for (let link = 0; link < links.length; link += 2) {
      const a = links[link]
      const b = links[link + 1]
      const dx = x[b] - x[a]
      const dy = y[b] - y[a]
      const distance = Math.sqrt(dx * dx + dy * dy)
      if (distance < 1e-9) continue
      const force = (ATTRACTION * distance * distance) / k
      const ux = dx / distance
      const uy = dy / distance
      dispX[a] += ux * force
      dispY[a] += uy * force
      dispX[b] -= ux * force
      dispY[b] -= uy * force
    }

    for (let index = 0; index < count; index += 1) {
      dispX[index] += (centerX - x[index]) * GRAVITY
      dispY[index] += (centerY - y[index]) * GRAVITY

      const magnitude = Math.sqrt(dispX[index] * dispX[index] + dispY[index] * dispY[index])
      if (magnitude > 0) {
        const scale = Math.min(magnitude, temperature) / magnitude
        x[index] += dispX[index] * scale
        y[index] += dispY[index] * scale
      }
      x[index] = clamp(x[index], minX, maxX)
      y[index] = clamp(y[index], minY, maxY)
    }

    temperature *= cooling
  }

  // Object.fromEntries defines own data properties, so ids such as
  // "__proto__", "constructor" and "prototype" stay ordinary enumerable keys
  // instead of touching Object.prototype.
  return Object.fromEntries(keys.map((key, index) => [key, { x: x[index], y: y[index] }]))
}
