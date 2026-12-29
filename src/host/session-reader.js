import { createHash } from 'node:crypto'

const SESSION_REFERENCE_PREFIX = 'dsh-session:'
const SESSION_REFERENCE_RE = /@\[((?:\\.|[^\\\]])*)\]\((dsh-session:[^\s)]*)\)|(dsh-session:[A-Za-z0-9_-]+)/gu
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
const PARENT_KINDS = new Map([
  ['subagent', 'subagent'],
  ['side', 'side'],
  ['rewind', 'rewind'],
])

export function textOfBlocks(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') continue
    const text = block.text.trim()
    if (text) parts.push(text)
  }
  return parts.join('\n')
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function qaId(sessionId, turn) {
  return `${sessionId}#${turn}`
}

export function parseSessionQAs(snapshot) {
  const session = snapshot?.session ?? {}
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  const sessionId = session.id
  const turns = new Map()
  let currentTurn = null

  const turnRecord = turn => {
    let record = turns.get(turn)
    if (!record) {
      record = {
        turn,
        end: null,
        userMessages: [],
        assistantMessages: [],
        lastAssistantMessageId: null,
      }
      turns.set(turn, record)
    }
    return record
  }

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const data = event.data
    switch (event.type) {
      case 'turn/start': {
        const turn = data?.turn
        if (turn === undefined || turn === null) break
        currentTurn = turn
        turnRecord(turn)
        break
      }
      case 'turn/end': {
        const turn = data?.turn
        if (turn === undefined || turn === null) break
        turnRecord(turn).end = { seq: event.seq, reason: data?.reason?.kind }
        break
      }
      case 'user/message': {
        if (currentTurn === null) break
        if (data?.source?.kind !== 'user') break
        const text = textOfBlocks(data?.content)
        if (!text) break
        turnRecord(currentTurn).userMessages.push({
          id: data?.id ?? null,
          seq: event.seq,
          text,
        })
        break
      }
      case 'assistant/message': {
        const turn = data?.turn
        if (turn === undefined || turn === null) break
        const record = turnRecord(turn)
        const id = data?.message?.id ?? null
        record.assistantMessages.push({
          id,
          seq: event.seq,
          text: textOfBlocks(data?.message?.content),
          interrupted: data?.interrupted === true,
        })
        record.lastAssistantMessageId = id
        break
      }
      default:
        break
    }
  }

  const qas = []
  const skipped = []

  for (const record of turns.values()) {
    const questionMessageIds = record.userMessages.map(message => message.id)
    const answerMessageId = record.lastAssistantMessageId

    if (!record.end) {
      skipped.push({ turn: record.turn, reason: 'in-progress', questionMessageIds, answerMessageId })
      continue
    }
    if (record.end.reason !== 'completed') {
      skipped.push({
        turn: record.turn,
        reason: `turn-${record.end.reason ?? 'unknown'}`,
        questionMessageIds,
        answerMessageId,
      })
      continue
    }
    if (record.userMessages.length === 0) {
      skipped.push({ turn: record.turn, reason: 'no-question', questionMessageIds, answerMessageId })
      continue
    }

    let finalAnswer = null
    for (const message of record.assistantMessages) {
      if (message.text && message.interrupted !== true) finalAnswer = message
    }
    if (!finalAnswer) {
      skipped.push({ turn: record.turn, reason: 'no-final-answer', questionMessageIds, answerMessageId })
      continue
    }

    const questionText = record.userMessages.map(message => message.text).join('\n\n')
    const answerText = finalAnswer.text
    qas.push({
      id: qaId(sessionId, record.turn),
      turn: record.turn,
      questionText,
      answerText,
      questionMessageIds,
      questionSeqs: record.userMessages.map(message => message.seq),
      answerMessageId: finalAnswer.id,
      answerSeq: finalAnswer.seq,
      contentHash: sha256(JSON.stringify({ questionText, answerText })),
    })
  }

  return {
    sessionId,
    qas,
    skipped,
    sourceFingerprint: fingerprintSession(snapshot),
    sourceEventCount: events.length,
    sourceLastSeq: events.length > 0 ? (events[events.length - 1]?.seq ?? -1) : -1,
  }
}

export function fingerprintSession(snapshot) {
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  const entries = []

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const data = event.data
    switch (event.type) {
      case 'turn/start':
        entries.push([event.type, event.seq ?? null, data?.turn ?? null])
        break
      case 'turn/end':
        entries.push([event.type, event.seq ?? null, data?.turn ?? null, data?.reason?.kind ?? null])
        break
      case 'user/message':
        if (data?.source?.kind !== 'user') break
        entries.push([
          event.type,
          event.seq ?? null,
          data?.id ?? null,
          data.source.kind,
          textOfBlocks(data?.content),
        ])
        break
      case 'assistant/message':
        entries.push([
          event.type,
          event.seq ?? null,
          data?.turn ?? null,
          data?.step ?? null,
          data?.message?.id ?? null,
          data?.interrupted === true,
          textOfBlocks(data?.message?.content),
        ])
        break
      default:
        break
    }
  }

  return sha256(JSON.stringify(entries))
}

export function encodeSessionReferenceUri(sessionId) {
  return `${SESSION_REFERENCE_PREFIX}${Buffer.from(JSON.stringify(sessionId), 'utf8').toString('base64url')}`
}

export function decodeSessionReferenceUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(SESSION_REFERENCE_PREFIX)) return null
  const payload = uri.slice(SESSION_REFERENCE_PREFIX.length)
  if (!BASE64URL_RE.test(payload)) return null

  let decoded
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof decoded !== 'string') return null
  if (encodeSessionReferenceUri(decoded) !== uri) return null
  return decoded
}

export function sessionReferencesIn(text) {
  if (typeof text !== 'string' || !text.includes(SESSION_REFERENCE_PREFIX)) return []
  const ids = []
  const seen = new Set()
  for (const match of text.matchAll(SESSION_REFERENCE_RE)) {
    const uri = match[2] ?? match[3]
    const id = decodeSessionReferenceUri(uri)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

export function extractExplicitRelations(snapshot, knownSessionIds) {
  const session = snapshot?.session ?? {}
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  const sessionId = session.id
  const known = knownSessionIds instanceof Set ? knownSessionIds : new Set(knownSessionIds ?? [])
  const edges = []

  const parentSession = session.parentSession
  if (
    typeof parentSession === 'string' &&
    parentSession.length > 0 &&
    parentSession !== sessionId &&
    known.has(parentSession)
  ) {
    const origin = session.origin ?? null
    const kind = PARENT_KINDS.get(origin) ?? 'fork'
    edges.push({
      id: `explicit:${kind}:${parentSession}->${sessionId}:header.parentSession`,
      type: 'explicit',
      kind,
      from: parentSession,
      to: sessionId,
      evidence: {
        source: 'header',
        field: 'parentSession',
        parentSession,
        origin,
        kind,
        seq: null,
      },
    })
  }

  for (const event of events) {
    if (!event || event.type !== 'user/message') continue
    const data = event.data
    if (data?.source?.kind !== 'user') continue
    const text = textOfBlocks(data?.content)
    if (!text) continue
    for (const target of sessionReferencesIn(text)) {
      if (!target || target === sessionId || !known.has(target)) continue
      edges.push({
        id: `explicit:reference:${sessionId}->${target}:${event.seq}`,
        type: 'explicit',
        kind: 'reference',
        from: sessionId,
        to: target,
        evidence: {
          source: 'message',
          field: 'user/message',
          kind: 'reference',
          messageId: data?.id ?? null,
          seq: event.seq,
          uri: encodeSessionReferenceUri(target),
          target,
        },
      })
    }
  }

  return edges
}
