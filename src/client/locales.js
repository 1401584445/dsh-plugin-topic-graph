import { LOCALE_NS } from '../shared/contract.js'

export const NS = LOCALE_NS

// Keys are flat dotted strings because the planner and UI refer to them as
// literal keys (`t('view.sessions')`). `zh` and `en` must always carry the same
// key set with non-empty string values; test/locales.test.js enforces parity.

export const zh = {
  // Shell
  panel: '话题图谱',
  headerAction: '打开话题图谱',
  title: '话题图谱',
  untitled: '未命名',
  loading: '加载中…',
  retry: '重试',
  close: '关闭',
  more: '更多',
  confirm: '确认',
  cancel: '取消',
  save: '保存',
  edit: '编辑',
  delete: '删除',
  clearAll: '清空全部数据',
  clearAllConfirm: '确定要清空话题图谱的全部数据吗？原会话不会被删除，但此操作无法撤销。',
  'confirm.removeData': '确定要移除该会话的图谱数据吗？原会话不会被删除，但此操作无法撤销。',

  // Views
  'view.sessions': '会话关系',
  'view.topics': '主题网络',
  'view.list': '列表',
  'view.graph': '图谱',

  // Graph canvas
  'graph.controls': '图谱视图控制',
  'graph.zoomIn': '放大',
  'graph.zoomOut': '缩小',
  'graph.fit': '适应窗口',
  'graph.zoomWheelHint': '滚轮缩放，拖动平移',

  // Search and filters
  searchPlaceholder: '搜索会话、问答或主题…',
  filters: '筛选',
  'filter.session': '会话',
  'filter.allSessions': '全部会话',
  'filter.workspace': '工作区',
  'filter.allWorkspaces': '全部工作区',
  'filter.noWorkspace': '未分组',
  'filter.archive': '归档',
  'archive.active': '活跃',
  'archive.archived': '已归档',
  'archive.all': '全部',
  'filter.kind': '会话类型',
  'kind.all': '全部类型',
  'kind.ordinary': '普通',
  'kind.subagent': '子代理',
  'kind.side': '旁支',
  'kind.rewind': '回退',
  'filter.time': '时间范围',
  'time.all': '全部时间',
  'time.7d': '最近 7 天',
  'time.30d': '最近 30 天',
  'time.90d': '最近 90 天',
  relationTypes: '关联类型',
  'edge.shared': '共同主题',
  'edge.explicit': '显式关联',
  'edge.manual': '手动关联',
  searchUnavailable: '搜索服务暂不可用，请稍后重试。',
  searchMinLength: '输入至少 2 个字符即可同时搜索问答原文。',
  clearFilters: '清除筛选',

  // Actions
  'action.updateSession': '模型更新本会话',
  'action.updateSessionHint':
    '将当前会话的问题与最终答复文字，以及已有主题名称发送给当前模型，不含思考、工具与附件。',
  'action.batchUpdate': '批量更新…',
  'action.pause': '暂停',
  'action.resume': '继续',
  'action.cancel': '取消任务',
  'action.retry': '重试',
  'action.useKeywordRetry': '改用关键词抽取重试',
  'action.openSession': '打开会话',
  'action.openAndLocate': '打开并定位',
  'action.expandOriginal': '展开原文',
  'action.collapseOriginal': '收起原文',
  'action.addLink': '添加关联',
  'action.editLink': '编辑关联',
  'action.removeLink': '移除关联',
  'action.ignoreRelation': '忽略此关联',
  'action.restoreRelation': '恢复此关联',
  'action.removeData': '移除图谱数据',
  'action.exclude': '排除此会话',
  'action.include': '重新纳入',
  'action.renameTopic': '重命名主题',
  'action.mergeTopic': '合并主题',
  'action.saveTopic': '保存主题',

  // Empty states
  'empty.title': '暂无内容',
  'empty.body': '点击「模型更新本会话」或「批量更新…」后，这里会显示问答、主题与关联。',
  'empty.noQa': '此会话没有可用的问答。',
  'empty.noRelations': '暂无关联会话。',
  'empty.noTopics': '暂无主题。',
  'empty.noSessions': '暂无可展示的会话。',
  'empty.selectHint': '从列表或图谱中选择一项查看详情。',
  'empty.noMatches': '没有匹配的会话',
  'empty.noMatchesBody': '请调整搜索或筛选条件后再试。',
  'empty.clearSearchFilters': '清除搜索与筛选',

  // Notices
  'notice.modelUnavailable': '未配置可用模型，请改用关键词抽取或检查模型设置。',
  'notice.locateFailed': '未能在会话中定位到该轮次，已展开问答原文。',
  'notice.loadFailed': '加载话题图谱失败。',
  'notice.graphLimited': '图谱较大，已限制显示，请用搜索或筛选缩小范围。',

  // Job status and phases
  'job.title': '更新进度',
  'job.progress': '{completed} / {total}',
  'job.succeeded': '{succeeded} 成功',
  'job.failed': '{failed} 失败',
  'job.paused': '已暂停',
  'job.pauseRequested': '正在暂停…',
  'job.cancelRequested': '正在取消…',
  'job.errors': '错误详情',
  'job.usage': '本次 Token：{total}（输入 {input}，缓存读取 {cacheRead}，缓存写入 {cacheWrite}，输出 {output}）',
  'job.usageNoData': '本次 Token：当前模型或代理未提供用量',
  'job.dismiss': '关闭任务状态',
  'job.status.running': '运行中',
  'job.status.paused': '已暂停',
  'job.status.done': '已完成',
  'job.status.cancelled': '已取消',
  'phase.idle': '空闲',
  'phase.reading': '读取会话',
  'phase.extracting': '抽取主题',
  'phase.saving': '保存结果',
  'phase.paused': '已暂停',

  // Status, badges, provenance
  'status.success': '成功',
  'status.partial': '部分成功',
  'status.failed': '失败',
  'status.empty': '无问答',
  'status.not-generated': '尚未抽取',
  'badge.stale': '可能过期',
  'badge.excluded': '已排除',
  'badge.archived': '已归档',
  'generated.model': '模型生成',
  'generated.keywords': '关键词生成',
  'generated.unknown': '来源未知',
  truncated: '内容已截断',

  // Inspector
  'inspector.details': '详情',
  'inspector.sessionTitle': '会话详情',
  'inspector.topicTitle': '主题详情',
  'inspector.relationTitle': '关联详情',
  'label.workspace': '工作区',
  'label.kind': '类型',
  'label.updated': '更新时间',
  'label.lastUsage': '上次模型更新 Token',
  'label.lastUsageNoData': '当前模型或代理未提供用量',
  'label.created': '创建时间',
  'label.status': '状态',
  'label.topics': '主题',
  'label.relatedSessions': '关联会话',
  'label.qa': '问答',
  'label.skipped': '已跳过的轮次',
  'label.original': '原文',
  'label.question': '问题',
  'label.answer': '回答',
  'label.description': '描述',
  'label.aliases': '别名',
  'label.ignoredRelations': '已忽略的关联',
  'label.actions': '操作',
  'label.session': '会话',
  'label.topic': '主题',
  'label.generatedWith': '生成方式',
  'label.manual': '手动',
  'label.targetSession': '目标会话',
  'label.label': '标签',
  'label.note': '备注',
  'qa.noSummary': '暂无摘要',

  // Relations and explicit links
  'relation.target': '目标',
  'relation.label': '标签',
  'relation.note': '备注',
  'relation.targetPlaceholder': '输入会话标题或 ID',
  'relation.chooseTarget': '选择目标会话',
  'relation.evidence': '证据',
  'relation.mergeWarning':
    '合并后，源主题下的会话、问答和别名都会转移到目标主题，此操作无法撤销。',
  'relation.mergeTarget': '合并到',
  'relation.noAliases': '暂无别名',
  'relation.descriptionEmpty': '暂无描述',
  'explicit.subagent': '子代理',
  'explicit.side': '旁支',
  'explicit.rewind': '回退',
  'explicit.fork': '分叉',
  'explicit.reference': '引用',
  'explicit.unknown': '其他显式关联',
  'skipped.title': '已跳过的轮次',
  'search.originalHits': '原文搜索结果',

  // Batch update
  'batch.title': '批量更新',
  'batch.description': '选择要抽取或更新的会话。',
  'batch.selectAllActive': '全选未归档',
  'batch.clear': '清除选择',
  'batch.mode': '抽取方式',
  'batch.modeModel': '模型抽取',
  'batch.modeKeywords': '关键词抽取',
  'batch.modeModelHint':
    '使用当前默认模型理解问答并归纳主题，效果更好但可能较慢。仅发送问题、最终答复文字与已有主题名称，不含思考、工具与附件。',
  'batch.modeKeywordsHint': '不调用模型，按关键词简单归类，速度更快，主题粒度更粗。',
  'batch.selected': '已选 {count} 个会话',
  'batch.confirm': '开始更新',
  'batch.empty': '没有可更新的会话。',
  'batch.modelLabel': '模型',
  'batch.noModel': '未配置可用模型',

  // Errors
  'error.generic': '操作失败，请稍后重试。',
  'error.network': '无法连接到话题图谱服务，请检查连接后重试。',
  'error.forbidden': '仅本机所有者可以使用话题图谱。',
  'error.notFound': '未找到请求的会话或数据，可能已被删除。',
  'error.inputInvalid': '输入无效，请检查后重试。',
  'error.modelUnavailable': '未配置可用模型，请改用关键词抽取或检查模型设置。',
  'error.jobRunning': '已有更新任务正在运行，请等待其完成或先取消。',
  'error.jobNotActive': '当前没有可暂停、继续或取消的更新任务。',
  'error.sessionUnavailable': '无法读取该会话，请确认会话仍然存在。',
  'error.conflict': '数据已发生变化，请刷新后重试。',
  'error.internal': '话题图谱服务内部出错，请稍后重试。',

  // Skipped turn reasons
  'skip.in-progress': '回答仍在进行中',
  'skip.no-question': '没有可用的用户问题',
  'skip.no-final-answer': '没有最终回答',
  'skip.turn-error': '轮次出错',
  'skip.turn-aborted': '轮次已中止',
  'skip.turn-failed': '轮次失败',
  'skip.turn-interrupted': '轮次被中断',
  'skip.turn-max-tokens': '回答达到最大长度',
  'skip.turn-blocked': '轮次被阻止',
  'skip.turn-forked': '轮次已分叉',
  'skip.turn-unknown': '轮次以未知状态结束',
  'skip.unknown': '其他原因',
}

export const en = {
  // Shell
  panel: 'Topic Graph',
  headerAction: 'Open Topic Graph',
  title: 'Topic Graph',
  untitled: 'Untitled',
  loading: 'Loading…',
  retry: 'Retry',
  close: 'Close',
  more: 'More',
  confirm: 'Confirm',
  cancel: 'Cancel',
  save: 'Save',
  edit: 'Edit',
  delete: 'Delete',
  clearAll: 'Clear all data',
  clearAllConfirm:
    'Clear all topic graph data? Your original sessions are not deleted. This cannot be undone.',
  'confirm.removeData':
    'Remove the graph data for this session? The original session is not deleted, but this cannot be undone.',

  // Views
  'view.sessions': 'Session relations',
  'view.topics': 'Topic network',
  'view.list': 'List',
  'view.graph': 'Graph',

  // Graph canvas
  'graph.controls': 'Graph view controls',
  'graph.zoomIn': 'Zoom in',
  'graph.zoomOut': 'Zoom out',
  'graph.fit': 'Fit to view',
  'graph.zoomWheelHint': 'Scroll to zoom, drag to pan',

  // Search and filters
  searchPlaceholder: 'Search sessions, Q&A, or topics…',
  filters: 'Filters',
  'filter.session': 'Session',
  'filter.allSessions': 'All sessions',
  'filter.workspace': 'Workspace',
  'filter.allWorkspaces': 'All workspaces',
  'filter.noWorkspace': 'No workspace',
  'filter.archive': 'Archive',
  'archive.active': 'Active',
  'archive.archived': 'Archived',
  'archive.all': 'All',
  'filter.kind': 'Session type',
  'kind.all': 'All types',
  'kind.ordinary': 'Standard',
  'kind.subagent': 'Subagent',
  'kind.side': 'Side chat',
  'kind.rewind': 'Rewind',
  'filter.time': 'Time range',
  'time.all': 'All time',
  'time.7d': 'Last 7 days',
  'time.30d': 'Last 30 days',
  'time.90d': 'Last 90 days',
  relationTypes: 'Relation types',
  'edge.shared': 'Shared topics',
  'edge.explicit': 'Explicit link',
  'edge.manual': 'Manual link',
  searchUnavailable: 'Search is unavailable right now. Try again later.',
  searchMinLength: 'Type at least 2 characters to search original Q&A text too.',
  clearFilters: 'Clear filters',

  // Actions
  'action.updateSession': 'Update with model',
  'action.updateSessionHint':
    "Sends this session's question and final answer text, plus existing topic names, to the current model — no thinking, tools, or attachments.",
  'action.batchUpdate': 'Batch update…',
  'action.pause': 'Pause',
  'action.resume': 'Resume',
  'action.cancel': 'Cancel job',
  'action.retry': 'Retry',
  'action.useKeywordRetry': 'Retry with keyword extraction',
  'action.openSession': 'Open session',
  'action.openAndLocate': 'Open and locate',
  'action.expandOriginal': 'Show original',
  'action.collapseOriginal': 'Hide original',
  'action.addLink': 'Add link',
  'action.editLink': 'Edit link',
  'action.removeLink': 'Remove link',
  'action.ignoreRelation': 'Ignore relation',
  'action.restoreRelation': 'Restore relation',
  'action.removeData': 'Remove graph data',
  'action.exclude': 'Exclude session',
  'action.include': 'Include session',
  'action.renameTopic': 'Rename topic',
  'action.mergeTopic': 'Merge topic',
  'action.saveTopic': 'Save topic',

  // Empty states
  'empty.title': 'Nothing here yet',
  'empty.body': 'Use “Update with model” or “Batch update…” to extract Q&A, topics, and relations.',
  'empty.noQa': 'No usable Q&A found in this session.',
  'empty.noRelations': 'No related sessions yet.',
  'empty.noTopics': 'No topics yet.',
  'empty.noSessions': 'No sessions to show.',
  'empty.selectHint': 'Select an item in the list or graph to see details.',
  'empty.noMatches': 'No matching sessions',
  'empty.noMatchesBody': 'Try adjusting your search or filters.',
  'empty.clearSearchFilters': 'Clear search & filters',

  // Notices
  'notice.modelUnavailable': 'No model is available. Use keyword extraction or check your model settings.',
  'notice.locateFailed': 'Could not locate that turn in the session. The original Q&A is shown instead.',
  'notice.loadFailed': 'Failed to load the topic graph.',
  'notice.graphLimited':
    'This graph is too large to show in full; narrow it with search or filters.',

  // Job status and phases
  'job.title': 'Update progress',
  'job.progress': '{completed} / {total}',
  'job.succeeded': '{succeeded} succeeded',
  'job.failed': '{failed} failed',
  'job.paused': 'Paused',
  'job.pauseRequested': 'Pausing…',
  'job.cancelRequested': 'Cancelling…',
  'job.errors': 'Error details',
  'job.usage': 'Tokens: {total} (input {input}, cache read {cacheRead}, cache write {cacheWrite}, output {output})',
  'job.usageNoData': 'Tokens: not reported by this model or proxy',
  'job.dismiss': 'Dismiss job status',
  'job.status.running': 'Running',
  'job.status.paused': 'Paused',
  'job.status.done': 'Finished',
  'job.status.cancelled': 'Cancelled',
  'phase.idle': 'Idle',
  'phase.reading': 'Reading sessions',
  'phase.extracting': 'Extracting topics',
  'phase.saving': 'Saving results',
  'phase.paused': 'Paused',

  // Status, badges, provenance
  'status.success': 'Succeeded',
  'status.partial': 'Partially succeeded',
  'status.failed': 'Failed',
  'status.empty': 'No Q&A',
  'status.not-generated': 'Not extracted yet',
  'badge.stale': 'May be stale',
  'badge.excluded': 'Excluded',
  'badge.archived': 'Archived',
  'generated.model': 'Generated by model',
  'generated.keywords': 'Generated from keywords',
  'generated.unknown': 'Unknown source',
  truncated: 'Content truncated',

  // Inspector
  'inspector.details': 'Details',
  'inspector.sessionTitle': 'Session details',
  'inspector.topicTitle': 'Topic details',
  'inspector.relationTitle': 'Relation details',
  'label.workspace': 'Workspace',
  'label.kind': 'Type',
  'label.updated': 'Updated',
  'label.lastUsage': 'Last model update tokens',
  'label.lastUsageNoData': 'Not reported by this model or proxy',
  'label.created': 'Created',
  'label.status': 'Status',
  'label.topics': 'Topics',
  'label.relatedSessions': 'Related sessions',
  'label.qa': 'Q&A',
  'label.skipped': 'Skipped turns',
  'label.original': 'Original',
  'label.question': 'Question',
  'label.answer': 'Answer',
  'label.description': 'Description',
  'label.aliases': 'Aliases',
  'label.ignoredRelations': 'Ignored relations',
  'label.actions': 'Actions',
  'label.session': 'Session',
  'label.topic': 'Topic',
  'label.generatedWith': 'Generated with',
  'label.manual': 'Manual',
  'label.targetSession': 'Target session',
  'label.label': 'Label',
  'label.note': 'Note',
  'qa.noSummary': 'No summary',

  // Relations and explicit links
  'relation.target': 'Target',
  'relation.label': 'Label',
  'relation.note': 'Note',
  'relation.targetPlaceholder': 'Enter a session title or ID',
  'relation.chooseTarget': 'Choose a target session',
  'relation.evidence': 'Evidence',
  'relation.mergeWarning':
    'Merging moves all sessions, Q&A, and aliases from the source topic to the target. This cannot be undone.',
  'relation.mergeTarget': 'Merge into',
  'relation.noAliases': 'No aliases',
  'relation.descriptionEmpty': 'No description',
  'explicit.subagent': 'Subagent',
  'explicit.side': 'Side chat',
  'explicit.rewind': 'Rewind',
  'explicit.fork': 'Fork',
  'explicit.reference': 'Reference',
  'explicit.unknown': 'Other explicit link',
  'skipped.title': 'Skipped turns',
  'search.originalHits': 'Original search results',

  // Batch update
  'batch.title': 'Batch update',
  'batch.description': 'Choose the sessions to extract or update.',
  'batch.selectAllActive': 'Select unarchived',
  'batch.clear': 'Clear selection',
  'batch.mode': 'Extraction method',
  'batch.modeModel': 'Model extraction',
  'batch.modeKeywords': 'Keyword extraction',
  'batch.modeModelHint':
    'Uses the default model to understand each Q&A and group topics. Better quality, possibly slower. Only the question and final answer text plus existing topic names are sent — no thinking, tools, or attachments.',
  'batch.modeKeywordsHint':
    'Groups topics by keywords without calling a model. Faster, but coarser topics.',
  'batch.selected': '{count} sessions selected',
  'batch.confirm': 'Start update',
  'batch.empty': 'No sessions available to update.',
  'batch.modelLabel': 'Model',
  'batch.noModel': 'No model available',

  // Errors
  'error.generic': 'Something went wrong. Please try again.',
  'error.network': 'Could not reach the topic graph service. Check your connection and try again.',
  'error.forbidden': 'Only the local owner can use Topic Graph.',
  'error.notFound': 'The requested session or data was not found. It may have been removed.',
  'error.inputInvalid': 'The input is invalid. Check it and try again.',
  'error.modelUnavailable': 'No model is available. Use keyword extraction or check your model settings.',
  'error.jobRunning': 'An update job is already running. Wait for it to finish or cancel it first.',
  'error.jobNotActive': 'There is no active update job to pause, resume, or cancel.',
  'error.sessionUnavailable': 'That session could not be read. Make sure it still exists.',
  'error.conflict': 'The data changed in the meantime. Refresh and try again.',
  'error.internal': 'The topic graph service hit an internal error. Try again later.',

  // Skipped turn reasons
  'skip.in-progress': 'The answer is still in progress',
  'skip.no-question': 'No user question',
  'skip.no-final-answer': 'No final answer',
  'skip.turn-error': 'The turn ended with an error',
  'skip.turn-aborted': 'The turn was aborted',
  'skip.turn-failed': 'The turn failed',
  'skip.turn-interrupted': 'The turn was interrupted',
  'skip.turn-max-tokens': 'The answer reached the maximum length',
  'skip.turn-blocked': 'The turn was blocked',
  'skip.turn-forked': 'The turn was forked',
  'skip.turn-unknown': 'The turn ended with an unknown status',
  'skip.unknown': 'Other reason',
}

const PLACEHOLDER = /\{([A-Za-z0-9_.-]+)\}/g

function lookup(dictionary, key) {
  return Object.hasOwn(dictionary, key) ? dictionary[key] : undefined
}

/**
 * Interpolate `{name}` placeholders from `vars`. Only string, number, and
 * boolean values are substituted; a missing variable or a value of any other
 * type keeps the placeholder unchanged.
 */
function interpolate(template, vars) {
  if (!vars || typeof vars !== 'object' || template.indexOf('{') === -1) return template
  return template.replace(PLACEHOLDER, (placeholder, name) => {
    if (!Object.hasOwn(vars, name)) return placeholder
    const value = vars[name]
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value)
    }
    return placeholder
  })
}

/**
 * Build a translator for the active locale id. Anything starting with `zh`
 * (case-insensitive) selects Chinese; every other value, including
 * null/undefined, uses English. A key missing from the selected dictionary
 * falls back to English and finally to the key itself. Placeholders are
 * interpolated with `vars`.
 */
export function makeT(active) {
  const useZh = typeof active === 'string' && active.toLowerCase().startsWith('zh')
  const primary = useZh ? zh : en
  return function t(key, vars = {}) {
    const name = typeof key === 'string' ? key : String(key)
    let template = lookup(primary, name)
    if (template === undefined) template = lookup(en, name)
    if (template === undefined) return name
    return interpolate(template, vars)
  }
}

// Host RPC failure codes (without the `topic-graph/` transport prefix) mapped
// to localized UI copy. Raw Host messages are never shown to the user.
const ERROR_KEYS = new Map([
  ['forbidden', 'error.forbidden'],
  ['not-found', 'error.notFound'],
  ['input/invalid', 'error.inputInvalid'],
  ['model/unavailable', 'error.modelUnavailable'],
  ['job/running', 'error.jobRunning'],
  ['job/not-active', 'error.jobNotActive'],
  ['session/unavailable', 'error.sessionUnavailable'],
  ['conflict', 'error.conflict'],
  ['internal', 'error.internal'],
])

/**
 * Choose a localized message for a transport/RPC error. A missing code means
 * the request never reached the Host (network/transport/JS failure); an
 * unknown code is reported generically so raw server text never leaks into the
 * UI.
 */
export function messageForError(t, error) {
  if (!error || typeof error !== 'object') return t('error.generic')
  const rawCode = error.code
  if (rawCode === undefined || rawCode === null || rawCode === '') return t('error.network')
  if (typeof rawCode !== 'string') return t('error.generic')
  const code = rawCode.startsWith('topic-graph/')
    ? rawCode.slice('topic-graph/'.length)
    : rawCode
  const key = ERROR_KEYS.get(code)
  return t(key === undefined ? 'error.generic' : key)
}
