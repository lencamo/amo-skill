import { studio, candidate, submitDesign } from './studio.mjs';
import { previewBridge, temporaryStorage } from '../web/preview-bridge.js';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertRevision,
  taskRevision,
  assertNoConflictFiles,
  listRegisteredTasks,
  loadTaskState,
  readDesignDoc,
  updateTaskMeta,
  addAnnotation,
  updateAnnotation,
  deleteAnnotation,
  createNextRound,
  readRound,
  saveRound,
  publishVersion,
  createDraftFromVersion,
  confirmVersion,
  getVersionHtmlPath,
  resolveTaskDir,
  makeId,
  nowIso
} from './store.mjs';
import {
  listOrcaSessions,
  sendToOrcaSession,
  waitForOrcaRequest,
  readLatestAssistantReply,
  buildRoundPrompt
} from './orca.mjs';

const { version } = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) {
      const err = new Error('请求体过大');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('请求体不是有效的 JSON');
    err.statusCode = 400;
    throw err;
  }
}

/**
 * 注入极简同源桥接脚本，仅拦截 window.open 以便详情链接在工作台 iframe 内无缝跳转。
 */
function injectPrototypeBridge(html, extra = '') {
  const bridge = `<script>(function(){if(window.__amoWorkbenchBridged)return;window.__amoWorkbenchBridged=true;var origOpen=window.open;window.open=function(url){try{var u=new URL(url,location.href);if(u.hash){parent.postMessage({type:"amo-prototype-route",hash:u.hash},"*");return null;}}catch(e){}return origOpen?origOpen.apply(window,arguments):null;};})();</script>`;
  // 仅检查文档开头，避免匹配脚本模板里的 <header> 或 <head>。保留 doctype 以维持标准模式。
  const prefix = /^(?:\s|<!--[\s\S]*?-->|<!doctype\s[^>]*>|<html(?:\s[^>]*)?>)*(?:<head(?:\s[^>]*)?>)?/i;
  return html.replace(prefix, match => match + extra + bridge);
}

export function createWorkbenchServer({ orcaClient } = {}) {
  const orca = orcaClient || {
    listOrcaSessions,
    sendToOrcaSession,
    waitForOrcaRequest,
    readLatestAssistantReply,
    buildRoundPrompt
  };

  /** @type {Map<string, Set<http.ServerResponse>>} */
  const sseClients = new Map();

  function broadcast(taskId, event, data) {
    const set = sseClients.get(taskId);
    if (!set || !set.size) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        set.delete(res);
      }
    }
  }

  /**
   * 异步等待 Orca 会话完成本轮思考/修改，并将助手回复自动同步回轮次文件与浏览器。
   */
  function trackOrcaTurn({ taskId, taskDir, roundId, sessionId, requestId, action, marker }) {
    (async () => {
      const waitRes = await orca.waitForOrcaRequest(requestId, 300);
      const latestRound = await readRound(taskDir, roundId);

      // 若外部（如 CLI publish-version）已把该轮标记为 applied，则不覆盖终态，仅补充回复文本。
      if (!waitRes.ok) {
        if (latestRound.status === 'thinking' || latestRound.status === 'applying') {
          latestRound.status = action === 'approve' || action === 'direct_apply' ? 'proposed' : 'error';
        }
        latestRound.orca.error = waitRes.error || '等待回复超时，可在 Orca 会话中查看或手动点击同步';
        latestRound.messages.push({
          id: makeId('msg'),
          role: 'system',
          kind: 'error',
          text: latestRound.orca.error,
          createdAt: nowIso()
        });
        await saveRound(taskDir, latestRound);
        broadcast(taskId, 'round_updated', { roundId, status: latestRound.status });
        return;
      }

      const readRes = await orca.readLatestAssistantReply(sessionId, { marker, limit: 24 });
      const refreshedRound = await readRound(taskDir, roundId);
      const replyText = readRes.ok && readRes.text
        ? readRes.text
        : 'AI 已在 Orca 会话中回复（点击「同步会话回复」可刷新全文）。';

      const alreadyApplied = !!refreshedRound.resultVersionId;
      const isExecution = action === 'approve' || action === 'direct_apply';

      refreshedRound.orca.lastSyncedAt = nowIso();
      refreshedRound.orca.error = '';

      if (!alreadyApplied) {
        refreshedRound.status = 'proposed';
        if (isExecution) refreshedRound.orca.error = '未检测到本轮新版本，请核对执行结果';
      }

      refreshedRound.messages.push({
        id: makeId('msg'),
        role: 'assistant',
        kind: isExecution ? 'result' : 'proposal',
        text: replyText,
        createdAt: nowIso()
      });
      await saveRound(taskDir, refreshedRound);
      broadcast(taskId, 'round_updated', { roundId, status: refreshedRound.status });
    })().catch(async (error) => {
      try {
        const failedRound = await readRound(taskDir, roundId);
        if (!failedRound.resultVersionId) failedRound.status = 'error';
        failedRound.orca.error = error.message || '同步 Orca 回复异常';
        await saveRound(taskDir, failedRound);
        broadcast(taskId, 'round_updated', { roundId, status: 'error' });
      } catch {
        // 忽略二次错误
      }
    });
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    const method = req.method || 'GET';

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'amo-workbench', version, pid: process.pid, instance: process.env.AMO_WORKBENCH_INSTANCE || '', now: nowIso() });
    }

    if (method === 'GET' && pathname === '/api/orca/sessions') {
      const repo = url.searchParams.get('repo') || '';
      const result = await orca.listOrcaSessions({ preferredRepo: repo });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'GET' && pathname === '/api/tasks') {
      const tasks = await listRegisteredTasks();
      return sendJson(res, 200, { ok: true, tasks });
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)(\/.*)?$/);
    if (taskMatch) {
      const taskId = taskMatch[1];
      const subPath = taskMatch[2] || '';

      if (method !== 'GET' && subPath !== '/refresh') {
        await assertNoConflictFiles(await resolveTaskDir(taskId));
        if (req.headers['if-match']) {
          assertRevision((await loadTaskState(taskId)).revision, req.headers['if-match']);
        }
      }

      if (method === 'GET' && subPath === '') {
        const state = await loadTaskState(taskId);
        return sendJson(res, 200, { ok: true, ...state, manifest: { ...state.manifest, orcaSessionId: state.orcaSessionId } });
      }

      if (method === 'GET' && subPath === '/studio') {
        return sendJson(res, 200, await studio(taskId, url.searchParams.get('version'), url.searchParams.get('surface')));
      }
      const item = subPath.match(/^\/studio\/([\w.-]+)\/(\d+)\/([a-f0-9]{64})\.html$/);
      if (method === 'GET' && item) {
        const html = await candidate(taskId, item[1], Number(item[2]), item[3]);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES['.html'], 'Cache-Control': 'no-store',
          'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"
        });
        const memory = '<script>(' + temporaryStorage.toString() + ')()</script>';
        return res.end(injectPrototypeBridge(html.toString(), memory) + '<script>(' + previewBridge.toString() + ')()</script>');
      }
      if (method === 'POST' && subPath === '/studio') {
        const result = await submitDesign(taskId, await readJsonBody(req), req.headers['if-match'], orca, req.socket.localPort);
        broadcast(taskId, 'task_updated', { taskId });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (method === 'GET' && subPath === '/design') {
        const designDoc = await readDesignDoc(taskId);
        return sendJson(res, 200, { ok: true, designDoc });
      }

      if (method === 'GET' && subPath === '/events') {
        await resolveTaskDir(taskId);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ taskId, now: nowIso() })}\n\n`);
        let set = sseClients.get(taskId);
        if (!set) {
          set = new Set();
          sseClients.set(taskId, set);
        }
        set.add(res);
        const keepAlive = setInterval(() => {
          try {
            res.write(': keepalive\n\n');
          } catch {
            clearInterval(keepAlive);
          }
        }, 25000);
        const cleanup = () => {
          clearInterval(keepAlive);
          set.delete(res);
        };
        req.on('close', cleanup);
        res.on('error', cleanup);
        return;
      }

      if (method === 'POST' && subPath === '/refresh') {
        broadcast(taskId, 'task_updated', { taskId, now: nowIso() });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'PATCH' && subPath === '') {
        const body = await readJsonBody(req);
        const manifest = await updateTaskMeta(taskId, body);
        broadcast(taskId, 'task_updated', { taskId });
        return sendJson(res, 200, { ok: true, manifest });
      }

      // 托管某版本的原型 HTML（同源加载）
      const protoMatch = subPath.match(/^\/versions\/([^/]+)\/prototype\.html$/);
      if (method === 'GET' && protoMatch) {
        const versionId = protoMatch[1];
        const taskDir = await resolveTaskDir(taskId);
        const htmlPath = getVersionHtmlPath(taskDir, versionId);
        const html = await fs.readFile(htmlPath, 'utf8');
        const download = url.searchParams.get('download') === '1';
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          ...(download
            ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(taskId)}-${versionId}.html"` }
            : {})
        });
        const viewport = url.searchParams.get('studio') === '1' ? '<script>(' + previewBridge.toString() + ')()</script>' : '';
        res.end(download ? html : injectPrototypeBridge(html) + viewport);
        return;
      }

      // 标注 CRUD
      if (method === 'POST' && subPath === '/annotations') {
        const body = await readJsonBody(req);
        const note = await addAnnotation(taskId, body);
        broadcast(taskId, 'task_updated', { taskId });
        return sendJson(res, 201, { ok: true, note, revision: (await loadTaskState(taskId)).revision });
      }

      const noteMatch = subPath.match(/^\/annotations\/([^/]+)$/);
      if (noteMatch && method === 'PATCH') {
        const body = await readJsonBody(req);
        const note = await updateAnnotation(taskId, noteMatch[1], body);
        broadcast(taskId, 'task_updated', { taskId });
        return sendJson(res, 200, { ok: true, note, revision: (await loadTaskState(taskId)).revision });
      }
      if (noteMatch && method === 'DELETE') {
        const result = await deleteAnnotation(taskId, noteMatch[1]);
        broadcast(taskId, 'task_updated', { taskId });
        return sendJson(res, 200, { ok: true, ...result, revision: (await loadTaskState(taskId)).revision });
      }

      // 发起/继续两段式方案讨论，或直接修改预览
      if (method === 'POST' && subPath === '/rounds/send') {
        const body = await readJsonBody(req);
        const action = body.action || 'proposal';
        if (!['proposal', 'followup', 'approve', 'direct_apply'].includes(action)) {
          return sendJson(res, 400, { ok: false, error: `不支持的交互动作：${action}` });
        }

        const state = await loadTaskState(taskId, { includeFlow: true });
        const { taskDir, manifest, annotations } = state;
        const sessionId = String(body.orcaSessionId || state.orcaSessionId || '').trim();
        const page = body.page || manifest.pages[0]?.id || 'index';
        const pageObj = manifest.pages.find((p) => p.id === page);
        const pageLabel = pageObj?.label || page;

        let round;
        if ((action === 'followup' || action === 'approve') && body.roundId) {
          round = await readRound(taskDir, body.roundId);
        } else {
          const versionId = body.versionId || manifest.currentVersionId;
          const version = manifest.versions.find((v) => v.id === versionId);
          if (!version || version.status !== 'draft') {
            return sendJson(res, 400, { ok: false, error: '当前版本为只读确认版，请先新建草稿后再发起修改' });
          }
          const pageNote = String(body.pageNote || '').trim();
          const requestedIds = Array.isArray(body.annotationIds) ? new Set(body.annotationIds) : null;
          const attachedNotes = annotations.filter(
            (n) =>
              n.versionId === versionId &&
              n.status === 'pending' &&
              (!requestedIds || requestedIds.has(n.id))
          );

          if (!pageNote && !attachedNotes.length) {
            return sendJson(res, 400, {
              ok: false,
              error: '请至少填写整页调整想法，或添加 1 条局部标注'
            });
          }

          const created = await createNextRound(taskId, {
            versionId,
            page,
            scene: body.scene || 'list',
            device: body.device || 'desktop',
            pageNote,
            annotations: attachedNotes,
            mode: action === 'direct_apply' ? 'apply' : 'proposal'
          });
          round = created.round;
        }

        const followUpText = String(body.followUpText || '').trim();
        if (action === 'followup' && !followUpText) {
          return sendJson(res, 400, { ok: false, error: '请填写补充说明或追问内容' });
        }

        const userSummary =
          action === 'proposal'
            ? [
                round.pageNote ? `整页想法：${round.pageNote}` : '',
                round.annotations.length ? `附带 ${round.annotations.length} 条局部标注` : ''
              ]
                .filter(Boolean)
                .join('\n')
            : action === 'followup'
              ? followUpText
              : action === 'approve'
                ? followUpText || '认可当前方案，请开始修改并生成新版本预览。'
                : [
                    '【直接修改预览】',
                    round.pageNote ? `整页想法：${round.pageNote}` : '',
                    round.annotations.length ? `附带 ${round.annotations.length} 条局部标注` : ''
                  ]
                    .filter(Boolean)
                    .join('\n');

        round.messages.push({
          id: makeId('msg'),
          role: 'user',
          kind: action === 'approve' ? 'approve' : action === 'followup' ? 'followup' : 'request',
          text: userSummary,
          createdAt: nowIso()
        });

        const marker = `[amo-workbench:${manifest.id}:${round.id}:${action}]`;
        const offline = !sessionId || body.offlineOnly;
        round.status = action === 'approve' || action === 'direct_apply' ? 'applying' : 'thinking';
        round.orca.error = sessionId ? '' : '当前未绑定 Orca 会话，可复制指令发送。';
        const persistPrompt = async () => {
          await saveRound(taskDir, round);
          broadcast(taskId, 'round_updated', { roundId: round.id, status: round.status });
          return orca.buildRoundPrompt({
            action, task: manifest, taskDir, round, followUpText, pageLabel,
            revision: taskRevision(state, round)
          });
        };
        const promptText = await persistPrompt();
        if (offline) {
          return sendJson(res, 200, { ok: true, dispatched: false, fallbackPrompt: promptText, round });
        }

        const sendRes = await orca.sendToOrcaSession(sessionId, promptText);
        if (!sendRes.ok) {
          round.status = 'error';
          round.orca.error = sendRes.error || '发送至 Orca 会话失败';
          round.messages.push({
            id: makeId('msg'),
            role: 'system',
            kind: 'error',
            text: `直连发送失败：${round.orca.error}（已保存到本地文件，可点击复制兜底发送）`,
            createdAt: nowIso()
          });
          return sendJson(res, 200, {
            ok: true, dispatched: false, error: round.orca.error, fallbackPrompt: await persistPrompt(), round
          });
        }

        if (sendRes.requestId) {
          trackOrcaTurn({
            taskId,
            taskDir,
            roundId: round.id,
            sessionId,
            requestId: sendRes.requestId,
            action,
            marker
          });
        }

        return sendJson(res, 200, {
          ok: true,
          dispatched: true,
          requestId: sendRes.requestId,
          fallbackPrompt: promptText,
          round
        });
      }

      // 手动同步某轮 Orca 最新回复（用于超时或网络抖动后的恢复按钮）
      const syncRoundMatch = subPath.match(/^\/rounds\/([^/]+)\/sync$/);
      if (method === 'POST' && syncRoundMatch) {
        const roundId = syncRoundMatch[1];
        const { taskDir, manifest, orcaSessionId: sessionId } = await loadTaskState(taskId);
        const round = await readRound(taskDir, roundId);
        if (!sessionId) {
          return sendJson(res, 400, { ok: false, error: '该轮次未绑定 Orca 会话' });
        }
        const readRes = await orca.readLatestAssistantReply(sessionId, {
          marker: `[amo-workbench:${manifest.id}:${round.id}:`,
          limit: 24
        });
        if (!readRes.ok) {
          return sendJson(res, 502, { ok: false, error: readRes.error });
        }
        if (readRes.text) {
          const lastMsg = round.messages.at(-1);
          if (!lastMsg || lastMsg.role !== 'assistant' || lastMsg.text !== readRes.text) {
            round.messages.push({
              id: makeId('msg'),
              role: 'assistant',
              kind: round.status === 'applying' ? 'result' : 'proposal',
              text: readRes.text,
              createdAt: nowIso()
            });
          }
          if (round.status === 'thinking' || round.status === 'error') {
            round.status = 'proposed';
          }
          round.orca.error = '';
          round.orca.lastSyncedAt = nowIso();
          await saveRound(taskDir, round);
          broadcast(taskId, 'round_updated', { roundId: round.id, status: round.status });
        }
        return sendJson(res, 200, { ok: true, state: readRes.state, round });
      }

      // 发布新版本 / 基于历史版本新建草稿 / 确认定稿
      if (method === 'POST' && subPath === '/versions') {
        const body = await readJsonBody(req);
        const result = await publishVersion(taskId, {
          ...body, expectedRevision: req.headers['if-match'] || body.expectedRevision
        });
        broadcast(taskId, 'task_updated', { taskId, newVersionId: result.version.id });
        return sendJson(res, 201, { ok: true, ...result });
      }

      if (method === 'POST' && subPath === '/drafts') {
        const body = await readJsonBody(req);
        const version = await createDraftFromVersion(taskId, body.baseVersionId, req.headers['if-match']);
        broadcast(taskId, 'task_updated', { taskId, newVersionId: version.id });
        return sendJson(res, 201, { ok: true, version });
      }

      const confirmMatch = subPath.match(/^\/versions\/([^/]+)\/confirm$/);
      if (method === 'POST' && confirmMatch) {
        const body = await readJsonBody(req);
        const result = await confirmVersion(taskId, confirmMatch[1], {
          ...body, expectedRevision: req.headers['if-match'] || body.expectedRevision
        });
        broadcast(taskId, 'task_updated', { taskId, confirmedVersionId: result.version.id });
        return sendJson(res, 200, { ok: true, ...result });
      }

      return sendJson(res, 404, { ok: false, error: `未知任务接口：${method} ${pathname}` });
    }

    // 静态工作台前端资源
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const targetPath = path.resolve(WEB_DIR, relPath);
    if (!targetPath.startsWith(WEB_DIR + path.sep) && targetPath !== WEB_DIR) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const content = await fs.readFile(targetPath);
      const ext = path.extname(targetPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  }

  // 让同一任务的后一个写请求在前一个落盘后校验版本，避免两次并发标注互相覆盖。
  const writes = new Map();
  const server = http.createServer((req, res) => {
    const key = req.method !== 'GET' && req.url.match(/^\/api\/tasks\/([^/?]+)/)?.[1];
    const pending = key ? writes.get(key) : null;
    const request = (pending || Promise.resolve()).then(() => handleRequest(req, res)).catch((error) => {
      if (res.headersSent || res.writableEnded) {
        try {
          res.end();
        } catch {
          // 忽略已断开响应的收尾错误
        }
        return;
      }
      const code = error.statusCode || (error.code === 'ENOENT' ? 404 : 500);
      sendJson(res, code, { ok: false, error: error.message || '服务内部错误' });
    });
    if (key) {
      writes.set(key, request);
      request.finally(() => {
        if (writes.get(key) === request) writes.delete(key);
      });
    }
  });

  return server;
}
