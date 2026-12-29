import React, { useEffect, useMemo, useRef, useState } from 'react'

const MODE_MODEL = 'model'
const MODE_KEYWORDS = 'keywords'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function collectFocusable(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return []
  let nodes
  try {
    nodes = root.querySelectorAll(FOCUSABLE_SELECTOR)
  } catch {
    return []
  }
  const focusable = []
  for (const node of nodes) {
    if (!node) continue
    if (node.disabled === true) continue
    if (typeof node.getAttribute === 'function' && node.getAttribute('tabindex') === '-1') continue
    if (typeof node.tabIndex === 'number' && node.tabIndex < 0) continue
    focusable.push(node)
  }
  return focusable
}

function normalizeRows(sessions) {
  const rows = []
  const seen = new Set()
  for (const row of Array.isArray(sessions) ? sessions : []) {
    if (!row || typeof row !== 'object') continue
    const id = typeof row.id === 'string' ? row.id : ''
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    // Excluded sessions cannot be updated, so they are not offered here.
    if (row.excluded === true) continue
    rows.push(row)
  }
  return rows
}

/**
 * In-page batch update dialog. It is rendered inside the page root (never a
 * portal) and is mounted fresh each time it opens, so the default selection
 * and extraction mode reflect the catalog and model state at open time.
 */
export function BatchUpdateDialog({ open, sessions, model, busy, error, t, onClose, onConfirm }) {
  const modelAvailable = !!(model && model.available === true)
  const rows = useMemo(() => normalizeRows(sessions), [sessions])
  const [selectedIds, setSelectedIds] = useState(() => {
    const initial = new Set()
    for (const row of rows) {
      // Indexed zero-QA attempts (status "empty") are not selected by default;
      // they remain in the list for maintenance and can still be checked by hand.
      if (row.archived !== true && row.status !== 'empty') initial.add(row.id)
    }
    return initial
  })
  const [mode, setMode] = useState(() => (modelAvailable ? MODE_MODEL : MODE_KEYWORDS))
  const dialogRef = useRef(null)
  const closeButtonRef = useRef(null)
  const previouslyFocusedRef = useRef(null)
  const busyRef = useRef(false)
  const onCloseRef = useRef(onClose)
  busyRef.current = busy === true
  onCloseRef.current = onClose

  const activeIds = useMemo(() => new Set(rows.map(row => row.id)), [rows])

  // Keep the selection limited to rows that are still offered.
  useEffect(() => {
    setSelectedIds(previous => {
      let changed = false
      const next = new Set()
      for (const id of previous) {
        if (activeIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : previous
    })
  }, [activeIds])

  // Remember the element that had focus before the dialog opened, then move
  // focus into the dialog so keyboard users start inside it. On unmount,
  // restore focus to that element when it is still connected and enabled.
  useEffect(() => {
    if (typeof document !== 'undefined' && document) {
      previouslyFocusedRef.current = document.activeElement ?? null
    }
    const button = closeButtonRef.current
    if (button && typeof button.focus === 'function') {
      try {
        button.focus()
      } catch {
        // Focus is best effort.
      }
    }
    return () => {
      const previous = previouslyFocusedRef.current
      previouslyFocusedRef.current = null
      if (!previous) return
      try {
        if (typeof previous.focus !== 'function') return
        if (previous.isConnected === false) return
        if (previous.disabled === true) return
        previous.focus()
      } catch {
        // Focus is best effort.
      }
    }
  }, [])

  // Escape closes the dialog unless an update is in flight, and Tab cycles
  // focus inside the dialog (including at its boundaries) so focus cannot
  // escape to the page behind it. The listener is only attached while the
  // dialog is open and is always removed on unmount.
  useEffect(() => {
    if (!open) return undefined
    if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') {
      return undefined
    }
    function handleKeyDown(event) {
      if (!event) return
      if (event.key === 'Escape') {
        if (busyRef.current) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (typeof onCloseRef.current === 'function') onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = collectFocusable(dialogRef.current)
      // Always keep the handler from moving focus out of the dialog, even
      // when every control is disabled (for example while an update runs).
      if (typeof event.preventDefault === 'function') event.preventDefault()
      if (focusable.length === 0) return
      const active = document.activeElement ?? null
      let index = focusable.indexOf(active)
      if (index === -1) index = event.shiftKey === true ? 0 : focusable.length - 1
      const offset = event.shiftKey === true ? -1 : 1
      const next = focusable[(index + offset + focusable.length) % focusable.length]
      if (next && typeof next.focus === 'function') {
        try {
          next.focus()
        } catch {
          // Focus is best effort.
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', handleKeyDown)
      }
    }
  }, [open])

  if (!open) return null

  const effectiveMode = modelAvailable ? mode : MODE_KEYWORDS
  const selectedRowIds = rows.filter(row => selectedIds.has(row.id)).map(row => row.id)
  const selectedCount = selectedRowIds.length
  const unarchivedIds = rows
    .filter(row => row.archived !== true && row.status !== 'empty')
    .map(row => row.id)
  const isBusy = busy === true
  const provider = model && typeof model.provider === 'string' ? model.provider.trim() : ''
  const modelName = model && typeof model.model === 'string' ? model.model.trim() : ''
  const modelText = [provider, modelName].filter(Boolean).join(' / ')

  function toggle(id, checked) {
    if (isBusy) return
    setSelectedIds(previous => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function selectAllUnarchived() {
    if (isBusy) return
    setSelectedIds(new Set(unarchivedIds))
  }

  function clearSelection() {
    if (isBusy) return
    setSelectedIds(new Set())
  }

  function handleConfirm() {
    if (isBusy || selectedCount === 0) return
    if (typeof onConfirm !== 'function') return
    try {
      const pending = onConfirm(selectedRowIds.slice(), effectiveMode)
      if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    } catch {
      // The page owns error reporting through its `error` prop.
    }
  }

  function handleClose() {
    if (isBusy) return
    if (typeof onClose === 'function') onClose()
  }

  function handleOverlayMouseDown(event) {
    if (!event) return
    if (event.target === event.currentTarget) handleClose()
  }

  return (
    <div className="tg-overlay" onMouseDown={handleOverlayMouseDown}>
      <div
        ref={dialogRef}
        className="tg-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tg-batch-dialog-title"
      >
        <div className="tg-dialog-head">
          <h2 id="tg-batch-dialog-title" className="tg-dialog-title">
            {t('batch.title')}
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            className="tg-button tg-button-secondary tg-dialog-close"
            aria-label={t('close')}
            disabled={isBusy}
            onClick={handleClose}
          >
            {t('close')}
          </button>
        </div>
        <p className="tg-dialog-desc">{t('batch.description')}</p>

        {rows.length === 0 ? (
          <p className="tg-batch-empty">{t('batch.empty')}</p>
        ) : (
          <>
            <div className="tg-batch-toolbar">
              <button
                type="button"
                className="tg-button tg-button-small"
                disabled={isBusy || unarchivedIds.length === 0}
                onClick={selectAllUnarchived}
              >
                {t('batch.selectAllActive')}
              </button>
              <button
                type="button"
                className="tg-button tg-button-small"
                disabled={isBusy || selectedCount === 0}
                onClick={clearSelection}
              >
                {t('batch.clear')}
              </button>
              <span className="tg-batch-count" role="status">
                {t('batch.selected', { count: selectedCount })}
              </span>
            </div>
            <ul className="tg-batch-list">
              {rows.map(row => {
                const selected = selectedIds.has(row.id)
                const title =
                  typeof row.title === 'string' && row.title.trim() !== ''
                    ? row.title.trim()
                    : t('untitled')
                const workspace =
                  typeof row.workspaceName === 'string' && row.workspaceName.trim() !== ''
                    ? row.workspaceName
                    : t('filter.noWorkspace')
                return (
                  <li
                    key={row.id}
                    className={'tg-batch-row' + (selected ? ' tg-batch-row-selected' : '')}
                  >
                    <label className="tg-batch-label">
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={isBusy}
                        onChange={event => toggle(row.id, event.target.checked)}
                      />
                      <span className="tg-batch-title">{title}</span>
                    </label>
                    <span className="tg-batch-meta">
                      <span className="tg-batch-workspace">{workspace}</span>
                      {row.archived === true ? (
                        <span className="tg-badge tg-badge-archived">{t('badge.archived')}</span>
                      ) : null}
                      {row.status === 'empty' ? (
                        <span className="tg-badge tg-badge-status tg-status-empty">
                          {t('status.empty')}
                        </span>
                      ) : null}
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        )}

        <fieldset className="tg-mode" disabled={isBusy}>
          <legend className="tg-mode-legend">{t('batch.mode')}</legend>
          <label className="tg-radio">
            <input
              type="radio"
              name="tg-batch-mode"
              value={MODE_MODEL}
              checked={effectiveMode === MODE_MODEL}
              disabled={isBusy || !modelAvailable}
              onChange={() => setMode(MODE_MODEL)}
            />
            <span>{t('batch.modeModel')}</span>
          </label>
          <label className="tg-radio">
            <input
              type="radio"
              name="tg-batch-mode"
              value={MODE_KEYWORDS}
              checked={effectiveMode === MODE_KEYWORDS}
              onChange={() => setMode(MODE_KEYWORDS)}
            />
            <span>{t('batch.modeKeywords')}</span>
          </label>
          <p className="tg-mode-hint">
            {effectiveMode === MODE_MODEL ? t('batch.modeModelHint') : t('batch.modeKeywordsHint')}
          </p>
        </fieldset>

        <p className="tg-batch-model">
          {t('batch.modelLabel')}: {modelAvailable ? modelText || t('batch.noModel') : t('batch.noModel')}
        </p>

        {error ? (
          <div className="tg-dialog-error" role="alert">
            {typeof error === 'string' ? error : String(error)}
          </div>
        ) : null}

        <div className="tg-dialog-actions">
          <button
            type="button"
            className="tg-button tg-button-secondary"
            disabled={isBusy}
            onClick={handleClose}
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            className="tg-button tg-button-primary"
            disabled={isBusy || selectedCount === 0}
            onClick={handleConfirm}
          >
            {t('batch.confirm')}
          </button>
        </div>
      </div>
    </div>
  )
}
