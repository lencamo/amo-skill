#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const base = new URL('../runtime/', import.meta.url);
const cli = fileURLToPath(new URL('bin/amo-workbench.mjs', base));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function verify() {
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('需要 Node.js 20 或以上');
  const bytes = await fs.readFile(new URL('bundle.json', base));
  const { version, hashes } = JSON.parse(bytes);
  for (const file of ['package.json', 'bin/amo-workbench.mjs', 'web/app.js', 'web/index.html',
    'web/styles.css', 'server/index.mjs', 'server/local.mjs', 'server/store.mjs', 'server/orca.mjs', 'server/design-flow.mjs', 'server/design-review.mjs',
    'server/studio.mjs', 'web/studio.js', 'web/studio.css', 'web/preview-bridge.js',
    'web/component-model.js', 'web/components.js', 'web/components.css']) {
    if (hash(await fs.readFile(new URL(file, base))) !== hashes[file]) throw new Error('运行包校验失败 ' + file);
  }
  if (JSON.parse(await fs.readFile(new URL('package.json', base))).version !== version) {
    throw new Error('运行包版本不一致');
  }
  return { version, digest: hash(bytes) };
}

async function health(url) {
  try {
    const response = await fetch(url + '/api/health', { headers: { Connection: 'close' }, signal: AbortSignal.timeout(1200), redirect: 'error' });
    const data = await response.json();
    if (!response.ok || data.service !== 'amo-workbench') throw new Error('端口由其他程序占用');
    return data;
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    throw new Error('端口已有服务且无法确认身份，请检查本机端口设置', { cause: error });
  }
}

// 仅接管本机启动记录、随机实例标识与 PID 一致的子进程。旧版手动服务或其他工具保持原样。
async function ensureServer(home, port, bundle) {
  const url = 'http://127.0.0.1:' + port;
  const record = path.join(home, 'service-' + port + '.json');
  const running = await health(url);
  if (running) {
    const owner = JSON.parse(await fs.readFile(record, 'utf8').catch(() => 'null'));
    if (!owner?.instance || !Number.isSafeInteger(owner.pid) || owner.pid <= 1 ||
        running.instance !== owner.instance || running.pid !== owner.pid) {
      throw new Error('该端口已有独立工作台，请使用 --port 指定空闲端口');
    }
    if (running.version === bundle.version && owner.digest === bundle.digest) return url;
    process.kill(owner.pid, 'SIGTERM');
    // 旧服务退出阶段 HTTP 连接可能重置，先确认进程已结束再检查端口。
    for (let i = 0; i < 30; i++) {
      await delay(100);
      try {
        process.kill(owner.pid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') break;
        throw error;
      }
    }
    if (await health(url)) throw new Error('端口仍被占用，已停止重启');
  }
  await fs.mkdir(home, { recursive: true });
  const instance = randomUUID();
  const log = await fs.open(path.join(home, 'workbench.log'), 'a', 0o600);
  const child = spawn(process.execPath, [cli, 'start', '--port', String(port)], {
    detached: true, cwd: home, stdio: ['ignore', log.fd, log.fd],
    env: { ...process.env, AMO_WORKBENCH_INSTANCE: instance }
  });
  child.unref();
  await log.close();
  for (let i = 0; i < 60; i++) {
    await delay(100);
    const state = await health(url);
    if (state?.instance === instance && state.pid === child.pid && state.version === bundle.version) {
      await fs.writeFile(record, JSON.stringify({ ...bundle, instance, pid: child.pid }), { mode: 0o600 });
      return url;
    }
    if (child.exitCode !== null) break;
  }
  throw new Error('工作台启动失败，请查看 ' + path.join(home, 'workbench.log'));
}

async function main() {
  const [command = 'open', ...args] = process.argv.slice(2);
  const bundle = await verify();
  if (command === 'verify') return console.log(JSON.stringify({ ok: true, ...bundle }));
  if (!['verify','open','help','list','discover','start','inspect','flow','record','review','sessions','register','publish-version','confirm'].includes(command)) {
    throw new Error('未知操作，请使用 help 查看命令');
  }
  if (command === 'help') {
    console.log('launcher.mjs verify | open [--task <id>] [--root <dir>] [--port <port>]，其余命令同内置 CLI');
    return import(new URL('bin/amo-workbench.mjs', base));
  }
  const flags = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i].startsWith('--') || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error('参数需要成对提供 ' + args[i]);
    }
    flags[args[i].slice(2)] = args[i + 1];
  }
  const { localSettings, getWorkbenchHome } = await import(new URL('server/local.mjs', base));
  const { discoverTasks, loadTaskState } = await import(new URL('server/store.mjs', base));
  const { roots, port } = await localSettings(flags);
  if (!['discover', 'start', 'sessions'].includes(command)) {
    const { warnings } = await discoverTasks(roots);
    for (const warning of warnings) console.error(warning);
  }
  if (command !== 'open') return import(new URL('bin/amo-workbench.mjs', base));
  const task = flags.task ? await loadTaskState(flags.task) : null;
  const url = await ensureServer(getWorkbenchHome(), port, bundle);
  console.log(JSON.stringify({
    ok: true, version: bundle.version, url: url + (task ? '/?task=' + encodeURIComponent(flags.task) : '/'),
    currentVersion: task?.manifest.currentVersionId, revision: task?.revision
  }));
}

main().catch(error => {
  console.error('[amo-workbench] ' + error.message);
  process.exitCode = 1;
});
