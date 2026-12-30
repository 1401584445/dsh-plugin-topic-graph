import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { makeT, messageForError } from './locales.js'
import { DEFAULT_FILTERS, normalizeFilters, buildView } from './view-model.js'
import { buildCanvasGraph } from './canvas-model.js'
import { GraphCanvas } from './graph.jsx'
import { Inspector } from './inspector.jsx'
import { BatchUpdateDialog } from './dialogs.jsx'
import { graphStyles } from './styles.js'
import { formatTokenCount, readUsage } from '../shared/usage.js'

const QA_SEPARATOR = '::'
const SEARCH_DEBOUNCE_MS = 300
const SEARCH_MIN_LENGTH = 2
const JOB_POLL_MS = 600

const EMPTY_ARRAY = []
const EMPTY_CANVAS = { nodes: [], edges: [], limited: false }
const EMPTY_VIEW = {
  graphSessions: [],
  sessionEdges: [],
  topics: [],
  topicEdges: [],
  listSessions: [],
  visibleSessionIds: [],
  visibleTopicIds: [],
  filters: normalizeFilters(DEFAULT_FILTERS),
  query: '',
}
const STATUS_VALUES = ['success', 'partial', 'failed', 'empty', 'not-generated']
const JOB_STATUS_VALUES = ['running', 'paused', 'done', 'cancelled']
const KIND_VALUES = ['ordinary', 'subagent', 'side', 'rewind']
const EXPLICIT_KINDS = ['subagent', 'side', 'rewind', 'fork', 'reference']
const PHASE_VALUES = ['idle', 'reading', 'extracting', 'saving', 'paused']
const NOTICE_KEYS = ['locateFailed', 'modelUnavailable', 'loadFailed', 'graphLimited']
const SESSION_EDGE_TYPES = new Set(['shared', 'explicit', 'manual'])

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function finiteNumberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function qaKey(sessionId, qaId) {
  return sessionId + QA_SEPARATOR + qaId
}

function displayTitle(title, t) {
  return hasText(title) ? title.trim() : t('untitled')
}

function displayTopicName(topic, t) {
  return topic && hasText(topic.name) ? topic.name.trim() : t('untitled')
}

function isAbortError(error) {
  return !!error && typeof error === 'object' && error.name === 'AbortError'
}

function normalizeErrorCode(error) {
  const raw = error && typeof error === 'object' ? error.code : undefined
  if (typeof raw !== 'string') return ''
  return raw.startsWith('topic-graph/') ? raw.slice('topic-graph/'.length) : raw
}

function explicitKind(kind) {
  return EXPLICIT_KINDS.includes(kind) ? kind : 'unknown'
}

function phaseLabel(phase, t) {
  return t('phase.' + (PHASE_VALUES.includes(phase) ? phase : 'idle'))
}

function jobStatusLabel(status, t) {
  if (status === 'running') return t('job.status.running')
  if (status === 'paused') return t('job.status.paused')
  if (status === 'done') return t('job.status.done')
  if (status === 'cancelled') return t('job.status.cancelled')
  return ''
}

function normalizeNoticeKey(noticeKey) {
  return NOTICE_KEYS.includes(noticeKey) ? noticeKey : 'locateFailed'
}

function noticeText(t, notice) {
  if (!notice || typeof notice !== 'object') return ''
  if (typeof notice.key === 'string') return t(notice.key, notice.vars)
  if (Object.prototype.hasOwnProperty.call(notice, 'error')) {
    return messageForError(t, notice.error)
  }
  return typeof notice.text === 'string' ? notice.text : ''
}

function formatDateTime(value, activeLocale) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  let date
  try {
    date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
  } catch {
    return ''
  }
  try {
    const locale =
      typeof activeLocale === 'string' && activeLocale.toLowerCase().startsWith('zh')
        ? 'zh-CN'
        : 'en-US'
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    try {
      return date.toLocaleString()
    } catch {
      return String(value)
    }
  }
}

function confirmWithWindow(message) {
  if (typeof window === 'undefined' || !window || typeof window.confirm !== 'function') return false
  try {
    return window.confirm(message) === true
  } catch {
    return false
  }
}

function isSelectionValid(snapshot, selected) {
  if (!snapshot || !selected || typeof selected !== 'object') return false
  if (selected.kind === 'session') {
    return asArray(snapshot.sessions).some(row => row && row.id === selected.id)
  }
  if (selected.kind === 'topic') {
    return asArray(snapshot.graph && snapshot.graph.topics).some(
      topic => topic && topic.id === selected.id,
    )
  }
  if (selected.kind === 'edge') {
    return asArray(snapshot.graph && snapshot.graph.sessionEdges).some(
      edge => edge && edge.id === selected.id,
    )
  }
  return false
}

function buildIndex(snapshot) {
  const sessionsById = new Map()
  const graphSessionsById = new Map()
  const topicsById = new Map()
  const sessionEdgesById = new Map()
  const edgeCountBySession = new Map()
  if (!snapshot || typeof snapshot !== 'object') {
    return { sessionsById, graphSessionsById, topicsById, sessionEdgesById, edgeCountBySession }
  }
  for (const row of asArray(snapshot.sessions)) {
    if (row && typeof row.id === 'string' && row.id !== '' && !sessionsById.has(row.id)) {
      sessionsById.set(row.id, row)
    }
  }
  for (const session of asArray(snapshot.graph && snapshot.graph.sessions)) {
    if (session && typeof session.id === 'string' && !graphSessionsById.has(session.id)) {
      graphSessionsById.set(session.id, session)
    }
  }
  for (const topic of asArray(snapshot.graph && snapshot.graph.topics)) {
    if (topic && typeof topic.id === 'string' && !topicsById.has(topic.id)) {
      topicsById.set(topic.id, topic)
    }
  }
  for (const edge of asArray(snapshot.graph && snapshot.graph.sessionEdges)) {
    if (!edge || typeof edge !== 'object' || typeof edge.id !== 'string' || edge.id === '') continue
    if (!sessionEdgesById.has(edge.id)) sessionEdgesById.set(edge.id, edge)
    for (const id of [edge.from, edge.to]) {
      if (typeof id === 'string' && id !== '') {
        edgeCountBySession.set(id, (edgeCountBySession.get(id) || 0) + 1)
      }
    }
  }
  return { sessionsById, graphSessionsById, topicsById, sessionEdgesById, edgeCountBySession }
}

function buildSessionCanvasEdge(edge, topicById, titleFor, t) {
  const type = edge.type
  if (!SESSION_EDGE_TYPES.has(type)) return null
  if (typeof edge.id !== 'string' || edge.id === '') return null
  let label
  let title
  if (type === 'shared') {
    const topicIds = asArray(edge.topicIds)
    const names = topicIds
      .map(id => {
        const topic = topicById.get(id)
        return topic && hasText(topic.name) ? topic.name.trim() : ''
      })
      .filter(Boolean)
    label = topicIds.length > 0 ? t('edge.shared') + ' · ' + topicIds.length : t('edge.shared')
    title = names.length > 0 ? t('edge.shared') + ': ' + names.join(' / ') : label
  } else if (type === 'explicit') {
    label = t('explicit.' + explicitKind(edge.kind))
    title = label + ': ' + titleFor(edge.from) + ' → ' + titleFor(edge.to)
  } else {
    label = hasText(edge.label) ? edge.label.trim() : t('edge.manual')
    const note = hasText(edge.note) ? edge.note.trim() : ''
    title = note !== '' ? label + ' — ' + note.slice(0, 240) : label
  }
  return { id: edge.id, from: edge.from, to: edge.to, type, label, title, clickable: true }
}

/**
 * Turn a raw selection from canvas-model.js into GraphCanvas nodes and edges
 * with localized labels. The pure model stays translator-free; the lookups
 * for session titles and topic names live here.
 */
function toCanvasData(snapshot, selection, t) {
  if (!snapshot || typeof snapshot !== 'object' || !selection) return EMPTY_CANVAS
  const graph = snapshot.graph && typeof snapshot.graph === 'object' ? snapshot.graph : null
  const topicById = new Map()
  for (const topic of asArray(graph && graph.topics)) {
    if (topic && typeof topic.id === 'string' && !topicById.has(topic.id)) {
      topicById.set(topic.id, topic)
    }
  }
  const titleById = new Map()
  for (const row of asArray(snapshot.sessions)) {
    if (row && typeof row.id === 'string' && !titleById.has(row.id)) {
      titleById.set(row.id, displayTitle(row.title, t))
    }
  }
  for (const session of asArray(graph && graph.sessions)) {
    if (session && typeof session.id === 'string' && !titleById.has(session.id)) {
      titleById.set(session.id, displayTitle(session.title, t))
    }
  }
  const titleFor = id => {
    const title = titleById.get(id)
    return typeof title === 'string' && title !== '' ? title : t('untitled')
  }

  const nodes = []
  for (const session of asArray(selection.sessions)) {
    nodes.push({ id: session.id, kind: 'session', label: displayTitle(session.title, t) })
  }
  for (const topic of asArray(selection.topics)) {
    nodes.push({ id: topic.id, kind: 'topic', label: displayTopicName(topic, t) })
  }

  const edges = []
  if (selection.mode === 'topics') {
    for (const edge of asArray(selection.edges)) {
      edges.push({
        id: edge.id,
        from: edge.from,
        to: edge.to,
        type: 'topic',
        label: '',
        title: titleFor(edge.from) + ' → ' + displayTopicName(topicById.get(edge.to), t),
        clickable: false,
      })
    }
  } else {
    for (const edge of asArray(selection.edges)) {
      const mapped = buildSessionCanvasEdge(edge, topicById, titleFor, t)
      if (mapped) edges.push(mapped)
    }
  }
  return { nodes, edges, limited: selection.limited === true }
}

export function TopicGraphPage({ transport, focusBus, navigator, locale }) {
  // LocaleRuntime.subscribe uses `this`, so subscribe through a stable wrapper
  // instead of handing the unbound method to useSyncExternalStore.
  const subscribeLocale = useCallback(listener => locale.subscribe(listener), [locale])
  const readLocale = useCallback(() => locale.getLocale().active, [locale])
  const activeLocale = useSyncExternalStore(subscribeLocale, readLocale, readLocale)
  const t = makeT(activeLocale)

  const [snapshot, setSnapshot] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [selection, setSelection] = useState(null)
  const [viewMode, setViewMode] = useState('sessions')
  // Narrow windows open in list view for legibility; the graph stays one
  // toggle away and a later manual toggle is never overridden.
  const [listMode, setListMode] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.innerWidth === 'number' &&
      window.innerWidth < 760,
  )
  const [filters, setFilters] = useState(() => normalizeFilters(DEFAULT_FILTERS))
  const [search, setSearch] = useState('')
  const [originalMatches, setOriginalMatches] = useState({})
  const [originalByQa, setOriginalByQa] = useState({})
  const [expandedQaIds, setExpandedQaIds] = useState(() => new Set())
  const [job, setJob] = useState(null)
  const [dismissedJobId, setDismissedJobId] = useState(null)
  const [notice, setNotice] = useState(null)
  const [searchError, setSearchError] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchError, setBatchError] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [jobControlBusy, setJobControlBusy] = useState(false)
  const [updatePending, setUpdatePending] = useState(false)

  const snapshotRef = useRef(null)
  const selectionRef = useRef(null)
  const jobRef = useRef(null)
  const tRef = useRef(t)
  const focusPendingRef = useRef(false)
  // Whether the currently pending focus already spent its one follow-up
  // snapshot reload (live requests spend it in applyFocus; mount-pending
  // requests spend it in the validation effect when the first snapshot lacks
  // the session).
  const focusReloadedRef = useRef(false)
  const focusConsumedRef = useRef(false)
  const focusNonceRef = useRef(0)
  const snapshotAbortRef = useRef(null)
  const reloadSeqRef = useRef(0)
  const originalByQaRef = useRef({})
  // key -> { token, controller } for the single in-flight original read per QA
  const originalRequestsRef = useRef(new Map())
  const jobControlBusyRef = useRef(false)
  const previousJobRunningRef = useRef(false)
  const suppressAutoSelectRef = useRef(false)
  const workspaceOptionsRef = useRef(EMPTY_ARRAY)
  const updatePendingRef = useRef(false)
  const moreRef = useRef(null)
  const moreButtonRef = useRef(null)

  const view = useMemo(() => {
    if (!snapshot) return EMPTY_VIEW
    return buildView(snapshot, filters, search, originalMatches, { now: snapshot.generatedAt })
  }, [snapshot, filters, search, originalMatches])

  const indexes = useMemo(() => buildIndex(snapshot), [snapshot])

  const canvasData = useMemo(() => {
    if (!snapshot) return EMPTY_CANVAS
    return toCanvasData(snapshot, buildCanvasGraph(view, viewMode), makeT(activeLocale))
  }, [snapshot, view, viewMode, activeLocale])

  const sessionOptions = useMemo(() => {
    const rows = snapshot ? asArray(snapshot.graph && snapshot.graph.sessions) : EMPTY_ARRAY
    const localeT = makeT(activeLocale)
    const seen = new Set()
    const list = []
    for (const row of rows) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || row.id === '') continue
      if (seen.has(row.id)) continue
      seen.add(row.id)
      list.push({
        key: 's:' + row.id,
        id: row.id,
        label: displayTitle(row.title, localeT),
      })
    }
    return list.length > 0 ? list : EMPTY_ARRAY
  }, [snapshot, activeLocale])

  const workspaceOptions = useMemo(() => {
    const rows = snapshot ? asArray(snapshot.sessions) : EMPTY_ARRAY
    const seen = new Set()
    const list = []
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      if (row.workspaceId === null || row.workspaceId === undefined) continue
      const key = 'w:' + String(row.workspaceId)
      if (seen.has(key)) continue
      seen.add(key)
      list.push({
        key,
        id: row.workspaceId,
        label: hasText(row.workspaceName) ? row.workspaceName.trim() : String(row.workspaceId),
      })
    }
    return list.length > 0 ? list : EMPTY_ARRAY
  }, [snapshot, activeLocale])

  // Rows without a workspace may still carry a display name (Host falls back
  // to the session cwd). Use the first such name for the null-workspace filter
  // option; an empty result falls back to the localized "no workspace" copy.
  const noWorkspaceName = useMemo(() => {
    for (const row of snapshot ? asArray(snapshot.sessions) : EMPTY_ARRAY) {
      if (row && row.workspaceId === null && hasText(row.workspaceName)) {
        return row.workspaceName.trim()
      }
    }
    return ''
  }, [snapshot])

  const jobRunning = !!(job && job.running === true)
  // Combined busy state for update and maintenance controls: a running job or
  // an update whose start RPC is still in flight.
  const busy = jobRunning || updatePending

  // "Latest value" refs used by async handlers and effects.
  snapshotRef.current = snapshot
  selectionRef.current = selection
  jobRef.current = job
  tRef.current = t
  workspaceOptionsRef.current = workspaceOptions

  const applySnapshot = useCallback(next => {
    snapshotRef.current = next
    const incomingJob = next && typeof next === 'object' && next.job !== undefined ? next.job : null
    const currentJob = jobRef.current
    // A snapshot requested before a job started may not know about that job
    // yet. Never let such a stale response drop a locally known running job.
    const keepRunning =
      currentJob && currentJob.running === true && (!incomingJob || incomingJob.id !== currentJob.id)
    if (!keepRunning) {
      jobRef.current = incomingJob
      setJob(incomingJob)
    }
    if (next && typeof next === 'object' && asArray(next.graph && next.graph.sessions).length > 0) {
      suppressAutoSelectRef.current = false
    }
    setSnapshot(next)
  }, [])

  const reload = useCallback(async () => {
    const seq = reloadSeqRef.current + 1
    reloadSeqRef.current = seq
    const previous = snapshotAbortRef.current
    if (previous && typeof previous.abort === 'function') {
      try {
        previous.abort()
      } catch {
        // Ignore an abort on an already-settled request.
      }
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    snapshotAbortRef.current = controller
    setLoading(true)
    try {
      const next = await transport.snapshot(controller ? controller.signal : undefined)
      if (seq !== reloadSeqRef.current) return false
      if (!next || typeof next !== 'object') {
        const error = new Error('invalid snapshot response')
        error.code = 'topic-graph/internal'
        throw error
      }
      applySnapshot(next)
      setLoadError(null)
      return true
    } catch (error) {
      if (seq !== reloadSeqRef.current) return false
      if (isAbortError(error)) return false
      setLoadError(error && typeof error === 'object' ? error : { code: 'topic-graph/internal' })
      return false
    } finally {
      if (seq === reloadSeqRef.current) {
        snapshotAbortRef.current = null
        setLoading(false)
      }
    }
  }, [transport, applySnapshot])

  const applyFocus = useCallback(
    entry => {
      if (!entry || typeof entry !== 'object') return
      const sessionId =
        typeof entry.sessionId === 'string' && entry.sessionId !== '' ? entry.sessionId : ''
      suppressAutoSelectRef.current = false

      if (sessionId !== '') {
        const nextSelection = { kind: 'session', id: sessionId }
        selectionRef.current = nextSelection
        setSelection(nextSelection)
        const currentSnapshot = snapshotRef.current
        if (currentSnapshot) {
          const inGraph = asArray(currentSnapshot.graph && currentSnapshot.graph.sessions).some(
            session => session && session.id === sessionId,
          )
          if (!inGraph) setListMode(true)
          const inCatalog = asArray(currentSnapshot.sessions).some(
            row => row && row.id === sessionId,
          )
          if (!inCatalog) {
            // The snapshot predates this session; refresh once so it can be
            // shown from the catalog without letting auto-select override the
            // focus. focusReloadedRef records that this focus spent its single
            // reload, so the validation effect will not reload again.
            focusPendingRef.current = true
            focusReloadedRef.current = true
            reload()
          } else {
            // The loaded catalog already contains the focused session; there
            // is nothing pending that could hold back auto-select.
            focusPendingRef.current = false
            focusReloadedRef.current = false
          }
        } else {
          // The first snapshot is still loading. Remember the pending focus so
          // auto-select does not override it and so the validation effect can
          // issue at most one follow-up reload if that snapshot lacks the
          // session.
          focusPendingRef.current = true
          focusReloadedRef.current = false
        }
      }

      if (
        sessionId !== '' &&
        entry.expandQa === true &&
        typeof entry.qaId === 'string' &&
        entry.qaId !== ''
      ) {
        const key = qaKey(sessionId, entry.qaId)
        setExpandedQaIds(previous => {
          if (previous.has(key)) return previous
          const next = new Set(previous)
          next.add(key)
          return next
        })
      }

      if (typeof entry.noticeKey === 'string' && entry.noticeKey !== '') {
        setNotice({ kind: 'warn', key: 'notice.' + normalizeNoticeKey(entry.noticeKey) })
      } else {
        setNotice(null)
      }
    },
    [reload],
  )

  // Consume the pending focus request once per mount (StrictMode-safe), then
  // handle live requests. Each handled nonce is remembered and its pending
  // entry is consumed so a later remount cannot replay it.
  useEffect(() => {
    if (!focusBus) return undefined
    if (!focusConsumedRef.current) {
      focusConsumedRef.current = true
      const pending = typeof focusBus.take === 'function' ? focusBus.take() : null
      if (pending && typeof pending === 'object') {
        const nonce =
          typeof pending.nonce === 'number' && Number.isFinite(pending.nonce) ? pending.nonce : 0
        if (nonce > focusNonceRef.current) focusNonceRef.current = nonce
        applyFocus(pending)
      }
    }
    if (typeof focusBus.subscribe !== 'function') return undefined
    const unsubscribe = focusBus.subscribe(entry => {
      if (!entry || typeof entry !== 'object') return
      const nonce =
        typeof entry.nonce === 'number' && Number.isFinite(entry.nonce) ? entry.nonce : 0
      if (nonce > 0 && nonce <= focusNonceRef.current) {
        try {
          const peeked = typeof focusBus.peek === 'function' ? focusBus.peek() : null
          if (peeked && peeked.nonce === nonce && typeof focusBus.take === 'function') {
            focusBus.take()
          }
        } catch {
          // Ignoring a failed peek/take is safe; the nonce is already handled.
        }
        return
      }
      if (nonce > 0) focusNonceRef.current = nonce
      try {
        const peeked = typeof focusBus.peek === 'function' ? focusBus.peek() : null
        if (
          peeked &&
          (peeked === entry || peeked.nonce === nonce) &&
          typeof focusBus.take === 'function'
        ) {
          focusBus.take()
        }
      } catch {
        // Consuming is best effort; the nonce guard still prevents replays.
      }
      applyFocus(entry)
    })
    return typeof unsubscribe === 'function' ? unsubscribe : undefined
  }, [focusBus, applyFocus])

  // Initial load, with abort/unmount cleanup. A remount in StrictMode simply
  // starts a fresh request because reload() ignores stale sequences.
  useEffect(() => {
    reload()
    return () => {
      reloadSeqRef.current += 1
      const controller = snapshotAbortRef.current
      snapshotAbortRef.current = null
      if (controller && typeof controller.abort === 'function') {
        try {
          controller.abort()
        } catch {
          // Ignore.
        }
      }
    }
  }, [reload])

  // Validate the selection whenever a snapshot arrives. A focus request that
  // was pending while the snapshot was loading gets at most one guarded
  // follow-up reload if the loaded catalog does not contain its session yet;
  // if the session is still missing afterwards, the pending focus is cleared
  // and normal auto-selection resumes. Live focus requests already spent their
  // single reload in applyFocus, so they never reload again here.
  useEffect(() => {
    if (!snapshot) return
    if (focusPendingRef.current) {
      const pendingSelection = selectionRef.current
      if (!pendingSelection || pendingSelection.kind !== 'session') {
        focusPendingRef.current = false
        focusReloadedRef.current = false
      } else {
        const inCatalog = asArray(snapshot.sessions).some(
          row => row && row.id === pendingSelection.id,
        )
        if (!inCatalog) {
          if (!focusReloadedRef.current) {
            // The focus request predates this snapshot (for example it was
            // consumed at mount before the first snapshot). The snapshot may
            // simply be older than the session, so reload once while keeping
            // the pending focus and selection so auto-select cannot take over.
            focusReloadedRef.current = true
            reload()
            return
          }
          // The single follow-up reload already happened and the session is
          // still absent: stop waiting and fall back to normal auto-selection.
          focusPendingRef.current = false
          focusReloadedRef.current = false
          selectionRef.current = null
          setSelection(null)
          return
        }
        // The focused session exists in this catalog; the focus is satisfied.
        // If it has no graph node (unindexed/excluded), reveal the list so its
        // catalog row is visible next to the inspector details.
        focusPendingRef.current = false
        focusReloadedRef.current = false
        const inGraph = asArray(snapshot.graph && snapshot.graph.sessions).some(
          session => session && session.id === pendingSelection.id,
        )
        if (!inGraph) setListMode(true)
        return
      }
    }
    const current = selectionRef.current
    if (current && !isSelectionValid(snapshot, current)) {
      selectionRef.current = null
      setSelection(null)
    }
  }, [snapshot, reload])

  // Auto-select the first visible item whenever there is nothing selected.
  useEffect(() => {
    if (!snapshot) return
    if (selection) return
    if (focusPendingRef.current) return
    if (suppressAutoSelectRef.current) return
    // Only auto-select sessions that are actually drawn. Normally the canvas
    // holds exactly the filtered graph sessions, but cap-induced pruning can
    // remove a node from the canvas; selecting it would leave the inspector
    // pointing at a hidden node.
    const canvasSessionIds = new Set()
    for (const node of asArray(canvasData.nodes)) {
      if (node && node.kind === 'session' && typeof node.id === 'string') {
        canvasSessionIds.add(node.id)
      }
    }
    let first
    if (!listMode) {
      if (viewMode === 'topics') {
        // In the topic network only sessions with at least one topic are drawn,
        // so prefer one of those instead of selecting an invisible session.
        first = view.graphSessions.find(
          session =>
            session &&
            asArray(session.topicIds).length > 0 &&
            canvasSessionIds.has(session.id),
        )
      } else {
        first = view.graphSessions.find(
          session => session && canvasSessionIds.has(session.id),
        )
      }
    }
    if (!first) first = view.graphSessions[0] || view.listSessions[0]
    if (first && typeof first.id === 'string' && first.id !== '') {
      selectionRef.current = { kind: 'session', id: first.id }
      setSelection({ kind: 'session', id: first.id })
    }
  }, [snapshot, view, selection, listMode, viewMode, canvasData])

  // Debounced original-text search. Matches are replaced (never merged) per
  // response and stale/aborted responses are ignored.
  useEffect(() => {
    const query = typeof search === 'string' ? search.trim() : ''
    if (!snapshot || query.length < SEARCH_MIN_LENGTH) {
      setSearchError(false)
      setOriginalMatches(previous => (Object.keys(previous).length === 0 ? previous : {}))
      return undefined
    }
    // A changed query (or snapshot) invalidates previous original matches.
    setOriginalMatches(previous => (Object.keys(previous).length === 0 ? previous : {}))
    setSearchError(false)
    let cancelled = false
    let controller = null
    const timer = setTimeout(() => {
      if (cancelled) return
      controller = typeof AbortController === 'function' ? new AbortController() : null
      const sessionIds = []
      const seen = new Set()
      for (const session of asArray(snapshot.graph && snapshot.graph.sessions)) {
        if (!session || typeof session.id !== 'string' || session.id === '') continue
        if (seen.has(session.id)) continue
        seen.add(session.id)
        sessionIds.push(session.id)
      }
      let request
      try {
        request = transport.searchOriginals(
          { query, sessionIds },
          controller ? controller.signal : undefined,
        )
      } catch (error) {
        request = Promise.reject(error)
      }
      Promise.resolve(request)
        .then(result => {
          if (cancelled) return
          const matches =
            result &&
            typeof result === 'object' &&
            result.matches &&
            typeof result.matches === 'object' &&
            !Array.isArray(result.matches)
              ? result.matches
              : {}
          setOriginalMatches(matches)
          setSearchError(false)
        })
        .catch(error => {
          if (cancelled || isAbortError(error)) return
          setOriginalMatches({})
          setSearchError(true)
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (controller && typeof controller.abort === 'function') {
        try {
          controller.abort()
        } catch {
          // Ignore.
        }
      }
    }
  }, [search, snapshot, transport])

  // Poll job status only while the job reports running === true (this includes
  // paused jobs). The snapshot is never fetched from this loop.
  useEffect(() => {
    if (!jobRunning) return undefined
    let cancelled = false
    let timer = null
    let controller = null
    let inFlight = false
    const schedule = () => {
      if (cancelled) return
      timer = setTimeout(tick, JOB_POLL_MS)
    }
    const tick = () => {
      if (cancelled || inFlight) return
      inFlight = true
      controller = typeof AbortController === 'function' ? new AbortController() : null
      let request
      try {
        request = transport.jobStatus(controller ? controller.signal : undefined)
      } catch (error) {
        request = Promise.reject(error)
      }
      Promise.resolve(request)
        .then(result => {
          if (cancelled) return
          const nextJob =
            result && typeof result === 'object' && result.job !== undefined ? result.job : null
          if (nextJob && typeof nextJob === 'object') {
            jobRef.current = nextJob
            setJob(nextJob)
          } else {
            jobRef.current = null
            setJob(null)
          }
        })
        .catch(() => {
          // Transient poll failures keep the last known job and retry next tick.
        })
        .finally(() => {
          inFlight = false
          schedule()
        })
    }
    schedule()
    return () => {
      cancelled = true
      if (timer !== null) clearTimeout(timer)
      if (controller && typeof controller.abort === 'function') {
        try {
          controller.abort()
        } catch {
          // Ignore.
        }
      }
    }
  }, [jobRunning, transport])

  /**
   * Drop cached originals (and abort their in-flight reads) for the given
   * session ids, or for everything when `sessionIds` is null/not an array.
   * With `collapse` the matching QA expansion keys are removed as well;
   * without it, still-expanded QAs are refetched with fresh text.
   */
  const invalidateOriginalCache = useCallback((sessionIds, options = {}) => {
    const collapse = !!(options && options.collapse === true)
    const filter = Array.isArray(sessionIds)
      ? new Set(sessionIds.filter(id => typeof id === 'string' && id !== ''))
      : null
    const matches = key => {
      if (filter === null) return true
      for (const sessionId of filter) {
        if (key.startsWith(sessionId + QA_SEPARATOR)) return true
      }
      return false
    }

    // Unregister and abort matching requests before touching the cache so a
    // late response can never write stale text back or clear a newer marker.
    const requests = originalRequestsRef.current
    for (const [key, request] of [...requests]) {
      if (!matches(key)) continue
      requests.delete(key)
      if (request && request.controller && typeof request.controller.abort === 'function') {
        try {
          request.controller.abort()
        } catch {
          // Aborting an already settled request is harmless.
        }
      }
    }

    const current = originalByQaRef.current
    const next = {}
    let changed = false
    for (const [key, value] of Object.entries(current)) {
      if (matches(key)) changed = true
      else next[key] = value
    }
    if (changed) {
      originalByQaRef.current = next
      setOriginalByQa(previous => {
        const merged = {}
        let removed = false
        for (const [key, value] of Object.entries(previous)) {
          if (matches(key)) removed = true
          else merged[key] = value
        }
        return removed ? merged : previous
      })
    }
    if (collapse) {
      setExpandedQaIds(previous => {
        let removed = false
        const kept = new Set()
        for (const key of previous) {
          if (matches(key)) removed = true
          else kept.add(key)
        }
        return removed ? kept : previous
      })
    }
  }, [])

  const forgetOriginals = useCallback(
    sessionId => {
      if (typeof sessionId !== 'string' || sessionId === '') return
      invalidateOriginalCache([sessionId], { collapse: true })
    },
    [invalidateOriginalCache],
  )

  // Unmount cleanup: abort and unregister every in-flight original read so a
  // late response can never set state after the page is gone.
  useEffect(
    () => () => {
      const requests = originalRequestsRef.current
      for (const [key, request] of [...requests]) {
        requests.delete(key)
        if (request && request.controller && typeof request.controller.abort === 'function') {
          try {
            request.controller.abort()
          } catch {
            // Ignore.
          }
        }
      }
    },
    [],
  )

  // When the polled job transitions from running to not running, reload the
  // snapshot exactly once to pick up the finished results. Answers may have
  // changed while the job ran, so cached originals for every session the job
  // touched are invalidated; expanded QAs refetch fresh text automatically.
  useEffect(() => {
    const wasRunning = previousJobRunningRef.current
    previousJobRunningRef.current = jobRunning
    if (wasRunning && !jobRunning) {
      const finished = jobRef.current
      const finishedIds =
        finished && Array.isArray(finished.sessionIds)
          ? finished.sessionIds.filter(id => typeof id === 'string' && id !== '')
          : []
      invalidateOriginalCache(finishedIds.length > 0 ? finishedIds : null, { collapse: false })
      reload()
    }
  }, [jobRunning, reload, invalidateOriginalCache])

  const loadOriginal = useCallback(
    (sessionId, qaId) => {
      if (
        typeof sessionId !== 'string' ||
        sessionId === '' ||
        typeof qaId !== 'string' ||
        qaId === ''
      ) {
        return
      }
      const key = qaKey(sessionId, qaId)
      const existing = originalByQaRef.current[key]
      if (existing && (existing.loading === true || existing.loaded === true)) return
      if (originalRequestsRef.current.has(key)) return
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      // Each request owns a token. Only the request whose token is still
      // registered for `key` may write the cache, clear the loading marker, or
      // record an error. Invalidating a key removes its token and aborts the
      // controller first, so a late response from an old request can never
      // clobber a newer request or clear its loading marker.
      const token = { key }
      originalRequestsRef.current.set(key, { token, controller })
      const loadingEntry = { loading: true }
      originalByQaRef.current = { ...originalByQaRef.current, [key]: loadingEntry }
      setOriginalByQa(previous => ({ ...previous, [key]: loadingEntry }))

      const isCurrent = () => originalRequestsRef.current.get(key)?.token === token
      const finish = entry => {
        originalRequestsRef.current.delete(key)
        originalByQaRef.current = { ...originalByQaRef.current, [key]: entry }
        setOriginalByQa(previous => ({ ...previous, [key]: entry }))
      }

      Promise.resolve()
        .then(() =>
          transport.readQaOriginal(
            { sessionId, qaId },
            controller ? controller.signal : undefined,
          ),
        )
        .then(result => {
          if (!isCurrent()) return
          finish({
            loading: false,
            loaded: true,
            questionText: result && typeof result.questionText === 'string' ? result.questionText : '',
            answerText: result && typeof result.answerText === 'string' ? result.answerText : '',
          })
        })
        .catch(error => {
          if (!isCurrent()) return
          // Still the current request, so this failure is final, including an
          // unexpected AbortError raised by the transport. Record it as a
          // settled failure entry: the auto-load effect skips any existing
          // entry, which prevents an immediate refetch loop, while the QA
          // panel shows the mapped error with an explicit retry action that
          // starts a fresh request (and clears the error entry).
          // Self-initiated invalidations unregister the token before aborting,
          // so they already returned at the check above without caching
          // anything.
          finish({
            loading: false,
            loaded: false,
            error: messageForError(tRef.current, error),
          })
        })
    },
    [transport],
  )

  // Load originals for every expanded QA as soon as its snapshot data exists.
  // Already-loaded or failed entries are left alone (errors retry explicitly);
  // invalidating an entry while its QA stays expanded refetches it because the
  // cache state is a dependency here as well.
  useEffect(() => {
    if (!snapshot) return
    if (!expandedQaIds || expandedQaIds.size === 0) return
    for (const session of asArray(snapshot.graph && snapshot.graph.sessions)) {
      if (!session || typeof session.id !== 'string') continue
      for (const qa of asArray(session.qa)) {
        if (!qa || typeof qa.id !== 'string' || qa.id === '') continue
        const key = qaKey(session.id, qa.id)
        if (!expandedQaIds.has(key)) continue
        if (originalByQaRef.current[key] !== undefined) continue
        loadOriginal(session.id, qa.id)
      }
    }
  }, [snapshot, expandedQaIds, loadOriginal, originalByQa])

  const toggleQa = useCallback((sessionId, qaId) => {
    if (
      typeof sessionId !== 'string' ||
      sessionId === '' ||
      typeof qaId !== 'string' ||
      qaId === ''
    ) {
      return
    }
    const key = qaKey(sessionId, qaId)
    setExpandedQaIds(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  // Dismiss the "More" menu on an outside pointer press, or on Escape (which
  // also returns focus to the menu button). Events inside the menu container
  // are ignored so the trigger and menu items keep their normal behavior.
  useEffect(() => {
    if (!menuOpen) return undefined
    if (typeof document === 'undefined' || !document) return undefined
    if (typeof document.addEventListener !== 'function') return undefined
    // pointerdown is the primary signal: the graph canvas cancels its default
    // action while starting a pan, which suppresses the compatibility mousedown
    // event. mousedown remains registered for environments without pointer
    // events; dismissing twice is harmless.
    function handleOutside(event) {
      const root = moreRef.current
      const target = event && event.target
      if (root && target && typeof root.contains === 'function' && root.contains(target)) return
      setMenuOpen(false)
    }
    function handleMenuKeyDown(event) {
      if (!event || event.key !== 'Escape') return
      if (typeof event.preventDefault === 'function') event.preventDefault()
      setMenuOpen(false)
      const button = moreButtonRef.current
      if (button && typeof button.focus === 'function') {
        try {
          button.focus()
        } catch {
          // Focus is best effort.
        }
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleMenuKeyDown)
    return () => {
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('pointerdown', handleOutside)
        document.removeEventListener('mousedown', handleOutside)
        document.removeEventListener('keydown', handleMenuKeyDown)
      }
    }
  }, [menuOpen])

  const handleSelect = useCallback(next => {
    if (!next || typeof next !== 'object') return
    const id = typeof next.id === 'string' && next.id !== '' ? next.id : ''
    if (id === '') return
    suppressAutoSelectRef.current = false
    if (next.kind === 'session') {
      const currentSnapshot = snapshotRef.current
      if (currentSnapshot) {
        const inGraph = asArray(currentSnapshot.graph && currentSnapshot.graph.sessions).some(
          session => session && session.id === id,
        )
        // Sessions without a graph node (unindexed/excluded) would be invisible
        // in the canvas, so reveal the list where their row can be found.
        if (!inGraph) setListMode(true)
      }
      setSelection({ kind: 'session', id })
    } else if (next.kind === 'topic' || next.kind === 'edge') {
      setSelection({ kind: next.kind, id })
    }
  }, [])

  const updateFilters = useCallback(patch => {
    suppressAutoSelectRef.current = false
    setFilters(previous =>
      normalizeFilters({
        ...previous,
        ...(patch && typeof patch === 'object' ? patch : {}),
      }),
    )
  }, [])

  const toggleEdgeType = useCallback((type, checked) => {
    if (!SESSION_EDGE_TYPES.has(type)) return
    suppressAutoSelectRef.current = false
    setFilters(previous =>
      normalizeFilters({
        ...previous,
        edgeTypes: { ...previous.edgeTypes, [type]: checked === true },
      }),
    )
  }, [])

  const clearFilters = useCallback(() => {
    suppressAutoSelectRef.current = false
    setFilters(normalizeFilters(DEFAULT_FILTERS))
  }, [])

  const handleSearchChange = useCallback(event => {
    const value =
      event && event.target && typeof event.target.value === 'string' ? event.target.value : ''
    suppressAutoSelectRef.current = false
    setSearch(value)
    // Original-text hits belong to the previous query; drop them immediately.
    setOriginalMatches(previous => (Object.keys(previous).length === 0 ? previous : {}))
    setSearchError(false)
  }, [])

  function handleWorkspaceChange(event) {
    const value = event && event.target ? String(event.target.value) : 'all'
    suppressAutoSelectRef.current = false
    if (value === 'all') {
      updateFilters({ workspaceId: 'all' })
    } else if (value === '__none__') {
      updateFilters({ workspaceId: null })
    } else {
      const option = workspaceOptionsRef.current.find(item => item.key === value)
      updateFilters({ workspaceId: option ? option.id : value })
    }
  }

  function handleSessionChange(event) {
    const value = event && event.target ? String(event.target.value) : 'all'
    suppressAutoSelectRef.current = false
    if (value === 'all' || !value.startsWith('s:')) {
      updateFilters({ sessionId: 'all' })
      return
    }
    updateFilters({ sessionId: value.slice(2) })
    // A single-session relation graph has no inter-session edges; the topic
    // network makes that session's question/topic associations visible.
    setViewMode('topics')
  }

  function switchViewMode(mode) {
    if (mode !== 'sessions' && mode !== 'topics') return
    suppressAutoSelectRef.current = false
    setViewMode(mode)
  }

  function toggleListMode() {
    suppressAutoSelectRef.current = false
    setListMode(previous => !previous)
  }

  const startUpdate = useCallback(
    async (sessionIds, mode, options = {}) => {
      if (mode !== 'model' && mode !== 'keywords') return false
      const ids = []
      const seen = new Set()
      for (const id of asArray(sessionIds)) {
        if (typeof id === 'string' && id !== '' && !seen.has(id)) {
          seen.add(id)
          ids.push(id)
        }
      }
      if (ids.length === 0) return false
      if (updatePendingRef.current) return false
      if (jobRef.current && jobRef.current.running === true) return false
      const fromDialog = !!(options && options.fromDialog === true)
      // Single-flight: reserve synchronously before awaiting the RPC so a
      // second click while the request is in flight cannot send another
      // updateSessions call (which the Host would reject with job/running).
      updatePendingRef.current = true
      setUpdatePending(true)
      suppressAutoSelectRef.current = false
      setNotice(null)
      if (fromDialog) {
        setBatchBusy(true)
        setBatchError(null)
      }
      try {
        const result = await transport.updateSessions({ sessionIds: ids, mode })
        const nextJob = result && typeof result === 'object' && result.job ? result.job : null
        if (!nextJob) {
          const error = new Error('invalid update response')
          error.code = 'topic-graph/internal'
          throw error
        }
        jobRef.current = nextJob
        setJob(nextJob)
        if (fromDialog) {
          setBatchOpen(false)
          setBatchError(null)
        }
        return true
      } catch (error) {
        const code = normalizeErrorCode(error)
        if (code === 'model/unavailable') {
          // Never silently downgrade: explain the problem and offer an explicit
          // keyword retry that the user has to trigger.
          setNotice({
            kind: 'warn',
            key: 'notice.modelUnavailable',
            error,
            retry: { sessionIds: ids, mode: 'keywords' },
          })
        } else {
          setNotice({ kind: 'error', error })
        }
        if (fromDialog) setBatchError(messageForError(tRef.current, error))
        return false
      } finally {
        updatePendingRef.current = false
        setUpdatePending(false)
        if (fromDialog) setBatchBusy(false)
      }
    },
    [transport],
  )

  const handleUpdateSelected = useCallback(() => {
    const current = selectionRef.current
    const currentSnapshot = snapshotRef.current
    if (!current || current.kind !== 'session' || !currentSnapshot) return
    if (updatePendingRef.current) return
    if (jobRef.current && jobRef.current.running === true) return
    const row = asArray(currentSnapshot.sessions).find(item => item && item.id === current.id)
    if (!row || row.excluded === true) return
    startUpdate([row.id], 'model')
  }, [startUpdate])

  const handleKeywordRetrySelected = useCallback(() => {
    const current = selectionRef.current
    const currentSnapshot = snapshotRef.current
    if (!current || current.kind !== 'session' || !currentSnapshot) return
    if (updatePendingRef.current) return
    if (jobRef.current && jobRef.current.running === true) return
    const row = asArray(currentSnapshot.sessions).find(item => item && item.id === current.id)
    if (!row || row.excluded === true) return
    startUpdate([row.id], 'keywords')
  }, [startUpdate])

  const handleUpdateSession = useCallback(
    sessionId => {
      if (typeof sessionId !== 'string' || sessionId === '') return
      const currentSnapshot = snapshotRef.current
      if (!currentSnapshot) return
      if (updatePendingRef.current) return
      if (jobRef.current && jobRef.current.running === true) return
      const row = asArray(currentSnapshot.sessions).find(item => item && item.id === sessionId)
      if (!row || row.excluded === true) return
      startUpdate([sessionId], 'model')
    },
    [startUpdate],
  )

  const controlJob = useCallback(
    async action => {
      if (action !== 'pauseJob' && action !== 'resumeJob' && action !== 'cancelJob') return
      const current = jobRef.current
      if (!current || typeof current.id !== 'string' || current.id === '') return
      if (jobControlBusyRef.current) return
      jobControlBusyRef.current = true
      setJobControlBusy(true)
      try {
        const result = await transport[action](current.id)
        const nextJob = result && typeof result === 'object' && result.job ? result.job : null
        if (nextJob) {
          jobRef.current = nextJob
          setJob(nextJob)
        }
      } catch (error) {
        setNotice({ kind: 'error', error })
      } finally {
        jobControlBusyRef.current = false
        setJobControlBusy(false)
      }
    },
    [transport],
  )

  const handleClearAll = useCallback(async () => {
    setMenuOpen(false)
    if (updatePendingRef.current) return
    if (jobRef.current && jobRef.current.running === true) return
    if (!confirmWithWindow(tRef.current('clearAllConfirm'))) return
    try {
      await transport.clearAll()
      invalidateOriginalCache(null, { collapse: true })
      setOriginalMatches({})
      setBatchError(null)
      // Drop the current selection and skip one auto-select pass so the
      // inspector is left empty until the user picks something again.
      suppressAutoSelectRef.current = true
      selectionRef.current = null
      setSelection(null)
      await reload()
    } catch (error) {
      setNotice({ kind: 'error', error })
    }
  }, [transport, reload, invalidateOriginalCache])

  const handleInspectorNotice = useCallback(message => {
    if (typeof message === 'string' && message !== '') {
      setNotice({ kind: 'error', text: message })
    }
  }, [])

  const handleBatchConfirm = useCallback(
    (sessionIds, mode) => startUpdate(sessionIds, mode, { fromDialog: true }),
    [startUpdate],
  )

  // ----- Render-time derived values -----
  const graph = snapshot && snapshot.graph && typeof snapshot.graph === 'object' ? snapshot.graph : null
  const catalogRows = snapshot ? asArray(snapshot.sessions) : EMPTY_ARRAY
  const hasSelectableSessions = catalogRows.some(
    row => row && typeof row.id === 'string' && row.id !== '' && row.excluded !== true,
  )
  const selectedSessionRow =
    selection && selection.kind === 'session' ? indexes.sessionsById.get(selection.id) : undefined
  const canUpdateSelected =
    !!selectedSessionRow && selectedSessionRow.excluded !== true && !busy
  const modelUnavailable = !!(snapshot && snapshot.model && snapshot.model.available === false)
  const noWorkspaceLabel = noWorkspaceName !== '' ? noWorkspaceName : t('filter.noWorkspace')
  const workspaceSelectValue =
    filters.workspaceId === null
      ? '__none__'
      : filters.workspaceId === 'all'
        ? 'all'
        : 'w:' + String(filters.workspaceId)
  const unknownWorkspaceOption =
    workspaceSelectValue !== 'all' &&
    workspaceSelectValue !== '__none__' &&
    !workspaceOptions.some(option => option.key === workspaceSelectValue)
      ? { key: workspaceSelectValue, label: String(filters.workspaceId) }
      : null
  const sessionSelectValue =
    filters.sessionId === 'all' ? 'all' : 's:' + String(filters.sessionId)
  const unknownSessionOption =
    filters.sessionId !== 'all' &&
    !sessionOptions.some(option => option.id === filters.sessionId)
      ? {
          key: 's:' + String(filters.sessionId),
          id: filters.sessionId,
          label: String(filters.sessionId),
        }
      : null

  const noticeMessage = noticeText(t, notice)
  const noticeRole = notice && notice.kind === 'error' ? 'alert' : 'status'
  const noticeTone = notice ? (notice.kind === 'error' ? 'error' : notice.kind === 'warn' ? 'warn' : 'info') : 'info'

  const jobErrors = job ? asArray(job.errors) : EMPTY_ARRAY
  const jobUsage = job && job.mode === 'model' ? readUsage(job.usage) : null
  const jobTotal = job ? Math.max(0, Math.floor(finiteNumberOr(job.total, 0))) : 0
  const jobCompleted = job
    ? Math.min(jobTotal, Math.max(0, Math.floor(finiteNumberOr(job.completed, 0))))
    : 0
  const jobPercent = jobTotal > 0 ? Math.max(0, Math.min(100, Math.round((jobCompleted / jobTotal) * 100))) : 0
  const jobModeLabel = job
    ? job.mode === 'keywords'
      ? t('batch.modeKeywords')
      : t('batch.modeModel')
    : ''
  const jobActive = jobRunning
  const jobStatusSafe = job && JOB_STATUS_VALUES.includes(job.status) ? job.status : ''
  const jobPhase = job ? (job.status === 'paused' ? t('phase.paused') : phaseLabel(job.phase, t)) : ''
  const jobId = job && typeof job.id === 'string' ? job.id : ''
  const showJob = !!job && (jobId === '' || dismissedJobId !== jobId)
  const jobCurrentTitle =
    job && jobActive
      ? hasText(job.currentSessionTitle)
        ? job.currentSessionTitle.trim()
        : typeof job.currentSessionId === 'string' && job.currentSessionId !== ''
          ? job.currentSessionId
          : ''
      : ''
  const canPause =
    jobActive &&
    job.status === 'running' &&
    job.pauseRequested !== true &&
    job.cancelRequested !== true &&
    !jobControlBusy
  const canResume =
    jobActive &&
    (job.status === 'paused' || (job.status === 'running' && job.pauseRequested === true)) &&
    job.cancelRequested !== true &&
    !jobControlBusy
  const canCancel = jobActive && job.cancelRequested !== true && !jobControlBusy
  const jobPendingText =
    job && job.cancelRequested === true
      ? t('job.cancelRequested')
      : job && job.pauseRequested === true && job.status === 'running'
        ? t('job.pauseRequested')
        : ''

  const trimmedSearchLength = typeof search === 'string' ? search.trim().length : 0
  // A default active filter that hides every row (for example a catalog with
  // only archived sessions) is not a user-narrowed no-match: resetting filters
  // would restore the same defaults. Only offer the reset when a search query
  // or a non-default filter is actually narrowing the view.
  const filtersAtDefaults =
    filters.sessionId === DEFAULT_FILTERS.sessionId &&
    filters.workspaceId === DEFAULT_FILTERS.workspaceId &&
    filters.archive === DEFAULT_FILTERS.archive &&
    filters.kind === DEFAULT_FILTERS.kind &&
    filters.timeRange === DEFAULT_FILTERS.timeRange &&
    filters.edgeTypes.shared === DEFAULT_FILTERS.edgeTypes.shared &&
    filters.edgeTypes.explicit === DEFAULT_FILTERS.edgeTypes.explicit &&
    filters.edgeTypes.manual === DEFAULT_FILTERS.edgeTypes.manual
  const viewNarrowed = trimmedSearchLength > 0 || !filtersAtDefaults
  const noMatches =
    viewNarrowed &&
    catalogRows.length > 0 &&
    view.listSessions.length === 0 &&
    view.graphSessions.length === 0

  function renderNoMatches() {
    return (
      <>
        <p className="tg-empty-title">{t('empty.noMatches')}</p>
        <p className="tg-empty-body">{t('empty.noMatchesBody')}</p>
        <button
          type="button"
          className="tg-button tg-button-small tg-button-secondary"
          onClick={() => {
            setSearch('')
            clearFilters()
          }}
        >
          {t('empty.clearSearchFilters')}
        </button>
      </>
    )
  }

  let canvasEmptyContent = null
  if (snapshot && canvasData.nodes.length === 0) {
    const hasAnyGraphSessions = asArray(graph && graph.sessions).length > 0
    const hasAnyTopics = asArray(graph && graph.topics).length > 0
    if (catalogRows.length === 0) {
      canvasEmptyContent = (
        <div className="tg-empty-state">
          <p className="tg-empty-title">{t('empty.noSessions')}</p>
          <p className="tg-empty-body">{t('empty.body')}</p>
        </div>
      )
    } else if (noMatches) {
      canvasEmptyContent = <div className="tg-empty-state">{renderNoMatches()}</div>
    } else if (viewMode === 'topics' ? !hasAnyTopics : !hasAnyGraphSessions) {
      canvasEmptyContent = (
        <div className="tg-empty-state">
          <p className="tg-empty-title">{t('empty.title')}</p>
          <p className="tg-empty-body">{t('empty.body')}</p>
        </div>
      )
    } else {
      canvasEmptyContent = (
        <div className="tg-empty-state">
          <p className="tg-empty-title">{t('empty.noSessions')}</p>
        </div>
      )
    }
  }

  return (
    <div className="tg-page">
      <style>{graphStyles}</style>
      {snapshot === null ? (
        loading ? (
          <div className="tg-state tg-loading" role="status">
            <p>{t('loading')}</p>
          </div>
        ) : (
          <div className="tg-state tg-load-error" role="alert">
            <p className="tg-state-title">{t('notice.loadFailed')}</p>
            {loadError ? (
              <p className="tg-state-detail">{messageForError(t, loadError)}</p>
            ) : null}
            <button
              type="button"
              className="tg-button tg-button-primary"
              onClick={() => {
                reload()
              }}
            >
              {t('retry')}
            </button>
          </div>
        )
      ) : (
        <>
          <header className="tg-toolbar">
            <div className="tg-toolbar-row tg-toolbar-main">
              <h1 className="tg-title">{t('title')}</h1>
              <div className="tg-view-tabs" role="group" aria-label={t('title')}>
                {!listMode ? (
                  <>
                    <button
                      type="button"
                      className={'tg-tab' + (viewMode === 'sessions' ? ' tg-tab-active' : '')}
                      aria-pressed={viewMode === 'sessions'}
                      onClick={() => switchViewMode('sessions')}
                    >
                      {t('view.sessions')}
                    </button>
                    <button
                      type="button"
                      className={'tg-tab' + (viewMode === 'topics' ? ' tg-tab-active' : '')}
                      aria-pressed={viewMode === 'topics'}
                      onClick={() => switchViewMode('topics')}
                    >
                      {t('view.topics')}
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="tg-button tg-button-secondary tg-list-toggle"
                  aria-pressed={listMode}
                  onClick={toggleListMode}
                >
                  {listMode ? t('view.graph') : t('view.list')}
                </button>
              </div>
              <div className="tg-toolbar-actions">
                {loading ? (
                  <span className="tg-loading-inline" role="status">
                    {t('loading')}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="tg-button tg-button-primary"
                  disabled={!canUpdateSelected}
                  title={t('action.updateSessionHint')}
                  onClick={handleUpdateSelected}
                >
                  {t('action.updateSession')}
                </button>
                <button
                  type="button"
                  className="tg-button tg-button-secondary"
                  disabled={busy || !hasSelectableSessions}
                  onClick={() => {
                    if (busy || !hasSelectableSessions) return
                    setMenuOpen(false)
                    setBatchError(null)
                    setBatchOpen(true)
                  }}
                >
                  {t('action.batchUpdate')}
                </button>
                <div className="tg-more" ref={moreRef}>
                  <button
                    ref={moreButtonRef}
                    type="button"
                    className="tg-button tg-button-secondary"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuOpen(open => !open)}
                  >
                    {t('more')}
                  </button>
                  {menuOpen ? (
                    <div className="tg-menu" role="menu" aria-label={t('more')}>
                      <button
                        type="button"
                        role="menuitem"
                        className="tg-menu-item tg-menu-item-danger"
                        disabled={busy}
                        onClick={() => {
                          handleClearAll()
                        }}
                      >
                        {t('clearAll')}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="tg-toolbar-row tg-search-row">
              <input
                type="search"
                className="tg-search"
                value={search}
                onChange={handleSearchChange}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                autoComplete="off"
                spellCheck={false}
              />
              {searchError ? (
                <span className="tg-search-error" role="status">
                  {t('searchUnavailable')}
                </span>
              ) : null}
              {trimmedSearchLength === 1 ? (
                <span className="tg-search-hint" role="status">
                  {t('searchMinLength')}
                </span>
              ) : null}
            </div>

            <div className="tg-toolbar-row tg-filters" role="group" aria-label={t('filters')}>
              <label className="tg-field tg-filter-field">
                <span className="tg-field-label">{t('filter.session')}</span>
                <select
                  className="tg-select"
                  value={sessionSelectValue}
                  onChange={handleSessionChange}
                >
                  <option value="all">{t('filter.allSessions')}</option>
                  {sessionOptions.map(option => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                  {unknownSessionOption ? (
                    <option value={unknownSessionOption.key}>{unknownSessionOption.label}</option>
                  ) : null}
                </select>
              </label>

              <label className="tg-field tg-filter-field">
                <span className="tg-field-label">{t('filter.workspace')}</span>
                <select
                  className="tg-select"
                  value={workspaceSelectValue}
                  onChange={handleWorkspaceChange}
                >
                  <option value="all">{t('filter.allWorkspaces')}</option>
                  <option value="__none__">{noWorkspaceLabel}</option>
                  {workspaceOptions.map(option => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                  {unknownWorkspaceOption ? (
                    <option value={unknownWorkspaceOption.key}>{unknownWorkspaceOption.label}</option>
                  ) : null}
                </select>
              </label>

              <label className="tg-field tg-filter-field">
                <span className="tg-field-label">{t('filter.archive')}</span>
                <select
                  className="tg-select"
                  value={filters.archive}
                  onChange={event => updateFilters({ archive: event.target.value })}
                >
                  <option value="active">{t('archive.active')}</option>
                  <option value="archived">{t('archive.archived')}</option>
                  <option value="all">{t('archive.all')}</option>
                </select>
              </label>

              <label className="tg-field tg-filter-field">
                <span className="tg-field-label">{t('filter.kind')}</span>
                <select
                  className="tg-select"
                  value={filters.kind}
                  onChange={event => updateFilters({ kind: event.target.value })}
                >
                  <option value="all">{t('kind.all')}</option>
                  <option value="ordinary">{t('kind.ordinary')}</option>
                  <option value="subagent">{t('kind.subagent')}</option>
                  <option value="side">{t('kind.side')}</option>
                  <option value="rewind">{t('kind.rewind')}</option>
                </select>
              </label>

              <label className="tg-field tg-filter-field">
                <span className="tg-field-label">{t('filter.time')}</span>
                <select
                  className="tg-select"
                  value={filters.timeRange}
                  onChange={event => updateFilters({ timeRange: event.target.value })}
                >
                  <option value="all">{t('time.all')}</option>
                  <option value="7d">{t('time.7d')}</option>
                  <option value="30d">{t('time.30d')}</option>
                  <option value="90d">{t('time.90d')}</option>
                </select>
              </label>

              {!listMode && viewMode === 'sessions' ? (
                <fieldset className="tg-edge-filters">
                  <legend className="tg-filter-label">{t('relationTypes')}</legend>
                  {['shared', 'explicit', 'manual'].map(type => (
                    <label key={type} className="tg-check">
                      <input
                        type="checkbox"
                        checked={filters.edgeTypes[type] === true}
                        onChange={event => toggleEdgeType(type, event.target.checked)}
                      />
                      <span>{t('edge.' + type)}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}

              <button
                type="button"
                className="tg-button tg-button-small tg-clear-filters"
                onClick={clearFilters}
              >
                {t('clearFilters')}
              </button>
            </div>
          </header>

          {loadError ? (
            <div className="tg-banner tg-banner-error" role="alert">
              <span className="tg-banner-text">
                {t('notice.loadFailed')} {messageForError(t, loadError)}
              </span>
              <button
                type="button"
                className="tg-button tg-button-small tg-button-secondary"
                onClick={() => {
                  reload()
                }}
              >
                {t('retry')}
              </button>
            </div>
          ) : null}

          {notice ? (
            <div className={'tg-notice tg-notice-' + noticeTone} role={noticeRole}>
              <span className="tg-notice-text">{noticeMessage}</span>
              {notice.retry &&
              Array.isArray(notice.retry.sessionIds) &&
              notice.retry.sessionIds.length > 0 ? (
                <button
                  type="button"
                  className="tg-button tg-button-small tg-button-secondary"
                  disabled={busy}
                  onClick={() => {
                    startUpdate(notice.retry.sessionIds, 'keywords')
                  }}
                >
                  {t('action.useKeywordRetry')}
                </button>
              ) : null}
              <button
                type="button"
                className="tg-notice-close"
                aria-label={t('close')}
                onClick={() => setNotice(null)}
              >
                ×
              </button>
            </div>
          ) : null}

          {modelUnavailable ? (
            <div className="tg-banner tg-banner-warn tg-model-notice" role="status">
              <span className="tg-banner-text">{t('notice.modelUnavailable')}</span>
              <button
                type="button"
                className="tg-button tg-button-small tg-button-secondary"
                disabled={!canUpdateSelected}
                onClick={handleKeywordRetrySelected}
              >
                {t('action.useKeywordRetry')}
              </button>
            </div>
          ) : null}

          {showJob ? (
            <section className="tg-job" aria-label={t('job.title')}>
              <div className="tg-job-head">
                <span className="tg-job-title">{t('job.title')}</span>
                <span className="tg-job-mode">{jobModeLabel}</span>
                {jobStatusSafe !== '' ? (
                  <span className={'tg-badge tg-badge-job tg-job-status-' + jobStatusSafe}>
                    {jobStatusLabel(job.status, t)}
                  </span>
                ) : null}
                <span className="tg-job-counts">
                  {t('job.progress', { completed: jobCompleted, total: jobTotal })}
                </span>
                <span className="tg-job-counts">
                  {t('job.succeeded', {
                    succeeded: Math.max(0, Math.floor(finiteNumberOr(job.succeeded, 0))),
                  })}
                </span>
                <span className="tg-job-counts">
                  {t('job.failed', {
                    failed: Math.max(0, Math.floor(finiteNumberOr(job.failed, 0))),
                  })}
                </span>
                {jobActive && jobPhase !== '' ? (
                  <span className="tg-job-phase">{jobPhase}</span>
                ) : null}
                {!jobActive && jobId !== '' ? (
                  <button
                    type="button"
                    className="tg-button tg-button-small tg-button-secondary tg-job-dismiss"
                    aria-label={t('job.dismiss')}
                    title={t('job.dismiss')}
                    onClick={() => {
                      setDismissedJobId(jobId)
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <div
                className="tg-progress"
                role="progressbar"
                aria-label={t('job.title')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={jobPercent}
              >
                <div className="tg-progress-bar" style={{ width: jobPercent + '%' }} />
              </div>
              {jobUsage ? (
                <div className="tg-job-usage" role="status" aria-label={t('label.lastUsage')}>
                  <span className="tg-job-usage-label">{t('label.lastUsage')}:</span>
                  {jobUsage.reported > 0 ? (
                    <>
                      <span className="tg-job-usage-total">
                        {formatTokenCount(jobUsage.totalTokens)}
                      </span>
                      <span className="tg-job-usage-detail">
                        {t('job.usage', {
                          total: formatTokenCount(jobUsage.totalTokens),
                          input: formatTokenCount(jobUsage.inputTokens),
                          cacheRead: formatTokenCount(jobUsage.cacheReadTokens),
                          cacheWrite: formatTokenCount(jobUsage.cacheWriteTokens),
                          output: formatTokenCount(jobUsage.outputTokens),
                        })}
                      </span>
                    </>
                  ) : (
                    <span className="tg-job-usage-detail">{t('job.usageNoData')}</span>
                  )}
                </div>
              ) : null}
              {jobActive ? (
                <div className="tg-job-meta">
                  {jobCurrentTitle !== '' ? (
                    <span className="tg-job-current">
                      {t('label.session')}: {jobCurrentTitle}
                    </span>
                  ) : null}
                  {jobPendingText !== '' ? (
                    <span className="tg-job-pending" role="status">
                      {jobPendingText}
                    </span>
                  ) : null}
                  <div className="tg-job-actions">
                    {canPause ? (
                      <button
                        type="button"
                        className="tg-button tg-button-small"
                        disabled={jobControlBusy}
                        onClick={() => {
                          controlJob('pauseJob')
                        }}
                      >
                        {t('action.pause')}
                      </button>
                    ) : null}
                    {canResume ? (
                      <button
                        type="button"
                        className="tg-button tg-button-small"
                        disabled={jobControlBusy}
                        onClick={() => {
                          controlJob('resumeJob')
                        }}
                      >
                        {t('action.resume')}
                      </button>
                    ) : null}
                    {canCancel ? (
                      <button
                        type="button"
                        className="tg-button tg-button-small tg-button-danger"
                        disabled={jobControlBusy}
                        onClick={() => {
                          controlJob('cancelJob')
                        }}
                      >
                        {t('action.cancel')}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {jobErrors.length > 0 ? (
                <div className="tg-job-errors" role="group" aria-label={t('job.errors')}>
                  <p className="tg-job-errors-title">{t('job.errors')}</p>
                  <ul className="tg-job-error-list">
                    {jobErrors.map((item, index) => {
                      const sid = item && typeof item.sessionId === 'string' ? item.sessionId : ''
                      const row = sid !== '' ? indexes.sessionsById.get(sid) : undefined
                      const errorTitle = hasText(row && row.title)
                        ? row.title.trim()
                        : sid !== ''
                          ? sid
                          : t('label.session')
                      const errorMessage = item && typeof item.message === 'string' ? item.message : ''
                      return (
                        <li key={(sid || 'error') + ':' + index} className="tg-job-error">
                          <span className="tg-job-error-session">{errorTitle}</span>
                          {errorMessage !== '' ? (
                            <span className="tg-job-error-message">{errorMessage}</span>
                          ) : null}
                          {sid !== '' ? (
                            <button
                              type="button"
                              className="tg-button tg-button-small"
                              disabled={busy}
                              onClick={() => {
                                startUpdate([sid], 'keywords')
                              }}
                            >
                              {t('action.useKeywordRetry')}
                            </button>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}

          <div className="tg-body">
            <div className="tg-main">
              {listMode ? (
                view.listSessions.length === 0 ? (
                  <div className="tg-empty tg-list-empty" role="status">
                    {catalogRows.length === 0 ? (
                      <>
                        <p className="tg-empty-title">{t('empty.noSessions')}</p>
                        <p className="tg-empty-body">{t('empty.body')}</p>
                      </>
                    ) : noMatches ? (
                      renderNoMatches()
                    ) : (
                      <p className="tg-empty-title">{t('empty.noSessions')}</p>
                    )}
                  </div>
                ) : (
                  <ul className="tg-list" aria-label={t('view.list')}>
                    {view.listSessions.map((row, index) => {
                      if (!row || typeof row !== 'object') return null
                      const id = typeof row.id === 'string' ? row.id : ''
                      const graphSession = id !== '' ? indexes.graphSessionsById.get(id) : undefined
                      const topicIds = graphSession ? asArray(graphSession.topicIds) : EMPTY_ARRAY
                      const status =
                        typeof row.status === 'string'
                          ? row.status
                          : graphSession && typeof graphSession.status === 'string'
                            ? graphSession.status
                            : 'not-generated'
                      const statusSafe = STATUS_VALUES.includes(status) ? status : 'not-generated'
                      const selectedRow =
                        selection !== null && selection.kind === 'session' && selection.id === id && id !== ''
                      const updated = formatDateTime(row.updatedAt, activeLocale)
                      const relationCount = id !== '' ? indexes.edgeCountBySession.get(id) || 0 : 0
                      const chips = topicIds.map(topicId => {
                        const topic = indexes.topicsById.get(topicId)
                        if (!topic) return null
                        return (
                          <span
                            key={String(topicId)}
                            className="tg-chip tg-chip-static tg-chip-small"
                          >
                            {displayTopicName(topic, t)}
                          </span>
                        )
                      })
                      return (
                        <li key={(id || 'row') + ':' + index} className="tg-list-item">
                          <button
                            type="button"
                            className={'tg-list-row' + (selectedRow ? ' tg-list-row-selected' : '')}
                            aria-pressed={selectedRow}
                            disabled={id === ''}
                            onClick={() => handleSelect({ kind: 'session', id })}
                          >
                            <span className="tg-list-head">
                              <span className="tg-list-title">{displayTitle(row.title, t)}</span>
                              <span className={'tg-badge tg-badge-status tg-status-' + statusSafe}>
                                {t('status.' + statusSafe)}
                              </span>
                            </span>
                            <span className="tg-list-meta">
                              <span className="tg-list-workspace">
                                {hasText(row.workspaceName)
                                  ? row.workspaceName
                                  : t('filter.noWorkspace')}
                              </span>
                              {updated !== '' ? (
                                <span className="tg-list-updated">
                                  {t('label.updated')}: {updated}
                                </span>
                              ) : null}
                            </span>
                            {row.excluded === true || row.archived === true || row.stale === true ? (
                              <span className="tg-badges tg-list-badges">
                                {row.excluded === true ? (
                                  <span className="tg-badge tg-badge-excluded">
                                    {t('badge.excluded')}
                                  </span>
                                ) : null}
                                {row.archived === true ? (
                                  <span className="tg-badge tg-badge-archived">
                                    {t('badge.archived')}
                                  </span>
                                ) : null}
                                {row.stale === true ? (
                                  <span className="tg-badge tg-badge-stale">
                                    {t('badge.stale')}
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                            {chips.some(Boolean) ? (
                              <span className="tg-list-topics">{chips}</span>
                            ) : null}
                            <span className="tg-list-relations">
                              {t('label.relatedSessions')}: {relationCount}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )
              ) : (
                <>
                  {canvasData.limited ? (
                    <p className="tg-graph-limited" role="status">
                      {t('notice.graphLimited')}
                    </p>
                  ) : null}
                  <GraphCanvas
                    nodes={canvasData.nodes}
                    edges={canvasData.edges}
                    selection={selection}
                    onSelect={handleSelect}
                    t={t}
                    emptyText={canvasEmptyContent}
                  />
                </>
              )}
            </div>

            <Inspector
              snapshot={snapshot}
              selection={selection}
              transport={transport}
              navigator={navigator}
              t={t}
              activeLocale={activeLocale}
              expandedQaIds={expandedQaIds}
              onToggleQa={toggleQa}
              onRefresh={reload}
              onUpdateSession={handleUpdateSession}
              onSelect={handleSelect}
              onNotice={handleInspectorNotice}
              originalByQa={originalByQa}
              onLoadOriginal={loadOriginal}
              busy={busy}
              onForgetOriginals={forgetOriginals}
              onInvalidateOriginals={invalidateOriginalCache}
            />
          </div>
        </>
      )}

      {batchOpen && snapshot ? (
        <BatchUpdateDialog
          open
          sessions={catalogRows}
          model={snapshot.model}
          busy={busy}
          error={batchError}
          t={t}
          onClose={() => {
            if (busy) return
            setBatchOpen(false)
            setBatchError(null)
          }}
          onConfirm={handleBatchConfirm}
        />
      ) : null}
    </div>
  )
}
