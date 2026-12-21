import { createHash } from 'node:crypto';

import { validId } from './local.mjs';

const defaultWidths = [320, 375, 390];

// 由浏览器在原型文档内执行，不能依赖 Node 或外层工作台的 DOM。
export function measurePage({ pageId, minTarget, spacing = [] }) {
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  // 移动浏览器遇到超宽内容时会扩展布局视口，底栏的坐标也随之变化。
  const layoutHeight = window.innerHeight || height;
  const issues = [];
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.id || el.tagName).trim().slice(0, 40);
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width;
  if (overflow > 1) issues.push({ type: '横向溢出', pixels: overflow });
  const bars = [...document.querySelectorAll('[data-amo-tabbar],[data-amo-sticky-footer]')]
    .filter(el => visible(el) && ['fixed','sticky'].includes(getComputedStyle(el).position));
  const actions = document.querySelectorAll('button:not(:disabled),a[href],[role="button"],[data-amo-action]');
  let checked = 0;
  for (const el of actions) {
    if (!visible(el) || el.getAttribute('aria-disabled') === 'true') continue;
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= layoutHeight) continue;
    checked++;
    if (minTarget && (r.width < minTarget || r.height < minTarget)) {
      issues.push({ type: '操作区偏小', target: label(el), width: Math.round(r.width), height: Math.round(r.height) });
    }
    const scroller = el.closest('[data-amo-scroll]') || document.scrollingElement;
    const visibleHeight = scroller === document.scrollingElement ? layoutHeight : scroller.clientHeight;
    if (scroller.scrollHeight - visibleHeight - scroller.scrollTop > 1) continue;
    for (const bar of bars) {
      if (bar.contains(el)) continue;
      const b = bar.getBoundingClientRect();
      if (r.bottom > b.top + 1 && r.top < b.bottom && r.left < b.right && r.right > b.left) {
        issues.push({ type: '到底后疑似底栏遮挡', target: label(el) });
      }
    }
  }
  for (const { selector, property, expected } of spacing) {
    const elements = [...document.querySelectorAll(selector)].filter(visible);
    if (!elements.length) issues.push({ type: '未找到量测对象', selector });
    for (const el of elements) {
      const actual = getComputedStyle(el).getPropertyValue(property);
      if (actual !== expected) issues.push({ type: '间距待核对', selector, property, expected, actual });
    }
  }
  return { pageId, hash: location.hash, width, height, layoutHeight, checked, issues };
}

// 路径只用于对照分组。不同参数可能代表业务入口，不能据此宣称已覆盖真实路由。
export function reviewDesign(manifest, versionId, input = {}) {
  const v = manifest.versions.find(item => item.id === versionId);
  const pages = v?.pages || (versionId === manifest.currentVersionId && manifest.pages);
  if (!v || !Array.isArray(pages)) throw new Error('指定版本缺少页面清单');
  const { widths = defaultWidths, samples = [], components = {}, routes } = input;
  if (!Array.isArray(widths) || !widths.length || !widths.every(w => Number.isInteger(w) && w > 0) ||
    !Array.isArray(samples) || !components || typeof components !== 'object' || Array.isArray(components) ||
    (routes !== undefined && (!Array.isArray(routes) || !routes.every(r => typeof r === 'string')))) {
    throw new Error('复审输入无效');
  }
  if (samples.length && (input.taskId !== manifest.id || input.versionId !== versionId || input.sourceHash !== v.sourceHash)) {
    throw new Error('量测与任务、版本或原型校验值不匹配');
  }
  const index = new Map();
  const groups = new Map();
  for (const { id, label, hash = '' } of pages) {
    if (index.has(id)) throw new Error('画板 ID 重复 ' + id);
    const route = hash.split('?')[0] || id;
    const board = { id, label, hash, pendingWidths: [...new Set(widths)] };
    index.set(id, board);
    if (!groups.has(route)) groups.set(route, []);
    groups.get(route).push(board);
  }
  const byComponent = Object.entries(components).map(([name, ids]) => {
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !index.has(id))) throw new Error('组件引用无效 ' + name);
    return { name, pages: ids.map(id => index.get(id)) };
  });
  const findings = [];
  for (const sample of samples) {
    const board = index.get(sample.pageId);
    // location.hash 会对中文参数编码，保留分隔符语义并匹配浏览器实际序列化结果。
    const hash = board?.hash;
    const matches = hash === sample.hash || (hash?.startsWith('#') && new URL(hash, 'https://preview.invalid').hash === sample.hash);
    if (!board || !matches || !widths.includes(sample.width) || !Array.isArray(sample.issues)) {
      throw new Error('量测页面、路由或宽度不匹配 ' + sample.pageId);
    }
    board.pendingWidths = board.pendingWidths.filter(w => w !== sample.width);
    if (sample.issues.length) findings.push(sample);
  }
  return {
    taskId: manifest.id, versionId, sourceHash: v.sourceHash, pageCount: pages.length, routeGroupCount: groups.size,
    missingRoutes: routes ? routes.filter(route => !groups.has(route)) : null,
    sampleCount: samples.length, pending: [...index.values()].reduce((n, b) => n + b.pendingWidths.length, 0),
    findings, byRoute: Object.fromEntries(groups), byComponent
  };
}

// 在专用浏览器页执行。按工作台地址绑定任务，避免浏览器进程误读另一份本机注册表。
export async function reviewBoards(page, { url, versionId, pageIds, widths = defaultWidths,
  minTarget, spacing, routes, components, height = 740 }) {
  const entry = new URL(url);
  const taskId = entry.searchParams.get('task');
  if (entry.protocol !== 'http:' || entry.hostname !== '127.0.0.1' || !validId(taskId) || !validId(versionId)) {
    throw new Error('请提供 open 返回的本机任务地址和版本');
  }
  const api = entry.origin + '/api/tasks/' + taskId;
  const { manifest } = await (await fetch(api, { redirect: 'error' })).json();
  if (manifest?.id !== taskId) throw new Error('工作台任务不匹配');
  const plan = reviewDesign(manifest, versionId, { widths, routes, components });
  const index = new Map(Object.values(plan.byRoute).flat().map(board => [board.id, board]));
  if (!Array.isArray(pageIds) || !pageIds.length || pageIds.some(id => !index.has(id))) {
    throw new Error('请指定要复审的有效画板 ID');
  }
  const prototype = api + '/versions/' + versionId + '/prototype.html';
  const raw = await fetch(prototype + '?download=1', { redirect: 'error' });
  if (!raw.ok) throw new Error('无法读取复审快照');
  const hash = createHash('sha256');
  for await (const chunk of raw.body) hash.update(chunk);
  if (hash.digest('hex') !== plan.sourceHash) throw new Error('复审快照校验不符');

  const samples = [];
  try {
    for (const pageId of new Set(pageIds)) {
      const board = index.get(pageId);
      const address = new URL(prototype);
      address.hash = board.hash;
      for (const width of new Set(widths)) {
        await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        if (width === widths[0]) {
          await page.goto(address.href);
          await page.waitForFunction(() => window.previewReady !== false, undefined, { timeout: 10000 });
        }
        for (const position of ['top', 'bottom']) {
          await page.evaluate(async ({ position, url }) => {
            if (location.href !== url) throw new Error('复审页面已跳转，请核对路由');
            const frame = () => new Promise(done => requestAnimationFrame(() => done()));
            await frame();
            const el = [...document.querySelectorAll('[data-amo-scroll]')].find(e => e.getClientRects().length)
              || document.scrollingElement;
            el.scrollTo({ top: position === 'top' ? 0 : el.scrollHeight, behavior: 'instant' });
            await frame();
            await frame();
          }, { position, url: address.href });
          const sample = await page.evaluate(measurePage, { pageId, minTarget, spacing });
          if (sample.width !== width) throw new Error('实际宽度与目标不符 ' + pageId);
          samples.push({ ...sample, position });
        }
      }
    }
  } finally {
    await page.cdp('Emulation.clearDeviceMetricsOverride');
  }
  const input = { taskId, versionId, sourceHash: plan.sourceHash, widths, samples, routes, components };
  return { ...input, ...reviewDesign(manifest, versionId, input) };
}
