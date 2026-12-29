// Validate the plugin manifest and packaging contract without third-party
// dependencies. Run with `node scripts/check-manifest.mjs` (or `pnpm check`).
//
// Every problem is collected and printed at the end so a broken package.json
// or a missing artifact reports all of its failures in one pass.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const PACKAGE_NAME = '@local/dsh-plugin-topic-graph'
const DSH_RANGE = '^0.4.0-rc.1'
const REQUIRED_FILES = [
  'index.js',
  'client.js',
  'src',
  'locale/*.json',
  'icon.svg',
  'cordis.patch.yml',
  'README.md',
  'README.zh.md',
]
const REQUIRED_CLIENT_INJECT = [
  '@deepseek-ai/dsh-client-connection',
  '@deepseek-ai/dsh-client-ui-layout',
  '@deepseek-ai/dsh-client-ui-sidebar',
  '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-theme',
  '@deepseek-ai/dsh-client-ui-session',
]
const REQUIRED_EXPORTS = [
  ['.', './index.js'],
  ['./client', './client.js'],
  ['./icon', null],
  ['./locale/*.json', './locale/*.json'],
  ['./package.json', './package.json'],
]
const ICON_SIZE_LIMIT = 256 * 1024

const failures = []
let checks = 0

function check(condition, message) {
  checks += 1
  if (!condition) failures.push(message)
  return Boolean(condition)
}

function absolute(relativePath) {
  return path.resolve(root, relativePath)
}

function fileStat(relativePath) {
  try {
    return statSync(absolute(relativePath))
  } catch {
    return null
  }
}

function isFile(relativePath) {
  const stat = fileStat(relativePath)
  return Boolean(stat && stat.isFile())
}

function isDirectory(relativePath) {
  const stat = fileStat(relativePath)
  return Boolean(stat && stat.isDirectory())
}

function exists(relativePath) {
  return existsSync(absolute(relativePath))
}

function readText(relativePath) {
  try {
    return readFileSync(absolute(relativePath), 'utf8')
  } catch {
    return null
  }
}

function readJson(relativePath) {
  const text = readText(relativePath)
  if (text === null) return { ok: false, error: 'file is missing or unreadable' }
  try {
    // Editors on Windows may save a UTF-8 BOM; JSON.parse needs it removed.
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, '')) }
  } catch (error) {
    return { ok: false, error: `invalid JSON: ${error.message}` }
  }
}

function normalizePattern(pattern) {
  return String(pattern).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

function hasWildcard(pattern) {
  return /[*?]/.test(pattern)
}

function isSafeRelative(pattern) {
  const normalized = normalizePattern(pattern)
  if (normalized === '' || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false
  return !normalized.split('/').includes('..')
}

// Convert a package files/exports glob (`*` within one segment, `**` across
// segments) to a regular expression anchored at the package root.
function patternRegExp(pattern) {
  const normalized = normalizePattern(pattern)
  let source = ''
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index]
    if (character === '*') {
      if (normalized[index + 1] === '*') {
        index += 1
        if (normalized[index + 1] === '/') index += 1
        source += '.*'
      } else {
        source += '[^/]*'
      }
    } else if (character === '?') {
      source += '[^/]'
    } else if (/[.+^${}()|[\]\\]/.test(character)) {
      source += `\\${character}`
    } else {
      source += character
    }
  }
  return new RegExp(`^${source}$`)
}

let cachedRepoFiles = null
function repoFiles() {
  if (cachedRepoFiles) return cachedRepoFiles
  const files = []
  const visit = relativeDir => {
    let entries
    try {
      entries = readdirSync(relativeDir === '' ? root : absolute(relativeDir), {
        withFileTypes: true,
      })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const relativePath = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`
      if (entry.isDirectory()) visit(relativePath)
      else if (entry.isFile()) files.push(relativePath)
    }
  }
  visit('')
  cachedRepoFiles = files
  return files
}

function expandWildcard(pattern) {
  const expression = patternRegExp(pattern)
  return repoFiles().filter(file => expression.test(file))
}

// A path is covered by `files` when it is the entry itself, lives inside a
// listed directory, or matches a listed glob.
function coveredByFiles(relativePath, files) {
  return files.some(pattern => {
    if (typeof pattern !== 'string') return false
    const normalized = normalizePattern(pattern)
    if (hasWildcard(normalized)) return patternRegExp(normalized).test(relativePath)
    return relativePath === normalized || relativePath.startsWith(`${normalized}/`)
  })
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

// ----- package.json ---------------------------------------------------------

const parsedPackage = readJson('package.json')
if (!parsedPackage.ok) {
  console.error(`manifest check failed: package.json: ${parsedPackage.error}`)
  process.exit(1)
}
const pkg = parsedPackage.value
if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
  console.error('manifest check failed: package.json must contain a JSON object')
  process.exit(1)
}

check(pkg.name === PACKAGE_NAME, `package.json "name" must be "${PACKAGE_NAME}" (found ${JSON.stringify(pkg.name)})`)
check(
  typeof pkg.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pkg.version),
  `package.json "version" must be a semantic version (found ${JSON.stringify(pkg.version)})`,
)
check(pkg.type === 'module', `package.json "type" must be "module" (found ${JSON.stringify(pkg.type)})`)
check(pkg.private === true, 'package.json "private" must be true (this package is local and not published)')
check(
  pkg.engines && pkg.engines.dsh === DSH_RANGE,
  `package.json "engines.dsh" must be "${DSH_RANGE}" so it accepts DSH 0.4.0-rc.1 (found ${JSON.stringify(
    pkg.engines && pkg.engines.dsh,
  )})`,
)

// ----- DSH manifest ---------------------------------------------------------

const dsh = pkg.dsh && typeof pkg.dsh === 'object' && !Array.isArray(pkg.dsh) ? pkg.dsh : null
check(Boolean(dsh), 'package.json "dsh" section is required')
const patchTarget =
  dsh && dsh.bundle && typeof dsh.bundle === 'object' ? dsh.bundle.patch : undefined
check(
  patchTarget === './cordis.patch.yml',
  `dsh.bundle.patch must be "./cordis.patch.yml" (found ${JSON.stringify(patchTarget)})`,
)

const clientManifest =
  dsh && dsh.client && typeof dsh.client === 'object' && !Array.isArray(dsh.client) ? dsh.client : null
check(Boolean(clientManifest), 'package.json "dsh.client" section is required')
if (clientManifest) {
  check(
    clientManifest.platform === 'web',
    `dsh.client.platform must be "web" (found ${JSON.stringify(clientManifest.platform)})`,
  )
  const inject = clientManifest.inject
  if (check(Array.isArray(inject), 'dsh.client.inject must be an array')) {
    for (const id of REQUIRED_CLIENT_INJECT) {
      check(inject.includes(id), `dsh.client.inject is missing required entry "${id}"`)
    }
    check(
      inject.every(id => nonEmptyString(id)),
      'dsh.client.inject must contain only non-empty strings',
    )
    const duplicates = [...new Set(inject.filter((id, index) => inject.indexOf(id) !== index))]
    check(duplicates.length === 0, `dsh.client.inject contains duplicate entries: ${duplicates.join(', ')}`)
  }
}

// ----- bundle patch ---------------------------------------------------------

if (check(isFile('cordis.patch.yml'), 'cordis.patch.yml is missing')) {
  const patch = readText('cordis.patch.yml') ?? ''
  check(
    new RegExp(`name:\\s*['"]?${escapeRegExp(PACKAGE_NAME)}['"]?`).test(patch),
    `cordis.patch.yml must reference the package name "${PACKAGE_NAME}"`,
  )
  check(
    /^\s*-\s*id:\s*['"]?topic-graph['"]?\s*$/m.test(patch),
    'cordis.patch.yml must contain the row id "topic-graph"',
  )
  check(/^\s*-\s*insert:\s*$/m.test(patch), 'cordis.patch.yml must contain an "insert:" operation')
}

// ----- exports --------------------------------------------------------------

const exportMap =
  pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports) ? pkg.exports : null
check(Boolean(exportMap), 'package.json "exports" must be an object map')
if (exportMap) {
  for (const [key, expected] of REQUIRED_EXPORTS) {
    if (!check(Object.hasOwn(exportMap, key), `package.json "exports" is missing required entry "${key}"`)) {
      continue
    }
    const target = exportMap[key]
    if (!check(typeof target === 'string', `exports["${key}"] must be a string path`)) continue
    if (expected !== null) {
      check(
        target === expected,
        `exports["${key}"] must be "${expected}" (found ${JSON.stringify(target)})`,
      )
    }
  }
  if (Object.hasOwn(exportMap, './icon') && typeof exportMap['./icon'] === 'string') {
    check(
      nonEmptyString(pkg.icon) &&
        normalizePattern(exportMap['./icon']) === normalizePattern(pkg.icon),
      `exports["./icon"] must point to the same file as package.json "icon" (${JSON.stringify(pkg.icon)})`,
    )
  }

  for (const [key, target] of Object.entries(exportMap)) {
    if (typeof target !== 'string' || !target.startsWith('./')) {
      failures.push(`exports["${key}"] must be a package-relative "./..." path`)
      continue
    }
    if (!isSafeRelative(target)) {
      failures.push(`exports["${key}"] path "${target}" must stay inside the package`)
      continue
    }
    if (hasWildcard(target)) {
      const matches = expandWildcard(target)
      check(matches.length > 0, `exports["${key}"] wildcard "${target}" matches no files`)
      if (key === './locale/*.json') {
        for (const required of ['locale/en.json', 'locale/zh.json']) {
          check(
            matches.includes(required),
            `exports["${key}"] does not resolve required locale file "${required}"`,
          )
          check(exists(required), `required locale file "${required}" is missing`)
        }
      }
      continue
    }
    const relativeTarget = normalizePattern(target)
    check(
      isFile(relativeTarget),
      `exports["${key}"] target "${target}" does not exist as a file (resolved to ${relativeTarget})`,
    )
  }
}

// ----- files ----------------------------------------------------------------

const files = Array.isArray(pkg.files) ? pkg.files : null
check(Boolean(files), 'package.json "files" must be an array')
if (files) {
  for (const required of REQUIRED_FILES) {
    check(files.includes(required), `package.json "files" must include "${required}"`)
  }
  for (const entry of files) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      failures.push(`package.json "files" contains an invalid entry: ${JSON.stringify(entry)}`)
      continue
    }
    if (!isSafeRelative(entry)) {
      failures.push(`package.json "files" entry "${entry}" must stay inside the package`)
      continue
    }
    if (hasWildcard(entry)) {
      const matches = expandWildcard(entry)
      check(matches.length > 0, `package.json "files" pattern "${entry}" matches no files`)
      continue
    }
    const relativeEntry = normalizePattern(entry)
    check(
      exists(relativeEntry),
      `package.json "files" entry "${entry}" does not exist on disk`,
    )
  }

  // Every non-wildcard exports target (except package.json, which npm always
  // packs) must actually be shipped by `files`.
  if (exportMap) {
    for (const [key, target] of Object.entries(exportMap)) {
      if (typeof target !== 'string' || hasWildcard(target)) continue
      const relativeTarget = normalizePattern(target)
      if (relativeTarget === 'package.json') continue
      check(
        coveredByFiles(relativeTarget, files),
        `exports["${key}"] target "${relativeTarget}" is not covered by package.json "files"`,
      )
    }
  }
  for (const required of ['locale/en.json', 'locale/zh.json', 'index.js', 'client.js']) {
    check(
      coveredByFiles(required, files),
      `required runtime file "${required}" is not covered by package.json "files"`,
    )
  }
}

// ----- required runtime files ----------------------------------------------

for (const required of ['index.js', 'client.js', 'icon.svg', 'cordis.patch.yml', 'README.md', 'README.zh.md']) {
  check(isFile(required), `required file "${required}" is missing`)
}
check(isDirectory('src'), 'required source directory "src" is missing')
check(isFile('src/host/plugin.js'), 'host entry "src/host/plugin.js" is missing')
check(isFile('src/client/main.jsx'), 'client entry "src/client/main.jsx" is missing')
for (const readme of ['README.md', 'README.zh.md']) {
  const text = readText(readme)
  if (text !== null) check(text.trim() !== '', `${readme} must not be empty`)
}

// ----- icon -----------------------------------------------------------------

const iconRelative = normalizePattern(pkg.icon ?? '')
if (check(iconRelative !== '', 'package.json "icon" must be a non-empty path')) {
  check(isFile(iconRelative), `icon file "${iconRelative}" does not exist`)
  const stat = fileStat(iconRelative)
  if (stat && stat.isFile()) {
    check(stat.size > 0, `icon file "${iconRelative}" is empty`)
    check(
      stat.size < ICON_SIZE_LIMIT,
      `icon file "${iconRelative}" is ${stat.size} bytes; it must be smaller than ${ICON_SIZE_LIMIT} bytes (256 KiB)`,
    )
  }
}

// ----- locale metadata ------------------------------------------------------

for (const language of ['en', 'zh']) {
  const relativePath = `locale/${language}.json`
  const parsed = readJson(relativePath)
  if (!check(parsed.ok, `${relativePath}: ${parsed.ok ? '' : parsed.error}`)) continue
  const value = parsed.value
  if (!check(value && typeof value === 'object' && !Array.isArray(value), `${relativePath} must contain a JSON object`)) {
    continue
  }
  const meta = value.meta
  if (!check(meta && typeof meta === 'object' && !Array.isArray(meta), `${relativePath} must contain a "meta" object`)) {
    continue
  }
  check(nonEmptyString(meta.title), `${relativePath} "meta.title" must be a non-empty string`)
  check(nonEmptyString(meta.description), `${relativePath} "meta.description" must be a non-empty string`)
  if (meta.detail !== undefined) {
    if (check(nonEmptyString(meta.detail), `${relativePath} "meta.detail" must be a non-empty string when present`)) {
      const detailPath = normalizePattern(meta.detail)
      const safe = isSafeRelative(detailPath)
      const found =
        safe && (isFile(detailPath) || isFile(`locale/${detailPath}`))
      check(
        found,
        `${relativePath} "meta.detail" points to a missing file: ${JSON.stringify(meta.detail)}`,
      )
    }
  }
}

// ----- built client bundle --------------------------------------------------

if (check(isFile('client.js'), 'client.js is missing (run `pnpm build`)')) {
  const code = readText('client.js') ?? ''
  check(code.length > 0, 'client.js is empty')
  check(
    /^\/\* Generated by scripts\/build-client\.mjs\b/.test(code),
    'client.js must start with the generated-file marker; run `pnpm build` instead of editing it',
  )
  check(
    code.includes('window.__ModuleLoader__.load('),
    'client.js must contain window.__ModuleLoader__.load(...)',
  )
  check(
    code.includes(`id: ${JSON.stringify(pkg.name)}`),
    `client.js must register module id ${JSON.stringify(pkg.name)}`,
  )
  const loadCalls = code.match(/window\.__ModuleLoader__\.load\(/g) ?? []
  check(loadCalls.length === 1, `client.js must contain exactly one module loader call (found ${loadCalls.length})`)
  const requiredIds = [...code.matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)].map(match => match[2])
  check(
    requiredIds.includes('react'),
    'client.js must keep React external via require("react")',
  )
  const unexpected = [...new Set(requiredIds.filter(id => id !== 'react'))]
  check(
    unexpected.length === 0,
    `client.js must only require "react"; found ${unexpected.map(id => JSON.stringify(id)).join(', ')}`,
  )
  check(
    !/require\(\s*['"]@deepseek-ai\//.test(code),
    'client.js must not require any @deepseek-ai package; React is the only external module',
  )
}

// ----- source imports -------------------------------------------------------

const clientSourceFiles = repoFiles().filter(
  file => file.startsWith('src/client/') && /\.(?:js|jsx|mjs|cjs|ts|tsx)$/.test(file),
)
check(clientSourceFiles.length > 0, 'src/client must contain at least one client source file')
for (const file of clientSourceFiles) {
  const source = readText(file) ?? ''
  const specifiers = [
    ...source.matchAll(/(?:from\s*|import\s*\(\s*|require\(\s*)['"](@deepseek-ai\/[^'"]+)['"]/g),
  ].map(match => match[1])
  if (specifiers.length > 0) {
    failures.push(
      `${file} imports DSH package(s) directly (${[...new Set(specifiers)].join(', ')}); client code may only import "react" and relative modules`,
    )
  }
}

// ----- result ---------------------------------------------------------------

if (failures.length > 0) {
  console.error(`manifest check failed (${failures.length} problem${failures.length === 1 ? '' : 's'}):`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exitCode = 1
} else {
  console.log(
    `manifest OK: ${pkg.name}@${pkg.version} (DSH ${DSH_RANGE}) - ${checks} checks passed`,
  )
}
