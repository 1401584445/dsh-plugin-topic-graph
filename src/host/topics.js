import { randomUUID } from 'node:crypto'

export const TOPIC_NAME_MAX = 60
export const TOPIC_DESCRIPTION_MAX = 240

// Only letters, digits and the topic-significant symbols `+ # - _` survive;
// every other separator or punctuation mark becomes a space so tokens never merge.
const TOPIC_KEY_SEPARATORS_RE = /[^\p{L}\p{N}+#_-]+/gu
const WHITESPACE_RE = /\s+/g

// Truncates by Unicode code point so surrogate pairs (emoji, astral letters)
// are never split into lone surrogates.
export function truncateText(value, max) {
  const limit = Math.max(0, Math.floor(max))
  return Array.from(String(value ?? '')).slice(0, limit).join('')
}

export function normalizeTopicName(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(TOPIC_KEY_SEPARATORS_RE, ' ')
    .trim()
}

export function cleanTopicName(name) {
  const collapsed = String(name ?? '').replace(WHITESPACE_RE, ' ').trim()
  return truncateText(collapsed, TOPIC_NAME_MAX).trim()
}

export function buildTopicIndex(topics) {
  const index = new Map()
  if (!topics || typeof topics !== 'object') return index
  for (const topic of Object.values(topics)) {
    if (!topic || typeof topic !== 'object' || topic.id === undefined) continue
    const names = [topic.name, topic.key, ...(Array.isArray(topic.aliases) ? topic.aliases : [])]
    for (const raw of names) {
      if (typeof raw !== 'string') continue
      const key = normalizeTopicName(raw)
      if (key && !index.has(key)) index.set(key, topic.id)
    }
  }
  return index
}

export function resolveTopic(topics, rawName, options = {}) {
  const {
    description = '',
    now = Date.now(),
    makeId = () => `topic:${randomUUID()}`,
  } = options ?? {}

  const name = cleanTopicName(rawName)
  const key = normalizeTopicName(name)
  if (!key) return null

  const existingId = buildTopicIndex(topics).get(key)
  if (existingId !== undefined) {
    const entry = findTopicEntry(topics, existingId)
    if (entry) {
      const existing = entry[1]
      const incoming = clampDescription(description)
      const hasDescription =
        typeof existing.description === 'string' && existing.description.trim() !== ''
      if (incoming && !hasDescription) {
        existing.description = incoming
        existing.updatedAt = now
      }
      return existingId
    }
  }

  const id = makeId()
  topics[id] = {
    id,
    name,
    key,
    aliases: [],
    description: clampDescription(description),
    createdAt: now,
    updatedAt: now,
  }
  return id
}

export function renameTopic(topics, topicId, rawName, description, options = {}) {
  const { now = Date.now() } = options ?? {}
  const entry = findTopicEntry(topics, topicId)
  if (!entry) throw new Error('话题不存在')

  const topic = entry[1]
  const name = cleanTopicName(rawName)
  const key = normalizeTopicName(name)
  if (!key) throw new Error('话题名称不能为空')

  const owner = buildTopicIndex(topics).get(key)
  if (owner !== undefined && owner !== topicId && owner !== topic.id) {
    throw new Error('该话题已存在，请改为合并话题')
  }

  const oldName = typeof topic.name === 'string' ? topic.name : ''
  const oldKey = normalizeTopicName(oldName)
  const aliases = []
  const seen = new Set([key])
  const addAlias = value => {
    if (typeof value !== 'string') return
    const aliasKey = normalizeTopicName(value)
    if (!aliasKey || seen.has(aliasKey)) return
    seen.add(aliasKey)
    aliases.push(value)
  }

  for (const alias of Array.isArray(topic.aliases) ? topic.aliases : []) addAlias(alias)
  // A spelling that normalizes to the new name is not a distinct alias.
  if (oldKey && oldKey !== key) addAlias(oldName)

  topic.name = name
  topic.key = key
  topic.aliases = aliases
  if (typeof description === 'string') topic.description = clampDescription(description)
  topic.updatedAt = now
  return topic
}

export function mergeTopics(topics, sourceTopicId, targetTopicId, now = Date.now()) {
  const sourceEntry = findTopicEntry(topics, sourceTopicId)
  const targetEntry = findTopicEntry(topics, targetTopicId)
  if (!sourceEntry) throw new Error('源话题不存在')
  if (!targetEntry) throw new Error('目标话题不存在')
  if (sourceTopicId === targetTopicId || sourceEntry[1] === targetEntry[1]) {
    throw new Error('不能将话题合并到自身')
  }

  const [sourceKey, source] = sourceEntry
  const [, target] = targetEntry
  const takenKeys = new Set()
  const aliases = []
  const addAlias = value => {
    if (typeof value !== 'string') return
    const aliasKey = normalizeTopicName(value)
    if (!aliasKey || takenKeys.has(aliasKey)) return
    takenKeys.add(aliasKey)
    aliases.push(value)
  }

  // The target's current name and key always win over any incoming alias.
  for (const raw of [target.name, target.key]) {
    const key = normalizeTopicName(raw)
    if (key) takenKeys.add(key)
  }
  for (const alias of Array.isArray(target.aliases) ? target.aliases : []) addAlias(alias)
  addAlias(source.name)
  for (const alias of Array.isArray(source.aliases) ? source.aliases : []) addAlias(alias)

  target.aliases = aliases
  target.updatedAt = now
  delete topics[sourceKey]
  return targetTopicId
}

export function selectVocabulary(topics, limit = 120) {
  if (!topics || typeof topics !== 'object') return []
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 120
  if (max === 0) return []
  return Object.values(topics)
    .filter(topic => topic && typeof topic === 'object' && typeof topic.name === 'string' && topic.name !== '')
    .sort((a, b) => {
      const updatedA = Number.isFinite(a.updatedAt) ? a.updatedAt : 0
      const updatedB = Number.isFinite(b.updatedAt) ? b.updatedAt : 0
      if (updatedA !== updatedB) return updatedB - updatedA
      if (a.name === b.name) return 0
      return a.name < b.name ? -1 : 1
    })
    .slice(0, max)
    .map(topic => topic.name)
}

function clampDescription(value) {
  if (typeof value !== 'string') return ''
  return truncateText(value.trim(), TOPIC_DESCRIPTION_MAX).trim()
}

// Topics are normally keyed by id, but lookup by topic.id keeps these helpers
// correct for callers that store them under a different key.
function findTopicEntry(topics, topicId) {
  if (!topics || typeof topics !== 'object') return null
  if (topicId === undefined || topicId === null) return null
  if (Object.hasOwn(topics, topicId)) {
    const topic = topics[topicId]
    return topic && typeof topic === 'object' ? [topicId, topic] : null
  }
  for (const [key, topic] of Object.entries(topics)) {
    if (topic && typeof topic === 'object' && topic.id === topicId) return [key, topic]
  }
  return null
}
