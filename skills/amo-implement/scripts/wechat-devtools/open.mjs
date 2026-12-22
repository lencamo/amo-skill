import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'

const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const [dir, action, expected, ...extra] = process.argv.slice(2)

function run() {
  if (!dir || dir.startsWith('-') || (action !== undefined && (action !== '--open' || !expected || extra.length))) {
    throw Error('用法 node open.mjs <微信项目目录> [--open <预期AppID>]')
  }
  const project = realpathSync(dir)
  const config = read(join(project, 'project.config.json'))
  const local = join(project, 'project.private.config.json')
  // 私有配置与共享配置冲突时，先核实 IDE 真实入口，避免打开另一份构建。
  if (existsSync(local)) {
    const overrides = read(local)
    for (const key of ['appid', 'miniprogramRoot', 'compileType']) {
      if (key in overrides && overrides[key] !== config[key]) throw Error('请核对私有配置 ' + key)
    }
  }
  if (config.compileType && config.compileType !== 'miniprogram') throw Error('需要小程序工程')
  const subdir = config.miniprogramRoot || '.'
  if (typeof subdir !== 'string' || isAbsolute(subdir)) throw Error('请核对 miniprogramRoot 相对路径')
  const root = realpathSync(join(project, subdir))
  const rel = relative(project, root)
  if (isAbsolute(rel) || rel.split(/[\\/]/)[0] === '..') throw Error('小程序目录超出项目范围')
  const app = read(join(root, 'app.json'))
  const entry = app.entryPagePath || app.pages?.[0]
  if (!Array.isArray(app.pages) || !app.pages.length || typeof entry !== 'string' || !entry.trim()) throw Error('缺少小程序页面入口')
  console.log(JSON.stringify({ project, root, name: config.projectname, appid: config.appid, entry }))
  if (!action) return
  if (expected !== config.appid || !expected.trim()) throw Error('AppID 不符，未打开')
  const suffix = 'wechatwebdevtools.app/Contents/MacOS/cli'
  const cli = process.env.WECHAT_DEVTOOLS_CLI || ['/Applications', join(homedir(), 'Applications')]
    .map(base => join(base, suffix)).find(existsSync)
  if (!cli || !isAbsolute(cli)) throw Error('请指定 WECHAT_DEVTOOLS_CLI 绝对路径')
  // 禁用交互输入，端口关闭时不代答启用提示。
  const result = spawnSync(cli, ['open', '--project', project], {
    stdio: ['ignore', 'inherit', 'inherit'], timeout: 30000
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

try {
  run()
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
}
