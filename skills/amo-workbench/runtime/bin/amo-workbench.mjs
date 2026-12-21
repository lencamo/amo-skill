#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { localSettings } from '../server/local.mjs';
import { createWorkbenchServer } from '../server/index.mjs';
import {
  discoverTasks,
  loadTaskState,
  registerTask,
  listRegisteredTasks,
  publishVersion,
  confirmVersion
} from '../server/store.mjs';
import { listOrcaSessions } from '../server/orca.mjs';

import { decisionFromFlags, fileHash, readFlow, recordDecision } from '../server/design-flow.mjs';
import { reviewDesign } from '../server/design-review.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0] || 'help', positionals, flags };
}

async function pingRunningServer(port, taskId) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    await fetch(`http://127.0.0.1:${port}/api/tasks/${encodeURIComponent(taskId)}/refresh`, {
      method: 'POST',
      signal: controller.signal
    });
    clearTimeout(timer);
  } catch {
    // 服务未启动或端口不同时静默忽略
  }
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const { port, roots } = await localSettings(flags);
  if (['discover', 'start'].includes(command)) {
    const result = await discoverTasks(roots);
    if (command === 'discover') {
      console.log(JSON.stringify({ ok: true, ...result }, null, 2));
      return;
    }
    for (const warning of result.warnings) console.error(warning);
  }

  if (['flow', 'record', 'review'].includes(command)) {
    const input = flags.input ? JSON.parse(await fs.readFile(path.resolve(flags.input), 'utf8')) : undefined;
    let result;
    if (command === 'record') {
      if (flags.input && flags.kind) throw new Error('请选择参数或文件中的一种记录方式');
      result = await recordDecision(flags.task, flags.input ? input : decisionFromFlags(flags), flags.expect, flags['expect-flow']);
      await pingRunningServer(port, flags.task);
    } else if (command === 'review') {
      const { manifest, taskDir } = await loadTaskState(flags.task);
      result = reviewDesign(manifest, flags.version || manifest.currentVersionId, input);
      if (await fileHash(taskDir, 'versions/' + result.versionId + '/index.html') !== result.sourceHash) {
        throw new Error('复审快照校验不符');
      }
    } else {
      result = await readFlow(flags.task, { history: flags.history === 'full' });
    }
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return;
  }

  if (command === 'inspect') {
    const state = await loadTaskState(flags.task);
    const { manifest, revision, annotations, designDoc, taskDir } = state;
    const version = flags.version || manifest.currentVersionId;
    if (!manifest.versions.some(item => item.id === version)) throw new Error('找不到指定版本');
    console.log(JSON.stringify({
      ok: true, taskId: manifest.id, taskDir, revision, designDoc, version,
      currentVersion: manifest.currentVersionId, confirmedVersion: manifest.confirmedVersionId,
      annotations: annotations.filter(note => note.versionId === version)
    }, null, 2));
    return;
  }

  if (command === 'start') {
    const server = createWorkbenchServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    console.log(`[amo-workbench] running at http://127.0.0.1:${port}`);
    return;
  }

  let pages;
  if (command === 'register' || command === 'publish-version') {
    if (flags['pages-file']) {
      pages = JSON.parse(await fs.readFile(path.resolve(flags['pages-file']), 'utf8'));
    } else if (flags.pages) {
      pages = JSON.parse(flags.pages);
    }
    if (pages !== undefined && (!Array.isArray(pages) || !pages.length || pages.some(page => !page?.id || !page.label))) {
      throw new Error('页面清单应为带 id、label 的非空数组');
    }
  }

  if (command === 'register') {
    const result = await registerTask({
      id: flags.id,
      title: flags.title,
      project: flags.project || '',
      subtitle: flags.subtitle || '页面与交互设计',
      taskDir: flags.dir,
      prototypePath: flags.html,
      pages,
      orcaSessionId: flags['orca-session'] || '',
      defaultDevice: typeof flags.device === 'string' ? flags.device : '',
      platform: typeof flags.platform === 'string' ? flags.platform : '',
      designDocPath: typeof flags.design === 'string' ? flags.design : '',
      versionLabel: flags.version || 'v1',
      summary: flags.summary || '初始预览版本'
    });
    await pingRunningServer(port, result.taskId);
    console.log(
      JSON.stringify(
        {
          ok: true,
          taskId: result.taskId,
          taskDir: result.taskDir,
          url: `http://127.0.0.1:${port}/?task=${encodeURIComponent(result.taskId)}`
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'publish-version') {
    const resolveIds = flags.resolve
      ? String(flags.resolve)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    if (!flags.expect && !flags['expect-version']) throw new Error('请先 inspect，再传 --expect <revision> 或 --expect-version <vN>');
    const result = await publishVersion(flags.task, {
      expectedRevision: flags.expect,
      expectedVersion: flags['expect-version'],
      pages,
      htmlPath: flags.html,
      originVersionId: flags.origin,
      summary: flags.summary || '根据讨论方案更新',
      roundId: flags.round || '',
      resolveAnnotationIds: resolveIds
    });
    await pingRunningServer(port, flags.task);
    console.log(
      JSON.stringify(
        {
          ok: true,
          taskId: flags.task,
          version: result.version,
          url: `http://127.0.0.1:${port}/?task=${encodeURIComponent(flags.task)}`
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'confirm') {
    if (!flags.version || !flags.expect) throw new Error('请提供 --version <vN> 和 inspect 返回的 --expect <revision>');
    const result = await confirmVersion(flags.task, flags.version, {
      expectedRevision: flags.expect,
      note: flags.note || ''
    });
    await pingRunningServer(port, flags.task);
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return;
  }

  if (command === 'list') {
    const entries = await listRegisteredTasks();
    const tasks = flags.view === 'brief'
      ? entries.map(({ id, title, project, taskDir, currentVersionId }) => ({ id, title, project, taskDir, currentVersionId }))
      : entries;
    console.log(JSON.stringify({ ok: true, tasks }, null, 2));
    return;
  }

  if (command === 'sessions') {
    const res = await listOrcaSessions({ preferredRepo: flags.repo || '' });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log(`amo-workbench CLI

用法：
  node bin/amo-workbench.mjs start [--port 4310] [--root <任务根目录>]
  node bin/amo-workbench.mjs discover [--root <任务根目录>]
  node bin/amo-workbench.mjs inspect --task <id> [--version <vN>]
  node bin/amo-workbench.mjs flow --task <id> [--history full]
  node bin/amo-workbench.mjs record --task <id> --expect <revision> --expect-flow <序号> --kind <类型> --version <vN> --mode <模式> --choice <决定> --next <下一步> [--target <端/画板/状态>] [--evidence <相对路径>] [--interactions <交互>] [--from <原版> --hash <新稿SHA256>]
  node bin/amo-workbench.mjs record --task <id> --expect <revision> --expect-flow <序号> --input <单条决定.json>
  node bin/amo-workbench.mjs review --task <id> [--version <vN>] [--input <量测与组件.json>]
  node bin/amo-workbench.mjs register --id <id> --title <标题> --dir <任务目录> --html <原型HTML> [--project <项目>] [--platform weapp|h5|web] [--device desktop|mobile] [--design <DESIGN.md>] [--pages-file <pages.json>]
  node bin/amo-workbench.mjs publish-version --task <id> --html <新HTML> --expect <revision> [--pages-file <pages.json>] [--round <roundId>] [--summary <说明>] [--resolve <note1,note2>]
  node bin/amo-workbench.mjs confirm --task <id> --version <vN> --expect <revision> [--note <备注>]
  node bin/amo-workbench.mjs list [--view brief]
  node bin/amo-workbench.mjs sessions [--repo <repoName>]
`);
}

main().catch((error) => {
  console.error(`[amo-workbench] ${error.message}`);
  process.exit(1);
});
