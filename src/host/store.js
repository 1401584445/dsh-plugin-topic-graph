import { constants as fsConstants } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { STORE_VERSION } from '../shared/contract.js'

// JSON objects are plain records: arrays, Dates, Maps, Sets, RegExps and class
// instances all have a non-plain prototype and must not pass as store sections.
const isPlainObject = value => {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function createEmptyData() {
  return {
    version: STORE_VERSION,
    topics: {},
    sessions: {},
    manualEdges: [],
    ignoredSharedPairs: [],
    excludedSessionIds: [],
  }
}

function findDataProblem(value) {
  if (!isPlainObject(value)) {
    return {
      reason: 'invalid shape',
      message: 'Invalid topic graph data: expected a top-level plain object',
    }
  }
  if (value.version !== STORE_VERSION) {
    return {
      reason: 'unsupported version',
      message: `Unsupported topic graph data version: expected ${STORE_VERSION}`,
    }
  }
  if (!isPlainObject(value.topics)) {
    return {
      reason: 'invalid shape',
      message: 'Invalid topic graph data: "topics" must be a plain object',
    }
  }
  if (!isPlainObject(value.sessions)) {
    return {
      reason: 'invalid shape',
      message: 'Invalid topic graph data: "sessions" must be a plain object',
    }
  }
  for (const field of ['manualEdges', 'ignoredSharedPairs', 'excludedSessionIds']) {
    if (!Array.isArray(value[field])) {
      return {
        reason: 'invalid shape',
        message: `Invalid topic graph data: "${field}" must be an array`,
      }
    }
  }
  return null
}

export function validateData(value) {
  const problem = findDataProblem(value)
  if (problem) throw new Error(problem.message)
  return value
}

export class JsonGraphStore {
  constructor(file, options = {}) {
    const { now = () => Date.now(), warn = () => {} } = options ?? {}
    this.file = file
    this.now = now
    this.warn = warn
    this.warnings = []
  }

  async load() {
    let raw
    try {
      raw = await readFile(this.file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return createEmptyData()
      throw error
    }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return this.#recover('invalid JSON')
    }

    const problem = findDataProblem(parsed)
    if (problem) return this.#recover(problem.reason)
    return parsed
  }

  async save(data) {
    const json = JSON.stringify(data, null, 2)
    await mkdir(dirname(this.file), { recursive: true })

    let tempFile = null
    let handle = null
    try {
      const created = await this.#createTempFile()
      tempFile = created.tempFile
      handle = created.handle
      await handle.writeFile(json, 'utf8')
      await handle.close()
      handle = null
      await rename(tempFile, this.file)
      tempFile = null
    } catch (error) {
      if (handle) {
        try {
          await handle.close()
        } catch {}
      }
      if (tempFile) {
        try {
          await rm(tempFile, { force: true })
        } catch {}
      }
      throw error
    }
  }

  async #createTempFile() {
    const base = `${this.file}.${process.pid}.${this.now()}`
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const tempFile = attempt === 0 ? `${base}.tmp` : `${base}-${attempt}.tmp`
      try {
        const handle = await open(tempFile, 'wx')
        return { tempFile, handle }
      } catch (error) {
        if (error?.code === 'EEXIST') continue
        throw error
      }
    }
    throw new Error(`Could not create a unique temporary file next to ${this.file}`)
  }

  async #recover(reason) {
    const timestamp = this.now()
    const base = `${this.file}.broken-${timestamp}`
    let backupPath = base
    let backedUp = false
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      backupPath = attempt === 0 ? base : `${base}-${attempt}`
      try {
        // COPYFILE_EXCL keeps an older backup intact if the timestamp repeats.
        await copyFile(this.file, backupPath, fsConstants.COPYFILE_EXCL)
        backedUp = true
        break
      } catch (error) {
        if (error?.code === 'EEXIST') continue
        break
      }
    }

    // Never include stored content in the warning: only paths and a generic reason.
    const warning = backedUp
      ? `Invalid topic graph store at ${this.file} (${reason}); backed up the original to ${backupPath}; starting with empty data.`
      : `Invalid topic graph store at ${this.file} (${reason}); backup to ${backupPath} failed; starting with empty data.`
    this.warnings.push(warning)
    this.warn(warning)
    return createEmptyData()
  }
}
