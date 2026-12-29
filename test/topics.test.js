import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TOPIC_DESCRIPTION_MAX,
  TOPIC_NAME_MAX,
  buildTopicIndex,
  cleanTopicName,
  mergeTopics,
  normalizeTopicName,
  renameTopic,
  resolveTopic,
  selectVocabulary,
  truncateText,
} from '../src/host/topics.js'

const makeTopic = (id, name, extra = {}) => ({
  id,
  name,
  key: normalizeTopicName(name),
  aliases: [],
  description: '',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

const hasLoneSurrogate = value =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)

const assertWellFormed = value => {
  assert.equal(hasLoneSurrogate(value), false)
  if (typeof value.isWellFormed === 'function') assert.equal(value.isWellFormed(), true)
}

test('normalizeTopicName folds width, case, whitespace and punctuation', () => {
  assert.equal(normalizeTopicName('  Ｄｏｃｋｅｒ   ＮＥＴＷＯＲＫ  '), 'docker network')
  assert.equal(normalizeTopicName('DOCKER\t网络\n'), 'docker 网络')
  assert.equal(normalizeTopicName('Node.js，Express！'), 'node js express')
  assert.equal(normalizeTopicName('缓存：Redis；队列/MQ、消息（总线）'), '缓存 redis 队列 mq 消息 总线')
  assert.equal(
    normalizeTopicName('C++ / C#、Rust [系统]{基础}<入门>《指南》'),
    'c++ c# rust 系统 基础 入门 指南',
  )
  assert.equal(
    normalizeTopicName(`'单引' "双引" “弯引” ‘单弯’ (圆) _under_`),
    '单引 双引 弯引 单弯 圆 _under_',
  )
  assert.equal(normalizeTopicName('a_b-c+d#e'), 'a_b-c+d#e')
  assert.equal(normalizeTopicName('...！！！？？？，，，、、、'), '')
  assert.equal(normalizeTopicName(null), '')
  assert.equal(normalizeTopicName(undefined), '')
})

test('truncateText limits by code point without splitting surrogate pairs', () => {
  assert.equal(truncateText('😀😀😀', 2), '😀😀')
  assert.equal(truncateText('a😀b', 2), 'a😀')
  assert.equal(truncateText('abc', 0), '')
  assert.equal(truncateText('abc', -1), '')
  assert.equal(truncateText('abc', 5), 'abc')
  assert.equal(truncateText(null, 3), '')
  assert.equal(truncateText(12345, 3), '123')
  for (let max = 0; max <= 6; max += 1) {
    const result = truncateText('a😀b😀c', max)
    assert.equal(Array.from(result).length, Math.min(max, 5))
    assertWellFormed(result)
  }
})

test('cleanTopicName only tidies whitespace, keeps display text and caps length', () => {
  assert.equal(cleanTopicName('  Docker\t\n网络  '), 'Docker 网络')
  assert.equal(cleanTopicName('  C++  '), 'C++')
  assert.equal(cleanTopicName('   '), '')
  assert.equal(cleanTopicName(null), '')
  assert.equal(TOPIC_NAME_MAX, 60)
  assert.equal(cleanTopicName('话'.repeat(61)), '话'.repeat(60))
  assert.equal(cleanTopicName(`${'a'.repeat(60)} tail`), 'a'.repeat(60))
  // cutting at the limit never leaves trailing whitespace behind
  assert.equal(cleanTopicName(`  ${'a'.repeat(59)}  b  `), 'a'.repeat(59))
})

test('cleanTopicName keeps surrogate pairs intact at and beyond the length limit', () => {
  const atLimit = cleanTopicName(`${'a'.repeat(59)}😀`)
  assert.equal(atLimit, `${'a'.repeat(59)}😀`)
  assert.equal(Array.from(atLimit).length, TOPIC_NAME_MAX)
  assertWellFormed(atLimit)

  const beyond = cleanTopicName(`${'a'.repeat(59)}😀尾`)
  assert.equal(beyond, `${'a'.repeat(59)}😀`)
  assertWellFormed(beyond)

  const allEmoji = cleanTopicName('😀'.repeat(61))
  assert.equal(allEmoji, '😀'.repeat(60))
  assert.equal(Array.from(allEmoji).length, TOPIC_NAME_MAX)
  assertWellFormed(allEmoji)

  const asciiBoundary = cleanTopicName(`${'a'.repeat(60)}😀`)
  assert.equal(asciiBoundary, 'a'.repeat(60))
  assertWellFormed(asciiBoundary)
})

test('buildTopicIndex maps normalized names, keys and aliases with first mapping winning', () => {
  const topics = {
    t1: makeTopic('t1', 'Docker 网络', { aliases: ['容器网络', 'Docker'] }),
    t2: makeTopic('t2', 'Docker', { aliases: ['docker'] }),
    t3: makeTopic('t3', 'Legacy', { key: 'Legacy.Key' }),
    t4: makeTopic('t4', '  。。。  '),
  }
  const index = buildTopicIndex(topics)
  assert.ok(index instanceof Map)
  assert.equal(index.get('docker 网络'), 't1')
  assert.equal(index.get('容器网络'), 't1')
  assert.equal(index.get('legacy key'), 't3')
  // t2 also claims "docker", but t1's alias was inserted first
  assert.equal(index.get('docker'), 't1')
  assert.equal(index.has(''), false)
  assert.equal(index.size, 5)
  assert.equal(buildTopicIndex({}).size, 0)
  assert.equal(buildTopicIndex(null).size, 0)
})

test('resolveTopic reuses existing names and aliases and rejects empty names', () => {
  const topics = {
    'topic:existing': makeTopic('topic:existing', 'Docker 网络', { aliases: ['容器网络'] }),
  }
  const madeIds = []
  const makeId = () => {
    madeIds.push(1)
    return 'topic:new'
  }
  assert.equal(resolveTopic(topics, '  ＤＯＣＫＥＲ   网络！ ', { now: 5, makeId }), 'topic:existing')
  assert.equal(resolveTopic(topics, '容器网络', { now: 5, makeId }), 'topic:existing')
  assert.deepEqual(madeIds, [])
  assert.deepEqual(Object.keys(topics), ['topic:existing'])
  assert.equal(topics['topic:existing'].name, 'Docker 网络')
  assert.equal(topics['topic:existing'].updatedAt, 1)
  assert.equal(resolveTopic(topics, '。。。！', { makeId }), null)
  assert.equal(resolveTopic(topics, '   ', { makeId }), null)
  assert.equal(resolveTopic(topics, null, { makeId }), null)
  assert.deepEqual(madeIds, [])
})

test('resolveTopic fills an empty description only once without touching non-empty ones', () => {
  const topics = {
    a: makeTopic('a', 'Docker', { description: '   ', updatedAt: 2 }),
    b: makeTopic('b', 'Redis', { description: '内存数据库', updatedAt: 3 }),
  }
  assert.equal(resolveTopic(topics, 'docker', { description: '  容器运行时  ', now: 10 }), 'a')
  assert.equal(topics.a.description, '容器运行时')
  assert.equal(topics.a.updatedAt, 10)

  const before = structuredClone(topics.b)
  assert.equal(resolveTopic(topics, 'REDIS!', { description: '新的说明', now: 20 }), 'b')
  assert.deepEqual(topics.b, before)

  // a blank incoming description never rewrites or timestamps the topic
  const fresh = { c: makeTopic('c', 'Kafka', { description: '', updatedAt: 1 }) }
  assert.equal(resolveTopic(fresh, 'kafka', { description: ' \n ', now: 99 }), 'c')
  assert.equal(fresh.c.description, '')
  assert.equal(fresh.c.updatedAt, 1)
})

test('resolveTopic creates new topics with description, timestamps and injected ids', () => {
  const topics = {}
  let counter = 0
  const id = resolveTopic(topics, '  Docker\t 网络  ', {
    description: `  ${'说明'.repeat(130)}  `,
    now: 1234,
    makeId: () => `topic:${(counter += 1)}`,
  })
  assert.equal(id, 'topic:1')
  assert.deepEqual(topics[id], {
    id: 'topic:1',
    name: 'Docker 网络',
    key: 'docker 网络',
    aliases: [],
    description: '说明'.repeat(120),
    createdAt: 1234,
    updatedAt: 1234,
  })

  const other = resolveTopic(topics, 'Redis', { now: 4321 })
  assert.match(other, /^topic:/)
  assert.equal(topics[other].id, other)
  assert.equal(topics[other].description, '')
  assert.notEqual(other, id)

  // long names are cleaned before they are stored or keyed
  const longId = resolveTopic(topics, `${'x'.repeat(70)} tail`, {
    now: 1,
    makeId: () => 'topic:long',
  })
  assert.equal(topics[longId].name.length, 60)
  assert.equal(topics[longId].key, 'x'.repeat(60))
})

test('resolveTopic clamps descriptions by code point without lone surrogates', () => {
  assert.equal(TOPIC_DESCRIPTION_MAX, 240)
  const topics = {}
  const id = resolveTopic(topics, 'Emoji', {
    description: `${'a'.repeat(239)}😀tail`,
    now: 5,
    makeId: () => 't1',
  })
  assert.equal(id, 't1')
  assert.equal(topics.t1.description, `${'a'.repeat(239)}😀`)
  assert.equal(Array.from(topics.t1.description).length, TOPIC_DESCRIPTION_MAX)
  assertWellFormed(topics.t1.description)
})

test('renameTopic keeps the id, aliases the old name and updates the topic', () => {
  const topics = {
    t1: makeTopic('t1', 'Docker 网络', {
      aliases: ['容器网络', 'Bridge'],
      description: '旧说明',
      createdAt: 1,
      updatedAt: 1,
    }),
    t2: makeTopic('t2', 'Kubernetes', { aliases: [] }),
  }
  const renamed = renameTopic(topics, 't1', 'Docker 容器网络', '  新说明  ', { now: 42 })
  assert.equal(renamed, topics.t1)
  assert.equal(renamed.id, 't1')
  assert.equal(renamed.name, 'Docker 容器网络')
  assert.equal(renamed.key, 'docker 容器网络')
  assert.deepEqual(renamed.aliases, ['容器网络', 'Bridge', 'Docker 网络'])
  assert.equal(renamed.description, '新说明')
  assert.equal(renamed.createdAt, 1)
  assert.equal(renamed.updatedAt, 42)

  const index = buildTopicIndex(topics)
  assert.equal(index.get('docker 网络'), 't1')
  assert.equal(index.get('docker 容器网络'), 't1')
  assert.equal(index.get('kubernetes'), 't2')

  // an empty string description clears it; a missing description leaves it alone
  assert.equal(topics.t2.description, '')
  renameTopic(topics, 't2', 'Kubernetes', '', { now: 43 })
  assert.equal(topics.t2.description, '')
  renameTopic(topics, 't2', 'Kubernetes', undefined, { now: 44 })
  assert.equal(topics.t2.description, '')
  assert.equal(topics.t2.updatedAt, 44)
})

test('renameTopic drops aliases that normalize to the new name and avoids self aliases', () => {
  const topics = {
    t1: makeTopic('t1', 'Docker', { aliases: ['Container', '容器网络', 'container!'] }),
  }
  renameTopic(topics, 't1', 'ＣＯＮＴＡＩＮＥＲ', undefined, { now: 7 })
  assert.equal(topics.t1.name, 'ＣＯＮＴＡＩＮＥＲ')
  assert.equal(topics.t1.key, 'container')
  assert.deepEqual(topics.t1.aliases, ['容器网络', 'Docker'])
  assert.equal(topics.t1.updatedAt, 7)

  // case-only rename: the old spelling normalizes to the new name, so it is not an alias
  const sameKey = { t1: makeTopic('t1', 'Docker', { aliases: ['docker!'] }) }
  renameTopic(sameKey, 't1', 'DOCKER', undefined, { now: 8 })
  assert.equal(sameKey.t1.name, 'DOCKER')
  assert.deepEqual(sameKey.t1.aliases, [])
})

test('renameTopic rejects names owned by another topic, including aliases, and empty names', () => {
  const topics = {
    t1: makeTopic('t1', 'Docker', { aliases: ['容器'] }),
    t2: makeTopic('t2', 'Kubernetes', { aliases: ['K8s'] }),
  }
  const before = structuredClone(topics)
  assert.throws(() => renameTopic(topics, 't1', 'ｋｕｂｅｒｎｅｔｅｓ', { now: 1 }), /已存在.*合并/)
  assert.throws(() => renameTopic(topics, 't1', 'K8s', { now: 1 }), /已存在.*合并/)
  assert.throws(() => renameTopic(topics, 't1', '  。。。 ', { now: 1 }), Error)
  assert.throws(() => renameTopic(topics, 'missing', 'Redis', { now: 1 }), Error)
  assert.deepEqual(topics, before)

  // renaming onto its own name or alias is not a conflict
  assert.equal(renameTopic(topics, 't1', '容器', undefined, { now: 5 }).id, 't1')
  assert.equal(topics.t1.name, '容器')
  assert.deepEqual(topics.t1.aliases, ['Docker'])
})

test('mergeTopics folds source names and aliases into the target and removes the source', () => {
  const topics = {
    src: makeTopic('src', 'Docker 网络', { aliases: ['容器网络', 'docker'] }),
    dst: makeTopic('dst', 'Docker', { aliases: ['容器', 'DOCKER'], updatedAt: 1 }),
    other: makeTopic('other', 'Redis', { updatedAt: 5 }),
  }
  const returned = mergeTopics(topics, 'src', 'dst', 777)
  assert.equal(returned, 'dst')
  assert.equal('src' in topics, false)
  assert.equal(topics.other.name, 'Redis')
  assert.equal(topics.other.updatedAt, 5)
  assert.equal(topics.dst.name, 'Docker')
  assert.equal(topics.dst.description, '')
  assert.deepEqual(topics.dst.aliases, ['容器', 'Docker 网络', '容器网络'])
  assert.equal(topics.dst.updatedAt, 777)

  // every merged spelling resolves to the target and the source id is gone
  const index = buildTopicIndex(topics)
  assert.equal(index.get('docker 网络'), 'dst')
  assert.equal(index.get('容器网络'), 'dst')
  assert.equal(index.has('src'), false)
})

test('mergeTopics rejects missing sources/targets and merging a topic into itself', () => {
  const topics = { t1: makeTopic('t1', 'Docker'), t2: makeTopic('t2', 'Redis') }
  const before = structuredClone(topics)
  assert.throws(() => mergeTopics(topics, 'missing', 't1'), Error)
  assert.throws(() => mergeTopics(topics, 't1', 'missing'), Error)
  assert.throws(() => mergeTopics(topics, 't1', 't1'), Error)
  assert.throws(() => mergeTopics(topics, 'missing', 'missing'), Error)
  assert.throws(() => mergeTopics(null, 't1', 't2'), Error)
  assert.deepEqual(topics, before)
})

test('selectVocabulary sorts by updatedAt descending then name ascending and applies the limit', () => {
  const topics = {
    a: makeTopic('a', 'Beta', { updatedAt: 10 }),
    b: makeTopic('b', 'Alpha', { updatedAt: 10 }),
    c: makeTopic('c', 'Zeta', { updatedAt: 30 }),
    d: makeTopic('d', 'Gamma', { updatedAt: 20 }),
    e: makeTopic('e', 'Delta', { updatedAt: 10 }),
  }
  assert.deepEqual(selectVocabulary(topics), ['Zeta', 'Gamma', 'Alpha', 'Beta', 'Delta'])
  assert.deepEqual(selectVocabulary(topics, 2), ['Zeta', 'Gamma'])
  assert.deepEqual(selectVocabulary(topics, 0), [])
  assert.deepEqual(selectVocabulary(topics, 99), ['Zeta', 'Gamma', 'Alpha', 'Beta', 'Delta'])
  assert.deepEqual(selectVocabulary({}), [])
  assert.deepEqual(selectVocabulary(null), [])

  // topics removed from the object are no longer part of the vocabulary
  delete topics.c
  assert.deepEqual(selectVocabulary(topics, 3), ['Gamma', 'Alpha', 'Beta'])
})

test('selectVocabulary defaults to 120 entries taken from the current topic object', () => {
  const topics = {}
  for (let index = 0; index < 130; index += 1) {
    const id = `t${String(index).padStart(3, '0')}`
    topics[id] = makeTopic(id, `Topic ${String(index).padStart(3, '0')}`, { updatedAt: index })
  }
  const names = selectVocabulary(topics)
  assert.equal(names.length, 120)
  assert.equal(names[0], 'Topic 129')
  assert.equal(names[119], 'Topic 010')
})
