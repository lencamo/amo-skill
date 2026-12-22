import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { capture } from '../wechat-devtools/capture.mjs'

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wx test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('仅显式打开匹配项目，路径含空格时也作为单个参数传入', t => {
  const dir = workspace(t)
  const cli = join(dir, 'cli')
  writeFileSync(cli, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 })
  writeFileSync(join(dir, 'app.json'), '{"pages":["home"]}')
  writeFileSync(join(dir, 'project.config.json'), '{"appid":"demo"}')
  const script = fileURLToPath(new URL('../wechat-devtools/open.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [script, dir, ...args], {
    encoding: 'utf8', env: { ...process.env, WECHAT_DEVTOOLS_CLI: cli }
  })
  const { project } = JSON.parse(run().stdout)
  assert.equal(run('--open', 'other').status, 1)
  assert.deepEqual(run('--open', 'demo').stdout.trim().split('\n').slice(1), ['open', '--project', project])
  writeFileSync(join(dir, 'project.private.config.json'), '{"appid":"other"}')
  assert.equal(run('--open', 'demo').status, 1)
})

test('截图前后状态须匹配，保留既有证据并区分逻辑宽度与图片宽度', async t => {
  const dir = workspace(t)
  const file = join(dir, 'home.png')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const page = { path: 'home', ready: true }
  const mp = {
    currentPage: () => page, systemInfo: () => ({ windowWidth: 390, windowHeight: 762 }),
    screenshot: ({ path }) => writeFileSync(path, png)
  }
  const take = () => capture(mp, '/home', file, p => p.ready)
  const result = await take()
  assert.deepEqual([result.windowWidth, result.width], [390, 1])
  await assert.rejects(take(), { code: 'EEXIST' })
  mp.screenshot = () => { page.path = 'login' }
  await assert.rejects(take(), /状态不符/)
  page.path = 'home'
  page.ready = false
  await assert.rejects(take(), /状态不符/)
  assert.deepEqual(readdirSync(dir), ['home.png'])
  assert.deepEqual(readFileSync(file), png)
})
