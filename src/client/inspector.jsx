import React, { useEffect, useMemo, useRef, useState } from 'react'
import { messageForError } from './locales.js'
import { formatTokenCount, readUsage } from '../shared/usage.js'

const STATUS_VALUES = ['success', 'partial', 'failed', 'empty', 'not-generated']
const KIND_VALUES = ['ordinary', 'subagent', 'side', 'rewind']
const EXPLICIT_KINDS = ['subagent', 'side', 'rewind', 'fork', 'reference']
const GENERATED_VALUES = ['model', 'keywords']
const EDGE_TYPES = ['shared', 'explicit', 'manual']
const SKIP_REASONS = [
  'in-progress',
  'no-question',
  'no-final-answer',
  'turn-error',
  'turn-aborted',
  'turn-failed',
  'turn-interrupted',
  'turn-max-tokens',
  'turn-blocked',
  'turn-forked',
  'turn-unknown',
]
const LINK_LABEL_MAX = 80
const LINK_NOTE_MAX = 500

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function statusKey(status) {
  return STATUS_VALUES.includes(status) ? status : 'not-generated'
}

function kindText(kind, t) {
  if (KIND_VALUES.includes(kind)) return t('kind.' + kind)
  return hasText(kind) ? kind : t('kind.ordinary')
}

function explicitKindText(kind, t) {
  return t('explicit.' + (EXPLICIT_KINDS.includes(kind) ? kind : 'unknown'))
}

function generatedText(value, t) {
  return t('generated.' + (GENERATED_VALUES.includes(value) ? value : 'unknown'))
}

function skipText(reason, t) {
  return t('skip.' + (SKIP_REASONS.includes(reason) ? reason : 'unknown'))
}

function edgeTypeText(type, t) {
  return t('edge.' + (EDGE_TYPES.includes(type) ? type : 'manual'))
}

function displaySessionTitle(row, t) {
  return row && hasText(row.title) ? row.title.trim() : t('untitled')
}

function displayTopicName(topic, t) {
  return topic && hasText(topic.name) ? topic.name.trim() : t('untitled')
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

function indexSnapshot(snapshot) {
  const sessionsById = new Map()
  const graphSessionsById = new Map()
  const topicsById = new Map()
  for (const row of asArray(snapshot && snapshot.sessions)) {
    if (row && typeof row.id === 'string' && row.id !== '' && !sessionsById.has(row.id)) {
      sessionsById.set(row.id, row)
    }
  }
  for (const session of asArray(snapshot && snapshot.graph && snapshot.graph.sessions)) {
    if (session && typeof session.id === 'string' && !graphSessionsById.has(session.id)) {
      graphSessionsById.set(session.id, session)
    }
  }
  for (const topic of asArray(snapshot && snapshot.graph && snapshot.graph.topics)) {
    if (topic && typeof topic.id === 'string' && !topicsById.has(topic.id)) {
      topicsById.set(topic.id, topic)
    }
  }
  return { sessionsById, graphSessionsById, topicsById }
}

function rowFromGraphSession(graphSession) {
  const source = graphSession && typeof graphSession === 'object' ? graphSession : {}
  return {
    id: source.id,
    title: source.title,
    workspaceId: source.workspaceId ?? null,
    workspaceName: source.workspaceName ?? '',
    archived: source.archived === true,
    kind: source.kind ?? '',
    createdAt: source.createdAt ?? null,
    updatedAt: source.updatedAt ?? null,
    excluded: false,
    status: source.status,
    stale: source.stale === true,
    hasGraphData: true,
    qaCount: source.qaCount,
  }
}

/**
 * Small maintenance helper shared by the inspector detail views. It guards
 * against double submission, maps every RPC failure through messageForError,
 * refreshes the snapshot after success, and quietly refreshes after failures
 * because the data may have changed elsewhere.
 */
function useMaintenance({ onRefresh, onNotice, t, blocked }) {
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const isBlocked = blocked === true || submitting

  async function refresh() {
    if (typeof onRefresh !== 'function') return undefined
    try {
      return await onRefresh()
    } catch {
      return undefined
    }
  }

  function refreshQuietly() {
    const pending = refresh()
    if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    return pending
  }

  async function run(work, options) {
    if (blocked === true || submittingRef.current) return { ok: false, skipped: true }
    submittingRef.current = true
    setSubmitting(true)
    try {
      const value = await work()
      if (options && typeof options.beforeRefresh === 'function') options.beforeRefresh(value)
      await refresh()
      return { ok: true, value }
    } catch (error) {
      if (typeof onNotice === 'function') onNotice(messageForError(t, error))
      refreshQuietly()
      return { ok: false, error }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return { submitting, busy: isBlocked, run, refresh, refreshQuietly }
}

function SessionDetails({
  snapshot,
  sessionId,
  row,
  graphSession,
  t,
  activeLocale,
  transport,
  navigator,
  expandedQaIds,
  onToggleQa,
  onRefresh,
  onUpdateSession,
  onSelect,
  onNotice,
  originalByQa,
  onLoadOriginal,
  busy: pageBusy,
  onForgetOriginals,
  onInvalidateOriginals,
}) {
  const [linkMode, setLinkMode] = useState('closed')
  const [editEdge, setEditEdge] = useState(null)
  const [targetId, setTargetId] = useState('')
  const [label, setLabel] = useState('')
  const [note, setNote] = useState('')
  const { submitting, busy, run } = useMaintenance({ onRefresh, onNotice, t, blocked: pageBusy })

  const meta = row
  const indexes = useMemo(() => indexSnapshot(snapshot), [snapshot])
  const relatedEdges = useMemo(
    () =>
      asArray(snapshot.graph && snapshot.graph.sessionEdges).filter(
        edge => edge && (edge.from === sessionId || edge.to === sessionId),
      ),
    [snapshot, sessionId],
  )
  const ignoredEdges = useMemo(
    () =>
      asArray(snapshot.graph && snapshot.graph.ignoredSharedEdges).filter(
        edge => edge && (edge.from === sessionId || edge.to === sessionId),
      ),
    [snapshot, sessionId],
  )
  const linkTargets = useMemo(() => {
    const list = []
    const seen = new Set([sessionId])
    for (const item of asArray(snapshot.sessions)) {
      if (!item || typeof item.id !== 'string' || item.id === '' || seen.has(item.id)) continue
      if (item.excluded === true) continue
      seen.add(item.id)
      list.push(item)
    }
    return list
  }, [snapshot, sessionId])

  const editEdgeId = editEdge && typeof editEdge.id === 'string' ? editEdge.id : ''

  // Close an edit form whose edge disappeared after a refresh.
  useEffect(() => {
    if (linkMode !== 'edit') return
    const stillExists =
      editEdgeId !== '' && relatedEdges.some(edge => edge && edge.id === editEdgeId)
    if (!stillExists) {
      setLinkMode('closed')
      setEditEdge(null)
      setTargetId('')
      setLabel('')
      setNote('')
    }
  }, [linkMode, editEdgeId, relatedEdges])

  function titleFor(id) {
    const catalogRow = indexes.sessionsById.get(id)
    const otherGraphSession = indexes.graphSessionsById.get(id)
    if (catalogRow && hasText(catalogRow.title)) return catalogRow.title.trim()
    if (otherGraphSession && hasText(otherGraphSession.title)) return otherGraphSession.title.trim()
    return t('untitled')
  }

  function resetLink() {
    setLinkMode('closed')
    setEditEdge(null)
    setTargetId('')
    setLabel('')
    setNote('')
  }

  function handleUpdate() {
    if (busy || meta.excluded === true) return
    if (typeof onUpdateSession === 'function') onUpdateSession(sessionId)
  }

  async function handleOpenSession(id) {
    if (typeof id !== 'string' || id === '' || !navigator) return
    try {
      const result = navigator.openSession(id)
      if (result && typeof result.then === 'function') await result
    } catch (error) {
      if (typeof onNotice === 'function') onNotice(messageForError(t, error))
    }
  }

  async function handleOpenAndLocate(qaId, turn) {
    if (typeof qaId !== 'string' || qaId === '') return
    if (!navigator || typeof navigator.openQaAndLocate !== 'function') return
    try {
      // A false result means the navigator already issued the fallback focus
      // request; the page handles it and this component must not duplicate it.
      await navigator.openQaAndLocate({ sessionId, qaId, turn })
    } catch (error) {
      if (typeof onNotice === 'function') onNotice(messageForError(t, error))
    }
  }

  async function handleRemoveData() {
    if (busy) return
    if (!confirmWithWindow(t('confirm.removeData'))) return
    const result = await run(() => transport.removeSessionData(sessionId))
    if (result.ok) {
      resetLink()
      if (typeof onForgetOriginals === 'function') onForgetOriginals(sessionId)
    }
  }

  async function handleToggleExcluded() {
    if (busy) return
    const wasExcluded = meta.excluded === true
    const result = await run(() =>
      transport.setSessionExcluded({ sessionId, excluded: !wasExcluded }),
    )
    if (result.ok && !wasExcluded && typeof onInvalidateOriginals === 'function') {
      // Excluding hides the session's graph data; drop any cached originals so
      // that including it again later cannot show stale answers. Expanded QAs
      // stay expanded and refetch fresh text once the session is visible again.
      onInvalidateOriginals([sessionId], { collapse: false })
    }
  }

  async function handleIgnoreShared(edge) {
    if (!edge) return
    await run(() => transport.ignoreSharedPair({ aSessionId: edge.from, bSessionId: edge.to }))
  }

  async function handleRestoreShared(edge) {
    if (!edge) return
    await run(() => transport.restoreSharedPair({ aSessionId: edge.from, bSessionId: edge.to }))
  }

  async function handleRemoveEdge(edge) {
    if (!edge || typeof edge.id !== 'string' || edge.id === '') return
    const result = await run(() => transport.removeManualEdge(edge.id))
    if (result.ok && editEdge && editEdge.id === edge.id) resetLink()
  }

  function openAddLink() {
    if (busy) return
    resetLink()
    setLinkMode('add')
  }

  function openEditLink(edge) {
    if (busy || !edge) return
    setLinkMode('edit')
    setEditEdge(edge)
    setTargetId(edge.from === sessionId ? edge.to : edge.from)
    setLabel(typeof edge.label === 'string' ? edge.label : '')
    setNote(typeof edge.note === 'string' ? edge.note : '')
  }

  async function handleLinkSubmit(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (busy) return
    let fromSessionId = sessionId
    let toSessionId = targetId
    if (linkMode === 'edit') {
      if (!editEdge) {
        resetLink()
        return
      }
      fromSessionId = editEdge.from
      toSessionId = editEdge.to
    } else if (!targetId) {
      return
    }
    const result = await run(() =>
      transport.addManualEdge({ fromSessionId, toSessionId, label, note }),
    )
    if (result.ok) resetLink()
  }

  function handleQaToggle(qaId) {
    if (typeof qaId !== 'string' || qaId === '') return
    const key = sessionId + '::' + qaId
    const isExpanded =
      expandedQaIds && typeof expandedQaIds.has === 'function' ? expandedQaIds.has(key) : false
    if (typeof onToggleQa === 'function') onToggleQa(sessionId, qaId)
    if (
      !isExpanded &&
      typeof onLoadOriginal === 'function' &&
      (!originalByQa || originalByQa[key] === undefined)
    ) {
      onLoadOriginal(sessionId, qaId)
    }
  }

  function sharedNamesOf(edge) {
    return asArray(edge.topicIds)
      .map(topicId => {
        const topic = indexes.topicsById.get(topicId)
        return topic ? displayTopicName(topic, t) : ''
      })
      .filter(Boolean)
  }

  const statusSafe = statusKey(meta.status)
  const updated = formatDateTime(meta.updatedAt, activeLocale)
  const sessionUsage = readUsage(meta.usage)
  const isExcluded = meta.excluded === true
  const qaList = graphSession ? asArray(graphSession.qa) : []
  const skippedList = graphSession ? asArray(graphSession.skipped) : []
  const sessionTopicIds = graphSession ? asArray(graphSession.topicIds) : []
  const hasStoredData =
    !!graphSession ||
    meta.hasGraphData === true ||
    (typeof meta.status === 'string' && meta.status !== 'not-generated')

  return (
    <div className="tg-details tg-session-details">
      <header className="tg-inspector-head">
        <p className="tg-inspector-kind">{t('inspector.sessionTitle')}</p>
        <h2 className="tg-inspector-title">{displaySessionTitle(meta, t)}</h2>
        <div className="tg-badges">
          <span className={'tg-badge tg-badge-status tg-status-' + statusSafe}>
            {t('status.' + statusSafe)}
          </span>
          {meta.stale === true ? (
            <span className="tg-badge tg-badge-stale">{t('badge.stale')}</span>
          ) : null}
          {isExcluded ? (
            <span className="tg-badge tg-badge-excluded">{t('badge.excluded')}</span>
          ) : null}
          {meta.archived === true ? (
            <span className="tg-badge tg-badge-archived">{t('badge.archived')}</span>
          ) : null}
        </div>
        <dl className="tg-meta">
          <dt>{t('label.workspace')}</dt>
          <dd>
            {hasText(meta.workspaceName) ? meta.workspaceName : t('filter.noWorkspace')}
          </dd>
          <dt>{t('label.kind')}</dt>
          <dd>{kindText(meta.kind, t)}</dd>
          <dt>{t('label.updated')}</dt>
          <dd>{updated || '—'}</dd>
          <dt>{t('label.lastUsage')}</dt>
          <dd>
            {sessionUsage && sessionUsage.reported > 0 ? (
              <>
                <span>{formatTokenCount(sessionUsage.totalTokens)}</span>
                <span className="tg-usage-detail">
                  {t('job.usage', {
                    total: formatTokenCount(sessionUsage.totalTokens),
                    input: formatTokenCount(sessionUsage.inputTokens),
                    cacheRead: formatTokenCount(sessionUsage.cacheReadTokens),
                    cacheWrite: formatTokenCount(sessionUsage.cacheWriteTokens),
                    output: formatTokenCount(sessionUsage.outputTokens),
                  })}
                </span>
              </>
            ) : (
              t('label.lastUsageNoData')
            )}
          </dd>
        </dl>
        <div className="tg-inspector-actions">
          <button
            type="button"
            className="tg-button tg-button-primary"
            disabled={busy || isExcluded}
            title={t('action.updateSessionHint')}
            onClick={handleUpdate}
          >
            {t('action.updateSession')}
          </button>
          <button
            type="button"
            className="tg-button tg-button-secondary"
            onClick={() => {
              handleOpenSession(sessionId)
            }}
          >
            {t('action.openSession')}
          </button>
        </div>
        <div className="tg-inspector-actions tg-inspector-actions-secondary">
          <button
            type="button"
            className="tg-button tg-button-small"
            disabled={busy}
            onClick={() => {
              handleToggleExcluded()
            }}
          >
            {isExcluded ? t('action.include') : t('action.exclude')}
          </button>
          {hasStoredData ? (
            <button
              type="button"
              className="tg-button tg-button-small tg-button-danger"
              disabled={busy}
              onClick={() => {
                handleRemoveData()
              }}
            >
              {t('action.removeData')}
            </button>
          ) : null}
        </div>
      </header>

      {graphSession ? (
        <section className="tg-section">
          <h3 className="tg-section-title">{t('label.topics')}</h3>
          {sessionTopicIds.length > 0 ? (
            <div className="tg-chip-list">
              {sessionTopicIds.map((topicId, index) => {
                const topic = indexes.topicsById.get(topicId)
                if (!topic) return null
                return (
                  <button
                    key={String(topicId) + ':' + index}
                    type="button"
                    className="tg-chip tg-chip-button"
                    onClick={() => onSelect({ kind: 'topic', id: topicId })}
                  >
                    {displayTopicName(topic, t)}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="tg-muted">{t('empty.noTopics')}</p>
          )}
        </section>
      ) : (
        <p className="tg-muted tg-inspector-hint">{t('empty.body')}</p>
      )}

      {!isExcluded ? (
        <section className="tg-section">
          <div className="tg-section-head">
            <h3 className="tg-section-title">{t('label.relatedSessions')}</h3>
            {linkMode === 'closed' ? (
              <button
                type="button"
                className="tg-button tg-button-small"
                disabled={busy}
                onClick={openAddLink}
              >
                {t('action.addLink')}
              </button>
            ) : null}
          </div>

          {relatedEdges.length === 0 ? (
            <p className="tg-muted">{t('empty.noRelations')}</p>
          ) : (
            <ul className="tg-related-list">
              {relatedEdges.map(edge => {
                const typeSafe = EDGE_TYPES.includes(edge.type) ? edge.type : 'manual'
                const otherId = edge.from === sessionId ? edge.to : edge.from
                const otherTitle = titleFor(otherId)
                const fromTitle = titleFor(edge.from)
                const toTitle = titleFor(edge.to)
                const sharedNames = sharedNamesOf(edge)
                return (
                  <li key={edge.id} className="tg-related-item">
                    <div className="tg-related-head">
                      <button
                        type="button"
                        className="tg-link-button tg-related-title"
                        title={otherTitle}
                        onClick={() => onSelect({ kind: 'session', id: otherId })}
                      >
                        {otherTitle}
                      </button>
                      <span className={'tg-badge tg-badge-edge tg-edge-badge-' + typeSafe}>
                        {edgeTypeText(edge.type, t)}
                      </span>
                    </div>
                    {typeSafe === 'shared' ? (
                      <p className="tg-related-detail">
                        {t('label.topics')}:{' '}
                        {sharedNames.length > 0 ? sharedNames.join(' / ') : t('empty.noTopics')}
                      </p>
                    ) : null}
                    {typeSafe === 'explicit' ? (
                      <>
                        <p className="tg-related-detail">
                          {explicitKindText(edge.kind, t)}
                        </p>
                        <p className="tg-related-direction">
                          {fromTitle} → {toTitle}
                        </p>
                      </>
                    ) : null}
                    {typeSafe === 'manual' ? (
                      <>
                        <p className="tg-related-detail">
                          {t('relation.label')}: {hasText(edge.label) ? edge.label : '—'}
                        </p>
                        {hasText(edge.note) ? (
                          <p className="tg-related-detail">
                            {t('relation.note')}: {edge.note}
                          </p>
                        ) : null}
                        <div className="tg-related-actions">
                          <button
                            type="button"
                            className="tg-button tg-button-small"
                            disabled={busy}
                            onClick={() => openEditLink(edge)}
                          >
                            {t('action.editLink')}
                          </button>
                          <button
                            type="button"
                            className="tg-button tg-button-small tg-button-danger"
                            disabled={busy}
                            onClick={() => {
                              handleRemoveEdge(edge)
                            }}
                          >
                            {t('action.removeLink')}
                          </button>
                        </div>
                      </>
                    ) : null}
                    {typeSafe === 'shared' ? (
                      <div className="tg-related-actions">
                        <button
                          type="button"
                          className="tg-button tg-button-small"
                          disabled={busy}
                          onClick={() => {
                            handleIgnoreShared(edge)
                          }}
                        >
                          {t('action.ignoreRelation')}
                        </button>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}

          {ignoredEdges.length > 0 ? (
            <div className="tg-ignored">
              <h4 className="tg-subsection-title">{t('label.ignoredRelations')}</h4>
              <ul className="tg-related-list tg-ignored-list">
                {ignoredEdges.map(edge => {
                  const otherId = edge.from === sessionId ? edge.to : edge.from
                  const otherTitle = titleFor(otherId)
                  const sharedNames = sharedNamesOf(edge)
                  return (
                    <li key={edge.id} className="tg-related-item tg-related-ignored">
                      <div className="tg-related-head">
                        <button
                          type="button"
                          className="tg-link-button tg-related-title"
                          title={otherTitle}
                          onClick={() => onSelect({ kind: 'session', id: otherId })}
                        >
                          {otherTitle}
                        </button>
                        <span className="tg-badge tg-badge-edge tg-edge-badge-shared">
                          {edgeTypeText('shared', t)}
                        </span>
                      </div>
                      <p className="tg-related-detail">
                        {t('label.topics')}:{' '}
                        {sharedNames.length > 0 ? sharedNames.join(' / ') : t('empty.noTopics')}
                      </p>
                      <div className="tg-related-actions">
                        <button
                          type="button"
                          className="tg-button tg-button-small"
                          disabled={busy}
                          onClick={() => {
                            handleRestoreShared(edge)
                          }}
                        >
                          {t('action.restoreRelation')}
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}

          {linkMode !== 'closed' ? (
            <form className="tg-link-form" onSubmit={handleLinkSubmit}>
              <h4 className="tg-subsection-title">
                {linkMode === 'edit' ? t('action.editLink') : t('action.addLink')}
              </h4>
              <label className="tg-field">
                <span className="tg-field-label">{t('label.targetSession')}</span>
                <select
                  className="tg-select"
                  value={targetId}
                  disabled={linkMode === 'edit' || busy}
                  onChange={event => setTargetId(event.target.value)}
                >
                  <option value="">{t('relation.chooseTarget')}</option>
                  {linkTargets.map(item => (
                    <option key={item.id} value={item.id}>
                      {displaySessionTitle(item, t)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="tg-field">
                <span className="tg-field-label">{t('label.label')}</span>
                <input
                  type="text"
                  className="tg-input"
                  value={label}
                  maxLength={LINK_LABEL_MAX}
                  disabled={busy}
                  onChange={event => setLabel(event.target.value)}
                />
              </label>
              <label className="tg-field">
                <span className="tg-field-label">{t('label.note')}</span>
                <textarea
                  className="tg-textarea"
                  value={note}
                  maxLength={LINK_NOTE_MAX}
                  rows={3}
                  disabled={busy}
                  onChange={event => setNote(event.target.value)}
                />
              </label>
              <div className="tg-form-actions">
                <button
                  type="submit"
                  className="tg-button tg-button-primary tg-button-small"
                  disabled={busy || (linkMode !== 'edit' && targetId === '')}
                >
                  {t('save')}
                </button>
                <button
                  type="button"
                  className="tg-button tg-button-small"
                  disabled={busy}
                  onClick={resetLink}
                >
                  {t('cancel')}
                </button>
              </div>
            </form>
          ) : null}
        </section>
      ) : null}

      {graphSession ? (
        <section className="tg-section">
          <h3 className="tg-section-title">{t('label.qa')}</h3>
          {qaList.length === 0 ? (
            <p className="tg-muted">{t('empty.noQa')}</p>
          ) : (
            <ul className="tg-qa-list">
              {qaList.map((qa, index) => {
                if (!qa || typeof qa !== 'object') return null
                const qaId = typeof qa.id === 'string' ? qa.id : ''
                const uiKey = qaId !== '' ? sessionId + '::' + qaId : ''
                const expanded =
                  uiKey !== '' && expandedQaIds && typeof expandedQaIds.has === 'function'
                    ? expandedQaIds.has(uiKey)
                    : false
                const original = uiKey !== '' && originalByQa ? originalByQa[uiKey] : undefined
                const topicChips = asArray(qa.topicIds).map(topicId => {
                  const topic = indexes.topicsById.get(topicId)
                  if (!topic) return null
                  return (
                    <button
                      key={String(topicId)}
                      type="button"
                      className="tg-chip tg-chip-button tg-chip-small"
                      onClick={() => onSelect({ kind: 'topic', id: topicId })}
                    >
                      {displayTopicName(topic, t)}
                    </button>
                  )
                })
                const turn =
                  typeof qa.turn === 'number' && Number.isFinite(qa.turn) ? qa.turn : undefined
                return (
                  <li key={(qaId || 'qa') + ':' + index} className="tg-qa-card">
                    <p className="tg-qa-summary">
                      {hasText(qa.summary) ? qa.summary : t('qa.noSummary')}
                    </p>
                    <div className="tg-badges tg-qa-badges">
                      <span className="tg-badge tg-badge-generated" title={t('label.generatedWith')}>
                        {generatedText(qa.generatedWith, t)}
                      </span>
                      {qa.truncated === true ? (
                        <span className="tg-badge tg-badge-warn">{t('truncated')}</span>
                      ) : null}
                    </div>
                    {topicChips.some(Boolean) ? (
                      <div className="tg-chip-list tg-chip-list-small">{topicChips}</div>
                    ) : null}
                    <div className="tg-qa-actions">
                      <button
                        type="button"
                        className="tg-button tg-button-small"
                        aria-expanded={expanded}
                        disabled={qaId === ''}
                        onClick={() => handleQaToggle(qaId)}
                      >
                        {expanded ? t('action.collapseOriginal') : t('action.expandOriginal')}
                      </button>
                      <button
                        type="button"
                        className="tg-button tg-button-small"
                        disabled={qaId === ''}
                        onClick={() => {
                          handleOpenAndLocate(qaId, turn)
                        }}
                      >
                        {t('action.openAndLocate')}
                      </button>
                    </div>
                    {expanded ? (
                      <div className="tg-original">
                        {!original || original.loading === true ? (
                          <p className="tg-muted" role="status">
                            {t('loading')}
                          </p>
                        ) : original.error ? (
                          <div className="tg-original-error" role="alert">
                            <p className="tg-original-error-text">{String(original.error)}</p>
                            <button
                              type="button"
                              className="tg-button tg-button-small"
                              onClick={() => {
                                if (typeof onLoadOriginal === 'function' && qaId !== '') {
                                  onLoadOriginal(sessionId, qaId)
                                }
                              }}
                            >
                              {t('action.retry')}
                            </button>
                          </div>
                        ) : (
                          <>
                            <h4 className="tg-original-label">{t('label.question')}</h4>
                            <pre className="tg-pre tg-original-text">
                              {typeof original.questionText === 'string' ? original.questionText : ''}
                            </pre>
                            <h4 className="tg-original-label">{t('label.answer')}</h4>
                            <pre className="tg-pre tg-original-text">
                              {typeof original.answerText === 'string' ? original.answerText : ''}
                            </pre>
                          </>
                        )}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      ) : null}

      {graphSession && skippedList.length > 0 ? (
        <section className="tg-section tg-skipped">
          <h3 className="tg-section-title">{t('label.skipped')}</h3>
          <ul className="tg-skip-list">
            {skippedList.map((item, index) => (
              <li key={'skip:' + index} className="tg-skip-item">
                <span className="tg-skip-turn">
                  #{typeof item?.turn === 'number' && Number.isFinite(item.turn) ? item.turn : index + 1}
                </span>
                <span className="tg-skip-reason">{skipText(item && item.reason, t)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

function TopicDetails({
  snapshot,
  topic,
  t,
  transport,
  onRefresh,
  onSelect,
  onNotice,
  busy: pageBusy,
}) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [merging, setMerging] = useState(false)
  const [mergeTargetId, setMergeTargetId] = useState('')
  const { busy, run } = useMaintenance({ onRefresh, onNotice, t, blocked: pageBusy })

  const indexes = useMemo(() => indexSnapshot(snapshot), [snapshot])
  const topics = useMemo(
    () =>
      asArray(snapshot.graph && snapshot.graph.topics).filter(
        item => item && typeof item.id === 'string',
      ),
    [snapshot],
  )
  const mergeTargets = useMemo(
    () => topics.filter(item => item.id !== topic.id),
    [topics, topic.id],
  )
  const relatedSessionIds = useMemo(() => {
    const ids = []
    const seen = new Set()
    const push = id => {
      if (typeof id === 'string' && id !== '' && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
    for (const id of asArray(topic.sessionIds)) push(id)
    for (const session of asArray(snapshot.graph && snapshot.graph.sessions)) {
      if (session && asArray(session.topicIds).includes(topic.id)) push(session.id)
    }
    return ids
  }, [snapshot, topic])
  const relatedQas = useMemo(() => {
    const list = []
    for (const session of asArray(snapshot.graph && snapshot.graph.sessions)) {
      if (!session || typeof session.id !== 'string') continue
      for (const qa of asArray(session.qa)) {
        if (qa && Array.isArray(qa.topicIds) && qa.topicIds.includes(topic.id)) {
          list.push({ session, qa })
        }
      }
    }
    return list
  }, [snapshot, topic.id])

  function startEdit() {
    if (busy) return
    setMerging(false)
    setMergeTargetId('')
    setName(typeof topic.name === 'string' ? topic.name : '')
    setDescription(typeof topic.description === 'string' ? topic.description : '')
    setEditing(true)
  }

  function startMerge() {
    if (busy) return
    setEditing(false)
    setMergeTargetId('')
    setMerging(true)
  }

  async function handleRename(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (busy) return
    const trimmed = name.trim()
    if (trimmed === '') return
    const result = await run(() =>
      transport.renameTopic({ topicId: topic.id, name: trimmed, description }),
    )
    if (result.ok) setEditing(false)
  }

  async function handleMerge(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (busy || mergeTargetId === '') return
    const targetId = mergeTargetId
    await run(
      () => transport.mergeTopics({ sourceTopicId: topic.id, targetTopicId: targetId }),
      {
        beforeRefresh: value => {
          const nextId =
            value && typeof value.targetTopicId === 'string' && value.targetTopicId !== ''
              ? value.targetTopicId
              : targetId
          setMerging(false)
          setMergeTargetId('')
          // Select the surviving topic before the refreshed snapshot lands, so
          // the removed source topic never briefly clears the selection.
          if (typeof onSelect === 'function') onSelect({ kind: 'topic', id: nextId })
        },
      },
    )
  }

  return (
    <div className="tg-details tg-topic-details">
      <header className="tg-inspector-head">
        <p className="tg-inspector-kind">{t('inspector.topicTitle')}</p>
        <h2 className="tg-inspector-title">{displayTopicName(topic, t)}</h2>
        {hasText(topic.description) ? (
          <p className="tg-topic-description">{topic.description}</p>
        ) : (
          <p className="tg-topic-description tg-muted">{t('relation.descriptionEmpty')}</p>
        )}
        <div className="tg-topic-aliases">
          <span className="tg-field-label">{t('label.aliases')}</span>
          {asArray(topic.aliases).length > 0 ? (
            <div className="tg-chip-list">
              {asArray(topic.aliases).map((alias, index) => (
                <span key={index} className="tg-chip tg-chip-static">
                  {typeof alias === 'string' ? alias : String(alias)}
                </span>
              ))}
            </div>
          ) : (
            <p className="tg-muted">{t('relation.noAliases')}</p>
          )}
        </div>
        <p className="tg-topic-counts">
          <span>
            {t('label.relatedSessions')}: {relatedSessionIds.length}
          </span>
          <span>
            {t('label.qa')}: {relatedQas.length}
          </span>
        </p>
        <div className="tg-inspector-actions">
          <button
            type="button"
            className="tg-button tg-button-primary"
            disabled={busy}
            onClick={startEdit}
          >
            {t('action.renameTopic')}
          </button>
          <button
            type="button"
            className="tg-button tg-button-secondary"
            disabled={busy || mergeTargets.length === 0}
            onClick={startMerge}
          >
            {t('action.mergeTopic')}
          </button>
        </div>
      </header>

      {editing ? (
        <form className="tg-topic-form tg-edit-form" onSubmit={handleRename}>
          <label className="tg-field">
            <span className="tg-field-label">{t('label.topics')}</span>
            <input
              type="text"
              className="tg-input"
              value={name}
              disabled={busy}
              onChange={event => setName(event.target.value)}
            />
          </label>
          <label className="tg-field">
            <span className="tg-field-label">{t('label.description')}</span>
            <textarea
              className="tg-textarea"
              rows={3}
              value={description}
              disabled={busy}
              onChange={event => setDescription(event.target.value)}
            />
          </label>
          <div className="tg-form-actions">
            <button
              type="submit"
              className="tg-button tg-button-primary tg-button-small"
              disabled={busy || name.trim() === ''}
            >
              {t('action.saveTopic')}
            </button>
            <button
              type="button"
              className="tg-button tg-button-small"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : null}

      {merging ? (
        <form className="tg-topic-form tg-merge-form" onSubmit={handleMerge}>
          <p className="tg-warning">{t('relation.mergeWarning')}</p>
          <label className="tg-field">
            <span className="tg-field-label">{t('relation.mergeTarget')}</span>
            <select
              className="tg-select"
              value={mergeTargetId}
              disabled={busy}
              onChange={event => setMergeTargetId(event.target.value)}
            >
              <option value="">{t('relation.chooseTarget')}</option>
              {mergeTargets.map(item => (
                <option key={item.id} value={item.id}>
                  {displayTopicName(item, t)}
                </option>
              ))}
            </select>
          </label>
          <div className="tg-form-actions">
            <button
              type="submit"
              className="tg-button tg-button-primary tg-button-small"
              disabled={busy || mergeTargetId === ''}
            >
              {t('action.mergeTopic')}
            </button>
            <button
              type="button"
              className="tg-button tg-button-small"
              disabled={busy}
              onClick={() => {
                setMerging(false)
                setMergeTargetId('')
              }}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : null}

      <section className="tg-section">
        <h3 className="tg-section-title">{t('label.relatedSessions')}</h3>
        {relatedSessionIds.length === 0 ? (
          <p className="tg-muted">{t('empty.noRelations')}</p>
        ) : (
          <ul className="tg-related-list tg-session-links">
            {relatedSessionIds.map(id => {
              const row = indexes.sessionsById.get(id)
              const graphSession = indexes.graphSessionsById.get(id)
              const title =
                row && hasText(row.title)
                  ? row.title.trim()
                  : graphSession && hasText(graphSession.title)
                    ? graphSession.title.trim()
                    : t('untitled')
              return (
                <li key={id} className="tg-related-item">
                  <button
                    type="button"
                    className="tg-link-button"
                    onClick={() => onSelect({ kind: 'session', id })}
                  >
                    {title}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="tg-section">
        <h3 className="tg-section-title">{t('label.qa')}</h3>
        {relatedQas.length === 0 ? (
          <p className="tg-muted">{t('empty.noQa')}</p>
        ) : (
          <ul className="tg-qa-list">
            {relatedQas.map(({ session, qa }, index) => {
              const sessionTitle = hasText(session.title) ? session.title.trim() : t('untitled')
              return (
                <li key={((qa && qa.id) || 'qa') + ':' + index} className="tg-qa-card tg-qa-card-compact">
                  <div className="tg-qa-head">
                    <button
                      type="button"
                      className="tg-link-button tg-qa-session"
                      onClick={() => onSelect({ kind: 'session', id: session.id })}
                    >
                      {sessionTitle}
                    </button>
                    <span className="tg-badge tg-badge-generated" title={t('label.generatedWith')}>
                      {generatedText(qa.generatedWith, t)}
                    </span>
                    {qa.truncated === true ? (
                      <span className="tg-badge tg-badge-warn">{t('truncated')}</span>
                    ) : null}
                  </div>
                  <p className="tg-qa-summary">
                    {hasText(qa.summary) ? qa.summary : t('qa.noSummary')}
                  </p>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function EdgeDetails({
  snapshot,
  edge,
  t,
  activeLocale,
  transport,
  onRefresh,
  onSelect,
  onNotice,
  busy: pageBusy,
}) {
  const [editing, setEditing] = useState(false)
  const [label, setLabel] = useState('')
  const [note, setNote] = useState('')
  const { busy, run } = useMaintenance({ onRefresh, onNotice, t, blocked: pageBusy })
  const indexes = useMemo(() => indexSnapshot(snapshot), [snapshot])

  function titleFor(id) {
    const row = indexes.sessionsById.get(id)
    const graphSession = indexes.graphSessionsById.get(id)
    if (row && hasText(row.title)) return row.title.trim()
    if (graphSession && hasText(graphSession.title)) return graphSession.title.trim()
    return t('untitled')
  }

  const typeSafe = EDGE_TYPES.includes(edge.type) ? edge.type : 'manual'
  const fromTitle = titleFor(edge.from)
  const toTitle = titleFor(edge.to)
  const sharedTopics = asArray(edge.topicIds)
    .map(id => indexes.topicsById.get(id))
    .filter(Boolean)
  const created = formatDateTime(edge.createdAt, activeLocale)
  const updatedAt = formatDateTime(edge.updatedAt, activeLocale)

  function evidenceValues() {
    const evidence = edge.evidence && typeof edge.evidence === 'object' ? edge.evidence : null
    if (!evidence) return []
    const values = []
    if (hasText(evidence.field)) values.push(evidence.field)
    if (hasText(evidence.source)) values.push(evidence.source)
    if (hasText(evidence.origin)) values.push(evidence.origin)
    if (typeof evidence.seq === 'number' && Number.isFinite(evidence.seq)) {
      values.push('#' + evidence.seq)
    }
    if (hasText(evidence.messageId)) values.push(evidence.messageId)
    if (hasText(evidence.uri)) values.push(evidence.uri)
    if (hasText(evidence.parentSession)) values.push(evidence.parentSession)
    if (hasText(evidence.target)) values.push(evidence.target)
    return values
  }

  const evidence = evidenceValues()

  function startEdit() {
    if (busy) return
    setLabel(typeof edge.label === 'string' ? edge.label : '')
    setNote(typeof edge.note === 'string' ? edge.note : '')
    setEditing(true)
  }

  async function handleEditSubmit(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (busy) return
    const result = await run(() =>
      transport.addManualEdge({
        fromSessionId: edge.from,
        toSessionId: edge.to,
        label,
        note,
      }),
    )
    if (result.ok) setEditing(false)
  }

  async function handleRemove() {
    if (busy) return
    await run(() => transport.removeManualEdge(edge.id))
  }

  async function handleIgnore() {
    if (busy) return
    await run(() => transport.ignoreSharedPair({ aSessionId: edge.from, bSessionId: edge.to }))
  }

  return (
    <div className="tg-details tg-edge-details">
      <header className="tg-inspector-head">
        <p className="tg-inspector-kind">{t('inspector.relationTitle')}</p>
        <h2 className="tg-inspector-title">{edgeTypeText(edge.type, t)}</h2>
        <div className="tg-edge-endpoints">
          <button
            type="button"
            className="tg-link-button"
            onClick={() => onSelect({ kind: 'session', id: edge.from })}
          >
            {fromTitle}
          </button>
          <span className="tg-edge-arrow" aria-hidden="true">
            {typeSafe === 'explicit' ? '→' : '↔'}
          </span>
          <button
            type="button"
            className="tg-link-button"
            onClick={() => onSelect({ kind: 'session', id: edge.to })}
          >
            {toTitle}
          </button>
        </div>
      </header>

      {typeSafe === 'shared' ? (
        <section className="tg-section">
          <h3 className="tg-section-title">{t('label.topics')}</h3>
          {sharedTopics.length > 0 ? (
            <div className="tg-chip-list">
              {sharedTopics.map(topic => (
                <button
                  key={topic.id}
                  type="button"
                  className="tg-chip tg-chip-button"
                  onClick={() => onSelect({ kind: 'topic', id: topic.id })}
                >
                  {displayTopicName(topic, t)}
                </button>
              ))}
            </div>
          ) : (
            <p className="tg-muted">{t('empty.noTopics')}</p>
          )}
          <div className="tg-form-actions">
            <button
              type="button"
              className="tg-button tg-button-small"
              disabled={busy}
              onClick={() => {
                handleIgnore()
              }}
            >
              {t('action.ignoreRelation')}
            </button>
          </div>
        </section>
      ) : null}

      {typeSafe === 'explicit' ? (
        <section className="tg-section">
          <h3 className="tg-section-title">{t('label.kind')}</h3>
          <p className="tg-related-detail">{explicitKindText(edge.kind, t)}</p>
          {evidence.length > 0 ? (
            <>
              <h3 className="tg-section-title">{t('relation.evidence')}</h3>
              <p className="tg-evidence">{evidence.join(' · ')}</p>
            </>
          ) : null}
        </section>
      ) : null}

      {typeSafe === 'manual' ? (
        <section className="tg-section">
          <dl className="tg-meta">
            <dt>{t('relation.label')}</dt>
            <dd>{hasText(edge.label) ? edge.label : '—'}</dd>
            <dt>{t('relation.note')}</dt>
            <dd>{hasText(edge.note) ? edge.note : '—'}</dd>
            {created ? (
              <>
                <dt>{t('label.created')}</dt>
                <dd>{created}</dd>
              </>
            ) : null}
            {updatedAt ? (
              <>
                <dt>{t('label.updated')}</dt>
                <dd>{updatedAt}</dd>
              </>
            ) : null}
          </dl>
          {editing ? (
            <form className="tg-link-form" onSubmit={handleEditSubmit}>
              <label className="tg-field">
                <span className="tg-field-label">{t('label.label')}</span>
                <input
                  type="text"
                  className="tg-input"
                  value={label}
                  maxLength={LINK_LABEL_MAX}
                  disabled={busy}
                  onChange={event => setLabel(event.target.value)}
                />
              </label>
              <label className="tg-field">
                <span className="tg-field-label">{t('label.note')}</span>
                <textarea
                  className="tg-textarea"
                  value={note}
                  maxLength={LINK_NOTE_MAX}
                  rows={3}
                  disabled={busy}
                  onChange={event => setNote(event.target.value)}
                />
              </label>
              <div className="tg-form-actions">
                <button
                  type="submit"
                  className="tg-button tg-button-primary tg-button-small"
                  disabled={busy}
                >
                  {t('save')}
                </button>
                <button
                  type="button"
                  className="tg-button tg-button-small"
                  disabled={busy}
                  onClick={() => setEditing(false)}
                >
                  {t('cancel')}
                </button>
              </div>
            </form>
          ) : (
            <div className="tg-form-actions">
              <button
                type="button"
                className="tg-button tg-button-small"
                disabled={busy}
                onClick={startEdit}
              >
                {t('action.editLink')}
              </button>
              <button
                type="button"
                className="tg-button tg-button-small tg-button-danger"
                disabled={busy}
                onClick={() => {
                  handleRemove()
                }}
              >
                {t('action.removeLink')}
              </button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}

/**
 * Right-hand detail inspector for the currently selected session, topic, or
 * relation. It reads from the FULL snapshot so filters and search never erase
 * the item being inspected. Empty/invalid selections fall back to a hint.
 */
export function Inspector(props) {
  const { snapshot, selection, t } = props
  let content

  if (!snapshot) {
    content = <p className="tg-empty-hint">{t('loading')}</p>
  } else if (!selection || typeof selection !== 'object') {
    content = <p className="tg-empty-hint">{t('empty.selectHint')}</p>
  } else if (selection.kind === 'session') {
    const row =
      asArray(snapshot.sessions).find(item => item && item.id === selection.id) || null
    const graphSession =
      asArray(snapshot.graph && snapshot.graph.sessions).find(
        item => item && item.id === selection.id,
      ) || null
    if (!row && !graphSession) {
      content = <p className="tg-empty-hint">{t('empty.selectHint')}</p>
    } else {
      content = (
        <SessionDetails
          key={'session:' + selection.id}
          {...props}
          sessionId={selection.id}
          row={row || rowFromGraphSession(graphSession)}
          graphSession={graphSession}
        />
      )
    }
  } else if (selection.kind === 'topic') {
    const topic =
      asArray(snapshot.graph && snapshot.graph.topics).find(
        item => item && item.id === selection.id,
      ) || null
    content = topic ? (
      <TopicDetails key={'topic:' + selection.id} {...props} topic={topic} />
    ) : (
      <p className="tg-empty-hint">{t('empty.selectHint')}</p>
    )
  } else if (selection.kind === 'edge') {
    const edge =
      asArray(snapshot.graph && snapshot.graph.sessionEdges).find(
        item => item && item.id === selection.id,
      ) || null
    content = edge ? (
      <EdgeDetails key={'edge:' + selection.id} {...props} edge={edge} />
    ) : (
      <p className="tg-empty-hint">{t('empty.selectHint')}</p>
    )
  } else {
    content = <p className="tg-empty-hint">{t('empty.selectHint')}</p>
  }

  return (
    <aside className="tg-inspector" aria-label={t('inspector.details')}>
      {content}
    </aside>
  )
}
