import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/amo-workbench.mjs');

function getOrcaBin() {
  return process.env.AMO_ORCA_BIN || 'orca';
}

function tryParseJson(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // 某些情况下 CLI 可能在 JSON 前后输出提示行，尝试提取最外层对象
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function runOrca(args, timeoutMs = 15000) {
  try {
    const { stdout, stderr } = await execFileAsync(getOrcaBin(), args, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      env: process.env
    });
    return { ok: true, code: 0, stdout, stderr, json: tryParseJson(stdout) };
  } catch (error) {
    const stdout = error.stdout ? String(error.stdout) : '';
    const stderr = error.stderr ? String(error.stderr) : '';
    return {
      ok: false,
      code: typeof error.code === 'number' ? error.code : 1,
      stdout,
      stderr,
      json: tryParseJson(stdout) || tryParseJson(stderr),
      message: error.message
    };
  }
}

export async function listOrcaSessions({ preferredRepo = '' } = {}) {
  const res = await runOrca(['agent', 'list', '--json'], 12000);
  if (!res.ok || !res.json?.ok || !Array.isArray(res.json?.result?.agents)) {
    return {
      available: false,
      reason: res.stderr.trim() || res.message || '无法连接本机 Orca 运行时',
      sessions: []
    };
  }

  const sessions = res.json.result.agents
    .filter((item) => item && item.orcaSessionId)
    .map((item) => ({
      id: item.orcaSessionId,
      kind: item.kind || 'unknown',
      agent: item.agent || 'unknown',
      state: item.state || 'unknown',
      title: item.title || item.orcaSessionId,
      repo: item.repo || '',
      workspace: item.workspace || '',
      updatedAt: Number(item.updatedAt) || 0,
      supportsDirectSend: item.kind === 'chat'
    }))
    .sort((a, b) => {
      // 优先展示可直连的 chat 会话，其次同仓库、正在运行、最近更新
      if (a.supportsDirectSend !== b.supportsDirectSend) return a.supportsDirectSend ? -1 : 1;
      if (preferredRepo) {
        const aMatch = a.repo === preferredRepo;
        const bMatch = b.repo === preferredRepo;
        if (aMatch !== bMatch) return aMatch ? -1 : 1;
      }
      if ((a.state === 'working') !== (b.state === 'working')) return a.state === 'working' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });

  return { available: true, reason: '', sessions };
}

export async function sendToOrcaSession(sessionId, text) {
  if (!sessionId) {
    return { ok: false, error: '未绑定 Orca 会话' };
  }
  const res = await runOrca(['agent', 'send', sessionId, text, '--json'], 20000);
  const payload = res.json?.result || res.json || {};
  const requestId = payload.requestId || payload.request_id || payload.id || '';
  if (!res.ok || res.json?.ok === false) {
    const errMsg =
      res.json?.error?.message ||
      res.json?.error ||
      res.stderr.trim() ||
      res.stdout.trim() ||
      res.message ||
      '发送消息到 Orca 会话失败';
    return { ok: false, error: String(errMsg), raw: res.json || res.stdout };
  }
  return { ok: true, requestId: String(requestId), raw: payload };
}

export async function waitForOrcaRequest(requestId, timeoutSec = 300) {
  if (!requestId) {
    return { ok: false, outcome: 'missing_request_id', error: '缺少 requestId' };
  }
  const clamped = Math.max(10, Math.min(600, Number(timeoutSec) || 300));
  const res = await runOrca(
    ['agent', 'wait', requestId, '--timeout', String(clamped), '--json'],
    (clamped + 15) * 1000
  );
  const payload = res.json?.result || res.json || {};
  const outcome = payload.outcome || payload.status || (res.ok ? 'done' : 'failed');
  if (res.ok && (outcome === 'done' || outcome === 'shared' || outcome === 'succeeded')) {
    return { ok: true, outcome, raw: payload };
  }
  return {
    ok: false,
    outcome,
    error: payload.error || res.stderr.trim() || res.message || `等待回复结束异常：${outcome}`,
    raw: payload
  };
}

export async function readLatestAssistantReply(sessionId, { marker = '', limit = 24 } = {}) {
  const res = await runOrca(['agent', 'read', sessionId, '--limit', String(limit), '--json'], 15000);
  if (!res.ok || !res.json?.ok) {
    return {
      ok: false,
      error: res.stderr.trim() || res.message || '读取 Orca 会话回复失败',
      text: '',
      state: 'unknown'
    };
  }
  const entries = Array.isArray(res.json.result?.entries) ? res.json.result.entries : [];
  const state = res.json.result?.state || 'unknown';

  // 先定位包含本轮唯一标记的用户消息，取它之后的全部助手回复，防止误抓更早的历史回复。
  let startIndex = -1;
  if (marker) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry?.kind === 'message' && entry.role === 'user' && String(entry.text || '').includes(marker)) {
        startIndex = i;
        break;
      }
    }
  }
  if (startIndex < 0) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry?.kind === 'message' && entry.role === 'user') {
        startIndex = i;
        break;
      }
    }
  }

  const slice = startIndex >= 0 ? entries.slice(startIndex + 1) : entries;
  const assistantTexts = slice
    .filter((entry) => entry?.kind === 'message' && entry.role === 'assistant' && String(entry.text || '').trim())
    .map((entry) => String(entry.text).trim());

  return {
    ok: true,
    state,
    text: assistantTexts.join('\n\n')
  };
}

/**
 * 组装发给 Orca 会话的结构化指令，保证两段式「先出方案 → 确认后再改预览」的语义清晰不跑偏。
 */
export function buildRoundPrompt({
  action,
  task,
  taskDir,
  round,
  followUpText = '',
  pageLabel = ''
}) {
  const marker = `[amo-workbench:${task.id}:${round.id}:${action}]`;
  const roundFile = path.join(taskDir, 'rounds', `${round.id}.json`);
  const currentHtml = path.join(taskDir, 'versions', round.versionId, 'index.html');
  const deviceLabel = round.device === 'mobile' ? '手机端 (375×812)' : '电脑端 (1440×900)';

  const annotationLines = (round.annotations || []).map((note, idx) => {
    const dev = note.device === 'mobile' ? '手机' : '电脑';
    const loc = note.selector ? ` | 选择器: \`${note.selector}\`` : ' | 整页';
    return `${idx + 1}. [${note.page}/${note.scene || 'list'} · ${dev}] **${note.title}**：${note.text}${loc}`;
  });

  const contextBlock = [
    `- 任务：${task.title} (\`${task.id}\`)`,
    `- 当前版本：\`${round.versionId}\`（HTML 文件：\`${currentHtml}\`）`,
    `- 当前视图：${pageLabel || round.page} · ${deviceLabel}`,
    `- 本轮记录文件：\`${roundFile}\``
  ].join('\n');

  if (action === 'proposal') {
    return [
      marker,
      '请先思考并给出【修改方案】（本阶段只讨论方案，暂不要修改原型源码或发布新版本）。',
      '',
      contextBlock,
      '',
      round.pageNote ? `**整页/布局想法**：\n${round.pageNote}` : '',
      annotationLines.length ? `**附带局部标注（${annotationLines.length} 条）**：\n${annotationLines.join('\n')}` : '',
      '',
      '请回复：',
      '1. 你对这次调整目标的理解；',
      '2. 具体的布局/交互修改方案（每个涉及区域会变成什么样）；',
      '3. 如有多种可选方向，简述取舍供用户确认。',
      '等用户在工作台点击「认可方案，生成新版」后再动手修改预览。'
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (action === 'followup') {
    return [
      marker,
      '用户在预览工作台针对当前修改方案继续追问/补充（仍处于方案对齐阶段，暂不要改原型源码）：',
      '',
      contextBlock,
      '',
      `**用户补充意见**：\n${followUpText}`,
      '',
      '请直接回复调整后的方案或解答，等用户点击「认可方案，生成新版」后再执行修改。'
    ].join('\n');
  }

  const resolveIds = (round.annotations || []).map((n) => n.id).join(',');
  const publishCmd = [
    `node "${CLI_PATH}" publish-version`,
    `--task "${task.id}"`,
    `--round "${round.id}"`,
    `--expect-version "${task.currentVersionId}"`,
    '--html "<新生成的HTML文件路径>"',
    '--summary "<一句话改动说明>"',
    resolveIds ? `--resolve "${resolveIds}"` : ''
  ]
    .filter(Boolean)
    .join(' ');

  if (action === 'approve') {
    return [
      marker,
      '用户已在预览工作台【认可本轮修改方案】，请现在动手修改原型并发布新版本。',
      '',
      contextBlock,
      followUpText ? `\n**确认时的补充说明**：\n${followUpText}` : '',
      '',
      '执行要求：',
      `1. 按刚确认的方案更新原型（当前参考 HTML：\`${currentHtml}\`，若有对应源码工程优先改源码再构建单文件 HTML）；`,
      '2. 验证生成的新 HTML 在电脑/手机端均正常可操作；',
      `3. 运行以下命令把新版本登记到工作台（工作台会自动刷新切换到新版）：\n   \`${publishCmd}\``,
      '4. 回复一句简短的改动总结。'
    ]
      .filter(Boolean)
      .join('\n');
  }

  // direct_apply：用户明确跳过方案讨论，要求直接修改预览
  return [
    marker,
    '用户在预览工作台选择【直接修改预览】（小改直通模式），请直接更新原型并发布新版本。',
    '',
    contextBlock,
    '',
    round.pageNote ? `**整页/布局意见**：\n${round.pageNote}` : '',
    annotationLines.length ? `**局部标注（${annotationLines.length} 条）**：\n${annotationLines.join('\n')}` : '',
    '',
    '执行要求：',
    '1. 按以上意见更新原型并检查双端显示；',
    `2. 运行以下命令发布新版到工作台：\n   \`${publishCmd}\``,
    '3. 回复一句简短的改动总结。'
  ]
    .filter(Boolean)
    .join('\n');
}
