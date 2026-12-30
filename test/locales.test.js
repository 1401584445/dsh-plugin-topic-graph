import test from 'node:test'
import assert from 'node:assert/strict'
import { LOCALE_NS } from '../src/shared/contract.js'
import { NS, zh, en, makeT, messageForError } from '../src/client/locales.js'

const REQUIRED_KEYS = [
  // Shell
  'panel',
  'headerAction',
  'title',
  'untitled',
  'loading',
  'retry',
  'close',
  'more',
  'confirm',
  'cancel',
  'save',
  'edit',
  'delete',
  'clearAll',
  'clearAllConfirm',
  'confirm.removeData',
  // Views
  'view.sessions',
  'view.topics',
  'view.list',
  'view.graph',
  // Graph canvas
  'graph.controls',
  'graph.zoomIn',
  'graph.zoomOut',
  'graph.fit',
  'graph.zoomWheelHint',
  // Search and filters
  'searchPlaceholder',
  'filters',
  'filter.session',
  'filter.allSessions',
  'filter.workspace',
  'filter.allWorkspaces',
  'filter.noWorkspace',
  'filter.archive',
  'archive.active',
  'archive.archived',
  'archive.all',
  'filter.kind',
  'kind.all',
  'kind.ordinary',
  'kind.subagent',
  'kind.side',
  'kind.rewind',
  'filter.time',
  'time.all',
  'time.7d',
  'time.30d',
  'time.90d',
  'relationTypes',
  'edge.shared',
  'edge.explicit',
  'edge.manual',
  'searchUnavailable',
  'searchMinLength',
  'clearFilters',
  // Actions
  'action.updateSession',
  'action.updateSessionHint',
  'action.batchUpdate',
  'action.pause',
  'action.resume',
  'action.cancel',
  'action.retry',
  'action.useKeywordRetry',
  'action.openSession',
  'action.openAndLocate',
  'action.expandOriginal',
  'action.collapseOriginal',
  'action.addLink',
  'action.editLink',
  'action.removeLink',
  'action.ignoreRelation',
  'action.restoreRelation',
  'action.removeData',
  'action.exclude',
  'action.include',
  'action.renameTopic',
  'action.mergeTopic',
  'action.saveTopic',
  // Empty states and notices
  'empty.title',
  'empty.body',
  'empty.noQa',
  'empty.noRelations',
  'empty.noTopics',
  'empty.noSessions',
  'empty.selectHint',
  'empty.noMatches',
  'empty.noMatchesBody',
  'empty.clearSearchFilters',
  'notice.modelUnavailable',
  'notice.locateFailed',
  'notice.loadFailed',
  'notice.graphLimited',
  // Job and phases
  'job.title',
  'job.progress',
  'job.succeeded',
  'job.failed',
  'job.paused',
  'job.pauseRequested',
  'job.cancelRequested',
  'job.errors',
  'job.usage',
  'job.usageNoData',
  'job.dismiss',
  'job.status.running',
  'job.status.paused',
  'job.status.done',
  'job.status.cancelled',
  'phase.idle',
  'phase.reading',
  'phase.extracting',
  'phase.saving',
  'phase.paused',
  // Status, badges, provenance
  'status.success',
  'status.partial',
  'status.failed',
  'status.empty',
  'status.not-generated',
  'badge.stale',
  'badge.excluded',
  'badge.archived',
  'generated.model',
  'generated.keywords',
  'generated.unknown',
  'truncated',
  // Inspector and labels
  'inspector.details',
  'inspector.sessionTitle',
  'inspector.topicTitle',
  'inspector.relationTitle',
  'label.workspace',
  'label.kind',
  'label.updated',
  'label.lastUsage',
  'label.lastUsageNoData',
  'label.created',
  'label.status',
  'label.topics',
  'label.relatedSessions',
  'label.qa',
  'label.skipped',
  'label.original',
  'label.question',
  'label.answer',
  'label.description',
  'label.aliases',
  'label.ignoredRelations',
  'label.actions',
  'label.session',
  'label.topic',
  'label.generatedWith',
  'label.manual',
  'label.targetSession',
  'label.label',
  'label.note',
  'qa.noSummary',
  // Relations, explicit links, skipped turns, search
  'relation.target',
  'relation.label',
  'relation.note',
  'relation.targetPlaceholder',
  'relation.chooseTarget',
  'relation.evidence',
  'relation.mergeWarning',
  'relation.mergeTarget',
  'relation.noAliases',
  'relation.descriptionEmpty',
  'explicit.subagent',
  'explicit.side',
  'explicit.rewind',
  'explicit.fork',
  'explicit.reference',
  'explicit.unknown',
  'skipped.title',
  'search.originalHits',
  // Batch update
  'batch.title',
  'batch.description',
  'batch.selectAllActive',
  'batch.clear',
  'batch.mode',
  'batch.modeModel',
  'batch.modeKeywords',
  'batch.modeModelHint',
  'batch.modeKeywordsHint',
  'batch.selected',
  'batch.confirm',
  'batch.empty',
  'batch.modelLabel',
  'batch.noModel',
  // Errors
  'error.generic',
  'error.network',
  'error.forbidden',
  'error.notFound',
  'error.inputInvalid',
  'error.modelUnavailable',
  'error.jobRunning',
  'error.jobNotActive',
  'error.sessionUnavailable',
  'error.conflict',
  'error.internal',
  // Skipped turn reasons
  'skip.in-progress',
  'skip.no-question',
  'skip.no-final-answer',
  'skip.turn-error',
  'skip.turn-aborted',
  'skip.turn-failed',
  'skip.turn-interrupted',
  'skip.turn-max-tokens',
  'skip.turn-blocked',
  'skip.turn-forked',
  'skip.turn-unknown',
  'skip.unknown',
]

const KNOWN_PLACEHOLDERS = new Set([
  'completed',
  'total',
  'succeeded',
  'failed',
  'count',
  'input',
  'cacheRead',
  'cacheWrite',
  'output',
])
const KNOWN_ERROR_CODES = [
  ['forbidden', 'error.forbidden'],
  ['not-found', 'error.notFound'],
  ['input/invalid', 'error.inputInvalid'],
  ['model/unavailable', 'error.modelUnavailable'],
  ['job/running', 'error.jobRunning'],
  ['job/not-active', 'error.jobNotActive'],
  ['session/unavailable', 'error.sessionUnavailable'],
  ['conflict', 'error.conflict'],
  ['internal', 'error.internal'],
]

function placeholdersOf(value) {
  return [...value.matchAll(/\{([A-Za-z0-9_.-]+)\}/g)].map(match => match[1])
}

test('NS re-exports the shared topic graph locale namespace', () => {
  assert.equal(NS, LOCALE_NS)
  assert.equal(NS, 'topicGraph')
})

test('zh and en have identical key sets with non-empty string values', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const [name, dictionary] of [
    ['zh', zh],
    ['en', en],
  ]) {
    for (const [key, value] of Object.entries(dictionary)) {
      assert.equal(typeof value, 'string', `${name}.${key} must be a string`)
      assert.ok(value.trim().length > 0, `${name}.${key} must not be empty`)
    }
  }
})

test('the required UI key groups exist in both dictionaries', () => {
  assert.equal(new Set(REQUIRED_KEYS).size, REQUIRED_KEYS.length)
  for (const key of REQUIRED_KEYS) {
    assert.equal(Object.hasOwn(zh, key), true, `zh is missing ${key}`)
    assert.equal(Object.hasOwn(en, key), true, `en is missing ${key}`)
  }
})

test('placeholder-bearing strings use only the approved vocabulary in both languages', () => {
  for (const dictionary of [zh, en]) {
    for (const value of Object.values(dictionary)) {
      for (const name of placeholdersOf(value)) {
        assert.equal(KNOWN_PLACEHOLDERS.has(name), true, `unexpected placeholder {${name}}`)
      }
    }
  }
  for (const [key, names] of [
    ['job.progress', ['completed', 'total']],
    ['job.succeeded', ['succeeded']],
    ['job.failed', ['failed']],
    ['batch.selected', ['count']],
    ['job.usage', ['total', 'input', 'cacheRead', 'cacheWrite', 'output']],
  ]) {
    assert.deepEqual(placeholdersOf(zh[key]).sort(), [...names].sort(), `zh.${key}`)
    assert.deepEqual(placeholdersOf(en[key]).sort(), [...names].sort(), `en.${key}`)
  }
})

test('makeT selects Chinese for zh-prefixed locales and English otherwise', () => {
  const zhT = makeT('zh')
  const enT = makeT('en')

  assert.equal(zhT('panel'), '话题图谱')
  assert.equal(enT('panel'), 'Topic Graph')
  assert.equal(zhT('view.sessions'), zh['view.sessions'])
  assert.equal(enT('view.sessions'), en['view.sessions'])
  assert.equal(zhT('action.openAndLocate'), zh['action.openAndLocate'])
  assert.equal(enT('action.openAndLocate'), en['action.openAndLocate'])
  assert.equal(makeT('zh-CN')('panel'), zh.panel)
  assert.equal(makeT('ZH-Hant')('panel'), zh.panel)
  assert.equal(makeT('en-US')('panel'), en.panel)
  assert.equal(makeT('en')('notice.locateFailed'), en['notice.locateFailed'])
  assert.equal(makeT('zh')('notice.locateFailed'), zh['notice.locateFailed'])
})

test('makeT uses English for unknown, empty, null, and undefined locales', () => {
  for (const active of ['fr', 'de-DE', '', null, undefined, 42]) {
    assert.equal(makeT(active)('panel'), en.panel, `active=${String(active)}`)
    assert.equal(makeT(active)('view.topics'), en['view.topics'])
  }
})

test('makeT interpolates string, number, and boolean variables', () => {
  const enT = makeT('en')
  const zhT = makeT('zh')

  assert.equal(enT('job.progress', { completed: 3, total: 10 }), '3 / 10')
  assert.equal(zhT('job.progress', { completed: 2, total: 5 }), '2 / 5')
  assert.equal(enT('job.succeeded', { succeeded: 0 }), '0 succeeded')
  assert.equal(zhT('job.succeeded', { succeeded: 1 }), '1 成功')
  assert.equal(enT('job.failed', { failed: 2 }), '2 failed')
  assert.equal(zhT('job.failed', { failed: 3 }), '3 失败')
  assert.equal(enT('batch.selected', { count: '4' }), '4 sessions selected')
  assert.equal(zhT('batch.selected', { count: 4 }), '已选 4 个会话')
  assert.equal(enT('job.succeeded', { succeeded: true }), 'true succeeded')
})

test('makeT leaves placeholders intact when a variable is missing or not a primitive', () => {
  const t = makeT('en')

  assert.equal(t('job.progress', { completed: 1 }), '1 / {total}')
  assert.equal(t('job.progress'), '{completed} / {total}')
  assert.equal(t('job.progress', null), '{completed} / {total}')
  assert.equal(t('job.succeeded', { succeeded: { value: 1 } }), '{succeeded} succeeded')
  assert.equal(t('job.failed', { failed: null }), '{failed} failed')
})

test('makeT returns the key for missing entries and never resolves prototype properties', () => {
  const t = makeT('zh')

  assert.equal(t('missing.key'), 'missing.key')
  assert.equal(t('toString'), 'toString')
  assert.equal(t('__proto__'), '__proto__')
  assert.equal(t('hasOwnProperty'), 'hasOwnProperty')
  assert.equal(t('constructor'), 'constructor')
})

test('makeT falls back to English when the active dictionary is missing a key', () => {
  const key = 'test.fallbackOnly'
  en[key] = 'Fallback copy'
  try {
    assert.equal(makeT('zh')(key), 'Fallback copy')
    assert.equal(makeT('en')(key), 'Fallback copy')
  } finally {
    delete en[key]
  }
  assert.equal(makeT('zh')(key), key)
  assert.equal(Object.hasOwn(en, key), false)
})

test('messageForError maps every known RPC code with and without the transport prefix', () => {
  const requested = []
  const t = key => {
    requested.push(key)
    return key
  }

  for (const [code, key] of KNOWN_ERROR_CODES) {
    for (const candidate of [`topic-graph/${code}`, code]) {
      requested.length = 0
      const error = { code: candidate, message: 'RAW HOST TEXT SHOULD NOT APPEAR' }
      assert.equal(messageForError(t, error), key, `code=${candidate}`)
      assert.deepEqual(requested, [key], `code=${candidate}`)
    }
  }
})

test('messageForError maps unknown or malformed codes to the generic error', () => {
  const t = key => key
  const unknownCodes = [
    'topic-graph/teapot',
    'teapot',
    'topic-graph/',
    'topic-graph/topic-graph/forbidden',
    'constructor',
    '__proto__',
    404,
    ['topic-graph/forbidden'],
  ]
  for (const code of unknownCodes) {
    assert.equal(
      messageForError(t, { code, message: 'RAW HOST TEXT' }),
      'error.generic',
      `code=${String(code)}`,
    )
  }
})

test('messageForError treats a missing code as a network failure', () => {
  const t = key => key

  assert.equal(messageForError(t, new Error('fetch failed')), 'error.network')
  assert.equal(messageForError(t, {}), 'error.network')
  assert.equal(messageForError(t, { code: null }), 'error.network')
  assert.equal(messageForError(t, { code: undefined }), 'error.network')
  assert.equal(messageForError(t, { code: '' }), 'error.network')
})

test('messageForError maps null and non-object errors to the generic error', () => {
  const t = key => key

  for (const error of [null, undefined, 'boom', 42, true]) {
    assert.equal(messageForError(t, error), 'error.generic', `error=${String(error)}`)
  }
})

test('messageForError uses localized copy and never echoes the host message', () => {
  const secret = 'RAW HOST ERROR: secret detail'

  for (const active of ['zh', 'en']) {
    const t = makeT(active)
    assert.equal(
      messageForError(t, { code: 'topic-graph/not-found', message: secret }),
      t('error.notFound'),
    )
    assert.equal(
      messageForError(t, { code: 'not-found', message: secret }),
      t('error.notFound'),
    )
    assert.equal(
      messageForError(t, { code: 'topic-graph/model/unavailable', message: secret }),
      t('error.modelUnavailable'),
    )
    assert.equal(
      messageForError(t, { code: 'topic-graph/unknown-code', message: secret }),
      t('error.generic'),
    )
    assert.equal(messageForError(t, new Error(secret)), t('error.network'))
    assert.equal(
      messageForError(t, new Error(secret)),
      active === 'zh' ? zh['error.network'] : en['error.network'],
    )

    for (const error of [
      { code: 'topic-graph/not-found', message: secret },
      { code: 'topic-graph/unknown-code', message: secret },
      new Error(secret),
    ]) {
      const message = messageForError(t, error)
      assert.equal(message.includes(secret), false)
      assert.equal(message.includes('topic-graph/'), false)
    }
  }
})
