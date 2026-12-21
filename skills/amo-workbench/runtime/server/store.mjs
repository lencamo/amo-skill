import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

import { designReference, getWorkbenchHome, scanTasks, validId } from './local.mjs';
export { getWorkbenchHome };

function conflict(message) {
  return Object.assign(new Error(message + '，请先刷新并核对同步状态'), { statusCode: 409 });
}

// 对端同步后拒绝基于旧快照的操作。离线设备之间无法依赖文件同步提供分布式锁。
export function assertRevision(actual, expected) {
  if (expected && actual !== expected) throw conflict('任务已有新改动');
}

export async function assertNoConflictFiles(taskDir) {
  for (const dir of [taskDir, getRoundsDir(taskDir)]) {
    const files = await fs.readdir(dir).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const file = files.find(name => name.includes('.sync-conflict-'));
    if (file) throw conflict('存在同步冲突文件 ' + file);
  }
}

async function createVersionDir(dir) {
  try {
    await fs.mkdir(dir);
  } catch (error) {
    if (error.code === 'EEXIST') throw conflict('版本目录已存在');
    throw error;
  }
}

// macOS 的 /var 和 /private/var 可能指向同一份任务，比较真实目录而非用户名或字符串。
async function sameDirectory(a, b) {
  if (a === b) return true;
  try {
    return await fs.realpath(a) === await fs.realpath(b);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// 在独立目录完成写入和二次校验后再公布版本，失败时只清理本次创建的临时目录。
async function saveSnapshot(taskId, revision, dir, files) {
  const parent = path.dirname(dir);
  await fs.mkdir(parent, { recursive: true });
  const draft = await fs.mkdtemp(path.join(parent, '.pending-'));
  try {
    for (const [name, data] of Object.entries(files)) {
      if (data === undefined) continue;
      const content = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
      await fs.writeFile(path.join(draft, name), content, 'utf8');
    }
    const state = await loadTaskState(taskId);
    assertRevision(state.revision, revision);
    await assertNoConflictFiles(state.taskDir);
    if (await exists(dir)) throw conflict('版本目录已存在');
    await fs.rename(draft, dir);
  } finally {
    await fs.rm(draft, { recursive: true, force: true });
  }
}

function getRegistryPath() {
  return path.join(getWorkbenchHome(), 'registry.json');
}

export function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix = '') {
  const id = crypto.randomUUID().slice(0, 8);
  return prefix ? `${prefix}_${id}` : id;
}

export function sha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 原子写入 JSON，避免并发或中途退出破坏已有任务记录。
 */
export async function writeJsonAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fs.rename(tempPath, filePath);
}

/**
 * 读前校验：文件存在但内容损坏时直接报错，禁止用空数据覆盖。
 */
async function readJsonStrict(filePath, fallbackValue) {
  if (!(await exists(filePath))) return fallbackValue;
  const raw = await fs.readFile(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`配置文件解析失败，已中止写入以保护数据：${filePath} (${error.message})`);
  }
}

export async function readRegistry() {
  const data = await readJsonStrict(getRegistryPath(), { schema: 1, tasks: [] });
  if (!Array.isArray(data.tasks)) {
    throw new Error(`注册表格式异常：${getRegistryPath()}`);
  }
  return data;
}

async function saveRegistry(registry) {
  registry.updatedAt = nowIso();
  await writeJsonAtomic(getRegistryPath(), registry);
}

// 扫描仅更新本机索引，不调用 registerTask，避免改动同步中的清单和历史稿。
export async function discoverTasks(roots) {
  const { tasks, warnings } = await scanTasks(roots);
  const registry = await readRegistry();
  const added = [];
  for (const task of tasks) {
    const prev = registry.tasks.find(item => item.id === task.id);
    if (prev) {
      if (await sameDirectory(prev.taskDir, task.taskDir)) continue;
      if (await exists(getManifestPath(prev.taskDir))) {
        warnings.push('已登记同名任务，保留原目录 ' + task.id);
        continue;
      }
      Object.assign(prev, task);
    } else {
      registry.tasks.push(task);
    }
    added.push(task.id);
  }
  if (added.length) await saveRegistry(registry);
  return { added, warnings };
}

export async function listRegisteredTasks() {
  const registry = await readRegistry();
  const results = [];
  for (const entry of registry.tasks) {
    const manifestPath = path.join(entry.taskDir, 'workbench.json');
    let meta = null;
    try {
      meta = await readJsonStrict(manifestPath, null);
    } catch {
      meta = null;
    }
    const versions = (Array.isArray(meta?.versions) ? meta.versions : []).map((v) => ({
      id: v.id,
      number: Number(v.number) || Number(String(v.id).match(/^v(\d+)$/)?.[1]) || 0,
      status: v.status,
      summary: v.summary || '',
      createdAt: v.createdAt || '',
      confirmedAt: v.confirmedAt || ''
    })).sort((a, b) => b.number - a.number || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
    results.push({
      id: entry.id,
      taskDir: entry.taskDir,
      title: meta?.title || entry.title || entry.id,
      project: meta?.project || entry.project || '',
      currentVersionId: meta?.currentVersionId || '',
      confirmedVersionId: meta?.confirmedVersionId || '',
      orcaSessionId: entry.orcaSessionId || '',
      updatedAt: meta?.updatedAt || entry.updatedAt || '',
      versionCount: versions.length,
      versions
    });
  }
  return results.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

async function registeredTask(taskId) {
  const registry = await readRegistry();
  const entry = registry.tasks.find((item) => item.id === taskId);
  if (!entry) {
    const err = new Error(`未找到已登记的任务：${taskId}`);
    err.statusCode = 404;
    throw err;
  }
  return entry;
}

export async function resolveTaskDir(taskId) {
  return (await registeredTask(taskId)).taskDir;
}

function getManifestPath(taskDir) {
  return path.join(taskDir, 'workbench.json');
}

function getAnnotationsPath(taskDir) {
  return path.join(taskDir, 'annotations.json');
}

function getRoundsDir(taskDir) {
  return path.join(taskDir, 'rounds');
}

function getVersionsDir(taskDir) {
  return path.join(taskDir, 'versions');
}

function getConfirmedDir(taskDir) {
  return path.join(taskDir, 'confirmed');
}

export function getVersionHtmlPath(taskDir, versionId) {
  assertSafeSegment(versionId, '版本号');
  return path.join(getVersionsDir(taskDir), versionId, 'index.html');
}

/**
 * 按优先级解析任务关联的设计规范文档（显式路径 -> 任务目录 DESIGN.md -> design-rules.md）。
 */
export async function resolveDesignDoc(taskDir, manifest, { includeContent = false } = {}) {
  const ref = designReference(taskDir, manifest?.designDocPath);
  const configured = ref ? path.resolve(taskDir, ref) : '';
  const candidates = [
    configured,
    path.join(taskDir, 'DESIGN.md'),
    path.join(taskDir, 'design-rules.md')
  ].filter(Boolean);

  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) continue;
      const result = {
        exists: true,
        path: candidate,
        filename: path.basename(candidate),
        updatedAt: stat.mtime.toISOString()
      };
      if (includeContent) {
        result.content = await fs.readFile(candidate, 'utf8');
      }
      return result;
    } catch {
      // 继续尝试下一个候选路径
    }
  }

  const fallbackPath = configured || path.join(taskDir, 'DESIGN.md');
  return {
    exists: false,
    path: fallbackPath,
    filename: path.basename(fallbackPath),
    updatedAt: '',
    ...(includeContent ? { content: '' } : {})
  };
}

function assertSafeSegment(segment, label) {
  if (!validId(segment)) {
    const err = new Error(`非法的${label}：${segment}`);
    err.statusCode = 400;
    throw err;
  }
}

export async function registerTask({
  id,
  title,
  project = '',
  subtitle = '页面与交互设计',
  taskDir,
  prototypePath,
  pages,
  orcaSessionId = '',
  defaultDevice = '',
  platform = '',
  mobileViewport = null,
  designDocPath = '',
  versionLabel = 'v1',
  summary = '初始预览版本'
}) {
  if (!taskDir) throw new Error('必须提供 taskDir');
  const absTaskDir = path.resolve(taskDir);
  const taskId = id || path.basename(absTaskDir).replace(/[^a-zA-Z0-9._-]/g, '-');
  assertSafeSegment(taskId, '任务 ID');
  const registry = await readRegistry();
  const existingIdx = registry.tasks.findIndex((item) => item.id === taskId);
  const existing = registry.tasks[existingIdx];
  if (existing && !await sameDirectory(existing.taskDir, absTaskDir)) throw conflict('任务 ID 已在其他目录登记');
  designDocPath = designReference(absTaskDir, designDocPath);
  const normalizedPlatform = ['weapp', 'h5', 'web'].includes(platform) ? platform : '';
  const normalizedDevice =
    defaultDevice === 'mobile' || defaultDevice === 'desktop'
      ? defaultDevice
      : normalizedPlatform === 'weapp' || normalizedPlatform === 'h5'
        ? 'mobile'
        : '';
  const normalizedViewport =
    mobileViewport && Number(mobileViewport.width) > 0 && Number(mobileViewport.height) > 0
      ? { width: Number(mobileViewport.width), height: Number(mobileViewport.height) }
      : { width: 375, height: 812 };

  await fs.mkdir(absTaskDir, { recursive: true });
  await assertNoConflictFiles(absTaskDir);
  await fs.mkdir(getVersionsDir(absTaskDir), { recursive: true });
  await fs.mkdir(getRoundsDir(absTaskDir), { recursive: true });

  const manifestPath = getManifestPath(absTaskDir);
  let manifest = await readJsonStrict(manifestPath, null);
  const now = nowIso();

  if (!manifest) {
    if (!prototypePath) {
      throw new Error('首次初始化任务必须提供 prototypePath');
    }
    const html = await fs.readFile(path.resolve(prototypePath), 'utf8');
    const sourceHash = sha256(html);
    assertSafeSegment(versionLabel, '版本号');
    const numberMatch = String(versionLabel).match(/\d+/);
    const versionNumber = numberMatch ? Number(numberMatch[0]) : 1;
    const versionDir = path.join(getVersionsDir(absTaskDir), versionLabel);
    await createVersionDir(versionDir);
    await fs.writeFile(path.join(versionDir, 'index.html'), html, 'utf8');
    await writeJsonAtomic(path.join(versionDir, 'meta.json'), {
      id: versionLabel,
      number: versionNumber,
      status: 'draft',
      summary,
      sourceHash,
      createdAt: now
    });

    manifest = {
      schema: 1,
      id: taskId,
      title: title || taskId,
      project,
      subtitle,
      defaultDevice: normalizedDevice || 'desktop',
      platform: normalizedPlatform,
      mobileViewport: normalizedViewport,
      designDocPath: designDocPath ? String(designDocPath) : '',
      currentVersionId: versionLabel,
      confirmedVersionId: '',
      pages: Array.isArray(pages) && pages.length
        ? pages
        : [{ id: 'index', label: '主页面', hash: '', scenes: [] }],
      versions: [
        {
          id: versionLabel,
          number: versionNumber,
          status: 'draft',
          summary,
          sourceHash,
          createdAt: now
        }
      ],
      createdAt: now,
      updatedAt: now
    };
    await writeJsonAtomic(manifestPath, manifest);
  } else {
    if (manifest.id !== taskId) throw conflict('目录已有不同任务');
    let changed = false;
    if (title && title !== manifest.title) {
      manifest.title = title;
      changed = true;
    }
    if (project && project !== manifest.project) {
      manifest.project = project;
      changed = true;
    }
    if (normalizedDevice && normalizedDevice !== manifest.defaultDevice) {
      manifest.defaultDevice = normalizedDevice;
      changed = true;
    }
    if (normalizedPlatform && normalizedPlatform !== manifest.platform) {
      manifest.platform = normalizedPlatform;
      changed = true;
    }
    if (mobileViewport && Number(mobileViewport.width) > 0 && Number(mobileViewport.height) > 0) {
      manifest.mobileViewport = normalizedViewport;
      changed = true;
    }
    if (designDocPath && designDocPath !== manifest.designDocPath) {
      manifest.designDocPath = String(designDocPath);
      changed = true;
    }
    if (Array.isArray(pages) && pages.length) {
      manifest.pages = pages;
      changed = true;
    }
    if (changed) {
      delete manifest.orcaSessionId;
      manifest.updatedAt = now;
      await writeJsonAtomic(manifestPath, manifest);
    }
  }

  const record = {
    orcaSessionId: orcaSessionId || existing?.orcaSessionId || '',
    id: taskId,
    title: manifest.title,
    project: manifest.project,
    taskDir: absTaskDir,
    updatedAt: now
  };
  if (existingIdx >= 0) {
    registry.tasks[existingIdx] = record;
  } else {
    registry.tasks.unshift(record);
  }
  await saveRegistry(registry);

  return { taskId, taskDir: absTaskDir, manifest };
}

export async function readAnnotations(taskDir) {
  const data = await readJsonStrict(getAnnotationsPath(taskDir), { schema: 1, items: [] });
  if (!Array.isArray(data.items)) {
    throw new Error(`批注文件格式异常：${getAnnotationsPath(taskDir)}`);
  }
  return data.items;
}

async function writeAnnotations(taskDir, items) {
  await writeJsonAtomic(getAnnotationsPath(taskDir), {
    schema: 1,
    updatedAt: nowIso(),
    items
  });
}

export async function listRounds(taskDir) {
  const dir = getRoundsDir(taskDir);
  if (!(await exists(dir))) return [];
  const files = (await fs.readdir(dir))
    .filter((name) => name.endsWith('.json'))
    .sort();
  const rounds = [];
  for (const name of files) {
    const data = await readJsonStrict(path.join(dir, name), null);
    if (data) rounds.push(sharedRound(data));
  }
  return rounds.sort((a, b) => (a.number || 0) - (b.number || 0));
}

export async function readRound(taskDir, roundId) {
  assertSafeSegment(roundId, '轮次 ID');
  const filePath = path.join(getRoundsDir(taskDir), `${roundId}.json`);
  const data = await readJsonStrict(filePath, null);
  if (!data) {
    const err = new Error(`未找到讨论轮次：${roundId}`);
    err.statusCode = 404;
    throw err;
  }
  return sharedRound(data);
}

// 历史轮次里的连接标识只属于创建它的设备，不能用于另一台机器的发送或同步。
function sharedRound(round) {
  if (!round.orca) return round;
  const { sessionId, requestId, ...status } = round.orca;
  return { ...round, orca: status };
}

export async function saveRound(taskDir, round) {
  assertSafeSegment(round.id, '轮次 ID');
  round.updatedAt = nowIso();
  const filePath = path.join(getRoundsDir(taskDir), `${round.id}.json`);
  await writeJsonAtomic(filePath, sharedRound(round));
  return round;
}

// 同一台机器的 CLI 与服务即使用不同注册表，也必须串行更新同一个任务。
export async function withTaskWriter(taskId, action) {
  const dir = await fs.realpath(await resolveTaskDir(taskId));
  const lock = path.join(os.tmpdir(), 'amo-write-' + sha256(dir));
  try {
    await fs.mkdir(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw conflict('任务正在写入；若进程已中断，核对后清理本机锁 ' + lock);
  }
  try {
    return await action();
  } finally {
    await fs.rmdir(lock);
  }
}

// 轮次本身参与修订校验。派发时只替换本轮，避免把期间的其他修改当作已核对。
export function taskRevision({ manifest, annotations, rounds, flowText }, updatedRound) {
  if (updatedRound) {
    rounds = [...rounds.filter(r => r.id !== updatedRound.id), sharedRound(updatedRound)]
      .sort((a, b) => (a.number || 0) - (b.number || 0));
  }
  const parts = [manifest, annotations, rounds];
  if (flowText != null) parts.push(sha256(flowText));
  return sha256(JSON.stringify(parts));
}

export async function loadTaskState(taskId, { includeFlow = false } = {}) {
  const { taskDir, orcaSessionId = '' } = await registeredTask(taskId);
  const manifest = await readJsonStrict(getManifestPath(taskDir), null);
  if (!manifest) {
    const err = new Error(`任务目录缺少 workbench.json：${taskDir}`);
    err.statusCode = 404;
    throw err;
  }
  const annotations = await readAnnotations(taskDir);
  const rounds = await listRounds(taskDir);
  const designDoc = await resolveDesignDoc(taskDir, manifest, { includeContent: false });
  if (manifest.id !== taskId) throw conflict('任务目录与登记 ID 不符');
  delete manifest.orcaSessionId;
  // 旧任务不建文件、不改变修订值。流程正文仅供显式读取，不随普通浏览返回。
  const flowPath = path.join(taskDir, 'design-flow.json');
  const stat = await fs.lstat(flowPath).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (stat && !stat.isFile()) throw conflict('设计记录不是普通文件');
  const flowText = stat ? await fs.readFile(flowPath, 'utf8') : null;
  const revision = taskRevision({ manifest, annotations, rounds, flowText });
  return { taskDir, manifest, annotations, rounds, designDoc, revision, orcaSessionId,
    ...(includeFlow ? { flowText } : {}) };
}

export async function readDesignDoc(taskId) {
  const taskDir = await resolveTaskDir(taskId);
  const manifest = await readJsonStrict(getManifestPath(taskDir), null);
  if (!manifest) {
    const err = new Error(`任务目录缺少 workbench.json：${taskDir}`);
    err.statusCode = 404;
    throw err;
  }
  return resolveDesignDoc(taskDir, manifest, { includeContent: true });
}

export async function updateTaskMeta(taskId, patch) {
  const taskDir = await resolveTaskDir(taskId);
  const manifest = await readJsonStrict(getManifestPath(taskDir), null);
  if (!manifest) throw new Error('任务配置文件缺失');
  const registry = await readRegistry();
  const entry = registry.tasks.find(item => item.id === taskId);
  if (typeof patch.orcaSessionId === 'string') {
    entry.orcaSessionId = patch.orcaSessionId;
    await saveRegistry(registry);
  }
  if (!['title', 'defaultDevice', 'designDocPath'].some(key => key in patch)) {
    return { ...manifest, orcaSessionId: entry.orcaSessionId || '' };
  }
  delete manifest.orcaSessionId;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    manifest.title = patch.title.trim();
  }
  if (patch.defaultDevice === 'mobile' || patch.defaultDevice === 'desktop') {
    manifest.defaultDevice = patch.defaultDevice;
  }
  if (typeof patch.designDocPath === 'string') {
    manifest.designDocPath = designReference(taskDir, patch.designDocPath.trim());
  }
  manifest.updatedAt = nowIso();
  await writeJsonAtomic(getManifestPath(taskDir), manifest);
  return { ...manifest, orcaSessionId: entry.orcaSessionId || '' };
}

export async function addAnnotation(taskId, payload) {
  const { taskDir, manifest, annotations } = await loadTaskState(taskId);
  const versionId = payload.versionId || manifest.currentVersionId;
  const version = manifest.versions.find((v) => v.id === versionId);
  if (!version || version.status !== 'draft') {
    const err = new Error('仅当前草稿版本支持新增标注');
    err.statusCode = 400;
    throw err;
  }
  const text = String(payload.text || '').trim();
  if (!text) {
    const err = new Error('请填写标注说明');
    err.statusCode = 400;
    throw err;
  }
  const nextNumber = Math.max(0, ...annotations.map((n) => n.number || 0)) + 1;
  const now = nowIso();
  const item = {
    id: makeId('note'),
    number: nextNumber,
    versionId,
    scope: payload.selector ? 'element' : 'page',
    page: payload.page || manifest.pages[0]?.id || 'index',
    scene: payload.scene || 'list',
    device: payload.device === 'mobile' ? 'mobile' : 'desktop',
    title: String(payload.title || (payload.selector ? '页面元素' : '整页说明')).slice(0, 60),
    text,
    selector: payload.selector || '',
    selectedText: String(payload.selectedText || '').slice(0, 200),
    hash: payload.hash || '',
    scroll: Number(payload.scroll) || 0,
    rect: payload.rect || null,
    status: 'pending',
    createdAt: now,
    updatedAt: now
  };
  annotations.push(item);
  await writeAnnotations(taskDir, annotations);
  return item;
}

export async function updateAnnotation(taskId, noteId, patch) {
  const { taskDir, annotations } = await loadTaskState(taskId);
  const note = annotations.find((item) => item.id === noteId);
  if (!note) {
    const err = new Error('未找到对应标注');
    err.statusCode = 404;
    throw err;
  }
  if (typeof patch.text === 'string') {
    const trimmed = patch.text.trim();
    if (!trimmed) {
      const err = new Error('标注内容不能为空');
      err.statusCode = 400;
      throw err;
    }
    note.text = trimmed;
  }
  if (patch.status === 'pending' || patch.status === 'resolved') {
    note.status = patch.status;
  }
  note.updatedAt = nowIso();
  await writeAnnotations(taskDir, annotations);
  return note;
}

export async function deleteAnnotation(taskId, noteId) {
  const { taskDir, annotations } = await loadTaskState(taskId);
  const next = annotations.filter((item) => item.id !== noteId);
  if (next.length === annotations.length) {
    const err = new Error('未找到对应标注');
    err.statusCode = 404;
    throw err;
  }
  await writeAnnotations(taskDir, next);
  return { deletedId: noteId };
}

export async function createNextRound(taskId, {
  versionId,
  page,
  scene,
  device,
  pageNote = '',
  annotations = [],
  mode = 'proposal'
}) {
  const { taskDir, manifest, rounds } = await loadTaskState(taskId);
  const nextNum = Math.max(0, ...rounds.map((r) => r.number || 0)) + 1;
  const roundId = `round-${String(nextNum).padStart(3, '0')}`;
  const now = nowIso();
  const round = {
    id: roundId,
    number: nextNum,
    versionId: versionId || manifest.currentVersionId,
    mode,
    status: 'draft',
    page: page || manifest.pages[0]?.id || 'index',
    scene: scene || 'list',
    device: device === 'mobile' ? 'mobile' : 'desktop',
    pageNote: String(pageNote || '').trim(),
    annotations: structuredClone(annotations),
    messages: [],
    orca: {
      lastSyncedAt: '',
      error: ''
    },
    createdAt: now,
    updatedAt: now
  };
  await saveRound(taskDir, round);
  return { taskDir, round };
}

export function publishVersion(taskId, options) {
  return withTaskWriter(taskId, () => publishDraft(taskId, options));
}

async function publishDraft(taskId, {
  htmlPath,
  htmlContent,
  originVersionId,
  expectedRevision,
  expectedVersion,
  pages,
  summary = '根据讨论方案更新',
  roundId = '',
  resolveAnnotationIds = []
}) {
  const { taskDir, manifest, annotations, revision, flowText } = await loadTaskState(taskId, { includeFlow: true });
  if (flowText !== null && !expectedRevision) throw conflict('设计任务须核对完整修订号');
  assertRevision(revision, expectedRevision);
  await assertNoConflictFiles(taskDir);
  assertRevision(manifest.currentVersionId, expectedVersion);
  if (pages !== undefined && (!Array.isArray(pages) || !pages.length)) throw new Error('页面清单不能为空');
  const html = htmlContent !== undefined
    ? String(htmlContent)
    : htmlPath
      ? await fs.readFile(path.resolve(htmlPath), 'utf8')
      : '';
  if (!html) {
    const err = new Error('发布新版本需要提供 htmlPath 或 htmlContent');
    err.statusCode = 400;
    throw err;
  }
  const nextNumber = Math.max(0, ...manifest.versions.map((v) => v.number || 0)) + 1;
  const versionId = `v${nextNumber}`;
  const now = nowIso();
  const sourceHash = sha256(html);
  const versionDir = path.join(getVersionsDir(taskDir), versionId);
  // 即使画板没变，也要在当前版本转为历史版本前固定清单，避免旧版丢失关联依据。
  const previous = manifest.versions.find(v => v.id === manifest.currentVersionId);
  if (previous) previous.pages ??= manifest.pages;
  if (pages) manifest.pages = pages;
  const meta = {
    id: versionId,
    pages: manifest.pages,
    number: nextNumber,
    status: 'draft',
    origin: originVersionId || manifest.currentVersionId,
    summary,
    roundId,
    sourceHash,
    createdAt: now
  };
  await saveSnapshot(taskId, revision, versionDir, { 'index.html': html, 'meta.json': meta });
  manifest.versions.unshift(meta);
  manifest.currentVersionId = versionId;
  manifest.updatedAt = now;
  await writeJsonAtomic(getManifestPath(taskDir), manifest);

  // 仅处理本轮明确选中的标注，保留旧版本的其余反馈。
  const resolvedSet = new Set(resolveAnnotationIds);
  let annotationsChanged = false;
  for (const item of annotations) {
    if (resolvedSet.has(item.id) && item.status !== 'resolved') {
      item.status = 'resolved';
      item.updatedAt = now;
      annotationsChanged = true;
    }
  }
  if (annotationsChanged) {
    await writeAnnotations(taskDir, annotations);
  }

  if (roundId) {
    try {
      const round = await readRound(taskDir, roundId);
      round.status = 'applied';
      round.resultVersionId = versionId;
      round.messages.push({
        id: makeId('msg'),
        role: 'system',
        kind: 'result',
        text: `已发布新版本 ${versionId}：${summary}`,
        resultVersionId: versionId,
        createdAt: now
      });
      await saveRound(taskDir, round);
    } catch {
      // 轮次不存在时不阻断版本发布
    }
  }

  return { version: meta, manifest };
}

export async function createDraftFromVersion(taskId, baseVersionId, expectedRevision) {
  const { taskDir, manifest, annotations, revision } = await loadTaskState(taskId);
  assertRevision(revision, expectedRevision);
  const baseId = baseVersionId || manifest.currentVersionId;
  const htmlPath = getVersionHtmlPath(taskDir, baseId);
  if (!(await exists(htmlPath))) {
    const err = new Error(`未找到基础版本 HTML：${baseId}`);
    err.statusCode = 404;
    throw err;
  }
  const html = await fs.readFile(htmlPath, 'utf8');
  const { version } = await publishVersion(taskId, {
    htmlContent: html,
    originVersionId: baseId,
    expectedRevision: revision,
    pages: manifest.versions.find(v => v.id === baseId)?.pages || manifest.pages,
    summary: `基于 ${baseId} 新建草稿`
  });

  const now = nowIso();
  const carried = annotations
    .filter((item) => item.versionId === baseId && item.status === 'pending')
    .map((item) => ({
      ...structuredClone(item),
      id: makeId('note'),
      versionId: version.id,
      createdAt: now,
      updatedAt: now
    }));
  if (carried.length) {
    const latestAnnotations = await readAnnotations(taskDir);
    latestAnnotations.push(...carried);
    await writeAnnotations(taskDir, latestAnnotations);
  }
  return version;
}

export function confirmVersion(taskId, versionId, options) {
  return withTaskWriter(taskId, () => freezeVersion(taskId, versionId, options));
}

async function freezeVersion(taskId, versionId, { location = null, note = '', expectedRevision } = {}) {
  const { taskDir, manifest, annotations, rounds, revision, flowText } = await loadTaskState(taskId, { includeFlow: true });
  if (flowText !== null && !expectedRevision) throw conflict('设计任务须核对完整修订号');
  assertRevision(revision, expectedRevision);
  await assertNoConflictFiles(taskDir);
  const targetId = versionId || manifest.currentVersionId;
  const version = manifest.versions.find((v) => v.id === targetId);
  if (!version) {
    const err = new Error(`未找到版本：${targetId}`);
    err.statusCode = 404;
    throw err;
  }
  const htmlPath = getVersionHtmlPath(taskDir, targetId);
  const html = await fs.readFile(htmlPath, 'utf8');
  const now = nowIso();

  if (version.sourceHash && sha256(html) !== version.sourceHash) throw conflict('原型内容与清单校验不符');
  const confirmedVersionDir = path.join(getConfirmedDir(taskDir), targetId);
  if (version.status === 'confirmed') throw conflict('该版本已经定稿');
  version.status = 'confirmed';
  version.confirmedAt = now;
  if (location) version.location = location;
  manifest.confirmedVersionId = targetId;
  manifest.updatedAt = now;

  const designDoc = await resolveDesignDoc(taskDir, manifest, { includeContent: true });
  const frozenDesignPath = designDoc.exists ? path.join(confirmedVersionDir, 'DESIGN.md') : '';
  const srcDir = path.join(taskDir, 'src');
  const hasSrcDir = await exists(srcDir);

  const versionAnnotations = annotations.filter((n) => n.versionId === targetId);
  const relatedRounds = rounds.filter((r) => r.versionId === targetId || r.resultVersionId === targetId);

  const summaryLines = [
    `# ${manifest.title} · 确认版本 ${targetId}`,
    '',
    `- 任务 ID：${manifest.id}`,
    `- 所属项目：${manifest.project || '未指定'}`,
    `- 确认时间：${now}`,
    '- 原型文件：./index.html',
    hasSrcDir ? '- 原型源码目录：../../src' : '',
    frozenDesignPath ? '- 设计规范快照：./DESIGN.md' : '',
    `- 内容校验：${version.sourceHash}`,
    note ? `- 确认备注：${note}` : '',
    '',
    '## 已确认的方案讨论',
    ...(relatedRounds.length
      ? relatedRounds.flatMap((r) => [
          `### 第 ${r.number} 轮（${r.id} · ${r.status}）`,
          r.pageNote ? `- 整页想法：${r.pageNote}` : '',
          ...r.messages.map((m) => `- [${m.role}/${m.kind}] ${m.text}`),
          ''
        ])
      : ['- 无额外轮次讨论记录', '']),
    '## 该版本标注清单',
    ...(versionAnnotations.length
      ? versionAnnotations.map(
          (n) =>
            `- #${n.number} [${n.status === 'resolved' ? '已解决' : '待处理'}] (${n.page}/${n.device}) ${n.title}：${n.text}${n.selector ? `  \`${n.selector}\`` : ''}`
        )
      : ['- 无标注'])
    ].filter(Boolean);

  const confirmation = {
    taskId: manifest.id,
    title: manifest.title,
    project: manifest.project,
    version,
    note,
    confirmedAt: now,
    sourceDir: hasSrcDir ? '../../src' : '',
    designDocPath: frozenDesignPath ? './DESIGN.md' : '',
    annotations: versionAnnotations,
    rounds: relatedRounds
  };
  await saveSnapshot(taskId, revision, confirmedVersionDir, {
    'index.html': html,
    'DESIGN.md': designDoc.exists ? designDoc.content : undefined,
    'confirmed.json': confirmation,
    'summary.md': summaryLines.join('\n') + '\n'
  });
  await writeJsonAtomic(path.join(getVersionsDir(taskDir), targetId, 'meta.json'), version);
  await writeJsonAtomic(getManifestPath(taskDir), manifest);

  return {
    version,
    confirmedDir: confirmedVersionDir,
    summaryPath: path.join(confirmedVersionDir, 'summary.md'),
    designDocPath: frozenDesignPath
  };
}
