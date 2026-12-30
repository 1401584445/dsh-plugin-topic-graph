import { randomUUID } from 'node:crypto'
import {
  QA_ANSWER_LIMIT,
  QA_QUESTION_LIMIT,
  extractKeywords,
  extractWithModel,
} from './extractor.js'
import { buildGraphSnapshot, pruneMissingSessions } from './graph.js'
import { extractExplicitRelations, parseSessionQAs } from './session-reader.js'
import { createEmptyData } from './store.js'
import {
  addUsageSample,
  createEmptyUsage,
  noteUsageCall,
  snapshotUsage,
} from '../shared/usage.js'
import {
  mergeTopics as mergeTopicsInStore,
  renameTopic as renameTopicInStore,
  resolveTopic,
  selectVocabulary,
  truncateText,
} from './topics.js'

const VOCABULARY_LIMIT = 120
const MANUAL_EDGE_LABEL_MAX = 80
const MANUAL_EDGE_NOTE_MAX = 500
const JOB_ERROR_MESSAGE_MAX = 300
const SEARCH_HIT_LIMIT = 200
const ORIGINAL_SEARCH_FIELDS = ['prompt', 'response']

const JOB_RUNNING_MESSAGE = '图谱正在更新，请等待当前任务完成'
const UPDATE_BUSY_MESSAGE = '图谱正在更新，请稍等当前任务完成'
const NO_VALID_SESSIONS_MESSAGE = '请选择至少一个有效的本地会话'
const MODEL_UNAVAILABLE_MESSAGE = '没有可用的默认模型，请先配置模型或改用关键词模式'
const ORIGINAL_NOT_FOUND_MESSAGE = '没有可显示的问答原文'
const PAUSE_NOT_ACTIVE_MESSAGE = '当前没有可暂停的更新任务'
const RESUME_NOT_ACTIVE_MESSAGE = '当前没有可继续的更新任务'
const CANCEL_NOT_ACTIVE_MESSAGE = '当前没有可取消的更新任务'
const SESSION_DELETED_MESSAGE = '会话已删除，取消本次提交'
const SERVICE_DISPOSED_MESSAGE = '话题图谱服务已停止'
const INTERNAL_ERROR_MESSAGE = '话题图谱操作失败'
const SAFE_JOB_ERROR_MESSAGE = '更新失败，请稍后重试'
const LIVENESS_UNAVAILABLE_MESSAGE = '无法确认会话状态，请稍后重试'

export class RpcError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'RpcError'
    this.code = code
  }
}

const isPlainObject = value => {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function codePointLength(value) {
  return Array.from(String(value ?? '')).length
}

function createAbortError(message = '模型请求已取消') {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

function deletedSessionError() {
  return new RpcError('session/deleted', SESSION_DELETED_MESSAGE)
}

function throwIfAborted(signal) {
  if (!signal) return
  if (typeof signal.throwIfAborted === 'function') {
    signal.throwIfAborted()
    return
  }
  if (signal.aborted) throw createAbortError()
}

function requireNonEmptyString(value, message) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RpcError('input/invalid', message)
  }
  return value
}

function normalizeEdgeText(value, max, label) {
  if (value === undefined) return ''
  if (typeof value !== 'string') throw new RpcError('input/invalid', `${label}必须是文本`)
  const trimmed = value.trim()
  if (codePointLength(trimmed) > max) {
    throw new RpcError('input/invalid', `${label}不能超过${max}个字符`)
  }
  return trimmed
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// Low-level session/log errors may echo sensitive text. Only messages this
// module controls (RpcError) or sanitized extractor messages (they start with
// "模型" or use the extractor's controlled no-model message) may reach
// `job.errors` and `lastAttempt.error`; everything else gets a generic retry
// message.
function safeJobErrorMessage(error) {
  if (error instanceof RpcError) {
    const message = typeof error.message === 'string' ? error.message.trim() : ''
    return truncateText(message || SAFE_JOB_ERROR_MESSAGE, JOB_ERROR_MESSAGE_MAX)
  }
  if (error instanceof Error) {
    const message = typeof error.message === 'string' ? error.message.trim() : ''
    if (message.startsWith('模型') || message === '没有可用的默认模型') {
      return truncateText(message, JOB_ERROR_MESSAGE_MAX)
    }
  }
  return SAFE_JOB_ERROR_MESSAGE
}

function mapTopicError(error) {
  const message = error instanceof Error && error.message ? error.message : '话题操作失败'
  if (message.includes('同名') || message.includes('已存在')) {
    return new RpcError('conflict', message)
  }
  return new RpcError('input/invalid', message)
}

function searchCoversOriginalFields(capabilities) {
  const fields = capabilities?.indexedFields
  if (!Array.isArray(fields)) return true
  return ORIGINAL_SEARCH_FIELDS.every(field => fields.includes(field))
}

// Returns the declared session id of a search hit, or null when the hit does
// not have a recognizable shape. A complete result containing any null id is
// not trusted for narrowing.
function recognizedSearchHitId(item) {
  if (typeof item === 'string') return item === '' ? null : item
  if (
    item &&
    typeof item === 'object' &&
    typeof item.sessionId === 'string' &&
    item.sessionId !== ''
  ) {
    return item.sessionId
  }
  return null
}

function normalizeRpcPayload(payload) {
  if (payload === undefined || payload === null) return {}
  if (!isPlainObject(payload)) throw new RpcError('input/invalid', '请求参数无效')
  return payload
}

/**
 * Host-side indexing service for the topic graph.
 *
 * Writes are serialized through a promise chain and always commit by replacing
 * `data` only after the store save succeeds. Indexing jobs own their own
 * AbortController; only user-facing maintenance writes are blocked while a job
 * is running (deletion cleanup and the job's own commits stay allowed).
 */
export class TopicGraphService {
  constructor(options = {}) {
    const {
      sessionQuery,
      llm,
      getModel,
      workspaceRegistry,
      sessionSearch,
      store,
      now = () => Date.now(),
      warn = () => {},
    } = options ?? {}
    if (
      !sessionQuery ||
      typeof sessionQuery.listSessions !== 'function' ||
      typeof sessionQuery.readSession !== 'function'
    ) {
      throw new TypeError('TopicGraphService requires a sessionQuery service')
    }
    if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') {
      throw new TypeError('TopicGraphService requires a store')
    }
    this.sessionQuery = sessionQuery
    this.llm = typeof llm === 'function' ? llm : () => llm ?? null
    this.getModel = typeof getModel === 'function' ? getModel : () => null
    this.workspaceRegistry = typeof workspaceRegistry === 'function'
      ? workspaceRegistry
      : () => workspaceRegistry ?? null
    this.sessionSearch = typeof sessionSearch === 'function'
      ? sessionSearch
      : () => sessionSearch ?? null
    this.store = store
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.warn = typeof warn === 'function' ? warn : () => {}

    this.data = null
    this.loaded = null
    this.mutationChain = Promise.resolve()
    this.job = null
    this.jobDone = null
    this.startingJob = false
    this.disposed = false
  }

  // -------------------------------------------------------------------------
  // Loading and serialized mutations
  // -------------------------------------------------------------------------

  ensureLoaded() {
    if (!this.loaded) this.loaded = this.loadInitial()
    return this.loaded
  }

  async loadInitial() {
    const loaded = await this.store.load()
    let reconciled = null
    try {
      const records = await this.listSessionRecords()
      const liveIds = new Set(records.map(record => record.header.id))
      const draft = structuredClone(loaded)
      const removed = pruneMissingSessions(draft, liveIds)
      const changed =
        removed.removedSessions.length +
          removed.removedManualEdges +
          removed.removedIgnoredPairs +
          removed.removedExcluded >
        0
      if (changed) reconciled = draft
    } catch {
      // A failed listing must never delete stored data.
      reconciled = null
    }
    let data = loaded
    if (reconciled !== null) {
      await this.store.save(reconciled)
      data = reconciled
    }
    this.data = data
    return data
  }

  mutate(fn) {
    const run = async () => {
      await this.ensureLoaded()
      const draft = structuredClone(this.data)
      const result = await fn(draft)
      await this.store.save(draft)
      this.data = draft
      return result
    }
    const result = this.mutationChain.then(run, run)
    // The queue tail never rejects, so one failed mutation cannot poison later ones.
    this.mutationChain = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async listSessionRecords(signal) {
    const listed = await this.sessionQuery.listSessions(signal)
    const raw = Array.isArray(listed)
      ? listed
      : listed && typeof listed === 'object' && Array.isArray(listed.sessions)
        ? listed.sessions
        : null
    if (!raw) throw new Error('Invalid session list')
    const records = []
    for (const record of raw) {
      const header = record && typeof record === 'object' ? record.header : null
      if (!isPlainObject(header) || typeof header.id !== 'string' || header.id === '') {
        throw new Error('Invalid session list')
      }
      records.push(record)
    }
    return records
  }

  async readSessionTitles(ids, signal) {
    const titles = new Map()
    if (!Array.isArray(ids) || ids.length === 0) return titles
    let entries
    try {
      entries = await this.sessionQuery.readTitleSnapshots(ids, signal)
    } catch {
      // Title snapshots are cosmetic; fall back to stored titles.
      return titles
    }
    if (!Array.isArray(entries)) return titles
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      if (!entry || entry.status !== 'fulfilled') continue
      const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : ids[index]
      const title = entry.value?.title?.title
      if (typeof sessionId === 'string' && typeof title === 'string' && title.trim() !== '') {
        titles.set(sessionId, title)
      }
    }
    return titles
  }

  async listLiveIds() {
    const records = await this.listSessionRecords()
    return new Set(records.map(record => record.header.id))
  }

  async requireLiveIds() {
    try {
      return await this.listLiveIds()
    } catch {
      throw new RpcError('session/unavailable', LIVENESS_UNAVAILABLE_MESSAGE)
    }
  }

  async readCatalog(data = this.data, signal) {
    if (data === null || data === undefined) {
      await this.ensureLoaded()
      data = this.data
    }
    const records = await this.listSessionRecords(signal)
    throwIfAborted(signal)
    const ids = records.map(record => record.header.id)
    const titles = await this.readSessionTitles(ids, signal)
    throwIfAborted(signal)

    let registry = null
    try {
      registry = typeof this.workspaceRegistry === 'function' ? this.workspaceRegistry() : null
    } catch {
      registry = null
    }
    let workspaces = []
    let archivedIds = new Set()
    if (registry) {
      try {
        const listed = typeof registry.list === 'function' ? await registry.list() : []
        workspaces = Array.isArray(listed)
          ? listed
          : listed && Array.isArray(listed.workspaces)
            ? listed.workspaces
            : []
      } catch {
        workspaces = []
      }
      try {
        const archived = registry.archivedSessionIds
        if (archived instanceof Set) archivedIds = archived
        else if (Array.isArray(archived)) archivedIds = new Set(archived)
      } catch {
        archivedIds = new Set()
      }
    }

    const workspaceBySession = new Map()
    for (const workspace of workspaces) {
      if (!workspace || typeof workspace !== 'object' || !Array.isArray(workspace.sessionIds)) continue
      for (const sessionId of workspace.sessionIds) {
        if (typeof sessionId === 'string' && !workspaceBySession.has(sessionId)) {
          workspaceBySession.set(sessionId, workspace)
        }
      }
    }

    const storedSessions = isPlainObject(data?.sessions) ? data.sessions : {}
    const liveIds = new Set(ids)
    const staleIds = new Set()
    for (const sessionId of Object.keys(storedSessions)) {
      if (!liveIds.has(sessionId)) continue
      const stored = storedSessions[sessionId]
      if (!stored || typeof stored !== 'object') continue
      throwIfAborted(signal)
      let events = null
      try {
        const listed = await this.sessionQuery.listEvents(sessionId)
        events = Array.isArray(listed)
          ? listed
          : listed && Array.isArray(listed.events)
            ? listed.events
            : null
      } catch {
        // Listing failures are never treated as staleness.
        events = null
      }
      if (events === null) continue
      const count = events.length
      const lastSeq = count > 0 ? (events[count - 1]?.seq ?? -1) : -1
      // A failure-only record that was never indexed has no counters; it must
      // not look stale. Records that were indexed keep their old counters and
      // stay comparable after a failed re-index attempt.
      const hasStoredCounters =
        typeof stored.sourceEventCount === 'number' &&
        Number.isFinite(stored.sourceEventCount) &&
        typeof stored.sourceLastSeq === 'number' &&
        Number.isFinite(stored.sourceLastSeq)
      if (hasStoredCounters && (stored.sourceEventCount !== count || stored.sourceLastSeq !== lastSeq)) {
        staleIds.add(sessionId)
      }
    }

    const excludedIds = new Set(Array.isArray(data?.excludedSessionIds) ? data.excludedSessionIds : [])
    const catalog = records.map(record => {
      const header = record.header
      const id = header.id
      const stored = Object.hasOwn(storedSessions, id) ? storedSessions[id] : undefined
      const storedTitle = typeof stored?.title === 'string' && stored.title.trim() !== ''
        ? stored.title
        : ''
      const workspace = workspaceBySession.get(id)
      const workspaceTitle = workspace && typeof workspace.title === 'string' && workspace.title !== ''
        ? workspace.title
        : ''
      const cwd = typeof header.cwd === 'string' ? header.cwd : ''
      return {
        id,
        title: titles.get(id) ?? storedTitle,
        workspaceId: workspace?.id ?? null,
        workspaceName: workspaceTitle || cwd || '',
        archived: archivedIds.has(id),
        kind: header.origin ?? 'ordinary',
        createdAt: header.createdAt,
        updatedAt: stored?.updatedAt ?? header.createdAt,
        excluded: excludedIds.has(id),
      }
    })
    return { catalog, staleIds }
  }

  readModel() {
    let selection = null
    try {
      selection = typeof this.getModel === 'function' ? this.getModel() : null
    } catch {
      selection = null
    }
    if (
      selection &&
      typeof selection === 'object' &&
      typeof selection.provider === 'string' &&
      selection.provider.trim() !== '' &&
      typeof selection.model === 'string' &&
      selection.model.trim() !== ''
    ) {
      return { available: true, provider: selection.provider, model: selection.model }
    }
    return { available: false, provider: null, model: null }
  }

  async snapshot(signal) {
    await this.ensureLoaded()
    const data = this.data
    const { catalog, staleIds } = await this.readCatalog(data, signal)
    const warnings = Array.isArray(this.store.warnings) ? this.store.warnings : []
    return buildGraphSnapshot({
      data,
      catalog,
      staleIds,
      job: this.publicJob(),
      model: this.readModel(),
      warnings: [...warnings],
      now: this.now(),
    })
  }

  // -------------------------------------------------------------------------
  // Job state
  // -------------------------------------------------------------------------

  isJobActive() {
    return !!this.job && (this.job.status === 'running' || this.job.status === 'paused')
  }

  assertNoJob() {
    if (this.startingJob || this.isJobActive()) {
      throw new RpcError('job/running', JOB_RUNNING_MESSAGE)
    }
  }

  publicJob() {
    const job = this.job
    if (!job) return null
    return {
      id: job.id,
      mode: job.mode,
      status: job.status,
      running: job.status === 'running' || job.status === 'paused',
      total: job.total,
      completed: job.completed,
      succeeded: job.succeeded,
      failed: job.failed,
      currentSessionId: job.currentSessionId ?? null,
      currentSessionTitle: job.currentSessionTitle ?? '',
      phase: job.phase,
      // Provider-reported usage accumulated across this update job.
      usage: snapshotUsage(job.usage),
      errors: Array.isArray(job.errors)
        ? job.errors.map(error => ({ sessionId: error.sessionId, message: error.message }))
        : [],
      startedAt: job.startedAt,
      finishedAt: job.finishedAt ?? null,
      pauseRequested: job.pauseRequested === true,
      cancelRequested: job.cancelRequested === true,
      sessionIds: Array.isArray(job.sessionIds) ? [...job.sessionIds] : [],
    }
  }

  jobStatus() {
    return { job: this.publicJob() }
  }

  createJob({ mode, sessionIds, titleById }) {
    let resolveDone
    const done = new Promise(resolve => {
      resolveDone = resolve
    })
    const controller = new AbortController()
    const job = {
      id: randomUUID(),
      mode,
      sessionIds: [...sessionIds],
      titleById: new Map(titleById),
      total: sessionIds.length,
      completed: 0,
      succeeded: 0,
      failed: 0,
      currentSessionId: null,
      currentSessionTitle: '',
      phase: 'idle',
      errors: [],
      startedAt: this.now(),
      finishedAt: null,
      status: 'running',
      pauseRequested: false,
      cancelRequested: false,
      usage: createEmptyUsage(),
      controller,
      pauseWaiters: new Set(),
      done,
      resolveDone,
      finalized: false,
      abortListener: null,
    }
    job.abortListener = () => {
      this.resolvePauseWaiters(job)
    }
    controller.signal.addEventListener('abort', job.abortListener, { once: true })
    return job
  }

  resolvePauseWaiters(job) {
    if (!job || !job.pauseWaiters) return
    for (const resolve of [...job.pauseWaiters]) resolve()
    job.pauseWaiters.clear()
  }

  waitForResume(job) {
    if (!job.pauseRequested || job.cancelRequested || job.controller.signal.aborted) {
      return Promise.resolve()
    }
    return new Promise(resolve => {
      job.pauseWaiters.add(resolve)
    })
  }

  finalizeJob(job) {
    if (!job || job.finalized) return
    job.finalized = true
    const cancelled = job.cancelRequested === true || job.controller.signal.aborted === true
    job.status = cancelled ? 'cancelled' : 'done'
    job.phase = 'idle'
    job.currentSessionId = null
    job.currentSessionTitle = ''
    if (job.finishedAt === null || job.finishedAt === undefined) job.finishedAt = this.now()
    if (job.abortListener) {
      try {
        job.controller.signal.removeEventListener('abort', job.abortListener)
      } catch {}
      job.abortListener = null
    }
    this.resolvePauseWaiters(job)
    const resolveDone = job.resolveDone
    job.resolveDone = null
    if (typeof resolveDone === 'function') resolveDone()
    if (this.jobDone === job.done) this.jobDone = null
  }

  async waitForIdle() {
    if (!this.jobDone) return
    await this.jobDone
  }

  async runJob(job) {
    if (!job) return
    try {
      for (const sessionId of job.sessionIds) {
        if (job.cancelRequested || job.controller.signal.aborted) {
          job.cancelRequested = true
          break
        }
        if (job.pauseRequested) {
          job.status = 'paused'
          job.phase = 'paused'
          await this.waitForResume(job)
          if (job.cancelRequested || job.controller.signal.aborted) {
            job.cancelRequested = true
            break
          }
          job.status = 'running'
          job.phase = 'idle'
        }

        job.currentSessionId = sessionId
        job.currentSessionTitle = job.titleById.get(sessionId) ?? ''
        job.phase = 'reading'
        let outcome = 'success'
        let failureMessage = ''
        const sessionUsage = createEmptyUsage()
        try {
          await this.updateOneSession(sessionId, job.mode, {
            job,
            signal: job.controller.signal,
            usage: sessionUsage,
          })
        } catch (error) {
          if (job.cancelRequested || job.controller.signal.aborted || error?.name === 'AbortError') {
            job.cancelRequested = true
            break
          }
          if (error instanceof RpcError && error.code === 'session/deleted') {
            outcome = 'deleted'
            failureMessage = error.message
          } else {
            outcome = 'failed'
            failureMessage = safeJobErrorMessage(error)
          }
        }

        if (outcome === 'success') {
          job.succeeded += 1
        } else {
          job.failed += 1
          job.errors.push({ sessionId, message: failureMessage })
          if (outcome === 'failed') {
            try {
              await this.recordFailure(sessionId, failureMessage, sessionUsage)
            } catch (error) {
              try {
                this.warn(
                  `topic-graph: failed to record indexing failure: ${safeJobErrorMessage(error)}`,
                )
              } catch {}
            }
          }
        }
        job.completed += 1
        job.currentSessionId = null
        job.currentSessionTitle = ''
        job.phase = 'idle'
      }
    } catch (error) {
      if (!job.cancelRequested) {
        job.errors.push({
          sessionId: job.currentSessionId ?? '',
          message: safeJobErrorMessage(error),
        })
      }
    } finally {
      this.finalizeJob(job)
    }
  }

  async updateSessions(payload = {}) {
    const { sessionIds, mode } = payload ?? {}
    if (mode !== 'model' && mode !== 'keywords') {
      throw new RpcError('input/invalid', '不支持的抽取方式')
    }
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
      throw new RpcError('input/invalid', '请选择至少一个本地会话')
    }
    const uniqueIds = []
    const seenIds = new Set()
    for (const id of sessionIds) {
      if (typeof id !== 'string' || id.trim() === '') {
        throw new RpcError('input/invalid', '会话标识无效')
      }
      if (!seenIds.has(id)) {
        seenIds.add(id)
        uniqueIds.push(id)
      }
    }
    this.assertNotDisposedForNewJob()
    await this.ensureLoaded()
    this.assertNotDisposedForNewJob()
    if (this.startingJob || this.isJobActive()) {
      throw new RpcError('job/running', UPDATE_BUSY_MESSAGE)
    }

    // Reserve job startup before the remaining awaits so maintenance writes and
    // competing update requests are rejected while the catalog is validated.
    this.startingJob = true
    try {
      await this.mutationChain
      this.assertNotDisposedForNewJob()
      const data = this.data
      const { catalog } = await this.readCatalog(data)
      this.assertNotDisposedForNewJob()
      const catalogById = new Map()
      for (const entry of catalog) {
        if (!catalogById.has(entry.id)) catalogById.set(entry.id, entry)
      }
      const excludedIds = new Set(
        Array.isArray(data.excludedSessionIds) ? data.excludedSessionIds : [],
      )
      const validIds = uniqueIds.filter(id => {
        const entry = catalogById.get(id)
        return !!entry && entry.excluded !== true && !excludedIds.has(id)
      })
      if (validIds.length === 0) {
        throw new RpcError('input/invalid', NO_VALID_SESSIONS_MESSAGE)
      }
      if (mode === 'model' && !this.readModel().available) {
        throw new RpcError('model/unavailable', MODEL_UNAVAILABLE_MESSAGE)
      }
      this.assertNotDisposedForNewJob()
      if (this.isJobActive()) throw new RpcError('job/running', UPDATE_BUSY_MESSAGE)

      const titleById = new Map(catalog.map(entry => [entry.id, entry.title]))
      const job = this.createJob({ mode, sessionIds: validIds, titleById })
      this.job = job
      this.jobDone = job.done
      this.startingJob = false
      queueMicrotask(() => {
        this.runJob(job).catch(error => {
          try {
            this.finalizeJob(job)
          } catch {}
          try {
            this.warn(`topic-graph: update job failed unexpectedly: ${safeJobErrorMessage(error)}`)
          } catch {}
        })
      })
      return { job: this.publicJob() }
    } catch (error) {
      this.startingJob = false
      throw error
    }
  }

  assertNotDisposedForNewJob() {
    if (this.disposed) throw new RpcError('job/not-active', SERVICE_DISPOSED_MESSAGE)
  }

  async pauseJob(payload = {}) {
    const { jobId } = payload ?? {}
    requireNonEmptyString(jobId, '缺少更新任务标识')
    const job = this.job
    if (!job || !this.isJobActive() || job.id !== jobId || job.cancelRequested === true) {
      throw new RpcError('job/not-active', PAUSE_NOT_ACTIVE_MESSAGE)
    }
    job.pauseRequested = true
    return { job: this.publicJob() }
  }

  async resumeJob(payload = {}) {
    const { jobId } = payload ?? {}
    requireNonEmptyString(jobId, '缺少更新任务标识')
    const job = this.job
    if (
      !job ||
      !this.isJobActive() ||
      job.id !== jobId ||
      job.cancelRequested === true ||
      (job.status !== 'paused' && job.pauseRequested !== true)
    ) {
      throw new RpcError('job/not-active', RESUME_NOT_ACTIVE_MESSAGE)
    }
    job.pauseRequested = false
    if (job.status === 'paused') {
      job.status = 'running'
      job.phase = 'idle'
      this.resolvePauseWaiters(job)
    }
    return { job: this.publicJob() }
  }

  async cancelJob(payload = {}) {
    const { jobId } = payload ?? {}
    requireNonEmptyString(jobId, '缺少更新任务标识')
    const job = this.job
    if (!job || !this.isJobActive() || job.id !== jobId) {
      throw new RpcError('job/not-active', CANCEL_NOT_ACTIVE_MESSAGE)
    }
    job.cancelRequested = true
    job.pauseRequested = false
    try {
      job.controller.abort()
    } catch {}
    this.resolvePauseWaiters(job)
    return { job: this.publicJob() }
  }

  // -------------------------------------------------------------------------
  // Indexing one session
  // -------------------------------------------------------------------------

  async updateOneSession(sessionId, mode, options = {}) {
    const { job = null, signal = null, usage = null } = options ?? {}
    const sessionUsage = usage ?? createEmptyUsage()
    const usageTargets = [sessionUsage]
    if (job && job.usage && job.usage !== sessionUsage) usageTargets.push(job.usage)
    const noteModelCall = () => {
      for (const target of usageTargets) noteUsageCall(target)
    }
    const observeUsage = sample => {
      for (const target of usageTargets) addUsageSample(target, sample)
    }
    if (mode !== 'model' && mode !== 'keywords') {
      throw new RpcError('input/invalid', '不支持的抽取方式')
    }
    const checkAbort = () => {
      if (signal?.aborted) throw createAbortError()
    }
    checkAbort()
    if (job) job.phase = 'reading'

    let snapshot
    try {
      snapshot = await this.sessionQuery.readSession(sessionId)
    } catch (error) {
      if (signal?.aborted) throw createAbortError()
      // If the session vanished, report that instead of a generic failure so the
      // runner does not create a failure record for a deleted session.
      try {
        const records = await this.listSessionRecords()
        if (!records.some(record => record.header.id === sessionId)) throw deletedSessionError()
      } catch (checkError) {
        if (checkError instanceof RpcError) throw checkError
      }
      throw error
    }
    checkAbort()
    if (!snapshot || !snapshot.session) throw deletedSessionError()
    if (typeof snapshot.session.id !== 'string') throw new Error('会话日志不可用')
    if (snapshot.session.id !== sessionId) throw new Error('会话日志不匹配')
    const parsed = parseSessionQAs(snapshot)

    let liveRecords = null
    let knownIds
    try {
      liveRecords = await this.listSessionRecords(signal)
      knownIds = new Set(liveRecords.map(record => record.header.id))
    } catch (error) {
      if (signal?.aborted) throw createAbortError()
      knownIds = new Set(
        Object.keys(isPlainObject(this.data?.sessions) ? this.data.sessions : {}),
      )
      knownIds.add(sessionId)
    }
    checkAbort()
    if (liveRecords !== null && !knownIds.has(sessionId)) throw deletedSessionError()
    const explicitEdges = extractExplicitRelations(snapshot, knownIds)

    const storedSessions = isPlainObject(this.data?.sessions) ? this.data.sessions : {}
    const stored = Object.hasOwn(storedSessions, sessionId) ? storedSessions[sessionId] : undefined

    // Fast path: the Q&A content and extraction mode are unchanged. Refresh
    // counters, explicit relations, timestamps/title (when counters moved) and
    // the success marker; never call an extractor or change QA/topics.
    if (
      stored &&
      stored.sourceFingerprint === parsed.sourceFingerprint &&
      stored.extractorMode === mode
    ) {
      const previousEdges = Array.isArray(stored.explicitEdges) ? stored.explicitEdges : []
      const unchangedEdges = JSON.stringify(previousEdges) === JSON.stringify(explicitEdges)
      const wasSuccess = stored.lastAttempt?.status === 'success'
      const countersStale =
        stored.sourceEventCount !== parsed.sourceEventCount ||
        stored.sourceLastSeq !== parsed.sourceLastSeq
      if (unchangedEdges && wasSuccess && !countersStale) return
      checkAbort()
      if (job) job.phase = 'saving'
      await this.mutate(async draft => {
        // Even a metadata-only fast-path write must confirm that the session is
        // still live at the serialized commit point. A listing failure rejects
        // the mutation (the runner turns it into a safe job error).
        const liveRecordsAtCommit = await this.listSessionRecords(signal)
        checkAbort()
        const liveIdsAtCommit = new Set(liveRecordsAtCommit.map(record => record.header.id))
        if (!liveIdsAtCommit.has(sessionId)) throw deletedSessionError()
        const record =
          isPlainObject(draft.sessions) && Object.hasOwn(draft.sessions, sessionId)
            ? draft.sessions[sessionId]
            : null
        if (!record || typeof record !== 'object') throw deletedSessionError()
        if (Array.isArray(draft.excludedSessionIds) && draft.excludedSessionIds.includes(sessionId)) {
          throw deletedSessionError()
        }
        record.explicitEdges = explicitEdges.filter(
          edge => liveIdsAtCommit.has(edge.from) && liveIdsAtCommit.has(edge.to),
        )
        // Non-Q&A events (tool output, runtime context, ...) do not change the
        // fingerprint, but they do move the event counters. Refresh them so a
        // stale flag can clear without re-running extraction.
        record.sourceEventCount = parsed.sourceEventCount
        record.sourceLastSeq = parsed.sourceLastSeq
        if (countersStale) {
          const events = Array.isArray(snapshot.events) ? snapshot.events : []
          const lastEvent = events.length > 0 ? events[events.length - 1] : null
          const updatedAt = lastEvent?.time ?? snapshot.session?.createdAt
          if (updatedAt !== undefined && updatedAt !== null) record.updatedAt = updatedAt
          const titles = await this.readSessionTitles([sessionId], signal)
          checkAbort()
          const title = titles.get(sessionId)
          if (typeof title === 'string' && title !== '') record.title = title
        }
        const at = this.now()
        record.lastAttempt = { status: 'success', at }
        record.indexedAt = at
      })
      return
    }

    const nowMs = this.now()
    const draftTopics = structuredClone(
      isPlainObject(this.data?.topics) ? this.data.topics : {},
    )
    const storedQaById = new Map()
    if (stored && Array.isArray(stored.qa)) {
      for (const item of stored.qa) {
        if (item && typeof item === 'object' && typeof item.id === 'string') {
          storedQaById.set(item.id, item)
        }
      }
    }

    const qa = []
    for (const candidate of parsed.qas) {
      checkAbort()
      const previous = storedQaById.get(candidate.id) ?? null
      const reusable =
        !!previous &&
        previous.contentHash === candidate.contentHash &&
        previous.generatedWith === mode
      let summary
      let topicIds
      let truncated
      if (reusable) {
        summary = typeof previous.summary === 'string' ? previous.summary : ''
        topicIds = Array.isArray(previous.topicIds) ? [...previous.topicIds] : []
        truncated = previous.truncated === true
      } else {
        const questionText = typeof candidate.questionText === 'string' ? candidate.questionText : ''
        const answerText = typeof candidate.answerText === 'string' ? candidate.answerText : ''
        truncated =
          codePointLength(questionText) > QA_QUESTION_LIMIT ||
          codePointLength(answerText) > QA_ANSWER_LIMIT
        const qText = truncateText(questionText, QA_QUESTION_LIMIT)
        const aText = truncateText(answerText, QA_ANSWER_LIMIT)
        const existingTopics = selectVocabulary(draftTopics, VOCABULARY_LIMIT)
        if (job) job.phase = 'extracting'
        checkAbort()
        let extracted
        if (mode === 'model') {
          const llm = this.llm()
          if (!llm || typeof llm.stream !== 'function') {
            throw new Error('模型服务不可用：缺少 llm.stream 流式接口')
          }
          extracted = await extractWithModel({
            llm,
            getModel: () => this.getModel(),
            question: qText,
            answer: aText,
            existingTopics,
            signal,
            onUsage: observeUsage,
            onCall: noteModelCall,
          })
        } else {
          extracted = extractKeywords({ question: qText, answer: aText, existingTopics })
        }
        checkAbort()
        if (!extracted || typeof extracted !== 'object') throw new Error('抽取结果无效')
        summary = typeof extracted.summary === 'string' ? extracted.summary : ''
        topicIds = []
        const seenTopicIds = new Set()
        const extractedTopics = Array.isArray(extracted.topics) ? extracted.topics : []
        for (const topic of extractedTopics) {
          if (!topic || typeof topic.name !== 'string') continue
          const topicId = resolveTopic(draftTopics, topic.name, {
            description: typeof topic.description === 'string' ? topic.description : '',
            now: nowMs,
            makeId: () => `topic:${randomUUID()}`,
          })
          if (topicId !== null && topicId !== undefined && !seenTopicIds.has(topicId)) {
            seenTopicIds.add(topicId)
            topicIds.push(topicId)
          }
        }
      }
      qa.push({
        id: candidate.id,
        turn: candidate.turn,
        summary,
        topicIds,
        contentHash: candidate.contentHash,
        generatedWith: mode,
        truncated,
        questionMessageIds: Array.isArray(candidate.questionMessageIds)
          ? [...candidate.questionMessageIds]
          : [],
        answerMessageId: candidate.answerMessageId ?? null,
        questionSeqs: Array.isArray(candidate.questionSeqs) ? [...candidate.questionSeqs] : [],
        answerSeq: candidate.answerSeq ?? null,
        createdAt: previous?.createdAt ?? nowMs,
        // Reused QAs keep both timestamps from the stored record; only new or
        // re-extracted QAs get the current indexing time.
        updatedAt: reusable ? (previous.updatedAt ?? nowMs) : nowMs,
      })
    }

    const skipped = parsed.skipped.map(item => ({
      turn: item.turn,
      reason: item.reason,
      questionMessageIds: Array.isArray(item.questionMessageIds)
        ? [...item.questionMessageIds]
        : [],
      answerMessageId: item.answerMessageId ?? null,
    }))

    checkAbort()
    if (job) job.phase = 'saving'
    const events = Array.isArray(snapshot.events) ? snapshot.events : []
    const lastEvent = events.length > 0 ? events[events.length - 1] : null
    const header = snapshot.session
    const recordUpdatedAt = lastEvent?.time ?? header.createdAt ?? nowMs
    const recordKind = header.origin ?? 'ordinary'
    const recordCreatedAt = header.createdAt ?? nowMs
    const storedTitle =
      typeof stored?.title === 'string' && stored.title.trim() !== '' ? stored.title : ''

    await this.mutate(async draft => {
      // Liveness is checked inside the serialized commit. Deletion cleanup is
      // queued on the same chain, so whichever runs second observes the other.
      const liveRecordsAtCommit = await this.listSessionRecords(signal)
      checkAbort()
      const liveIdsAtCommit = new Set(liveRecordsAtCommit.map(record => record.header.id))
      if (!liveIdsAtCommit.has(sessionId)) throw deletedSessionError()
      if (Array.isArray(draft.excludedSessionIds) && draft.excludedSessionIds.includes(sessionId)) {
        throw deletedSessionError()
      }
      const titles = await this.readSessionTitles([sessionId], signal)
      checkAbort()
      const title = titles.get(sessionId) ?? storedTitle
      const currentEdges = explicitEdges.filter(
        edge => liveIdsAtCommit.has(edge.from) && liveIdsAtCommit.has(edge.to),
      )
      draft.topics = draftTopics
      if (!isPlainObject(draft.sessions)) draft.sessions = {}
      draft.sessions[sessionId] = {
        sessionId,
        title,
        kind: recordKind,
        createdAt: recordCreatedAt,
        updatedAt: recordUpdatedAt,
        qa,
        skipped,
        explicitEdges: currentEdges,
        sourceFingerprint: parsed.sourceFingerprint,
        sourceEventCount: parsed.sourceEventCount,
        sourceLastSeq: parsed.sourceLastSeq,
        indexedAt: nowMs,
        extractorMode: mode,
        lastUsage: snapshotUsage(sessionUsage),
        lastAttempt: { status: 'success', at: nowMs },
      }
    })
  }

  async recordFailure(sessionId, message, usage = null) {
    const text = truncateText(
      String(message ?? '').trim() || SAFE_JOB_ERROR_MESSAGE,
      JOB_ERROR_MESSAGE_MAX,
    )
    // A failed update can still have consumed tokens (for example a malformed
    // reply or a provider error after usage was reported). Record the exact
    // usage observed for this attempt; when none is supplied by a direct
    // caller, leave any previously recorded usage intact.
    const lastUsage =
      usage && typeof usage === 'object' && usage !== null ? snapshotUsage(usage) : null
    await this.mutate(async draft => {
      const lastAttempt = { status: 'failed', at: this.now(), error: text }
      const sessions = isPlainObject(draft.sessions) ? draft.sessions : null
      if (
        sessions &&
        Object.hasOwn(sessions, sessionId) &&
        sessions[sessionId] &&
        typeof sessions[sessionId] === 'object'
      ) {
        sessions[sessionId].lastAttempt = lastAttempt
        if (lastUsage !== null) sessions[sessionId].lastUsage = lastUsage
        return
      }
      if (
        Array.isArray(draft.excludedSessionIds) &&
        draft.excludedSessionIds.includes(sessionId)
      ) {
        return
      }
      // Never create a fresh failure record for a session that no longer exists
      // or whose liveness cannot be confirmed. Existing records above still get
      // their lastAttempt updated without needing a listing.
      let liveIds
      try {
        liveIds = await this.listLiveIds()
      } catch {
        return
      }
      if (!liveIds.has(sessionId)) return
      if (!isPlainObject(draft.sessions)) draft.sessions = {}
      draft.sessions[sessionId] = {
        sessionId,
        qa: [],
        skipped: [],
        explicitEdges: [],
        ...(lastUsage !== null ? { lastUsage } : {}),
        lastAttempt,
      }
    })
  }

  // -------------------------------------------------------------------------
  // Original Q&A read and search
  // -------------------------------------------------------------------------

  async readQaOriginal(payload = {}, signal) {
    const { sessionId, qaId } = payload ?? {}
    if (
      typeof sessionId !== 'string' ||
      sessionId.trim() === '' ||
      typeof qaId !== 'string' ||
      qaId.trim() === ''
    ) {
      throw new RpcError('input/invalid', '请求参数无效')
    }
    await this.ensureLoaded()
    throwIfAborted(signal)
    let snapshot
    try {
      snapshot = await this.sessionQuery.readSession(sessionId)
    } catch {
      throw new RpcError('not-found', ORIGINAL_NOT_FOUND_MESSAGE)
    }
    throwIfAborted(signal)
    let parsed
    try {
      parsed = parseSessionQAs(snapshot)
    } catch {
      throw new RpcError('not-found', ORIGINAL_NOT_FOUND_MESSAGE)
    }
    const qa = parsed.qas.find(item => item.id === qaId)
    if (!qa) throw new RpcError('not-found', ORIGINAL_NOT_FOUND_MESSAGE)
    return { questionText: qa.questionText, answerText: qa.answerText }
  }

  async searchOriginals(payload = {}, signal) {
    const { query, sessionIds } = payload ?? {}
    if (typeof query !== 'string') {
      throw new RpcError('input/invalid', '搜索关键词无效')
    }
    const trimmedQuery = query.trim()
    if (trimmedQuery === '') return { matches: {} }
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) return { matches: {} }
    throwIfAborted(signal)
    await this.ensureLoaded()
    throwIfAborted(signal)

    const data = this.data
    const excluded = new Set(
      Array.isArray(data?.excludedSessionIds) ? data.excludedSessionIds : [],
    )
    const sessions = isPlainObject(data?.sessions) ? data.sessions : {}
    const seen = new Set()
    const candidates = []
    for (const id of sessionIds) {
      if (typeof id !== 'string' || seen.has(id)) continue
      seen.add(id)
      if (excluded.has(id)) continue
      const record = Object.hasOwn(sessions, id) ? sessions[id] : null
      if (!record || !Array.isArray(record.qa) || record.qa.length === 0) continue
      candidates.push(id)
    }
    const needle = normalizeSearchText(trimmedQuery)
    if (candidates.length === 0 || needle === '') return { matches: {} }

    let scanIds = candidates
    let narrowed = false
    try {
      const search = typeof this.sessionSearch === 'function' ? this.sessionSearch() : null
      if (
        search &&
        typeof search.capabilities === 'function' &&
        typeof search.search === 'function'
      ) {
        const capabilities = await search.capabilities()
        if (
          capabilities &&
          capabilities.enabled === true &&
          searchCoversOriginalFields(capabilities)
        ) {
          throwIfAborted(signal)
          const result = await search.search(
            {
              query: trimmedQuery,
              fields: ['prompt', 'response'],
              includeSessionIds: candidates,
              limit: SEARCH_HIT_LIMIT,
            },
            { signal },
          )
          throwIfAborted(signal)
          if (result && result.complete === true && Array.isArray(result.items)) {
            const candidateSet = new Set(candidates)
            const hitIds = new Set()
            let unrecognizedItem = false
            for (const item of result.items) {
              const sessionId = recognizedSearchHitId(item)
              if (sessionId === null) {
                unrecognizedItem = true
                break
              }
              if (candidateSet.has(sessionId)) hitIds.add(sessionId)
            }
            // A complete result with an item whose sessionId shape is missing or
            // unknown cannot narrow safely; fall back to scanning every candidate.
            if (!unrecognizedItem) {
              scanIds = candidates.filter(id => hitIds.has(id))
              narrowed = true
            }
          }
        }
      }
    } catch (error) {
      if (signal?.aborted) throw createAbortError()
      scanIds = candidates
      narrowed = false
    }
    if (!narrowed) scanIds = candidates

    const matches = {}
    for (const sessionId of scanIds) {
      throwIfAborted(signal)
      let parsed
      try {
        const snapshot = await this.sessionQuery.readSession(sessionId)
        throwIfAborted(signal)
        parsed = parseSessionQAs(snapshot)
      } catch (error) {
        if (signal?.aborted) throw createAbortError()
        // Unreadable candidate sessions are skipped; the rest still search.
        continue
      }
      const qaIds = []
      for (const qa of parsed.qas) {
        const question = normalizeSearchText(qa.questionText)
        const answer = normalizeSearchText(qa.answerText)
        if (question.includes(needle) || answer.includes(needle)) qaIds.push(qa.id)
      }
      if (qaIds.length > 0) matches[sessionId] = qaIds
    }
    return { matches }
  }

  // -------------------------------------------------------------------------
  // Manual graph maintenance
  // -------------------------------------------------------------------------

  async addManualEdge(payload = {}) {
    const { fromSessionId, toSessionId, label, note } = payload ?? {}
    requireNonEmptyString(fromSessionId, '会话标识无效')
    requireNonEmptyString(toSessionId, '会话标识无效')
    if (fromSessionId === toSessionId) {
      throw new RpcError('input/invalid', '不能关联会话自身')
    }
    const cleanLabel = normalizeEdgeText(label, MANUAL_EDGE_LABEL_MAX, '标签')
    const cleanNote = normalizeEdgeText(note, MANUAL_EDGE_NOTE_MAX, '备注')
    await this.ensureLoaded()
    this.assertNoJob()
    const liveIds = await this.requireLiveIds()
    const excluded = new Set(
      Array.isArray(this.data.excludedSessionIds) ? this.data.excludedSessionIds : [],
    )
    for (const id of [fromSessionId, toSessionId]) {
      if (!liveIds.has(id)) throw new RpcError('not-found', '会话不存在')
      if (excluded.has(id)) throw new RpcError('input/invalid', '会话已排除')
    }
    return this.mutate(async draft => {
      this.assertNoJob()
      // Re-validate at commit time: a deletion cleanup may have been queued
      // between the pre-check above and this serialized mutation.
      const liveIdsNow = await this.requireLiveIds()
      this.assertNoJob()
      const excludedNow = new Set(
        Array.isArray(draft.excludedSessionIds) ? draft.excludedSessionIds : [],
      )
      for (const id of [fromSessionId, toSessionId]) {
        if (!liveIdsNow.has(id)) throw new RpcError('not-found', '会话不存在')
        if (excludedNow.has(id)) throw new RpcError('input/invalid', '会话已排除')
      }
      if (!Array.isArray(draft.manualEdges)) draft.manualEdges = []
      const at = this.now()
      const existing = draft.manualEdges.find(
        edge =>
          edge &&
          ((edge.from === fromSessionId && edge.to === toSessionId) ||
            (edge.from === toSessionId && edge.to === fromSessionId)),
      )
      if (existing) {
        existing.label = cleanLabel
        existing.note = cleanNote
        existing.updatedAt = at
        return { edge: { ...existing } }
      }
      const edge = {
        id: `manual:${randomUUID()}`,
        from: fromSessionId,
        to: toSessionId,
        label: cleanLabel,
        note: cleanNote,
        createdAt: at,
        updatedAt: at,
      }
      draft.manualEdges.push(edge)
      return { edge: { ...edge } }
    })
  }

  async removeManualEdge(payload = {}) {
    const { id } = payload ?? {}
    requireNonEmptyString(id, '关联标识无效')
    await this.ensureLoaded()
    this.assertNoJob()
    return this.mutate(draft => {
      this.assertNoJob()
      const edges = Array.isArray(draft.manualEdges) ? draft.manualEdges : []
      const index = edges.findIndex(edge => edge && edge.id === id)
      if (index === -1) throw new RpcError('not-found', '未找到手动关联')
      edges.splice(index, 1)
      draft.manualEdges = edges
      return { removed: true }
    })
  }

  async setIgnoredPair(payload = {}, ignore) {
    const { aSessionId, bSessionId } = payload ?? {}
    requireNonEmptyString(aSessionId, '会话标识无效')
    requireNonEmptyString(bSessionId, '会话标识无效')
    if (aSessionId === bSessionId) {
      throw new RpcError('input/invalid', '不能对同一会话执行此操作')
    }
    await this.ensureLoaded()
    this.assertNoJob()
    const liveIds = await this.requireLiveIds()
    const excluded = new Set(
      Array.isArray(this.data.excludedSessionIds) ? this.data.excludedSessionIds : [],
    )
    for (const id of [aSessionId, bSessionId]) {
      if (!liveIds.has(id)) throw new RpcError('not-found', '会话不存在')
      if (excluded.has(id)) throw new RpcError('input/invalid', '会话已排除')
    }
    const [a, b] = aSessionId < bSessionId
      ? [aSessionId, bSessionId]
      : [bSessionId, aSessionId]
    return this.mutate(async draft => {
      this.assertNoJob()
      // Re-validate at commit time against the current catalog and exclusions.
      const liveIdsNow = await this.requireLiveIds()
      this.assertNoJob()
      const currentExcluded = new Set(
        Array.isArray(draft.excludedSessionIds) ? draft.excludedSessionIds : [],
      )
      for (const id of [aSessionId, bSessionId]) {
        if (!liveIdsNow.has(id)) throw new RpcError('not-found', '会话不存在')
        if (currentExcluded.has(id)) throw new RpcError('input/invalid', '会话已排除')
      }
      const pairs = Array.isArray(draft.ignoredSharedPairs) ? draft.ignoredSharedPairs : []
      if (ignore) {
        if (pairs.some(pair => pair && pair.a === a && pair.b === b)) return { changed: false }
        pairs.push({ a, b })
        draft.ignoredSharedPairs = pairs
        return { changed: true }
      }
      const kept = pairs.filter(pair => !(pair && pair.a === a && pair.b === b))
      draft.ignoredSharedPairs = kept
      return { changed: kept.length !== pairs.length }
    })
  }

  async ignoreSharedPair(payload = {}) {
    return this.setIgnoredPair(payload, true)
  }

  async restoreSharedPair(payload = {}) {
    return this.setIgnoredPair(payload, false)
  }

  async renameTopic(payload = {}) {
    const { topicId, name, description } = payload ?? {}
    requireNonEmptyString(topicId, '话题标识无效')
    if (typeof name !== 'string') throw new RpcError('input/invalid', '话题名称无效')
    if (description !== undefined && typeof description !== 'string') {
      throw new RpcError('input/invalid', '话题描述无效')
    }
    await this.ensureLoaded()
    this.assertNoJob()
    return this.mutate(draft => {
      this.assertNoJob()
      try {
        const topic = renameTopicInStore(draft.topics, topicId, name, description, {
          now: this.now(),
        })
        return {
          topic: {
            ...topic,
            aliases: Array.isArray(topic.aliases) ? [...topic.aliases] : [],
          },
        }
      } catch (error) {
        throw mapTopicError(error)
      }
    })
  }

  async mergeTopics(payload = {}) {
    const { sourceTopicId, targetTopicId } = payload ?? {}
    requireNonEmptyString(sourceTopicId, '源话题标识无效')
    requireNonEmptyString(targetTopicId, '目标话题标识无效')
    await this.ensureLoaded()
    this.assertNoJob()
    return this.mutate(draft => {
      this.assertNoJob()
      let target
      try {
        target = mergeTopicsInStore(draft.topics, sourceTopicId, targetTopicId, this.now())
      } catch (error) {
        throw mapTopicError(error)
      }
      for (const record of Object.values(isPlainObject(draft.sessions) ? draft.sessions : {})) {
        if (!record || typeof record !== 'object' || !Array.isArray(record.qa)) continue
        for (const qa of record.qa) {
          if (!qa || typeof qa !== 'object' || !Array.isArray(qa.topicIds)) continue
          const next = []
          const seen = new Set()
          for (const topicId of qa.topicIds) {
            const mapped = topicId === sourceTopicId ? targetTopicId : topicId
            if (seen.has(mapped)) continue
            seen.add(mapped)
            next.push(mapped)
          }
          qa.topicIds = next
        }
      }
      return { targetTopicId: target }
    })
  }

  async removeSessionData(payload = {}) {
    const { sessionId } = payload ?? {}
    requireNonEmptyString(sessionId, '会话标识无效')
    await this.ensureLoaded()
    this.assertNoJob()
    return this.mutate(draft => {
      this.assertNoJob()
      if (isPlainObject(draft.sessions) && Object.hasOwn(draft.sessions, sessionId)) {
        delete draft.sessions[sessionId]
      }
      if (Array.isArray(draft.manualEdges)) {
        draft.manualEdges = draft.manualEdges.filter(
          edge => !edge || (edge.from !== sessionId && edge.to !== sessionId),
        )
      }
      if (Array.isArray(draft.ignoredSharedPairs)) {
        draft.ignoredSharedPairs = draft.ignoredSharedPairs.filter(
          pair => !pair || (pair.a !== sessionId && pair.b !== sessionId),
        )
      }
      for (const record of Object.values(isPlainObject(draft.sessions) ? draft.sessions : {})) {
        if (!record || !Array.isArray(record.explicitEdges)) continue
        record.explicitEdges = record.explicitEdges.filter(
          edge => !edge || (edge.from !== sessionId && edge.to !== sessionId),
        )
      }
      return { removed: true }
    })
  }

  async setSessionExcluded(payload = {}) {
    const { sessionId, excluded } = payload ?? {}
    requireNonEmptyString(sessionId, '会话标识无效')
    if (typeof excluded !== 'boolean') throw new RpcError('input/invalid', '排除状态无效')
    await this.ensureLoaded()
    this.assertNoJob()
    const liveIds = await this.requireLiveIds()
    if (!liveIds.has(sessionId)) throw new RpcError('not-found', '会话不存在')
    return this.mutate(async draft => {
      this.assertNoJob()
      // Re-validate at commit time so a deleted session never gets an orphan
      // exclusion flag between the pre-check and the serialized mutation.
      const liveIdsNow = await this.requireLiveIds()
      this.assertNoJob()
      if (!liveIdsNow.has(sessionId)) throw new RpcError('not-found', '会话不存在')
      const current = Array.isArray(draft.excludedSessionIds) ? draft.excludedSessionIds : []
      const next = excluded
        ? [...current, sessionId]
        : current.filter(id => id !== sessionId)
      draft.excludedSessionIds = [...new Set(next)]
      return { excluded: draft.excludedSessionIds.includes(sessionId) }
    })
  }

  async clearAll() {
    await this.ensureLoaded()
    this.assertNoJob()
    return this.mutate(draft => {
      this.assertNoJob()
      Object.assign(draft, createEmptyData())
      return { cleared: true }
    })
  }

  async handleSessionsDeleted(sessionIds) {
    try {
      let ids
      if (typeof sessionIds === 'string') ids = [sessionIds]
      else if (sessionIds && typeof sessionIds[Symbol.iterator] === 'function') {
        ids = Array.from(sessionIds)
      } else return
      const targets = new Set()
      for (const id of ids) {
        if (typeof id === 'string' && id !== '') targets.add(id)
      }
      if (targets.size === 0) return
      await this.ensureLoaded()
      await this.mutate(draft => {
        if (isPlainObject(draft.sessions)) {
          for (const id of targets) {
            if (Object.hasOwn(draft.sessions, id)) delete draft.sessions[id]
          }
          for (const record of Object.values(draft.sessions)) {
            if (!record || !Array.isArray(record.explicitEdges)) continue
            record.explicitEdges = record.explicitEdges.filter(
              edge => !edge || (!targets.has(edge.from) && !targets.has(edge.to)),
            )
          }
        }
        if (Array.isArray(draft.manualEdges)) {
          draft.manualEdges = draft.manualEdges.filter(
            edge => !edge || (!targets.has(edge.from) && !targets.has(edge.to)),
          )
        }
        if (Array.isArray(draft.ignoredSharedPairs)) {
          draft.ignoredSharedPairs = draft.ignoredSharedPairs.filter(
            pair => !pair || (!targets.has(pair.a) && !targets.has(pair.b)),
          )
        }
        if (Array.isArray(draft.excludedSessionIds)) {
          draft.excludedSessionIds = draft.excludedSessionIds.filter(id => !targets.has(id))
        }
      })
    } catch {
      try {
        this.warn('topic-graph: failed to clean up deleted session data')
      } catch {}
    }
  }

  dispose() {
    this.disposed = true
    const job = this.job
    if (job && (job.status === 'running' || job.status === 'paused')) {
      job.cancelRequested = true
      job.pauseRequested = false
      try {
        job.controller.abort()
      } catch {}
      this.resolvePauseWaiters(job)
    }
  }
}

// ---------------------------------------------------------------------------
// RPC handler
// ---------------------------------------------------------------------------

export function createRpcHandler(service) {
  const handlers = new Map([
    ['snapshot', (_payload, signal) => service.snapshot(signal)],
    ['jobStatus', () => service.jobStatus()],
    ['updateSessions', payload => service.updateSessions(payload)],
    ['pauseJob', payload => service.pauseJob(payload)],
    ['resumeJob', payload => service.resumeJob(payload)],
    ['cancelJob', payload => service.cancelJob(payload)],
    ['readQaOriginal', (payload, signal) => service.readQaOriginal(payload, signal)],
    ['searchOriginals', (payload, signal) => service.searchOriginals(payload, signal)],
    ['addManualEdge', payload => service.addManualEdge(payload)],
    ['removeManualEdge', payload => service.removeManualEdge(payload)],
    ['ignoreSharedPair', payload => service.ignoreSharedPair(payload)],
    ['restoreSharedPair', payload => service.restoreSharedPair(payload)],
    ['renameTopic', payload => service.renameTopic(payload)],
    ['mergeTopics', payload => service.mergeTopics(payload)],
    ['removeSessionData', payload => service.removeSessionData(payload)],
    ['setSessionExcluded', payload => service.setSessionExcluded(payload)],
    ['clearAll', payload => service.clearAll(payload)],
  ])

  return async function handleTopicGraphRpc(endpoint, payload, signal, peer) {
    try {
      if (peer?.principal?.kind !== 'owner') {
        return {
          ok: false,
          error: {
            code: 'topic-graph/forbidden',
            message: '仅本机所有者可使用话题图谱',
            details: {},
          },
        }
      }
      const handler = typeof endpoint === 'string' ? handlers.get(endpoint) : undefined
      if (!handler) throw new RpcError('not-found', '未知操作')
      const normalizedPayload = normalizeRpcPayload(payload)
      const value = await handler(normalizedPayload, signal)
      return { ok: true, value }
    } catch (error) {
      if (error instanceof RpcError) {
        return {
          ok: false,
          error: {
            code: `topic-graph/${error.code}`,
            message: error.message,
            details: {},
          },
        }
      }
      return {
        ok: false,
        error: {
          code: 'topic-graph/internal',
          message: INTERNAL_ERROR_MESSAGE,
          details: {},
        },
      }
    }
  }
}
