import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { layoutGraph } from './layout.js'
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, wheelZoomFactor, zoomViewAt } from './zoom.js'

const WORLD_WIDTH = 1200
const WORLD_HEIGHT = 800
const LAYOUT_ITERATIONS = 180
const FIT_MARGIN = 24
const EDGE_SPACING = 30
const DRAG_THRESHOLD = 3
const NODE_DRAG_MARGIN = 64
const EDGE_TYPES = new Set(['shared', 'explicit', 'manual', 'topic'])
const PAIR_SEPARATOR = '\u0000'

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function clamp(value, min, max) {
  const number = finiteOr(value, min)
  return number < min ? min : number > max ? max : number
}

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function round(value) {
  return Math.round(value * 100) / 100
}

function pairKey(a, b) {
  return a <= b ? a + PAIR_SEPARATOR + b : b + PAIR_SEPARATOR + a
}

function edgeLabelClassFor(stateClass) {
  if (stateClass === 'tg-edge-selected') return 'tg-edge-label tg-edge-label-selected'
  if (stateClass === 'tg-edge-active') return 'tg-edge-label tg-edge-label-active'
  if (stateClass === 'tg-edge-dimmed') return 'tg-edge-label tg-edge-label-dimmed'
  return 'tg-edge-label'
}

/**
 * Compute the fit-to-container view. Returns null when the container has no
 * measurable size so callers can keep the previous view untouched.
 */
function computeFit(width, height) {
  if (!(width > 0) || !(height > 0)) return null
  const availableWidth = Math.max(1, width - FIT_MARGIN * 2)
  const availableHeight = Math.max(1, height - FIT_MARGIN * 2)
  const zoom = clamp(
    Math.min(availableWidth / WORLD_WIDTH, availableHeight / WORLD_HEIGHT),
    MIN_ZOOM,
    MAX_ZOOM,
  )
  return {
    zoom,
    x: (width - WORLD_WIDTH * zoom) / 2,
    y: (height - WORLD_HEIGHT * zoom) / 2,
  }
}

function closestFromTarget(target, selector) {
  if (!target || typeof target.closest !== 'function') return false
  try {
    return target.closest(selector) !== null
  } catch {
    return false
  }
}

/**
 * Self-contained SVG + HTML graph canvas. Layout is computed only when the
 * `nodes` or `edges` arrays change; selection changes merely restyle classes.
 */
export function GraphCanvas({ nodes, edges, selection, onSelect, t, emptyText }) {
  const containerRef = useRef(null)
  const dragRef = useRef(null)
  const nodeDragRef = useRef(null)
  const nodeClickGuardRef = useRef({ key: null, until: 0 })
  const autoFitRef = useRef(true)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const [nodeOverrides, setNodeOverrides] = useState({})
  const viewRef = useRef(view)
  viewRef.current = view
  // Unique marker id per canvas instance. useId() returns ids containing
  // punctuation that is awkward inside url(#...), so keep only safe characters.
  const instanceId = useId()
  const markerId = 'tg-edge-arrow-' + instanceId.replace(/[^A-Za-z0-9_-]/g, '')

  const baseGeometry = useMemo(() => {
    const rawNodes = asArray(nodes)
    const rawEdges = asArray(edges)

    const safeNodes = []
    const seen = new Set()
    for (const node of rawNodes) {
      if (!node || typeof node !== 'object') continue
      if (node.id === null || node.id === undefined) continue
      const key = String(node.id)
      if (seen.has(key)) continue
      seen.add(key)
      safeNodes.push({
        id: node.id,
        key,
        kind: node.kind === 'topic' ? 'topic' : 'session',
        label: typeof node.label === 'string' ? node.label : '',
      })
    }

    const candidates = []
    for (const edge of rawEdges) {
      if (!edge || typeof edge !== 'object') continue
      if (edge.id === null || edge.id === undefined) continue
      if (edge.from === null || edge.from === undefined) continue
      if (edge.to === null || edge.to === undefined) continue
      const fromKey = String(edge.from)
      const toKey = String(edge.to)
      if (fromKey === toKey) continue
      if (!seen.has(fromKey) || !seen.has(toKey)) continue
      candidates.push({
        edge,
        fromKey,
        toKey,
        type: EDGE_TYPES.has(edge.type) ? edge.type : 'topic',
      })
    }

    const positions = layoutGraph(
      safeNodes,
      candidates.map(item => item.edge),
      { width: WORLD_WIDTH, height: WORLD_HEIGHT, iterations: LAYOUT_ITERATIONS },
    )

    const nodeItems = []
    const nodeByKey = new Map()
    for (const node of safeNodes) {
      const position = positions[node.key]
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue
      const item = { ...node, x: position.x, y: position.y }
      nodeItems.push(item)
      nodeByKey.set(node.key, item)
    }

    // Count how many edges share an unordered pair so parallel edges (for
    // example a shared and a manual relation between the same two sessions)
    // can be drawn as separate, lightly curved paths instead of overlapping.
    const pairCounts = new Map()
    for (const candidate of candidates) {
      if (!nodeByKey.has(candidate.fromKey) || !nodeByKey.has(candidate.toKey)) continue
      const key = pairKey(candidate.fromKey, candidate.toKey)
      pairCounts.set(key, (pairCounts.get(key) || 0) + 1)
    }

    const pairSeen = new Map()
    const edgeItems = []
    for (const candidate of candidates) {
      const fromNode = nodeByKey.get(candidate.fromKey)
      const toNode = nodeByKey.get(candidate.toKey)
      if (!fromNode || !toNode) continue
      const key = pairKey(candidate.fromKey, candidate.toKey)
      const total = pairCounts.get(key) || 1
      const index = pairSeen.get(key) || 0
      pairSeen.set(key, index + 1)

      const offset = (index - (total - 1) / 2) * EDGE_SPACING
      // Geometry is always computed from the lexicographically smaller key to
      // the larger one, so every edge in a pair bends to the same side. The
      // drawn path still runs from edge.from to edge.to so that arrow markers
      // on directed edges point at the real target.
      const forward = candidate.fromKey <= candidate.toKey
      const low = forward ? fromNode : toNode
      const high = forward ? toNode : fromNode
      let dx = high.x - low.x
      let dy = high.y - low.y
      let length = Math.sqrt(dx * dx + dy * dy)
      if (!(length > 1e-6)) {
        dx = 1
        dy = 0
        length = 1
      }
      const nx = -dy / length
      const ny = dx / length
      const midX = (low.x + high.x) / 2
      const midY = (low.y + high.y) / 2
      const controlX = midX + nx * offset * 2
      const controlY = midY + ny * offset * 2
      const pathStart = forward ? low : high
      const pathEnd = forward ? high : low
      const pathD =
        'M ' + round(pathStart.x) + ' ' + round(pathStart.y) +
        ' Q ' + round(controlX) + ' ' + round(controlY) +
        ' ' + round(pathEnd.x) + ' ' + round(pathEnd.y)

      edgeItems.push({
        edge: candidate.edge,
        type: candidate.type,
        fromKey: candidate.fromKey,
        toKey: candidate.toKey,
        offset,
        forward,
        pathD,
        labelX: midX + nx * offset,
        labelY: midY + ny * offset,
        clickable: candidate.edge.clickable === true,
      })
    }

    return { nodes: nodeItems, edges: edgeItems }
  }, [nodes, edges])

  // A fresh layout (different graph data or view) starts with automatic node
  // positions again. Selection-only changes keep the arrays stable and retain
  // any nodes the user has dragged.
  useEffect(() => {
    setNodeOverrides(previous => (Object.keys(previous).length === 0 ? previous : {}))
  }, [nodes, edges])

  // Apply manual node overrides without re-running the expensive layout. Edge
  // and label geometry is rebuilt around the moved nodes on every change.
  const geometry = useMemo(() => {
    const positionByKey = new Map()
    const positionedNodes = baseGeometry.nodes.map(node => {
      const override = nodeOverrides[node.key]
      const x = override && Number.isFinite(override.x) ? override.x : node.x
      const y = override && Number.isFinite(override.y) ? override.y : node.y
      const positioned = x === node.x && y === node.y ? node : { ...node, x, y }
      positionByKey.set(node.key, positioned)
      return positioned
    })
    const positionedEdges = baseGeometry.edges.map(item => {
      const fromNode = positionByKey.get(item.fromKey)
      const toNode = positionByKey.get(item.toKey)
      if (!fromNode || !toNode) return item
      const low = item.forward ? fromNode : toNode
      const high = item.forward ? toNode : fromNode
      let dx = high.x - low.x
      let dy = high.y - low.y
      let length = Math.sqrt(dx * dx + dy * dy)
      if (!(length > 1e-6)) {
        dx = 1
        dy = 0
        length = 1
      }
      const nx = -dy / length
      const ny = dx / length
      const midX = (low.x + high.x) / 2
      const midY = (low.y + high.y) / 2
      const controlX = midX + nx * item.offset * 2
      const controlY = midY + ny * item.offset * 2
      const pathStart = item.forward ? low : high
      const pathEnd = item.forward ? high : low
      const pathD =
        'M ' + round(pathStart.x) + ' ' + round(pathStart.y) +
        ' Q ' + round(controlX) + ' ' + round(controlY) +
        ' ' + round(pathEnd.x) + ' ' + round(pathEnd.y)
      return {
        ...item,
        pathD,
        labelX: midX + nx * item.offset,
        labelY: midY + ny * item.offset,
      }
    })
    return { nodes: positionedNodes, edges: positionedEdges }
  }, [baseGeometry, nodeOverrides])

  const highlight = useMemo(() => {
    const result = {
      selectedNode: null,
      neighbors: new Set(),
      selectedEdge: null,
      activeEdges: new Set(),
      dimNodes: false,
      dimEdges: false,
    }
    const current = selection && typeof selection === 'object' ? selection : null
    if (!current) return result

    if (current.kind === 'edge') {
      const wanted = String(current.id)
      const selectedEdge = geometry.edges.find(item => String(item.edge.id) === wanted) || null
      if (!selectedEdge) return result
      result.selectedEdge = selectedEdge
      result.neighbors.add(selectedEdge.fromKey)
      result.neighbors.add(selectedEdge.toKey)
      result.dimNodes = true
      result.dimEdges = true
      return result
    }

    if (current.kind === 'session' || current.kind === 'topic') {
      const wanted = String(current.id)
      const node = geometry.nodes.find(item => item.key === wanted && item.kind === current.kind)
      if (!node) return result
      result.selectedNode = wanted
      for (const item of geometry.edges) {
        if (item.fromKey === wanted) {
          result.neighbors.add(item.toKey)
          result.activeEdges.add(String(item.edge.id))
        } else if (item.toKey === wanted) {
          result.neighbors.add(item.fromKey)
          result.activeEdges.add(String(item.edge.id))
        }
      }
      result.neighbors.delete(wanted)
      result.dimNodes = true
      result.dimEdges = true
      return result
    }

    return result
  }, [geometry, selection])

  const hasNodes = geometry.nodes.length > 0

  const fitView = useCallback(() => {
    const element = containerRef.current
    if (!element || typeof element.getBoundingClientRect !== 'function') return false
    let rect = null
    try {
      rect = element.getBoundingClientRect()
    } catch {
      rect = null
    }
    if (!rect) return false
    const next = computeFit(finiteOr(rect.width, 0), finiteOr(rect.height, 0))
    if (!next) return false
    setView(previous =>
      previous.zoom === next.zoom && previous.x === next.x && previous.y === next.y
        ? previous
        : next,
    )
    return true
  }, [])

  // Fit once on mount (or when the canvas switches between empty and drawn),
  // then keep refitting on container resizes while auto-fit is still active.
  useEffect(() => {
    fitView()
    const element = containerRef.current
    if (!element) return undefined
    const Observer = typeof ResizeObserver === 'function' ? ResizeObserver : null
    if (!Observer) return undefined
    let observer = null
    try {
      observer = new Observer(() => {
        if (autoFitRef.current) fitView()
      })
      observer.observe(element)
    } catch {
      if (observer) {
        try {
          observer.disconnect()
        } catch {
          // Ignore a failed disconnect; the observer was never usable.
        }
      }
      observer = null
    }
    return () => {
      if (observer) {
        try {
          observer.disconnect()
        } catch {
          // Cleanup is best effort.
        }
      }
    }
  }, [fitView, hasNodes])

  // A new set of nodes (view switch, filter change) gets refitted as long as the
  // user has not taken manual control of the viewport.
  useEffect(() => {
    if (autoFitRef.current) fitView()
  }, [fitView, nodes])

  // Release any pointer capture still held when the component unmounts.
  useEffect(
    () => () => {
      const drags = [dragRef.current, nodeDragRef.current]
      dragRef.current = null
      nodeDragRef.current = null
      for (const drag of drags) {
        if (!drag) continue
        const element = drag.captureEl
        if (
          element &&
          drag.pointerId !== undefined &&
          typeof element.releasePointerCapture === 'function'
        ) {
          try {
            element.releasePointerCapture(drag.pointerId)
          } catch {
            // The element may already be detached.
          }
        }
      }
    },
    [],
  )

  // Wheel zoom uses a native non-passive listener so the canvas can keep the
  // page from scrolling while scaling around the pointer position.
  useEffect(() => {
    const element = containerRef.current
    if (!element || !hasNodes || typeof element.addEventListener !== 'function') return undefined
    function handleWheel(event) {
      if (!event) return
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode)
      if (factor === 1) return
      if (typeof event.preventDefault === 'function') event.preventDefault()
      let rect = null
      try {
        rect = typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : null
      } catch {
        rect = null
      }
      const width = finiteOr(rect && rect.width, 0)
      const height = finiteOr(rect && rect.height, 0)
      const left = finiteOr(rect && rect.left, 0)
      const top = finiteOr(rect && rect.top, 0)
      let anchorX = width / 2
      let anchorY = height / 2
      if (width > 0 && height > 0) {
        anchorX = clamp(finiteOr(event.clientX, left + width / 2) - left, 0, width)
        anchorY = clamp(finiteOr(event.clientY, top + height / 2) - top, 0, height)
      }
      const previous = viewRef.current
      const currentZoom = clamp(finiteOr(previous.zoom, 1), MIN_ZOOM, MAX_ZOOM)
      const nextZoom = clamp(currentZoom * factor, MIN_ZOOM, MAX_ZOOM)
      if (nextZoom === currentZoom) return
      autoFitRef.current = false
      setView(previousView => zoomViewAt(previousView, factor, anchorX, anchorY))
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      if (typeof element.removeEventListener === 'function') {
        element.removeEventListener('wheel', handleWheel)
      }
    }
  }, [hasNodes])

  function zoomBy(factor) {
    const element = containerRef.current
    let width = 0
    let height = 0
    if (element && typeof element.getBoundingClientRect === 'function') {
      try {
        const rect = element.getBoundingClientRect()
        width = finiteOr(rect.width, 0)
        height = finiteOr(rect.height, 0)
      } catch {
        width = 0
        height = 0
      }
    }
    autoFitRef.current = false
    setView(previous => {
      const currentZoom = clamp(finiteOr(previous.zoom, 1), MIN_ZOOM, MAX_ZOOM)
      const nextZoom = clamp(currentZoom * factor, MIN_ZOOM, MAX_ZOOM)
      if (nextZoom === currentZoom) return previous
      if (!(width > 0) || !(height > 0)) {
        return { zoom: nextZoom, x: previous.x, y: previous.y }
      }
      const centerX = width / 2
      const centerY = height / 2
      const worldX = (centerX - previous.x) / currentZoom
      const worldY = (centerY - previous.y) / currentZoom
      return {
        zoom: nextZoom,
        x: centerX - worldX * nextZoom,
        y: centerY - worldY * nextZoom,
      }
    })
  }

  function handleFit() {
    autoFitRef.current = true
    fitView()
  }

  function handlePointerDown(event) {
    if (!event) return
    // With no nodes the canvas shows only the empty-state overlay, which may
    // contain interactive controls such as the search/filter reset button.
    // There is nothing to pan, so never capture the pointer or prevent default.
    if (!hasNodes) return
    if (event.button !== undefined && event.button !== 0) return
    const target = event.target
    if (
      closestFromTarget(target, '.tg-node') ||
      closestFromTarget(target, '.tg-edge-hit') ||
      closestFromTarget(target, '.tg-graph-tools')
    ) {
      return
    }
    const element = containerRef.current
    const pointerId = event.pointerId
    dragRef.current = {
      pointerId,
      startX: finiteOr(event.clientX, 0),
      startY: finiteOr(event.clientY, 0),
      panX: finiteOr(viewRef.current.x, 0),
      panY: finiteOr(viewRef.current.y, 0),
      moved: false,
      captureEl: element,
    }
    if (element && pointerId !== undefined && typeof element.setPointerCapture === 'function') {
      try {
        element.setPointerCapture(pointerId)
      } catch {
        // Pointer capture is optional; dragging still works inside the canvas.
      }
    }
    if (typeof event.preventDefault === 'function') event.preventDefault()
  }

  function startNodeDrag(event, node) {
    if (!event || !node) return
    if (event.button !== undefined && event.button !== 0) return
    const element = event.currentTarget
    const pointerId = event.pointerId
    nodeClickGuardRef.current = { key: null, until: 0 }
    nodeDragRef.current = {
      key: node.key,
      pointerId,
      startX: finiteOr(event.clientX, 0),
      startY: finiteOr(event.clientY, 0),
      baseX: finiteOr(node.x, 0),
      baseY: finiteOr(node.y, 0),
      moved: false,
      captureEl: element,
    }
    if (
      element &&
      pointerId !== undefined &&
      typeof element.setPointerCapture === 'function'
    ) {
      try {
        element.setPointerCapture(pointerId)
      } catch {
        // Pointer capture is optional; dragging still works inside the node.
      }
    }
  }

  function moveNodeDrag(event) {
    const drag = nodeDragRef.current
    if (!drag || !event) return
    if (
      drag.pointerId !== undefined &&
      event.pointerId !== undefined &&
      drag.pointerId !== event.pointerId
    ) {
      return
    }
    const dx = finiteOr(event.clientX, drag.startX) - drag.startX
    const dy = finiteOr(event.clientY, drag.startY) - drag.startY
    if (!drag.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return
      drag.moved = true
    }
    const zoom = clamp(finiteOr(viewRef.current.zoom, 1), MIN_ZOOM, MAX_ZOOM)
    const x = clamp(
      drag.baseX + dx / zoom,
      NODE_DRAG_MARGIN,
      WORLD_WIDTH - NODE_DRAG_MARGIN,
    )
    const y = clamp(
      drag.baseY + dy / zoom,
      NODE_DRAG_MARGIN,
      WORLD_HEIGHT - NODE_DRAG_MARGIN,
    )
    setNodeOverrides(previous => {
      const current = previous[drag.key]
      if (current && current.x === x && current.y === y) return previous
      return { ...previous, [drag.key]: { x, y } }
    })
  }

  function endNodeDrag(event) {
    const drag = nodeDragRef.current
    if (!drag) return false
    if (
      event &&
      drag.pointerId !== undefined &&
      event.pointerId !== undefined &&
      drag.pointerId !== event.pointerId
    ) {
      return true
    }
    nodeDragRef.current = null
    const element = drag.captureEl
    const pointerId = drag.pointerId
    if (element && pointerId !== undefined && typeof element.releasePointerCapture === 'function') {
      try {
        if (
          typeof element.hasPointerCapture !== 'function' ||
          element.hasPointerCapture(pointerId)
        ) {
          element.releasePointerCapture(pointerId)
        }
      } catch {
        // Capture is already gone.
      }
    }
    if (drag.moved) {
      nodeClickGuardRef.current = { key: drag.key, until: Date.now() + 250 }
    }
    return true
  }

  function handlePointerMove(event) {
    if (nodeDragRef.current) {
      moveNodeDrag(event)
      return
    }
    const drag = dragRef.current
    if (!drag || !event) return
    if (
      drag.pointerId !== undefined &&
      event.pointerId !== undefined &&
      drag.pointerId !== event.pointerId
    ) {
      return
    }
    const dx = finiteOr(event.clientX, drag.startX) - drag.startX
    const dy = finiteOr(event.clientY, drag.startY) - drag.startY
    if (!drag.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return
      drag.moved = true
      autoFitRef.current = false
    }
    setView(previous => ({
      zoom: previous.zoom,
      x: drag.panX + dx,
      y: drag.panY + dy,
    }))
  }

  function endDrag(event) {
    const drag = dragRef.current
    if (!drag) return
    if (
      event &&
      drag.pointerId !== undefined &&
      event.pointerId !== undefined &&
      drag.pointerId !== event.pointerId
    ) {
      return
    }
    dragRef.current = null
    const element = drag.captureEl || containerRef.current
    const pointerId = drag.pointerId
    if (element && pointerId !== undefined && typeof element.releasePointerCapture === 'function') {
      try {
        if (
          typeof element.hasPointerCapture !== 'function' ||
          element.hasPointerCapture(pointerId)
        ) {
          element.releasePointerCapture(pointerId)
        }
      } catch {
        // Capture is already gone.
      }
    }
  }

  function handleGestureEnd(event) {
    if (endNodeDrag(event)) return
    endDrag(event)
  }

  function selectEdge(item) {
    if (typeof onSelect !== 'function') return
    onSelect({ kind: 'edge', id: item.edge.id })
  }

  function handleEdgeKeyDown(event, item) {
    if (!event) return
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return
    if (typeof event.preventDefault === 'function') event.preventDefault()
    selectEdge(item)
  }

  function handleNodeClick(node) {
    if (typeof onSelect !== 'function') return
    const guard = nodeClickGuardRef.current
    if (guard.key === node.key && Date.now() < guard.until) {
      nodeClickGuardRef.current = { key: null, until: 0 }
      return
    }
    onSelect({ kind: node.kind === 'topic' ? 'topic' : 'session', id: node.id })
  }

  function edgeStateClass(item) {
    const id = String(item.edge.id)
    if (highlight.selectedEdge && String(highlight.selectedEdge.edge.id) === id) {
      return 'tg-edge-selected'
    }
    if (!highlight.dimEdges) return ''
    if (highlight.selectedEdge) return 'tg-edge-dimmed'
    return highlight.activeEdges.has(id) ? 'tg-edge-active' : 'tg-edge-dimmed'
  }

  function nodeStateClass(node) {
    if (highlight.selectedNode === node.key) return 'tg-node-selected'
    if (highlight.neighbors.has(node.key)) return 'tg-node-neighbor'
    if (highlight.dimNodes) return 'tg-node-dimmed'
    return ''
  }

  const hasCustomEmpty =
    emptyText !== undefined && emptyText !== null && emptyText !== false && emptyText !== ''

  return (
    <div
      className={'tg-graph' + (hasNodes ? '' : ' tg-graph-empty-root')}
      ref={containerRef}
      style={{ touchAction: 'none' }}
      title={hasNodes ? t('graph.zoomWheelHint') : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handleGestureEnd}
      onPointerCancel={handleGestureEnd}
      onLostPointerCapture={handleGestureEnd}
    >
      {hasNodes ? (
        <>
          <div className="tg-graph-tools" role="group" aria-label={t('graph.controls')}>
            <button
              type="button"
              className="tg-graph-tool"
              aria-label={t('graph.zoomIn')}
              title={t('graph.zoomIn')}
              onClick={() => zoomBy(ZOOM_STEP)}
            >
              +
            </button>
            <button
              type="button"
              className="tg-graph-tool"
              aria-label={t('graph.zoomOut')}
              title={t('graph.zoomOut')}
              onClick={() => zoomBy(1 / ZOOM_STEP)}
            >
              −
            </button>
            <button
              type="button"
              className="tg-graph-tool tg-graph-tool-fit"
              aria-label={t('graph.fit')}
              title={t('graph.fit')}
              onClick={handleFit}
            >
              {t('graph.fit')}
            </button>
          </div>
          <div
            className="tg-graph-world"
            style={{
              width: WORLD_WIDTH,
              height: WORLD_HEIGHT,
              transform:
                'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.zoom + ')',
              transformOrigin: '0 0',
            }}
          >
            <svg
              className="tg-graph-edges"
              width={WORLD_WIDTH}
              height={WORLD_HEIGHT}
              viewBox={'0 0 ' + WORLD_WIDTH + ' ' + WORLD_HEIGHT}
              focusable="false"
            >
              <defs>
                <marker
                  id={markerId}
                  viewBox="0 0 12 12"
                  refX="10"
                  refY="6"
                  markerWidth="12"
                  markerHeight="12"
                  markerUnits="userSpaceOnUse"
                  orient="auto"
                >
                  <path className="tg-edge-arrow" d="M 0 0 L 12 6 L 0 12 z" />
                </marker>
              </defs>
              {geometry.edges.map((item, index) => {
                const edge = item.edge
                const stateClass = edgeStateClass(item)
                const titleText =
                  typeof edge.title === 'string' && edge.title !== ''
                    ? edge.title
                    : typeof edge.label === 'string'
                      ? edge.label
                      : ''
                const labelText = typeof edge.label === 'string' ? edge.label : ''
                const typeLabel =
                  item.type === 'topic' ? t('label.topic') : t('edge.' + item.type)
                const accessibleName = titleText || labelText || typeLabel
                const visibleClass = ['tg-edge', 'tg-edge-' + item.type, stateClass]
                  .filter(Boolean)
                  .join(' ')
                const edgeSelected =
                  !!highlight.selectedEdge &&
                  String(highlight.selectedEdge.edge.id) === String(edge.id)
                return (
                  <g
                    key={String(edge.id) + ':' + index}
                    className={'tg-edge-group tg-edge-group-' + item.type}
                  >
                    <path
                      className={visibleClass}
                      d={item.pathD}
                      fill="none"
                      stroke="currentColor"
                      markerEnd={item.type === 'explicit' ? 'url(#' + markerId + ')' : undefined}
                      aria-hidden="true"
                      focusable="false"
                    >
                      {titleText ? <title>{titleText}</title> : null}
                    </path>
                    {item.clickable ? (
                      <path
                        className={'tg-edge-hit tg-edge-hit-' + item.type}
                        d={item.pathD}
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity={0}
                        strokeWidth={16}
                        pointerEvents="stroke"
                        role="button"
                        tabIndex={0}
                        aria-label={accessibleName}
                        aria-pressed={edgeSelected}
                        onClick={() => selectEdge(item)}
                        onKeyDown={event => handleEdgeKeyDown(event, item)}
                      >
                        {titleText ? <title>{titleText}</title> : null}
                      </path>
                    ) : null}
                  </g>
                )
              })}
            </svg>
            {geometry.nodes.map(node => {
              const label = node.label !== '' ? node.label : t('untitled')
              const kindLabel = node.kind === 'topic' ? t('label.topic') : t('label.session')
              const stateClass = nodeStateClass(node)
              const className = [
                'tg-node',
                node.kind === 'topic' ? 'tg-node-topic' : 'tg-node-session',
                stateClass,
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <button
                  key={'node:' + node.key}
                  type="button"
                  className={className}
                  style={{
                    left: node.x,
                    top: node.y,
                    transform: 'translate(-50%, -50%)',
                  }}
                  title={label}
                  aria-label={kindLabel + ': ' + label}
                  aria-pressed={highlight.selectedNode === node.key}
                  onPointerDown={event => startNodeDrag(event, node)}
                  onClick={() => handleNodeClick(node)}
                >
                  <span className="tg-node-label">{label}</span>
                </button>
              )
            })}
            <svg
              className="tg-graph-labels"
              width={WORLD_WIDTH}
              height={WORLD_HEIGHT}
              viewBox={'0 0 ' + WORLD_WIDTH + ' ' + WORLD_HEIGHT}
              focusable="false"
              aria-hidden="true"
            >
              {geometry.edges.map((item, index) => {
                const labelText = typeof item.edge.label === 'string' ? item.edge.label : ''
                if (labelText === '') return null
                return (
                  <text
                    key={'edge-label:' + String(item.edge.id) + ':' + index}
                    className={edgeLabelClassFor(edgeStateClass(item))}
                    x={item.labelX}
                    y={item.labelY}
                    fill="currentColor"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    pointerEvents="none"
                    aria-hidden="true"
                  >
                    {labelText}
                  </text>
                )
              })}
            </svg>
          </div>
        </>
      ) : (
        <div className="tg-graph-empty" role="status">
          {hasCustomEmpty ? (
            emptyText
          ) : (
            <p className="tg-empty-title">{t('empty.title')}</p>
          )}
        </div>
      )}
    </div>
  )
}
