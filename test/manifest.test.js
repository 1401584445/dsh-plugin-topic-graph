import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

test('manifest declares the bundle, client, and supported DSH version', () => {
  assert.equal(pkg.name, '@local/dsh-plugin-topic-graph')
  assert.equal(pkg.engines.dsh, '^0.4.0-rc.1')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-connection'))
})

test('display metadata and icon exist', () => {
  const iconPath = pkg.icon ?? 'icon.svg'
  assert.ok(existsSync(iconPath))
  const zh = JSON.parse(readFileSync('locale/zh.json', 'utf8'))
  const en = JSON.parse(readFileSync('locale/en.json', 'utf8'))
  assert.equal(zh.meta.title, '话题图谱')
  assert.equal(en.meta.title, 'Topic Graph')
  assert.ok(zh.meta.description.length > 20)
  assert.ok(en.meta.description.length > 20)
  assert.ok(readFileSync(iconPath).byteLength < 256 * 1024)
})
