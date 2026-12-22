import { componentLibrary, componentPlan, pageGroups, pageHash, stateName } from './component-model.js';

const $ = s => document.querySelector(s);
const unique = list => [...new Set(list)];
const selector = item => '[data-amo-instance="' + item.id + '"]';
const scopes = ['instance','layout','all'];
const diamond = '<svg class="diamond" viewBox="0 0 24 24"><path d="M12 2l4 4-4 4-4-4zM6 8l4 4-4 4-4-4zM18 8l4 4-4 4-4-4zM12 14l4 4-4 4-4-4z"/></svg>';

// 只复用已加载画板的样式、祖先上下文和单个实例。静态沙箱不会再启动原型脚本。
function sample(frame, source, css) {
  const doc = frame.contentDocument, original = source.ownerDocument;
  const attrs = (to, from) => {
    for (const a of from.attributes) if (!a.name.startsWith('on')) to.setAttribute(a.name, a.value);
  };
  attrs(doc.documentElement, original.documentElement);
  attrs(doc.body, original.body);
  for (const style of original.querySelectorAll('style')) doc.head.append(style.cloneNode(true));
  const card = source.cloneNode(true);
  card.querySelectorAll('iframe,object,embed,script').forEach(el => el.remove());
  let node = card;
  for (let p = source.parentElement; p && p !== original.body; p = p.parentElement) {
    const parent = p.cloneNode(false);
    parent.style.cssText = 'display:contents!important';
    parent.append(node);
    node = parent;
  }
  const style = doc.createElement('style');
  style.textContent = 'html,body{margin:0!important;background:transparent!important;display:block!important;height:auto!important;overflow:hidden!important;padding:0!important;min-height:0!important}*{animation:none!important;transition:none!important}' + css;
  doc.head.append(style);
  card.style.setProperty('margin','0','important');
  card.style.setProperty('width','100%','important');
  card.style.setProperty('position','relative','important');
  card.style.setProperty('inset','auto','important');
  doc.body.append(node);
  const size = () => { frame.height = Math.max(32, Math.ceil(card.getBoundingClientRect().height)); };
  size();
  doc.fonts.ready.then(() => { if (frame.isConnected) size(); });
  for (const img of card.querySelectorAll('img')) img.addEventListener('load', size, { once:true });
  return card;
}

export function createComponents({ app, viewPages, ensureArtboardLoaded, esc, icon, seg, page, open, close,
  activatePage, submit, notify, isEditable, copy, showDialog, dialog, surface, setDrawer, resize, root }) {
  const pane = $('#studio'), tree = $('#studio-tree'), details = $('#page-details');
  const label = id => page(id)?.label || id;
  const line = (name, value) => `<div class="prop"><span>${esc(name)}</span>${esc(value)}</div>`;
  let catalog = [], error = '', current, item, mode = 0, picks, note, scope, before, zoom;
  let detailOpen = true, highlighted, picked, active = false, legacy = [];
  const plan = (range = scope, selection = picks) => componentPlan(current, item.id, range, selection);
  const pagesOf = targets => unique(targets.map(i => i.pageId));
  const variants = c => unique(c.instances.map(i => JSON.stringify([i.layout,i.state]))).length;
  function reset() {
    unmark();
    mode = 0;
    current = item = picked = undefined;
    detailOpen = true;
    catalog = [];
    error = '';
    try { catalog = componentLibrary(viewPages()); }
    catch (e) { error = e.message; }
  }

  function unmark() {
    highlighted?.remove();
    highlighted = null;
  }

  function mark(i) {
    unmark();
    if (!i) return;
    const doc = app.artboards.get(i.pageId)?.iframe?.contentDocument;
    const el = doc?.querySelector(selector(i));
    if (!el) return;
    highlighted = doc.createElement('style');
    highlighted.textContent = selector(i) + '{outline:2px solid #8559ee!important;outline-offset:3px}';
    doc.head.append(highlighted);
  }

  function showPage(id, instance) {
    current = undefined;
    close();
    setDrawer(false);
    detailOpen = true;
    picked = instance;
    activatePage(id,{ focus:true });
    panel(false);
    ensureArtboardLoaded(id).then(() => {
      if (!details.hidden && instance && picked === instance) mark(instance);
    });
  }

  function panel(inStudio) {
    if (active && !inStudio) current = undefined;
    active = inStudio === 'components';
    const available = !!catalog.length || viewPages().some(p => p.expectedStates?.length);
    $('#page-info').hidden = !available;
    details.hidden = !!inStudio || !available || !detailOpen || app.drawerOpen;
    $('.workbench').classList.toggle('details-open', !details.hidden);
    if (details.hidden) return unmark();
    const p = page(app.pageId);
    if (!p) return;
    if (picked?.pageId !== p.id) { picked = undefined; unmark(); }
    const group = pageGroups(viewPages()).find(g => g.pages.some(q => q.id === p.id));
    const local = catalog.flatMap(c => c.instances.filter(i => i.pageId === p.id));
    const owner = catalog.find(c => c.instances.includes(picked));
    const siblings = owner?.instances.filter(i => i.pageId === p.id);
    details.innerHTML = `<header>${icon('doc')}页面详情<button data-hide aria-label="收起页面详情">×</button></header>
      <div class="studio-body"><b>${esc(group.name)}</b>${line('当前状态', stateName(p))}
      <hr><h4><button data-states>查看全部 ›</button>页面状态</h4>
      ${group.pages.map(q => `<button class="state-chip" aria-pressed="${p.id === q.id}" data-go="${esc(q.id)}">${esc(stateName(q))}</button>`).join('')}
      ${group.missing.map(s => `<small>${esc(s)} · 待设计</small>`).join('')}
      <hr><h4><small>${local.length} 个实例</small>本页组件</h4>
      ${catalog.map((c,index) => {
        const refs = local.filter(i => c.instances.includes(i));
        return refs.length ? `<button class="ref" aria-pressed="${c===owner}" data-local="${index}">${diamond}${esc(c.name)}<span>${refs.length}</span></button>` : '';
      }).join('')}
      ${owner ? `<div class="master">${diamond} ${esc(picked.layout)} · ${esc(picked.state)}
        <div><button data-cycle="-1">‹</button>实例 ${siblings.indexOf(picked)+1} / ${siblings.length}<button data-cycle="1">›</button></div>
        <button class="button" data-master>前往主组件 ${icon('chev')}</button></div>` : ''}</div>`;
    details.onclick = e => {
      const a = e.target.closest('button')?.dataset;
      if (!a) return;
      if ('hide' in a) { detailOpen = false; return panel(false); }
      if ('states' in a) return open('states',p.id);
      if (a.go) return showPage(a.go);
      if ('master' in a) { select(owner,picked); return open('components',p.id); }
      if ('local' in a) picked = catalog[a.local].instances.find(i => i.pageId === p.id);
      if ('cycle' in a) picked = siblings[(siblings.indexOf(picked)+Number(a.cycle)+siblings.length)%siblings.length];
      panel(false);
      mark(picked);
    };
  }

  $('#page-info').onclick = () => { setDrawer(false); detailOpen = !detailOpen; panel(false); };
  function pick(id, target) {
    const instance = target.closest('[data-amo-instance]')?.dataset.amoInstance;
    if (!instance) {
      if (picked) { picked = undefined; panel(false); unmark(); }
      return false;
    }
    const found = catalog.flatMap(c => c.instances).find(i => i.pageId === id && i.id === instance);
    if (!found || active || app.drawerOpen) return false;
    detailOpen = true;
    picked = found;
    panel(false);
    mark(found);
    return true;
  }

  function select(c, i) {
    current = c;
    item = i || c.instances[0];
    mode = 0;
    scope = 'instance';
    zoom = 1;
    picks = c.parts.map(() => 0);
    note = '';
    before = false;
  }

  function refs(targets) {
    return pagesOf(targets).map(id => `<button class="ref" data-ref="${esc(id)}">${icon('doc')}${esc(label(id))}
      <span>${targets.filter(t => t.pageId === id).length} 个实例 ›</span></button>`).join('');
  }

  function properties() {
    const options = (key, values) => `<label class="prop">${key==='layout'?'布局':'状态'}
      <select data-attribute="${key}">${unique(values.map(i => i[key])).map(v =>
        `<option ${v===item[key]?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
    return `<div class="studio-body"><b>${esc(current.name)}</b>
      <p>${esc(current.group)}　/　${variants(current)} 个变体</p><hr><h4>当前变体</h4>
      ${options('layout',current.instances)}${options('state',current.instances.filter(i => i.layout === item.layout))}
      <hr><h4>样式</h4><div id="component-style">读取实例中…</div>
      <hr><h4><small>${pagesOf(current.instances).length} 页 · ${current.instances.length} 个实例</small>引用页面</h4>
      ${refs(current.instances)}</div><footer><button class="button primary" data-stage="1">视觉探索 ${icon('chev')}</button></footer>`;
  }

  function choices() {
    return `<div class="studio-body"><b>${esc(item.layout)}</b><p>${esc(current.name)}　/　${esc(item.state)}</p>
      ${current.parts.map((part,i) => `<div class="studio-choice" data-part="${i}"><b>${esc(part.name)}</b>
      ${seg(['原稿',...current.labels],picks[i],'option')}</div>`).join('') || '<p>尚无候选方案，可发起组件探索。</p>'}
      <hr><label class="studio-choice">补充意见<textarea id="component-note" placeholder="交给 AI 的调整意见">${esc(note)}</textarea></label>
      <p>意见随探索请求发送，组合预览只展示所选分项。</p></div>
      <footer>${isEditable()?`<button class="button" data-request>${app.manifest.orcaSessionId?'发送至 Orca 再探索':'复制探索指令'}</button>`:''}
      ${current.parts.length?'<button class="button primary" data-stage="2">生成组合预览 ›</button>':''}</footer>`;
  }

  function rangePanel(targets) {
    const count = list => pagesOf(list).length + ' 页 · ' + list.length + ' 个实例';
    const excluded = current.instances.length - targets.length;
    return `<div class="studio-body studio-scope"><b>${esc(current.name)}</b><p>${esc(item.layout)}　/　组合方案</p><hr>
      ${scopes.map((s,i) => `<label><input type="radio" name="range" value="${s}" ${s===scope?'checked':''}><span>
        <b>${esc(['仅当前实例','所有' + item.layout,'全部布局'][i])}</b><p>${esc(i?count(plan(s).targets):label(item.pageId)+' · '+item.id)}</p></span></label>`).join('')}
      <hr><h4>受影响页面</h4>${refs(targets)}
      ${excluded?`<p>其余 ${excluded} 个实例保持原样。</p>`:''}
      <p id="component-check" role="status">正在核对页面实例…</p></div>
      <footer><button class="button" data-stage="1">返回调整</button>
      ${isEditable()?`<button class="button primary" data-apply disabled>应用到 ${targets.length} 个实例 ›</button>`:''}</footer>`;
  }

  function matrix() {
    const layouts = unique(current.instances.map(i => i.layout));
    const states = unique(current.instances.filter(i => !mode || i.layout === item.layout).map(i => i.state));
    const columns = mode ? ['原稿',...current.labels] : states;
    const rows = mode ? states : layouts;
    return `<div class="variant-grid" style="--cols:${columns.length};zoom:${zoom}">
      <div class="variant-row">${columns.map(c => `<b>${esc(c)}</b>`).join('')}</div>
      ${rows.map(r => `<section><h4>${diamond} ${esc(r)}</h4><div class="variant-row">${columns.map((c,index) => {
        const match = i => i.layout === (mode?item.layout:r) && i.state === (mode?r:c);
        const i = match(item) ? item : current.instances.find(match);
        if (!i) return '<span class="absent">—</span>';
        const title = [i.layout,i.state, mode?c:''].join(' ');
        return `<button class="sample" data-sample="${i.id}" data-col="${index}" aria-label="${esc(title)}" aria-pressed="${!mode && i===item}">
          <span>加载中…</span></button>`;
      }).join('')}</div></section>`).join('')}</div>`;
  }

  async function renderSample(button) {
    const i = current.instances.find(v => v.id === button.dataset.sample);
    await ensureArtboardLoaded(i.pageId);
    if (!button.isConnected) return;
    const doc = app.artboards.get(i.pageId)?.iframe?.contentDocument;
    const elements = doc?.querySelectorAll(selector(i));
    if (elements?.length !== 1) {
      button.textContent = '实例待核对 · ' + i.id;
      if (item === i && !mode) $('#component-style').textContent = '请核对原型中的实例标记';
      return;
    }
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox','allow-same-origin');
    frame.tabIndex = -1;
    frame.title = button.getAttribute('aria-label');
    button.replaceChildren(frame);
    const css = mode ? componentPlan(current, i.id, 'instance', picks.map(() => Number(button.dataset.col))).css : '';
    const card = sample(frame, elements[0], css);
    if (!mode && item === i) {
      const style = frame.contentWindow.getComputedStyle(card);
      $('#component-style').innerHTML = line('尺寸', card.offsetWidth + ' × ' + card.offsetHeight + ' px') +
        line('圆角',style.borderRadius) + line('内间距',style.padding) + line('字号',style.fontSize);
    }
  }

  function preview(targets) {
    const ids = pagesOf(targets);
    return `<div class="studio-boards">${ids.map(id => {
      const p = page(id);
      const src = root() + '/versions/' + encodeURIComponent(app.viewingVersionId) + '/prototype.html?studio=1' + pageHash(p);
      return `<article class="artboard"><header class="artboard-head"><b>${esc(p.label)}</b>
        <em>${targets.filter(i => i.pageId === id).length} 处更新</em><span class="artboard-size">375 × 812</span></header>
        <div class="studio-device"><div class="artboard-frame">
          <iframe title="${esc(p.label)}" data-page="${esc(id)}" src="${esc(src)}" width="375" height="812"></iframe>
        </div></div></article>`;
    }).join('')}</div>`;
  }

  function matched(frame) {
    const doc = frame.contentDocument;
    const expected = plan().targets.filter(i => i.pageId === frame.dataset.page);
    return doc && expected.length && expected.every(i => {
      const nodes = doc.querySelectorAll(selector(i));
      return nodes.length === 1 && nodes[0].getClientRects().length;
    });
  }

  function verify() {
    const frames = [...pane.querySelectorAll('iframe[data-page]')];
    const status = $('#component-check');
    if (!status) return;
    for (const frame of frames) {
      if (frame.dataset.checked === 'ok' && !matched(frame)) frame.dataset.checked = 'bad';
    }
    const failed = frames.some(f => f.dataset.checked === 'bad');
    const ready = frames.length && frames.every(f => f.dataset.checked === 'ok');
    const change = !!plan().css;
    status.textContent = failed ? '实例缺失或重复，请核对画板与组件清单' : !ready ? '正在核对页面实例…' :
      !change ? '当前为原稿，请先选择候选分项' : before ? '切换到修改后核对效果' : '✓ 保留各实例的内容与交互 · 同一 HTML 的各端共享修改';
    const apply = pane.querySelector('[data-apply]');
    if (apply) apply.disabled = !ready || !change || before;
  }

  function ready(frame) {
    if (!active || mode !== 2 || !frame.isConnected) return;
    const doc = frame.contentDocument;
    if (frame.dataset.checked) return;
    const { targets, css } = plan();
    const expected = targets.filter(i => i.pageId === frame.dataset.page);
    const valid = matched(frame);
    frame.dataset.checked = valid ? 'ok':'bad';
    if (valid) {
      const style = doc.createElement('style');
      style.textContent = before ? '' : css;
      doc.body.append(style);
      const anchor = doc.querySelector(selector(expected[0]));
      if (anchor.getBoundingClientRect().top > 720) anchor.scrollIntoView({block:'center'});
    }
    verify();
  }

  function draw(report) {
    legacy = report?.components || [];
    if (!current && catalog.length) {
      const c = catalog.find(c => c.instances.includes(picked)) ||
        catalog.find(c => c.instances.some(i => i.pageId === app.pageId)) || catalog[0];
      select(c,c.instances.includes(picked) ? picked : c.instances.find(i => i.pageId === app.pageId));
    }
    if (isEditable()) $('#confirm').textContent = catalog.length ? ['视觉探索','组合预览','确认范围'][mode] : '整理组件';
    const groups = unique(catalog.map(c => c.group));
    tree.innerHTML = `<div class="library-title">项目组件库　${catalog.length}</div>` + groups.map(g => {
      const entries = catalog.filter(c => c.group === g);
      return `<div class="tree-group-label">${esc(g)}<em>${entries.length}</em></div>` +
        entries.map(c => `<button class="ref" data-component="${c.id}" aria-pressed="${current === c}">
          ${diamond}${esc(c.name)}<span>${variants(c)}</span></button>`).join('');
    }).join('');
    if (!current) {
      pane.innerHTML = `<div class="studio-tools"><button data-back>‹ 返回画布</button></div>
        <div class="canvas studio-canvas"><div class="library-empty">${diamond}<h3>${esc(error || '此版本尚未登记组件实例')}</h3>
        <button class="button" data-collect>复制组件整理指令</button></div></div>
        <aside class="studio-panel"><header>复审引用</header><div class="studio-body">${legacy.map(g => `<h4>${esc(g.name)}</h4>
        ${g.pages.map(p => `<button data-ref="${esc(p.id)}" class="ref">${esc(label(p.id))} ›</button>`).join('')}`).join('') || '暂无复审引用'}</div></aside>`;
      return;
    }
    const { targets } = plan();
    const heading = [current.name,item.layout,'应用预览'][mode];
    const count = [unique(current.instances.map(i => i.layout)).length + ' 种布局 · ' + variants(current) + ' 个变体',
      '原稿 + ' + current.labels.length + ' 个方案',pagesOf(targets).length + ' 页 · ' + targets.length + ' 个实例'][mode];
    pane.innerHTML = `<div class="studio-tools"><button data-back>‹ ${diamond}${esc(current.name)}</button>
      ${seg(['组件画布','视觉探索','应用预览'],mode,'stage')}<span></span>
      ${mode===2?seg(['修改前','修改后'],before?0:1,'before'):`<button data-zoom="-1">−</button><button data-zoom="0">${Math.round(zoom*100)}%</button>
      <button data-zoom="1">＋</button><button data-fit>${icon('focus')}适应画布</button>`}</div>
      <div class="canvas studio-canvas"><div class="studio-strip">
        <h3>${esc(heading)} <span>${count}</span></h3>${mode===2?preview(targets):matrix()}</div></div>
      <aside class="studio-panel"><header>${diamond}${['组件属性','组合方案','应用范围'][mode]}<button data-back aria-label="返回画布">×</button></header>
      ${mode===2?rangePanel(targets):mode?choices():properties()}</aside>`;
    if (mode === 2) {
      resize();
      for (const frame of pane.querySelectorAll('iframe')) {
        frame.onload = () => {
          if (!frame.isConnected) return;
          if (frame.dataset.loaded) {
            frame.dataset.checked = 'bad';
            verify();
          }
          frame.dataset.loaded = 'true';
        };
      }
    } else {
      if (!current.parts.length && mode === 1) $('#confirm').textContent = '探索指令';
      if (!current.parts.length) pane.querySelector('[data-stage="2"]').disabled = true;
      pane.querySelectorAll('.sample').forEach(b => renderSample(b).catch(() => {
        if (b.isConnected) b.textContent = '实例加载失败';
      }));
      if (zoom === 1) fit();
    }
  }

  function fit() {
    const grid = pane.querySelector('.variant-grid');
    if (!grid) return;
    zoom = Math.max(.5, Math.min(1, (pane.querySelector('.studio-canvas').clientWidth-60)/grid.offsetWidth));
    grid.style.zoom = zoom;
    pane.querySelector('[data-zoom="0"]').textContent = Math.round(zoom*100) + '%';
  }

  const payload = action => ({ action, componentId:current.id, instanceId:item.id, pageId:item.pageId,
    scope, picks:[...picks], note, delivery:app.manifest.orcaSessionId?'send':'copy' });

  function click(a, button) {
    if ('collect' in a) return copy(`请用 amo-workbench 核对任务 ${app.taskId} ${app.viewingVersionId} ${surface()} 的复用组件，按组件契约整理主组件、变体与实际画板引用，先给预览，不覆盖原稿。`);
    if (a.ref) return showPage(a.ref,current?.instances.find(i => i.pageId === a.ref));
    if (a.component) select(catalog.find(c => c.id === a.component));
    else if ('stage' in a) { mode = Number(a.stage); before = false; }
    else if ('option' in a) {
      const block = button.closest('[data-part]');
      picks[block.dataset.part] = Number(a.option);
      block.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b===button));
      return;
    } else if ('request' in a) return submit(payload('component-explore'));
    else if ('apply' in a) {
      verify();
      if (button.disabled) return;
      const { choices, targets } = plan();
      const body = { ...payload('component-apply'), previewed:targets.map(i => i.id) };
      const version = app.viewingVersionId;
      showDialog('应用组件方案', `<div class="dialog-body">${esc(choices.join('，'))}<p>基于 ${esc(version)} 生成新草稿，影响 ${pagesOf(targets).length} 页、${targets.length} 个实例。同一原型的小程序和 H5 共享修改。原版保留。</p></div>`,
        '<button class="button" data-close-dialog>取消</button><button class="button primary" id="apply-component">生成新草稿</button>');
      const mounted = pane.querySelector('[data-apply]');
      $('#apply-component').onclick = () => {
        dialog.close();
        if (mounted.isConnected) verify();
        if (!mounted.isConnected || mounted.disabled || app.viewingVersionId !== version) return notify('请重新核对预览');
        submit(body);
      };
      return;
    } else if ('before' in a) before = a.before === '0';
    else if (a.sample) {
      item = current.instances.find(i => i.id === a.sample);
      if (mode === 1) picks.fill(Number(a.col));
    } else if ('fit' in a) return fit();
    else if ('zoom' in a) {
      zoom = a.zoom==='0'?1:Math.max(.5, Math.min(2, zoom + Number(a.zoom)*.1));
      pane.querySelector('.variant-grid').style.zoom = zoom;
      pane.querySelector('[data-zoom="0"]').textContent = Math.round(zoom*100)+'%';
      return;
    } else return;
    draw({ components:legacy });
  }

  pane.onchange = e => {
    if (!active) return;
    const el = e.target, key = el.dataset.attribute;
    if (el.name === 'range') scope = el.value;
    else if (key) {
      const matches = current.instances.filter(i => i[key] === el.value);
      item = matches.find(i => i[key==='layout'?'state':'layout'] === item[key==='layout'?'state':'layout']) || matches[0];
    } else return;
    draw({ components:legacy });
  };
  pane.addEventListener('input', e => { if (e.target.id === 'component-note') note = e.target.value; });
  tree.addEventListener('click', e => {
    const button = e.target.closest('[data-component]');
    if (active && button) click(button.dataset,button);
  });
  return { reset, panel, draw, pick, click, ready, get item() { return item; },
    action() {
      if (!active || !isEditable()) return false;
      const button = pane.querySelector(!current?'[data-collect]':mode===2?'[data-apply]':
        mode===1 && !current.parts.length?'[data-request]':'footer [data-stage]');
      if (button?.disabled) notify($('#component-check')?.textContent || '请核对当前预览');
      else button?.click();
      return true;
    }
  };
}
