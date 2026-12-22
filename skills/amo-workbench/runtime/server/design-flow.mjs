import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

import { validId } from './local.mjs';
import {
  assertNoConflictFiles, assertRevision, loadTaskState, makeId, nowIso, withTaskWriter, writeJsonAtomic
} from './store.mjs';

const modes = ['explore', 'extend', 'component', 'adjust'];
const kinds = {
  checkpoint: '阶段', preference: '偏好', applied: '已应用草稿',
  'page-confirmed': '已确认页面', review: '复审'
};
const fields = ['id', 'kind', 'mode', 'stage', 'versionId', 'nextAction', 'choice', 'reason',
  'preserve', 'evidence', 'targets', 'baseVersionId', 'sourceHash', 'supersedes', 'selection'];
const text = value => typeof value === 'string' && !!value.trim();
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function checkDecision(d, saved = false) {
  check(d && validId(d.id) && text(d.kind) && Object.hasOwn(kinds, d.kind) && modes.includes(d.mode), '无效的决定 ID、类型或模式');
  check(validId(d.versionId) && [d.stage, d.choice, d.nextAction].every(text), '缺少版本、阶段、决定或下一步');
  check(d.reason === undefined || text(d.reason), '决定理由不能为空');
  check(d.preserve === undefined || (Array.isArray(d.preserve) && d.preserve.every(text)), '保留项应为文本数组');
  check(!/\/Users\/|orca_session_id:|https?:\/\/(?:localhost|127\.0\.0\.1)[:/]/i.test(JSON.stringify(d)),
    '设计记录只能包含可移植的内容');
  check(d.supersedes === undefined || validId(d.supersedes), '被替代的决定 ID 无效');
  check(Array.isArray(d.targets) && (d.kind === 'checkpoint' || d.kind === 'review' || d.targets.length), '缺少适用范围');
  for (const t of d.targets) {
    check(t && text(t.pageId) && text(t.state) && ['weapp', 'h5', 'web'].includes(t.surface), '请注明端、页面和状态');
    check(Object.keys(t).every(k => ['pageId', 'state', 'surface', 'route', 'interactions'].includes(k)), '范围包含未知字段');
    check(t.interactions === undefined || text(t.interactions), '交互应为文本');
    if (d.kind === 'page-confirmed') check(text(t.interactions), '单页确认须注明交互');
    if (saved) check(typeof t.route === 'string', '缺少已记录的路由');
  }
  if (d.selection !== undefined) {
    const s = d.selection;
    check(d.kind === 'preference' && validId(s?.packId) && Array.isArray(s.picks) &&
      s.picks.every(i => Number.isInteger(i) && i >= 0) && Object.keys(s).every(k => ['packId','picks'].includes(k)), '分项选择无效');
  }
  const keys = scope(d);
  check(new Set(keys).size === keys.length, '重复的适用范围');
  if (d.kind === 'preference' || d.kind === 'review') check(text(d.evidence), '偏好和复审须关联证据');
  if (d.kind === 'applied') check(validId(d.baseVersionId) && digest(d.sourceHash), '应用记录须指定原版和新稿校验值');
  if (saved) {
    check(text(d.createdAt) && digest(d.sourceHash) && d.snapshot === 'versions/' + d.versionId + '/index.html', '历史依据损坏');
    if (d.evidence !== undefined) check(text(d.evidence) && digest(d.evidenceHash), '历史证据损坏');
  }
}

function scope(d) {
  return d.targets.map(t => JSON.stringify([t.surface, t.pageId, t.state])).sort();
}

function checkReplacement(d, prior) {
  check(prior && prior.kind === d.kind && JSON.stringify(scope(prior)) === JSON.stringify(scope(d)),
    '只能显式替代仍生效的同类同范围决定');
}

export function parseFlow({ manifest, flowText }) {
  if (flowText === null) return { schema: 1, taskId: manifest.id, rulesVersion: '1', flowRevision: 0, decisions: [] };
  const flow = JSON.parse(flowText);
  check(flow?.schema === 1 && flow.rulesVersion === '1' && flow.taskId === manifest.id &&
    Array.isArray(flow.decisions) && flow.flowRevision === flow.decisions.length, '设计记录格式或任务不匹配');
  const ids = new Set();
  const active = new Map();
  for (const d of flow.decisions) {
    checkDecision(d, true);
    check(!ids.has(d.id), '历史决定引用错误');
    if (d.supersedes) {
      checkReplacement(d, active.get(d.supersedes));
      active.delete(d.supersedes);
    }
    active.set(d.id, d);
    ids.add(d.id);
  }
  return flow;
}

// 对任务内相对路径逐级检查，不跟随指向其他任务的链接。大原型流式读取。
export async function fileHash(dir, relative) {
  check(text(relative) && !/[\\:]/.test(relative), '证据须为任务内相对路径');
  let file = dir;
  let stat;
  for (const part of relative.split('/')) {
    check(part && part !== '.' && part !== '..', '证据路径越界');
    file = path.join(file, part);
    stat = await fs.lstat(file);
    check(!stat.isSymbolicLink(), '证据路径不能经过符号链接');
  }
  check(stat.isFile(), '证据不是文件');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function activeDecisions(flow) {
  const replaced = new Set(flow.decisions.map(d => d.supersedes));
  return flow.decisions.filter(d => !replaced.has(d.id));
}

export async function readFlow(taskId, { history = true, state: snapshot } = {}) {
  const state = snapshot || await loadTaskState(taskId, { includeFlow: true });
  const { manifest, revision, taskDir } = state;
  const flow = parseFlow(state);
  const warnings = [];
  const cache = new Map();
  const active = activeDecisions(flow);
  const last = active.at(-1);
  const latest = new Map(active.map(d => [d.kind, d]));
  const lines = [taskId + ' · 当前 ' + manifest.currentVersionId + ' · 整版确认 ' + (manifest.confirmedVersionId || '无')];
  for (const d of active) {
    if (!history && d !== latest.get(d.kind) && ['checkpoint', 'applied', 'review'].includes(d.kind)) continue;
    const version = manifest.versions.find(v => v.id === d.versionId);
    const refs = [[d.snapshot, d.sourceHash]];
    if (d.evidence) refs.push([d.evidence, d.evidenceHash]);
    const issues = [];
    for (const [ref, hash] of refs) {
      if (!cache.has(ref)) cache.set(ref, await fileHash(taskDir, ref).catch(() => null));
      if (cache.get(ref) !== hash) issues.push('缺失或已变更 ' + ref);
    }
    if (version?.sourceHash !== d.sourceHash) issues.push('版本清单已变化');
    for (const t of d.targets) {
      const page = manifest.pages.find(p => p.id === t.pageId);
      if (!page || (page.hash || '') !== t.route) issues.push(t.pageId + ' 当前入口不同');
    }
    if (issues.length) warnings.push({ id: d.id, issues });
    if (d.kind === 'checkpoint' && d !== last) continue;
    lines.push([issues.length ? '待核对' : kinds[d.kind], d.id, d.versionId, d.choice,
      ...d.targets.map(t => [t.surface, t.pageId, t.route, t.state, t.interactions].filter(Boolean).join(' ')),
      d.reason, ...(d.preserve || []), d.evidence || d.snapshot].filter(Boolean).join(' · '));
  }
  if (last) lines.push(last.stage + ' → ' + last.nextAction);
  const { decisions, ...context } = flow;
  const pendingAnnotations = state.annotations.filter(n => n.versionId === manifest.currentVersionId && n.status === 'pending')
    .map(({ id, page, scene, device, selector, title, text }) => ({ id, page, scene, device, selector, title, text }));
  return { ...context, ...(history ? { decisions } : {}), pendingAnnotations, currentVersionId: manifest.currentVersionId, confirmedVersionId: manifest.confirmedVersionId,
    revision, warnings, summary: lines.join('\n') };
}

// 常用的单范围决定直接从命令参数构造。多范围和不同交互沿用完整事件输入。
export function decisionFromFlags(flags) {
  const { kind, mode, stage, version, choice, next, evidence, target, interactions, reason, supersedes } = flags;
  const targets = [];
  if (target) {
    const [surface, pageId, ...state] = target.split('/');
    targets.push({ surface, pageId, state: state.join('/'), interactions });
  }
  check(!interactions || targets.length, '交互须关联端、页面和状态');
  return { id: makeId('d'), kind, mode, stage: stage || kinds[kind], versionId: version, choice,
    nextAction: next, targets, reason, evidence, supersedes, baseVersionId: flags.from, sourceHash: flags.hash };
}

// 记录只追加，整版确认仍由 confirm 完成。发布后补记时核对原版、新版和实际内容。
export async function recordDecision(taskId, input, expected, expectedFlow) {
  return withTaskWriter(taskId, async () => {
    const state = await loadTaskState(taskId, { includeFlow: true });
    const { manifest, taskDir, revision } = state;
    const flow = parseFlow(state);
    check(text(expected) && String(expectedFlow) === String(flow.flowRevision), '请重新核对任务和设计记录修订号');
    assertRevision(revision, expected);
    await assertNoConflictFiles(taskDir);
    check(input && Object.keys(input).every(k => fields.includes(k)), '决定包含未知字段');
    const d = { targets: [], ...input };
    checkDecision(d);
    check(!flow.decisions.some(old => old.id === d.id), '决定 ID 已存在，请核对历史');
    if (d.supersedes) {
      const prior = activeDecisions(flow).find(old => old.id === d.supersedes);
      checkReplacement(d, prior);
    }
    const v = manifest.versions.find(item => item.id === d.versionId);
    check(v && digest(v.sourceHash), '找不到版本或快照校验值');
    check(d.sourceHash === undefined || d.sourceHash === v.sourceHash, '提供的内容校验值不匹配');
    check(d.kind === 'applied' || d.baseVersionId === undefined, '只有应用结果才需要原版');
    if (d.kind === 'applied') {
      check(v.origin === d.baseVersionId && v.id === manifest.currentVersionId && v.sourceHash === d.sourceHash,
        '应用结果与已发布版本不匹配，请核对后补记');
      check(!flow.decisions.some(old => old.kind === 'applied' && old.versionId === v.id), '该版已补记');
    }
    const pages = v.pages || (v.id === manifest.currentVersionId ? manifest.pages : []);
    d.targets = d.targets.map(t => {
      const page = pages.find(p => p.id === t.pageId);
      check(page && (t.route === undefined || t.route === (page.hash || '')), '找不到对应版本的页面或路由');
      return { ...t, route: page.hash || '' };
    });
    d.snapshot = 'versions/' + v.id + '/index.html';
    d.sourceHash = await fileHash(taskDir, d.snapshot);
    check(d.sourceHash === v.sourceHash, '快照校验不符');
    if (d.evidence !== undefined) d.evidenceHash = await fileHash(taskDir, d.evidence);
    d.createdAt = nowIso();
    flow.decisions.push(d);
    Object.assign(flow, { mode: d.mode, stage: d.stage, baseVersionId: d.versionId, nextAction: d.nextAction });
    flow.flowRevision++;
    const latest = await loadTaskState(taskId);
    check(latest.taskDir === taskDir, '任务目录已变化');
    assertRevision(latest.revision, expected);
    await assertNoConflictFiles(taskDir);
    await writeJsonAtomic(path.join(taskDir, 'design-flow.json'), flow);
    const handoff = d.kind === 'page-confirmed' ? d.targets.map(t =>
      [taskId, t.surface, t.pageId, t.route, t.state, d.versionId, d.snapshot, d.sourceHash, t.interactions].join(' · ')
    ).join('\n') : undefined;
    return { taskId, flowRevision: flow.flowRevision, decision: d, handoff };
  });
}
