const text = value => typeof value === 'string' && !!value.trim();
const identifier = value => text(value) && /^[\w.-]+$/.test(value);

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { statusCode: 400 });
}

// 仅允许原型声明的样式变量。请求只传选择序号，不接收 CSS、选择器或 HTML。
function validateOptions(labels, parts) {
  check(Array.isArray(labels) && Array.isArray(parts) && labels.every(text) &&
    new Set(['原稿', ...labels]).size === labels.length + 1 && !!labels.length === !!parts.length, '组件候选名称无效');
  const owners = new Map();
  for (const part of parts) {
    check(text(part?.name) && Array.isArray(part.options) && part.options.length === labels.length, '组件分项与方案数量不符');
    for (const option of part.options) {
      check(option && typeof option === 'object' && !Array.isArray(option), '组件选项无效');
      for (const [token, value] of Object.entries(option)) {
        check(/^--[a-zA-Z][\w-]*$/.test(token) && text(value) && /^[\w#.% +,-]+$/.test(value), '组件变量或值无效');
        check(!owners.has(token) || owners.get(token) === part, '多个分项修改了同一变量');
        owners.set(token, part);
      }
    }
  }
}

// 引用关系只来自当前版本的画板。每个实例在整份 HTML 中拥有唯一标识。
export function componentLibrary(pages) {
  const components = new Map(), ids = new Set();
  for (const page of pages) {
    if (page.components === undefined) continue;
    check(Array.isArray(page.components), '画板组件清单无效');
    for (const entry of page.components) {
      check(identifier(entry?.id) && Array.isArray(entry.instances) && entry.instances.length, '缺少组件或实例');
      let component = components.get(entry.id);
      if (!component) {
        component = { id:entry.id, name:entry.id, group:'业务组件', labels:[], parts:[], instances:[] };
        components.set(entry.id, component);
      }
      if (entry.name || entry.labels || entry.parts || entry.group) {
        const { name, group = '业务组件', labels = [], parts = [] } = entry;
        check(text(name) && text(group), '请填写组件名称和分组');
        validateOptions(labels, parts);
        check(!component.defined, '主组件只能定义一次，其他画板只需引用 ID');
        Object.assign(component, { name, group, labels, parts, defined:true });
      }
      for (const item of entry.instances) {
        check(identifier(item?.id) && !ids.has(item.id), '组件实例 ID 缺失或重复');
        ids.add(item.id);
        const { id, layout = '默认布局', state = '默认' } = item;
        check(text(layout) && text(state), '布局或状态无效');
        component.instances.push({ id, layout, state, pageId:page.id });
      }
    }
  }
  return [...components.values()];
}

export function componentPlan(component, instanceId, scope, picks) {
  const current = component?.instances.find(i => i.id === instanceId);
  check(current && ['instance','layout','all'].includes(scope), '组件或应用范围无效');
  const targets = component.instances.filter(i => scope === 'all' ||
    (scope === 'layout' ? i.layout === current.layout : i === current));
  const tokens = {};
  check(Array.isArray(picks) && picks.length === component.parts.length, '请核对组件分项');
  const choices = component.parts.map(({ name, options }, i) => {
    const pick = picks[i];
    check(Number.isInteger(pick) && pick >= 0 && pick <= options.length, '候选序号无效');
    if (pick) Object.assign(tokens, options[pick - 1]);
    return name + '选' + (pick ? component.labels[pick - 1] : '原稿');
  });
  const declarations = Object.entries(tokens).map(([k,v]) => k + ':' + v + '!important').join(';');
  const css = declarations ? targets.map(i => '[data-amo-instance="' + i.id + '"]{' + declarations + '}').join('\n') : '';
  return { targets, choices, css };
}

// 未声明路由的 index 直接打开原型入口，附加 #index 可能触发未知路由。
export function pageHash(page) {
  return page?.hash || (page?.id && page.id !== 'index' ? '#' + page.id : '');
}

export function pageGroups(pages, sameState = false) {
  const groups = new Map(), routes = new Map();
  for (const p of pages) {
    const label = p.label.split('·')[0].trim();
    const route = p.hash?.split('?')[0] || p.id;
    if (!routes.has(route)) routes.set(route, label);
    const name = sameState ? stateName(p) : p.pageName || routes.get(route);
    if (!groups.has(name)) groups.set(name, { name, pages:[], missing:[] });
    groups.get(name).pages.push(p);
  }
  for (const group of groups.values()) {
    if (sameState) continue;
    const known = new Set(group.pages.map(stateName));
    const expected = group.pages.flatMap(p => Array.isArray(p.expectedStates) ? p.expectedStates.filter(text) : []);
    group.missing = [...new Set(expected)].filter(s => !known.has(s));
  }
  return [...groups.values()];
}

export const stateName = p => p.state || (p.label.split('·').at(-1).trim());
