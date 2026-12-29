import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeSessionReferenceUri,
  encodeSessionReferenceUri,
  extractExplicitRelations,
  fingerprintSession,
  parseSessionQAs,
  sessionReferencesIn,
  sha256,
  textOfBlocks,
} from '../src/host/session-reader.js'

const at = (seq, type, data) => ({ seq, time: 1700000000000 + seq, type, data })

const userMessage = (seq, id, text, sourceKind = 'user') =>
  at(seq, 'user/message', { id, source: { kind: sourceKind }, content: [{ type: 'text', text }] })

const assistantMessage = (seq, turn, id, content, extra = {}) =>
  at(seq, 'assistant/message', {
    turn,
    step: 1,
    message: { id, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content },
    ...extra,
  })

test('textOfBlocks keeps only trimmed text blocks and sha256 hashes bytes', () => {
  assert.equal(textOfBlocks(null), '')
  assert.equal(textOfBlocks(undefined), '')
  assert.equal(textOfBlocks('plain text'), '')
  assert.equal(textOfBlocks([]), '')
  assert.equal(
    textOfBlocks([
      { type: 'reasoning', text: '隐藏思考' },
      { type: 'text', text: '  第一段  ' },
      { type: 'tool-call', text: '工具调用' },
      { type: 'image', text: '图片说明' },
      { type: 'text', text: '   ' },
      { type: 'text', text: '第二段' },
    ]),
    '第一段\n第二段',
  )
  assert.equal(
    sha256('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})

test('session reference URIs round-trip and reject non-canonical encodings', () => {
  assert.equal(encodeSessionReferenceUri('s9'), 'dsh-session:InM5Ig')
  for (const id of ['s9', '', 'alpha-beta_1', '会话 /?#%"']) {
    const uri = encodeSessionReferenceUri(id)
    assert.ok(uri.startsWith('dsh-session:'))
    assert.equal(decodeSessionReferenceUri(uri), id)
  }

  const uriOf = value => `dsh-session:${Buffer.from(value, 'utf8').toString('base64url')}`
  const invalid = [
    undefined,
    null,
    42,
    '',
    's9',
    'dsh-session:',
    'DSH-SESSION:InM5Ig',
    'dsh-session:InM5Ig=',
    'dsh-session:InM5Ih',
    'dsh-session:InM5Ig+',
    'dsh-session:!!!!',
    ' dsh-session:InM5Ig',
    'dsh-session:InM5Ig ',
    uriOf('s9'),
    uriOf('null'),
    uriOf('42'),
    uriOf('"\\u0073\\u0039"'),
  ]
  for (const uri of invalid) {
    assert.equal(decodeSessionReferenceUri(uri), null, `expected invalid: ${String(uri)}`)
  }
  const bytesPayload = Buffer.from('"s9"', 'utf8').toString('base64url')
  assert.equal(decodeSessionReferenceUri(`dsh-session:${bytesPayload}`), 's9')
})

test('sessionReferencesIn reads canonical markdown and bare references in order', () => {
  const alpha = encodeSessionReferenceUri('alpha')
  const beta = encodeSessionReferenceUri('beta')
  const text = [
    `先看 @[旧会话](${alpha})，再看 ${beta}，重复 ${alpha}，`,
    '坏引用 @[x](dsh-session:not-json) 和 dsh-session:InM5Ih，',
    `还有 @[a\\]b](${beta}) 以及裸引用 dsh-session:InM5Ig。`,
  ].join('')
  assert.deepEqual(sessionReferencesIn(text), ['alpha', 'beta', 's9'])
  assert.deepEqual(sessionReferencesIn(`@[x](dsh-session:InM5Ih) dsh-session:InM5Ig`), ['s9'])
  assert.deepEqual(sessionReferencesIn(''), [])
  assert.deepEqual(sessionReferencesIn(null), [])
  assert.deepEqual(sessionReferencesIn('没有引用'), [])
})

test('completed turn keeps only user and final text', () => {
  const snapshot = {
    session: { id: 's1', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      at(0, 'turn/start', { turn: 1 }),
      at(1, 'user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '如何配置 Docker 网络？' }] }),
      at(2, 'assistant/message', { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'reasoning', text: '隐藏思考' }, { type: 'text', text: '使用 bridge 网络。' }] } }),
      at(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ],
  }
  const parsed = parseSessionQAs(snapshot)
  assert.equal(parsed.qas.length, 1)
  assert.equal(parsed.qas[0].id, 's1#1')
  assert.equal(parsed.qas[0].answerText, '使用 bridge 网络。')
  assert.equal(parsed.qas[0].questionMessageIds[0], 'u1')
  assert.equal(parsed.qas[0].answerMessageId, 'a1')
  assert.ok(!JSON.stringify(parsed.qas[0]).includes('隐藏思考'))
})

test('unfinished and failed turns are skipped, not extracted', () => {
  const snapshot = {
    session: { id: 's2', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      at(0, 'turn/start', { turn: 1 }),
      at(1, 'user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '未完成' }] }),
      at(2, 'turn/start', { turn: 2 }),
      at(3, 'user/message', { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: '失败' }] }),
      at(4, 'assistant/message', { turn: 2, step: 1, message: { id: 'a2', content: [{ type: 'text', text: '部分回答' }] } }),
      at(5, 'turn/end', { turn: 2, reason: { kind: 'error' } }),
    ],
  }
  const parsed = parseSessionQAs(snapshot)
  assert.equal(parsed.qas.length, 0)
  assert.deepEqual(parsed.skipped.map(s => s.reason), ['in-progress', 'turn-error'])
})

test('fingerprint changes on answer change but not on title event', () => {
  const base = { session: { id: 's3', createdAt: 1, isSeeded: false, version: 4 }, events: [
    at(0, 'turn/start', { turn: 1 }),
    at(1, 'user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '问题' }] }),
    at(2, 'assistant/message', { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'text', text: '回答 A' }] } }),
    at(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ] }
  const same = structuredClone(base)
  same.events.push({ seq: 4, time: 1, type: 'session/title', data: { title: 'X' } })
  assert.equal(fingerprintSession(base), fingerprintSession(same))
  const changed = structuredClone(base)
  changed.events[2].data.message.content[0].text = '回答 B'
  assert.notEqual(fingerprintSession(base), fingerprintSession(changed))
})

test('explicit relations use parentSession and session-reference URIs only', () => {
  const ref = encodeSessionReferenceUri('s9')
  const missing = encodeSessionReferenceUri('missing')
  const snapshot = {
    session: { id: 'child', parentSession: 'parent', origin: 'subagent', isSeeded: false, version: 4 },
    events: [at(0, 'user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: `参考 ${ref} 和 ${missing}` }] })],
  }
  const edges = extractExplicitRelations(snapshot, new Set(['parent', 's9', 'child']))
  assert.ok(edges.some(e => e.kind === 'subagent' && e.from === 'parent' && e.to === 'child'))
  assert.ok(edges.some(e => e.kind === 'reference' && e.from === 'child' && e.to === 's9'))
  assert.ok(!edges.some(e => e.to === 'missing'))
})

test('mid-turn steering joins user text while runtime context and non-text blocks are excluded', () => {
  const snapshot = {
    session: { id: 's4', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      userMessage(0, 'u0', '任何 turn/start 之前的消息都应忽略'),
      at(1, 'turn/start', { turn: 1 }),
      at(2, 'user/message', {
        id: 'u1',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: ' 主问题 ' },
          { type: 'reasoning', text: '用户消息里的思考不应进入问题' },
          { type: 'file', text: '附件不应进入问题' },
        ],
      }),
      userMessage(3, 'ctx', '运行时上下文不应进入问题', 'runtime-context'),
      at(4, 'assistant/message', {
        turn: 1,
        step: 1,
        message: {
          id: 'a1',
          content: [
            { type: 'text', text: ' 先确认一下 ' },
            { type: 'tool-call', text: '{"cmd":"rm -rf"}' },
          ],
        },
      }),
      at(5, 'user/message', {
        id: 'u2',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: '补充引导一' },
          { type: 'text', text: '  ' },
          { type: 'text', text: '补充引导二' },
        ],
      }),
      at(6, 'assistant/message', {
        turn: 1,
        step: 1,
        message: {
          id: 'a2',
          content: [
            { type: 'reasoning', text: '隐藏思考' },
            { type: 'text', text: ' 最终答复一 ' },
            { type: 'image', text: '图片不应进入答复' },
            { type: 'text', text: '最终答复二' },
          ],
        },
      }),
      at(7, 'assistant/message', {
        turn: 1,
        step: 1,
        message: { id: 'a3', content: [{ type: 'text', text: '被打断的答复' }] },
        interrupted: true,
      }),
      at(8, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ],
  }
  const parsed = parseSessionQAs(snapshot)
  assert.equal(parsed.sessionId, 's4')
  assert.equal(parsed.qas.length, 1)
  assert.deepEqual(parsed.skipped, [])
  const qa = parsed.qas[0]
  assert.equal(qa.id, 's4#1')
  assert.equal(qa.turn, 1)
  assert.equal(qa.questionText, '主问题\n\n补充引导一\n补充引导二')
  assert.deepEqual(qa.questionMessageIds, ['u1', 'u2'])
  assert.deepEqual(qa.questionSeqs, [2, 5])
  assert.equal(qa.answerText, '最终答复一\n最终答复二')
  assert.equal(qa.answerMessageId, 'a2')
  assert.equal(qa.answerSeq, 6)
  const serialized = JSON.stringify(qa)
  for (const excluded of ['隐藏思考', '运行时上下文', '被打断的答复', '任何 turn/start', '工具调用', 'rm -rf', '图片不应']) {
    assert.ok(!serialized.includes(excluded), `QA leaked excluded text: ${excluded}`)
  }
  assert.equal(parsed.sourceFingerprint, fingerprintSession(snapshot))
  assert.match(parsed.sourceFingerprint, /^[a-f0-9]{64}$/)
  assert.equal(parsed.sourceEventCount, snapshot.events.length)
  assert.equal(parsed.sourceLastSeq, 8)
  assert.equal(qa.contentHash, sha256(JSON.stringify({ questionText: qa.questionText, answerText: qa.answerText })))
  assert.match(qa.contentHash, /^[a-f0-9]{64}$/)

  const changed = structuredClone(snapshot)
  changed.events[6].data.message.content[3].text = '最终答复二（修改）'
  assert.notEqual(parseSessionQAs(changed).qas[0].contentHash, qa.contentHash)
})

test('completed turn without a qualifying final assistant answer is skipped', () => {
  const snapshot = {
    session: { id: 's5', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      at(0, 'turn/start', { turn: 1 }),
      userMessage(1, 'u1', '只有思考没有文本'),
      assistantMessage(2, 1, 'a1', [{ type: 'reasoning', text: '只有思考' }]),
      at(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
      at(4, 'turn/start', { turn: 2 }),
      userMessage(5, 'u2', '被打断的回答'),
      assistantMessage(6, 2, 'a2', '中断前文本', { interrupted: true }),
      at(7, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
      at(8, 'turn/start', { turn: 3 }),
      userMessage(9, 'u3', '完全没有回复'),
      at(10, 'turn/end', { turn: 3, reason: { kind: 'completed' } }),
    ],
  }
  const parsed = parseSessionQAs(snapshot)
  assert.deepEqual(parsed.qas, [])
  assert.deepEqual(parsed.skipped, [
    { turn: 1, reason: 'no-final-answer', questionMessageIds: ['u1'], answerMessageId: 'a1' },
    { turn: 2, reason: 'no-final-answer', questionMessageIds: ['u2'], answerMessageId: 'a2' },
    { turn: 3, reason: 'no-final-answer', questionMessageIds: ['u3'], answerMessageId: null },
  ])
})

test('skipped reasons follow the required priority order', () => {
  const snapshot = {
    session: { id: 's6', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      at(0, 'turn/start', { turn: 1 }),
      at(1, 'turn/start', { turn: 2 }),
      userMessage(2, 'ctx2', '运行时上下文不算提问', 'runtime-context'),
      at(3, 'user/message', { id: 'empty2', source: { kind: 'user' }, content: [{ type: 'image', text: '只有图片' }] }),
      at(4, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
      at(5, 'turn/start', { turn: 3 }),
      at(6, 'turn/end', { turn: 3, reason: { kind: 'cancelled' } }),
      at(7, 'turn/start', { turn: 4 }),
      userMessage(8, 'u4', '只有空文本答复'),
      assistantMessage(9, 4, 'a4', '   \n  '),
      at(10, 'turn/end', { turn: 4, reason: { kind: 'completed' } }),
      at(11, 'turn/end', { turn: 5, reason: { kind: 'error' } }),
    ],
  }
  const parsed = parseSessionQAs(snapshot)
  assert.deepEqual(parsed.qas, [])
  assert.deepEqual(parsed.skipped.map(s => s.turn), [1, 2, 3, 4, 5])
  assert.deepEqual(parsed.skipped.map(s => s.reason), [
    'in-progress',
    'no-question',
    'turn-cancelled',
    'no-final-answer',
    'turn-error',
  ])
  assert.deepEqual(parsed.skipped.map(s => s.questionMessageIds), [[], [], [], ['u4'], []])
  assert.deepEqual(parsed.skipped.map(s => s.answerMessageId), [null, null, null, 'a4', null])
  for (const skipped of parsed.skipped) {
    assert.deepEqual(Object.keys(skipped).sort(), ['answerMessageId', 'questionMessageIds', 'reason', 'turn'])
  }
})

test('empty logs and turns created lazily from assistant or end events are handled', () => {
  const empty = { session: { id: 'empty', createdAt: 1, isSeeded: false, version: 4 }, events: [] }
  const parsedEmpty = parseSessionQAs(empty)
  assert.equal(parsedEmpty.sessionId, 'empty')
  assert.deepEqual(parsedEmpty.qas, [])
  assert.deepEqual(parsedEmpty.skipped, [])
  assert.equal(parsedEmpty.sourceEventCount, 0)
  assert.equal(parsedEmpty.sourceLastSeq, -1)
  assert.equal(parsedEmpty.sourceFingerprint, fingerprintSession(empty))
  assert.match(parsedEmpty.sourceFingerprint, /^[a-f0-9]{64}$/)

  const orphan = {
    session: { id: 'orphan', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      assistantMessage(0, 7, 'a7', '无 turn/start 的答复'),
      at(1, 'turn/end', { turn: 7, reason: { kind: 'completed' } }),
      at(2, 'turn/start', { turn: 8 }),
    ],
  }
  const parsed = parseSessionQAs(orphan)
  assert.deepEqual(parsed.qas, [])
  assert.deepEqual(parsed.skipped, [
    { turn: 7, reason: 'no-question', questionMessageIds: [], answerMessageId: 'a7' },
    { turn: 8, reason: 'in-progress', questionMessageIds: [], answerMessageId: null },
  ])
})

test('fingerprint tracks Q&A-affecting fields but ignores runtime context and unrelated events', () => {
  const base = {
    session: { id: 's7', title: '原标题', createdAt: 1, isSeeded: false, version: 4 },
    events: [
      at(0, 'turn/start', { turn: 1 }),
      at(1, 'user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '问题' }] }),
      at(2, 'assistant/message', { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'reasoning', text: '思考变化不应影响文本' }, { type: 'text', text: '回答 A' }] } }),
      at(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
      at(4, 'user/message', { id: 'pre', source: { kind: 'user' }, content: [{ type: 'text', text: '无 turn 的用户消息仍被指纹覆盖' }] }),
    ],
  }
  const fp = fingerprintSession(base)
  assert.match(fp, /^[a-f0-9]{64}$/)
  assert.equal(fingerprintSession(structuredClone(base)), fp)

  const noisy = structuredClone(base)
  noisy.session.title = '新标题'
  noisy.session.origin = 'side'
  noisy.events.push(
    { seq: 5, time: 2, type: 'session/title', data: { title: '标题事件不算问答' } },
    { seq: 6, time: 2, type: 'session/updated', data: { anything: true } },
    userMessage(7, 'ctx', '运行时上下文不应影响指纹', 'runtime-context'),
  )
  assert.equal(fingerprintSession(noisy), fp)

  const reasoningChanged = structuredClone(base)
  reasoningChanged.events[2].data.message.content[0].text = '思考变了'
  assert.equal(fingerprintSession(reasoningChanged), fp)

  const variants = [
    snapshot => { snapshot.events[1].data.content[0].text = '问题 B' },
    snapshot => { snapshot.events[2].data.message.content[1].text = '回答 B' },
    snapshot => { snapshot.events[2].data.interrupted = true },
    snapshot => { snapshot.events[2].data.step = 2 },
    snapshot => { snapshot.events[2].data.message.id = 'a2' },
    snapshot => { snapshot.events[3].data.reason.kind = 'error' },
    snapshot => { snapshot.events[3].seq = 30 },
    snapshot => { snapshot.events[0].data.turn = 2 },
    snapshot => { snapshot.events[0].seq = 10 },
    snapshot => { snapshot.events[1].data.id = 'u2' },
    snapshot => { snapshot.events[1].seq = 11 },
    snapshot => { snapshot.events[2].seq = 22 },
    snapshot => { snapshot.events[2].data.turn = 2 },
    snapshot => { snapshot.events[3].data.turn = 2 },
    snapshot => { snapshot.events[4].data.content[0].text = '无 turn 文本变化' },
    snapshot => { snapshot.events.push(at(5, 'turn/start', { turn: 2 })) },
  ]
  for (const mutate of variants) {
    const changed = structuredClone(base)
    mutate(changed)
    assert.notEqual(fingerprintSession(changed), fp, mutate.toString())
  }
})

test('parent relations map origin to kind and ignore unknown or self parents', () => {
  const cases = [
    ['subagent', 'subagent'],
    ['side', 'side'],
    ['rewind', 'rewind'],
    [undefined, 'fork'],
    ['fork', 'fork'],
    ['something-else', 'fork'],
  ]
  for (const [origin, expectedKind] of cases) {
    const session = { id: 'child', parentSession: 'parent', isSeeded: false, version: 4 }
    if (origin !== undefined) session.origin = origin
    const edges = extractExplicitRelations({ session, events: [] }, ['parent', 'child'])
    assert.equal(edges.length, 1, `origin=${origin}`)
    const [edge] = edges
    assert.deepEqual(Object.keys(edge).sort(), ['evidence', 'from', 'id', 'kind', 'to', 'type'])
    assert.equal(edge.type, 'explicit')
    assert.equal(edge.kind, expectedKind)
    assert.equal(edge.from, 'parent')
    assert.equal(edge.to, 'child')
    assert.equal(edge.evidence.seq, null)
    assert.match(edge.evidence.field, /parentSession/)
    assert.equal(edge.evidence.parentSession, 'parent')
    assert.equal(edge.evidence.origin, origin ?? null)
    assert.equal(edge.evidence.kind, expectedKind)
  }

  const unknownParent = extractExplicitRelations(
    { session: { id: 'child', parentSession: 'ghost', origin: 'subagent' }, events: [] },
    new Set(['child']),
  )
  assert.deepEqual(unknownParent, [])

  const selfParent = extractExplicitRelations(
    { session: { id: 'child', parentSession: 'child' }, events: [] },
    new Set(['child']),
  )
  assert.deepEqual(selfParent, [])

  const noParent = extractExplicitRelations(
    { session: { id: 'child', origin: 'subagent' }, events: [] },
    new Set(['parent', 'child']),
  )
  assert.deepEqual(noParent, [])
})

test('reference relations use only known user-text targets and unique evidence ids', () => {
  const alpha = encodeSessionReferenceUri('alpha')
  const beta = encodeSessionReferenceUri('beta')
  const delta = encodeSessionReferenceUri('delta')
  const ghost = encodeSessionReferenceUri('ghost')
  const self = encodeSessionReferenceUri('self')
  const empty = encodeSessionReferenceUri('')
  const snapshot = {
    session: { id: 'self', title: `标题提到 ${alpha}`, isSeeded: false, version: 4 },
    events: [
      at(0, 'session/title', { title: `标题事件提到 ${alpha}` }),
      at(1, 'user/message', {
        id: 'u1',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: `先看 @[Alpha](${alpha}) 和 ${beta}，重复 ${alpha}，再试 @[坏引用](dsh-session:InM5Ih) 以及 ${ghost} ${self} ${empty}` },
          { type: 'reasoning', text: `非文本块里的 ${delta}` },
        ],
      }),
      userMessage(2, 'ctx', `运行时上下文里的 ${delta} ${ghost}`, 'runtime-context'),
      assistantMessage(3, 1, 'a1', `助手文本里的 ${delta}`),
      userMessage(4, 'u2', `再次引用 ${alpha} 两次 ${alpha}`),
      userMessage(5, 'u3', `只引用未知会话 ${ghost}`),
    ],
  }
  const edges = extractExplicitRelations(snapshot, new Set(['self', 'alpha', 'beta', 'delta']))
  assert.deepEqual(edges.map(e => e.kind), ['reference', 'reference', 'reference'])
  assert.deepEqual(edges.map(e => [e.from, e.to]), [
    ['self', 'alpha'],
    ['self', 'beta'],
    ['self', 'alpha'],
  ])
  assert.deepEqual(edges.map(e => e.evidence.seq), [1, 1, 4])
  assert.deepEqual(edges.map(e => e.evidence.messageId), ['u1', 'u1', 'u2'])
  assert.deepEqual(edges.map(e => e.id), [
    'explicit:reference:self->alpha:1',
    'explicit:reference:self->beta:1',
    'explicit:reference:self->alpha:4',
  ])
  assert.equal(new Set(edges.map(e => e.id)).size, edges.length)
  for (const edge of edges) {
    assert.deepEqual(Object.keys(edge).sort(), ['evidence', 'from', 'id', 'kind', 'to', 'type'])
    assert.equal(edge.type, 'explicit')
    assert.equal(edge.evidence.field, 'user/message')
    assert.equal(edge.evidence.uri, encodeSessionReferenceUri(edge.to))
  }
  assert.ok(!edges.some(e => ['ghost', 'self', '', 'delta'].includes(e.to)))
  assert.ok(!edges.some(e => e.kind !== 'reference'))
})
