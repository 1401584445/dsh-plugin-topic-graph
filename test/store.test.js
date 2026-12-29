import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JsonGraphStore, createEmptyData, validateData } from '../src/host/store.js'
import { STORE_VERSION } from '../src/shared/contract.js'

const FIXED_NOW = 1_700_000_000_000

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-topic-graph-store-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  return dir
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

const sampleData = () => ({
  version: STORE_VERSION,
  topics: {
    t1: {
      id: 't1',
      name: 'Docker',
      key: 'docker',
      aliases: ['容器'],
      description: '容器运行时',
      createdAt: FIXED_NOW - 1000,
      updatedAt: FIXED_NOW - 500,
    },
  },
  sessions: {
    s1: {
      sessionId: 's1',
      title: 'Docker 入门',
      kind: 'local',
      createdAt: FIXED_NOW - 2000,
      updatedAt: FIXED_NOW - 1000,
      qa: [
        {
          id: 's1#1',
          turn: 1,
          summary: 'Docker 是什么',
          topicIds: ['t1'],
          contentHash: 'abc123',
          generatedWith: 'model-test',
          truncated: false,
          questionMessageIds: ['m1'],
          answerMessageId: 'a1',
          questionSeqs: [1],
          answerSeq: 2,
          createdAt: FIXED_NOW - 900,
          updatedAt: FIXED_NOW - 800,
        },
      ],
      skipped: [
        { turn: 2, reason: 'empty-answer', questionMessageIds: ['m2'], answerMessageId: null },
      ],
      explicitEdges: [
        {
          id: 'explicit:1',
          type: 'explicit',
          kind: 'subagent',
          from: 's1',
          to: 's2',
          evidence: { parentSessionId: 's1' },
        },
      ],
      sourceFingerprint: 'fingerprint',
      sourceEventCount: 3,
      sourceLastSeq: 7,
      indexedAt: FIXED_NOW - 100,
      extractorMode: 'llm',
      lastAttempt: { status: 'success', at: FIXED_NOW - 100 },
    },
  },
  manualEdges: [
    {
      id: 'manual:1',
      from: 's1',
      to: 's2',
      label: 'Related',
      note: 'Same topic',
      createdAt: FIXED_NOW - 300,
      updatedAt: FIXED_NOW - 200,
    },
  ],
  ignoredSharedPairs: [{ a: 's1', b: 's2' }],
  excludedSessionIds: ['s9'],
})

test('createEmptyData returns an independent valid empty store', () => {
  const first = createEmptyData()
  assert.deepEqual(first, {
    version: STORE_VERSION,
    topics: {},
    sessions: {},
    manualEdges: [],
    ignoredSharedPairs: [],
    excludedSessionIds: [],
  })

  const second = createEmptyData()
  assert.notEqual(first, second)
  assert.notEqual(first.topics, second.topics)
  assert.notEqual(first.sessions, second.sessions)
  assert.notEqual(first.manualEdges, second.manualEdges)
  assert.notEqual(first.ignoredSharedPairs, second.ignoredSharedPairs)
  assert.notEqual(first.excludedSessionIds, second.excludedSessionIds)

  first.topics.t1 = { id: 't1' }
  first.manualEdges.push({ id: 'm1' })
  assert.deepEqual(second.topics, {})
  assert.deepEqual(second.manualEdges, [])
})

test('validateData returns the same valid object and rejects invalid shapes with clear errors', () => {
  const valid = sampleData()
  assert.equal(validateData(valid), valid)

  assert.throws(() => validateData(null), /object/i)
  assert.throws(() => validateData([]), /object/i)
  assert.throws(() => validateData('store'), /object/i)
  assert.throws(() => validateData(42), /object/i)
  assert.throws(
    () => validateData({ ...sampleData(), version: STORE_VERSION + 1 }),
    /version/i,
  )

  const cases = [
    ['topics', null],
    ['topics', []],
    ['sessions', null],
    ['sessions', []],
    ['manualEdges', {}],
    ['ignoredSharedPairs', null],
    ['excludedSessionIds', 's1'],
  ]
  for (const [field, value] of cases) {
    assert.throws(() => validateData({ ...sampleData(), [field]: value }), new RegExp(field))
  }
})

test('validateData rejects non-plain objects and accepts plain and null-prototype records', () => {
  class StoreLike {
    constructor() {
      Object.assign(this, sampleData())
    }
  }

  const nonPlainValues = () => [new Date(), new Map(), new Set(), /store/, new StoreLike()]

  for (const value of nonPlainValues()) {
    assert.throws(() => validateData(value), /plain object/i)
  }

  const valid = sampleData()
  for (const field of ['topics', 'sessions']) {
    for (const value of nonPlainValues()) {
      assert.throws(() => validateData({ ...valid, [field]: value }), /plain object/i)
    }
  }

  const nullProto = Object.assign(Object.create(null), sampleData())
  assert.equal(validateData(nullProto), nullProto)

  const nullProtoCollections = {
    ...sampleData(),
    topics: Object.assign(Object.create(null), valid.topics),
    sessions: Object.assign(Object.create(null), valid.sessions),
  }
  assert.equal(validateData(nullProtoCollections), nullProtoCollections)
})

test('load returns empty data without creating anything when the file is missing', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'missing-parent', 'store.json')
  const warned = []
  const store = new JsonGraphStore(file, {
    now: () => FIXED_NOW,
    warn: message => warned.push(message),
  })

  const loaded = await store.load()
  assert.deepEqual(loaded, createEmptyData())
  assert.deepEqual(store.warnings, [])
  assert.deepEqual(warned, [])
  assert.equal(await exists(file), false)
  assert.deepEqual(await readdir(dir), [])
})

test('save writes pretty JSON and load round-trips the stored object without mutating it', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const data = sampleData()
  const before = structuredClone(data)
  const store = new JsonGraphStore(file, { now: () => FIXED_NOW })

  await store.save(data)
  assert.deepEqual(data, before)
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(before, null, 2))

  const reader = new JsonGraphStore(file, { now: () => FIXED_NOW })
  const loaded = await reader.load()
  assert.deepEqual(loaded, before)
  assert.notEqual(loaded, data)
  assert.deepEqual(reader.warnings, [])
  assert.deepEqual(await readdir(dir), ['store.json'])
})

test('save creates missing parent directories and leaves no temporary files', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'deep', 'nested', 'store.json')
  const store = new JsonGraphStore(file, { now: () => FIXED_NOW })
  const data = createEmptyData()

  await store.save(data)

  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), data)
  assert.deepEqual(await readdir(join(dir, 'deep', 'nested')), ['store.json'])
  assert.deepEqual(await readdir(join(dir, 'deep')), ['nested'])
})

test('save replaces an existing file and works when the injected timestamp repeats', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const store = new JsonGraphStore(file, { now: () => FIXED_NOW })
  const first = createEmptyData()
  const second = sampleData()

  await store.save(first)
  await store.save(second)

  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), second)
  assert.deepEqual(await readdir(dir), ['store.json'])
  assert.deepEqual(await store.load(), second)
})

test('load backs up corrupt JSON, warns without leaking content, and preserves the original', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const corrupt = '{"version":1,"secret":"TOP_SECRET_CORRUPT_JSON",'
  await writeFile(file, corrupt, 'utf8')
  const warned = []
  const store = new JsonGraphStore(file, {
    now: () => FIXED_NOW,
    warn: message => warned.push(message),
  })

  const loaded = await store.load()
  const backup = `${file}.broken-${FIXED_NOW}`

  assert.deepEqual(loaded, createEmptyData())
  assert.equal(await readFile(file, 'utf8'), corrupt)
  assert.equal(await readFile(backup, 'utf8'), corrupt)
  assert.equal(store.warnings.length, 1)
  assert.deepEqual(warned, store.warnings)
  const warning = store.warnings[0]
  assert.ok(warning.includes(file))
  assert.ok(warning.includes(backup))
  assert.match(warning, /\bJSON\b/i)
  assert.equal(warning.includes('TOP_SECRET_CORRUPT_JSON'), false)
  assert.deepEqual(
    (await readdir(dir)).sort(),
    ['store.json', `store.json.broken-${FIXED_NOW}`].sort(),
  )
})

test('load backs up a store with an unsupported version and reports a version reason', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const original = JSON.stringify(
    {
      ...createEmptyData(),
      version: STORE_VERSION + 1,
      topics: {
        t1: {
          id: 't1',
          name: 'TOP_SECRET_VERSION',
          key: 'secret',
          aliases: [],
          description: '',
          createdAt: 1,
          updatedAt: 1,
        },
      },
    },
    null,
    2,
  )
  await writeFile(file, original, 'utf8')
  const warned = []
  const store = new JsonGraphStore(file, {
    now: () => FIXED_NOW,
    warn: message => warned.push(message),
  })

  const loaded = await store.load()
  const backup = `${file}.broken-${FIXED_NOW}`

  assert.deepEqual(loaded, createEmptyData())
  assert.equal(await readFile(file, 'utf8'), original)
  assert.equal(await readFile(backup, 'utf8'), original)
  assert.equal(store.warnings.length, 1)
  assert.equal(warned.length, 1)
  assert.ok(store.warnings[0].includes(backup))
  assert.match(store.warnings[0], /version/i)
  assert.equal(store.warnings[0].includes('TOP_SECRET_VERSION'), false)
})

test('load backs up a store with an invalid shape and reports a shape reason', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const original = JSON.stringify({
    ...createEmptyData(),
    topics: [],
    note: 'TOP_SECRET_SHAPE',
  })
  await writeFile(file, original, 'utf8')
  const warned = []
  const store = new JsonGraphStore(file, {
    now: () => FIXED_NOW,
    warn: message => warned.push(message),
  })

  const loaded = await store.load()
  const backup = `${file}.broken-${FIXED_NOW}`

  assert.deepEqual(loaded, createEmptyData())
  assert.equal(await readFile(file, 'utf8'), original)
  assert.equal(await readFile(backup, 'utf8'), original)
  assert.equal(store.warnings.length, 1)
  assert.equal(warned.length, 1)
  assert.ok(store.warnings[0].includes(backup))
  assert.match(store.warnings[0], /shape/i)
  assert.equal(store.warnings[0].includes('TOP_SECRET_SHAPE'), false)
})

test('load chooses a unique backup path when the timestamped backup already exists', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const corrupt = '{"version":1,'
  await writeFile(file, corrupt, 'utf8')
  const backup = `${file}.broken-${FIXED_NOW}`
  await writeFile(backup, 'previous backup', 'utf8')
  const store = new JsonGraphStore(file, { now: () => FIXED_NOW })

  const loaded = await store.load()
  const uniqueBackup = `${backup}-1`

  assert.deepEqual(loaded, createEmptyData())
  assert.equal(await readFile(file, 'utf8'), corrupt)
  assert.equal(await readFile(backup, 'utf8'), 'previous backup')
  assert.equal(await readFile(uniqueBackup, 'utf8'), corrupt)
  assert.equal(store.warnings.length, 1)
  assert.ok(store.warnings[0].includes(uniqueBackup))
  assert.equal((await readdir(dir)).length, 3)
})

test('save removes its temporary file and leaves the target untouched when rename fails', async t => {
  const dir = await tempDir(t)
  const target = join(dir, 'store.json')
  await mkdir(target)
  const store = new JsonGraphStore(target, { now: () => FIXED_NOW })

  await assert.rejects(store.save(sampleData()), error => error instanceof Error)

  const info = await stat(target)
  assert.equal(info.isDirectory(), true)
  assert.deepEqual(await readdir(dir), ['store.json'])
  assert.deepEqual(await readdir(target), [])
})

test('save writes nothing when serialization fails', async t => {
  const dir = await tempDir(t)
  const file = join(dir, 'store.json')
  const store = new JsonGraphStore(file, { now: () => FIXED_NOW })
  const circular = {}
  circular.self = circular

  await assert.rejects(store.save(circular))

  assert.deepEqual(await readdir(dir), [])
})
