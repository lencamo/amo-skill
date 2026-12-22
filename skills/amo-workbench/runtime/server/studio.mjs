import fs from 'node:fs/promises';
import path from 'node:path';
import { fileHash, parseFlow, readFlow, recordDecision } from './design-flow.mjs';
import { reviewDesign } from './design-review.mjs';
import { assertRevision, loadTaskState, makeId, publishVersion, sha256 } from './store.mjs';
import { componentLibrary, componentPlan } from '../web/component-model.js';

const text = v => typeof v === 'string' && !!v.trim();
function requireValue(value, message) {
  if (!value) throw Object.assign(new Error(message), { statusCode: 400 });
}

// 只读取决定已绑定的证据。校验最终返回的字节，避免同步期间读到另一版。
async function evidence(dir, file, expected) {
  const actual = await fileHash(dir, file);
  assertRevision(actual, expected);
  const bytes = await fs.readFile(path.join(dir, file));
  assertRevision(sha256(bytes), actual);
  return bytes;
}

function comparison(input, d, pages) {
  const { parts, candidates, pageId, surface } = input;
  requireValue(pages.some(p => p.id === pageId) && d.targets.some(t => t.pageId === pageId && t.surface === surface),
    '探索范围与记录不符');
  requireValue(Array.isArray(parts) && parts.length && parts.every(text) && new Set(parts).size === parts.length,
    '请提供不重复的可选模块');
  requireValue(Array.isArray(candidates) && candidates.length && candidates.every(c =>
    text(c?.label) && text(c.file) && /^[^/\\:]+\.html$/.test(c.file) && /^[a-f0-9]{64}$/.test(c.sha256)
      && (c.hash === undefined || (typeof c.hash === 'string' && c.hash.startsWith('#')))), '候选文件或校验值无效');
  requireValue(new Set(['原稿', ...candidates.map(c => c.label)]).size === candidates.length + 1, '候选名称重复');
  return { id: d.id, pageId, surface, parts, candidates, evidence: d.evidence };
}

function findings(input, manifest, versionId, d, active, surface) {
  const data = reviewDesign(manifest, versionId, { ...input, samples: input.samples ?? input.findings });
  const issues = [];
  for (const sample of data.findings) {
    for (const issue of sample.issues) {
      requireValue(text(issue?.type), '复审问题缺少类型');
      const key = 'resolved_' + sha256(JSON.stringify([d.id, d.evidenceHash, surface, issues.length])).slice(0, 24);
      issues.push({ ...issue, key, pageId: sample.pageId, width: sample.width, position: sample.position,
        resolved: active.some(x => x.id === key && x.kind === 'checkpoint') });
    }
  }
  return { id: d.id, issues, pending: data.pending, components: data.byComponent, widths: input.widths || [320,375,390] };
}

export async function studio(taskId, versionId, surface) {
  requireValue(['weapp','h5','web'].includes(surface), '无效的预览端');
  const state = await loadTaskState(taskId, { includeFlow: true });
  const { manifest, taskDir } = state;
  const version = manifest.versions.find(v => v.id === versionId);
  const pages = version?.pages || (versionId === manifest.currentVersionId && manifest.pages);
  requireValue(version && Array.isArray(pages), '找不到版本画板');
  const flow = await readFlow(taskId, { state });
  const replaced = new Set(flow.decisions.map(d => d.supersedes));
  const active = flow.decisions.filter(d => !replaced.has(d.id));
  const scoped = active.filter(d => d.versionId === versionId && (!d.targets.length || d.targets.some(t => t.surface === surface)));
  const warnings = flow.warnings;
  const packs = [];
  let report;
  const seen = new Set();
  for (const d of [...scoped].reverse()) {
    const compare = d.kind === 'checkpoint' && /^explorations\/[^/]+\/compare\.json$/.test(d.evidence);
    const review = d.kind === 'review' && /^reviews\/.+\.json$/.test(d.evidence);
    if (!compare && !review) continue;
    const key = compare ? d.targets.find(t => t.surface === surface)?.pageId : null;
    if (seen.has(key)) continue;
    seen.add(key);
    if (warnings.some(w => w.id === d.id)) continue;
    try {
      const input = JSON.parse(await evidence(taskDir, d.evidence, d.evidenceHash));
      requireValue(input.taskId === taskId && input.versionId === versionId && input.sourceHash === version.sourceHash,
        '证据与当前版本不符');
      if (compare) {
        requireValue(input.surface === surface && input.pageId === key, '候选页面或端不符');
        packs.push(comparison(input, d, pages));
      } else {
        requireValue(!input.surface || input.surface === surface, '报告预览端不同');
        report = findings(input, manifest, versionId, d, active, surface);
      }
    } catch (error) {
      warnings.push({ id: d.id, issues: [error.message] });
    }
  }
  return { revision: flow.revision, flowRevision: flow.flowRevision, summary: flow.summary, warnings, packs, report,
    scoped, confirmations: active.filter(d => d.kind === 'page-confirmed') };
}

export async function candidate(taskId, id, index, hash) {
  const state = await loadTaskState(taskId, { includeFlow: true });
  const { decisions } = parseFlow(state);
  const d = decisions.find(entry => entry.id === id);
  requireValue(d?.kind === 'checkpoint' && /^explorations\/[^/]+\/compare\.json$/.test(d.evidence)
    && !decisions.some(x => x.supersedes === id), '找不到有效探索记录');
  const version = state.manifest.versions.find(v => v.id === d.versionId);
  requireValue(version && version.sourceHash === d.sourceHash, '候选版本不符');
  const input = JSON.parse(await evidence(state.taskDir, d.evidence, d.evidenceHash));
  const pack = comparison(input, d, version.pages || state.manifest.pages);
  const item = pack.candidates[index];
  requireValue(item && item.sha256 === hash && input.taskId === taskId && input.versionId === d.versionId &&
    input.sourceHash === d.sourceHash, '候选依据已变化');
  return evidence(state.taskDir, path.posix.dirname(d.evidence) + '/' + item.file, item.sha256);
}

async function applyComponent(state, body, component, plan, expected) {
  const { taskDir, manifest } = state;
  const { versionId, surface, flowRevision } = body;
  const base = manifest.versions.find(v => v.id === versionId);
  requireValue(plan.css && Array.isArray(body.previewed) &&
    JSON.stringify(plan.targets.map(t => t.id)) === JSON.stringify(body.previewed), '请重新预览实际变更范围');
  const source = await evidence(taskDir, 'versions/' + versionId + '/index.html', base.sourceHash);
  const range = { instance:body.instanceId, layout:plan.targets[0].layout, all:'全部布局' }[body.scope];
  const choice = [component.name, range, plan.targets.length + ' 个实例', plan.choices.join('，')].join(' · ');
  const pages = manifest.pages.filter(p => plan.targets.some(t => t.pageId === p.id));
  const targets = pages.map(p => ({ surface, pageId:p.id, state:p.state || p.label || p.id }));
  const htmlContent = source.toString() + '\n<style data-amo-overrides>\n' + plan.css + '\n</style>\n';
  const { version } = await publishVersion(manifest.id, {
    expectedVersion:versionId, expectedRevision:expected, summary:choice, htmlContent
  });
  // 发版已成功时不能因补记冲突而提示用户重试发布。
  try {
    const latest = await loadTaskState(manifest.id);
    await recordDecision(manifest.id, { id:makeId('d'), kind:'applied', mode:'component',
      versionId:version.id, baseVersionId:versionId, sourceHash:version.sourceHash, targets,
      choice, reason:body.note?.trim() || undefined, stage:'组件已应用', nextAction:'复审引用页面' }, latest.revision, flowRevision);
    return { applied:version.id };
  } catch (error) {
    return { applied:version.id, warning:'设计记录待补记 · ' + error.message };
  }
}

export async function submitDesign(taskId, body, expected, orca, port) {
  const { versionId, surface, pageId, action, flowRevision } = body;
  requireValue(text(expected) && Number.isInteger(flowRevision), '缺少任务修订号');
  const view = await studio(taskId, versionId, surface);
  assertRevision(view.revision, expected);
  const state = await loadTaskState(taskId);
  const { manifest, orcaSessionId, revision, taskDir } = state;
  assertRevision(revision, expected);
  const page = manifest.pages.find(p => p.id === pageId);
  const v = manifest.versions.find(v => v.id === versionId);
  requireValue(page && versionId === manifest.currentVersionId && v?.status === 'draft', '仅当前草稿可以记录决定');
  if (view.flowRevision !== flowRevision) throw Object.assign(new Error('设计记录已更新，请刷新'), {statusCode:409});
  const target = { surface, pageId, state: page.state || page.label || page.id };
  const d = { id: makeId('d'), versionId, targets: [target], mode: 'adjust', kind: 'checkpoint' };
  const remark = String(body.note || '').trim();
  let prompt;
  if (action === 'component-apply' || action === 'component-explore') {
    requireValue(!v.pages || JSON.stringify(v.pages) === JSON.stringify(manifest.pages), '画板清单已变化，请重新发布草稿');
    const component = componentLibrary(manifest.pages).find(c => c.id === body.componentId);
    const instance = component?.instances.find(i => i.id === body.instanceId && i.pageId === pageId);
    requireValue(instance && (body.note === undefined || typeof body.note === 'string'), '请核对当前组件实例和意见');
    const plan = componentPlan(component, instance.id, body.scope, body.picks);
    if (action === 'component-apply') return applyComponent(state, body, component, plan, expected);
    requireValue(['copy','send'].includes(body.delivery), '请选择复制或发送');
    if (body.delivery === 'send') requireValue(orcaSessionId && body.sessionId === orcaSessionId, '绑定会话已变化，请重新核对');
    Object.assign(d, { mode:'component', stage:'组件探索', choice:component.name + ' · ' + instance.layout +
      ' · ' + plan.choices.join('，'), reason:remark || undefined, nextAction:'核对组件候选' });
    prompt = ['请用 amo-workbench 继续组件视觉探索，先给独立候选，不应用、不发布、不确认。',
      '任务 ' + taskId + ' · ' + taskDir, [versionId,v.sourceHash,surface,pageId,component.id,instance.id].join(' · '),
      d.choice, remark, '核对 flow 和记录 ' + d.id + '，保持实例内容与交互，比较各状态和受影响页面。'].filter(Boolean).join('\n');
  } else if (action === 'confirm-page') {
    requireValue(text(body.interactions), '请注明本页交互');
    target.interactions = body.interactions.trim();
    const prior = view.scoped.findLast(x => x.kind === 'page-confirmed' && x.targets.length === 1 &&
      x.targets[0].pageId === pageId && x.targets[0].state === target.state);
    const source = view.scoped.findLast(x => x.kind === 'applied' && x.targets.some(t => t.pageId === pageId && t.surface === surface));
    Object.assign(d, { kind: 'page-confirmed', stage: '局部确认', choice: '确认 ' + target.state + ' · ' + (source?.choice || versionId + ' 当前画板'),
      nextAction: '继续核对其他页面', supersedes: prior?.id, reason: remark || undefined });
  } else if (action === 'resolve') {
    const issue = view.report?.issues.find(i => i.key === body.issue && i.pageId === pageId && !i.resolved);
    requireValue(issue, '复审项不存在或已处理');
    Object.assign(d, { id: issue.key, stage: '状态复审', choice: '已处理 · ' + issue.type + ' · ' + issue.width + 'px · ' + (issue.target || target.state),
      nextAction: view.report.issues.filter(i => !i.resolved).length > 1 ? '继续复审' : '复测已处理项' });
  } else {
    const pack = view.packs.find(p => p.pageId === pageId && p.id === body.packId);
    requireValue(pack && ['combine','explore','retain'].includes(action), '请重新核对探索轮次');
    const choices = ['原稿', ...pack.candidates.map(c => c.label)];
    requireValue(action !== 'combine' || (Array.isArray(body.picks) && body.picks.length === pack.parts.length
      && body.picks.every(i => Number.isInteger(i) && i >= 0 && i < choices.length)), '请核对分项选择');
    for (const item of pack.candidates) {
      assertRevision(await fileHash(taskDir, path.posix.dirname(pack.evidence) + '/' + item.file), item.sha256);
    }
    const choice = action === 'combine' ? pack.parts.map((p,i) => p + '选' + choices[body.picks[i]]).join('，')
      : action === 'retain' ? '保留原稿' : '再探索一轮';
    Object.assign(d, { kind: 'preference', mode: 'explore', stage: '视觉探索', choice, evidence: pack.evidence,
      reason: remark || undefined, nextAction: action === 'retain' ? '继续设计' : '核对新候选' });
    if (action === 'combine') d.selection = { packId: pack.id, picks: body.picks };
    if (action !== 'retain') {
      requireValue(['copy','send'].includes(body.delivery), '请选择复制或发送');
      if (body.delivery === 'send') requireValue(orcaSessionId && body.sessionId === orcaSessionId, '绑定会话已变化，请重新核对');
      prompt = ['请用 amo-workbench 继续视觉探索，仅生成独立候选，不应用、不发布、不确认主稿。',
        '任务 ' + taskId + ' · ' + taskDir, [versionId, v.sourceHash, surface, pageId, target.state].join(' · '),
        '参考 ' + pack.evidence, action === 'combine' ? '生成组合预览：' + choice : choice, remark,
        '先核对 flow 和本次选择 ' + d.id + '，按视觉探索约定在新轮次保存 compare.json 并 record checkpoint，指定 --port ' + port + ' 通知工作台刷新。'].filter(Boolean).join('\n');
    }
  }
  const result = await recordDecision(taskId, d, expected, flowRevision);
  if (!prompt) return result;
  // 发送失败只回传同一条指令，不能重放偏好写入或自动改派其他会话。
  if (body.delivery === 'send') {
    try {
      const latest = await loadTaskState(taskId);
      if (latest.orcaSessionId !== orcaSessionId || latest.manifest.currentVersionId !== versionId) throw new Error('任务或绑定已变动');
      const sent = await orca.sendToOrcaSession(orcaSessionId, prompt);
      if (sent.ok) return { ...result, dispatched: true };
      return { ...result, error: sent.error, fallbackPrompt: prompt };
    } catch (error) {
      return { ...result, error: error.message, fallbackPrompt: prompt };
    }
  }
  return { ...result, fallbackPrompt: prompt };
}
