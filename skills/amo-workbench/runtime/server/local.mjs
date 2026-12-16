import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export function getWorkbenchHome() {
  return path.resolve(process.env.AMO_WORKBENCH_HOME || path.join(os.homedir(), '.amo-workbench'));
}

function localPath(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('任务根目录不能为空');
  return value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : path.resolve(value);
}

// 本机路径、端口和会话不随设计稿分发。指定独立运行目录时默认不扫描个人文档。
export async function localSettings(flags = {}) {
  const file = path.join(getWorkbenchHome(), 'config.json');
  let config = {};
  try {
    config = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const port = Number(flags.port ?? process.env.AMO_WORKBENCH_PORT ?? config.port ?? 4310);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('无效的工作台端口');
  const root = flags.root ?? process.env.AMO_WORKBENCH_ROOT;
  let roots = root !== undefined ? [root] : config.roots;
  if (roots === undefined) {
    roots = [];
    if (!process.env.AMO_WORKBENCH_HOME) {
      const vault = localPath('~/Desktop/yyyg/yyyg-dev-docs');
      const projects = await fs.readdir(vault, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const entry of projects) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const scratch = path.join(vault, entry.name, 'scratch');
        if ((await fs.lstat(scratch).catch(() => null))?.isDirectory()) roots.push(scratch);
      }
    }
  }
  if (!Array.isArray(roots)) throw new Error('config.json 的 roots 必须是目录数组');
  return { port, roots: [...new Set(roots.map(localPath))] };
}

// 老稿中保存的绝对路径可能属于另一用户。优先定位同一任务内的文档。
export function designReference(taskDir, value) {
  if (!value || !path.isAbsolute(value)) return value || '';
  const suffix = path.basename(taskDir) + path.sep + path.basename(value);
  if (value.startsWith('/Users/') && !value.startsWith(os.homedir() + path.sep) &&
      value.endsWith(path.sep + suffix)) return path.basename(value);
  const mapped = value.replace(/^\/Users\/[^/]+\//, () => os.homedir() + path.sep);
  return path.relative(taskDir, mapped);
}

const skipped = new Set(['node_modules', 'dist', 'versions', 'confirmed', 'rounds', 'src']);

// 嵌套方案可以各自拥有 workbench.json。只扫描元数据，忽略符号链接及未同步完的任务。
export async function scanTasks(roots) {
  const tasks = new Map();
  const warnings = [];
  const duplicateIds = new Set();
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || skipped.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
      } else if (entry.isFile() && entry.name === 'workbench.json') {
        try {
          const m = JSON.parse(await fs.readFile(file, 'utf8'));
          const version = m.currentVersionId;
          if (m.schema !== 1 || !validId(m.id) || !validId(version) ||
              !Array.isArray(m.pages) || !Array.isArray(m.versions) ||
              !m.versions.some(v => v.id === version)) throw new Error('任务清单不完整');
          if (!(await fs.lstat(path.join(dir, 'versions', version, 'index.html'))).isFile()) {
            throw new Error('当前版本尚未同步');
          }
          if (tasks.has(m.id) && tasks.get(m.id).taskDir !== dir) {
            duplicateIds.add(m.id);
            throw new Error('发现重复任务 ID ' + m.id);
          }
          tasks.set(m.id, { id: m.id, title: m.title, project: m.project, taskDir: dir, updatedAt: m.updatedAt });
        } catch (error) {
          warnings.push(file + ' ' + error.message);
        }
      }
    }
  }
  for (const root of roots) {
    try {
      await walk(await fs.realpath(root));
    } catch (error) {
      warnings.push(root + ' ' + error.message);
    }
  }
  for (const id of duplicateIds) tasks.delete(id);
  return { tasks: [...tasks.values()], warnings };
}

export function validId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9._-]+$/.test(id) && id !== '.' && id !== '..';
}
