import { createComponents } from './components.js';
import { pageGroups, pageHash, stateName } from './component-model.js';

const $ = s => document.querySelector(s);

export function mountStudio({ app, api, esc, icon, notify, viewPages, isEditable, showDialog, dialog,
  activatePage, setDrawer, openCompare, openOrcaPicker, confirmOrCreateDraft, getSurfaceChromeMode, resolveWeappNavSpec,
  renderWechatChromeMarkup, renderH5ChromeMarkup, loadTask, ensureArtboardLoaded }) {
  const pane = $('#studio'), progress = $('#flow-progress'), tabs = $('#studio-tabs'), tree = $('#studio-tree');
  const surface = () => getSurfaceChromeMode() === 'none' ? 'web' : getSurfaceChromeMode();
  const root = () => '/api/tasks/' + encodeURIComponent(app.taskId);
  const empty = () => ({ scoped: [], confirmations: [], packs: [], warnings: [] });
  let model = empty(), key = '', mode = '', selected = '', groupName = '', byState = false;
  let full = false, sync = true, width = 375, picks = [], note = '', issue, resolved = false, busy = false;
  const page = id => viewPages().find(p => p.id === id);
  const pack = () => model.packs.find(p => p.pageId === selected) || model.packs[0];
  const issues = () => (model.report?.issues || []).filter(i => i.resolved === resolved);
  const seg = (labels, active, attr) => `<div class="studio-seg">${labels.map((s,i) =>
    `<button data-${attr}="${i}" aria-pressed="${active === i}">${esc(s)}</button>`).join('')}</div>`;
  const row = (label, value) => `<div class="studio-line"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
  const clean = () => { selected = ''; groupName = ''; issue = null; picks = []; note = ''; width = 375; resolved = byState = full = false; };

  const components = createComponents({ app, viewPages, ensureArtboardLoaded, esc, icon, seg, page, open, close,
    activatePage, submit, notify, isEditable, copy, showDialog, dialog, surface, setDrawer, resize, root });

  function close() {
    if (!mode) return;
    mode = '';
    clean();
    pane.hidden = true;
    pane.replaceChildren();
    $('.workbench').classList.remove('studio-open');
    sidebar();
  }

  // 后台读取不阻塞原画布。任务、预览端或修订变化时废弃旧面板与迟到的结果。
  function refresh() {
    const version = app.viewingVersionId;
    const next = JSON.stringify([app.taskId, version, surface(), app.revision, app.manifest.orcaSessionId]);
    if (key === next) return sidebar();
    const prior = key && JSON.parse(key);
    const reopen = prior && prior[0] === app.taskId && prior[1] === version && prior[2] === surface() ? mode : '';
    key = next;
    const saved = selected;
    const draft = reopen === 'compare' && pack() ? { id:pack().id, picks, note } : null;
    close();
    clean();
    components.reset();
    model = empty();
    sidebar();
    api(root() + '/studio?version=' + encodeURIComponent(version) + '&surface=' + surface()).then(data => {
      if (key !== next || data.revision !== app.revision) return;
      model = data;
      sidebar();
      if (reopen && !mode && page(saved)) {
        selected = saved;
        if (draft && pack()?.id === draft.id && prior[3] === app.revision) {
          picks = draft.picks;
          note = draft.note;
        }
        if (reopen !== 'compare' || pack()) open(reopen);
      }
    }).catch(error => {
      if (key === next) {
        model.warnings.push({ issues: [error.message] });
        sidebar();
      }
    });
  }

  function sidebar() {
    const active = model.confirmations.filter(d => d.versionId === app.viewingVersionId)
      .flatMap(d => d.targets.filter(t => t.surface === surface()).map(t => t.pageId));
    for (const b of document.querySelectorAll('#page-tree .tree-parent')) {
      b.classList.toggle('studio-confirmed',active.includes(b.dataset.navPage));
    }
    components.panel(mode);
    const enabled = app.platform !== 'web' || !!model.scoped.length || viewPages().some(p => p.components || p.expectedStates);
    tabs.hidden = !enabled;
    tabs.innerHTML = seg(['页面','状态','组件'], mode === 'states' ? 1 : mode === 'components' ? 2 : 0, 'tab');
    tree.hidden = !mode;
    $('#scope').hidden = mode === 'components' || !enabled || !isEditable() || model.revision !== app.revision;
    if (isEditable() && mode !== 'components') $('#confirm').innerHTML = mode ? '确认范围' : '确认这一版' + icon('check');
    $('#compare').innerHTML = icon('panels') + (model.packs.length ? '方案对比' : '版本对比');
    $('#compare').disabled = !model.packs.length && app.manifest.versions.length < 2;
    $('#compare').classList.toggle('studio-active', mode === 'compare');
    const latest = model.scoped.at(-1);
    const affected = latest?.targets.find(t => t.surface === surface());
    const warning = model.warnings.flatMap(w => w.issues).join('、');
    progress.hidden = mode === 'components' || (!latest && !warning);
    if (progress.hidden) return;
    const target = affected ? page(affected.pageId)?.label : '';
    const next = latest?.nextAction || '';
    const action = latest?.kind === 'review' || (model.report && latest?.id.startsWith('resolved_')) ? '复审状态'
      : latest?.kind === 'page-confirmed' ? '查看确认范围' : model.packs.length ? '继续对比方案' : '查看设计记录';
    progress.innerHTML = `<details open><summary>${esc(latest?.stage || '待核对')}${icon('down')}</summary>
      ${row('当前', target || app.manifest.title)}${row('依据', [app.viewingVersionId,latest?.choice].filter(Boolean).join(' · '))}
      ${next ? row('待办', next) : ''}${warning ? `<button class="studio-warn" data-warn>待核对 · ${model.warnings.length} 项</button>` : ''}
      <button class="studio-next" data-next>${action}${icon('chev')}</button></details>`;
    progress.querySelector('[data-next]').onclick = () => {
      if (action === '复审状态') open('states');
      else if (action === '继续对比方案') compare();
      else showDialog(action, `<div class="dialog-body"><pre class="fallback-pre">${esc(model.summary || warning)}</pre></div>`);
    };
    const warn = progress.querySelector('[data-warn]');
    if (warn) warn.onclick = () => showDialog('依据待核对', `<div class="dialog-body">${esc(warning)}</div>`);
  }

  function groups() {
    if (mode === 'compare') return [{ name:'探索页面', pages:model.packs.map(p => page(p.pageId)) }];
    return pageGroups(viewPages(), byState);
  }

  function open(next, pageId) {
    if (!model.revision) return notify('设计记录尚未就绪，请刷新后重试');
    if (next !== mode) {
      if (mode === 'compare') { picks = []; note = ''; }
      groupName = '';
      issue = null;
      if (!mode && !selected) selected = app.pageId;
    }
    if (pageId) selected = pageId;
    const entering = !pageId && (!mode || mode === 'compare');
    setDrawer(false);
    mode = next;
    if (mode === 'compare') selected = pack().pageId;
    else if (mode === 'states' && model.report?.issues.length && !issue) {
      const current = groups().find(g => g.pages.some(p => p.id === selected));
      const first = issues().find(i => i.pageId === selected) ||
        issues().find(i => current?.pages.some(p => p.id === i.pageId)) || (entering && issues()[0]);
      if (first) focus(first);
    }
    if (mode !== 'compare' && model.report && !model.report.widths.includes(width)) width = model.report.widths[0];
    pane.hidden = false;
    $('.workbench').classList.add('studio-open');
    draw();
  }

  function compare() {
    if (!model.packs.length) return openCompare();
    open('compare');
  }

  function focus(item) {
    issue = item;
    selected = item.pageId;
    width = item.width;
    groupName = '';
  }

  function draw() {
    if (mode === 'components') {
      sidebar();
      components.draw(model.report);
      return;
    }
    const exploring = mode === 'compare';
    const all = groups();
    const current = all.find(g => g.name === groupName && g.pages.some(p => p.id === selected))
      || all.find(g => g.pages.some(p => p.id === selected)) || all[0];
    if (current && !current.pages.some(p => p.id === selected)) selected = current.pages[0].id;
    sidebar();
    const suggestions = id => model.report?.issues.filter(i => i.pageId === id && !i.resolved).length || 0;
    const boardName = p => exploring || byState ? p.label : stateName(p);
    tree.innerHTML = all.map((g,i) => `<button class="tree-group-label" data-group="${i}">${esc(g.name)}<em>${g.pages.length}</em></button>` +
      (g === current ? g.pages.map(p => `<button class="tree-parent ${selected === p.id ? 'current-page' : ''}" data-board="${esc(p.id)}">
        ${icon('chev')}${esc(boardName(p))}${suggestions(p.id)?'<em>'+suggestions(p.id)+'</em>':''}</button>`).join('') +
        (g.missing || []).map(s => `<button class="tree-parent missing" data-missing="${esc(s)}">＋ ${esc(s)}<em>待设计</em></button>`).join('') : '')).join('');
    const sizes = model.report?.widths || [320,375,390];
    const tools = exploring ? `${seg(['探索对比','版本对比'],0,'compare')}<span></span>
      <button data-sync aria-pressed="${sync}">${icon('link')}同步滚动</button>${seg(['首屏','整页'],Number(full),'layout')}`
      : `${seg(['同页状态','同类状态'],Number(byState),'sort')}
      <span></span>预览宽度 ${seg(sizes,sizes.indexOf(width),'size')}`;
    const pkg = exploring && pack();
    const boards = exploring ? [{label:'原稿'}, ...pkg.candidates] : current?.pages || [];
    const w = exploring ? 375 : width;
    pane.innerHTML = `<div class="studio-tools"><button data-back>‹　返回画布</button><i class="tool-divider"></i>${tools}
      <i class="tool-divider"></i>${surface() === 'weapp' ? '小程序' : surface() === 'h5' ? 'H5' : '网页'}</div>
      <div class="canvas studio-canvas"><div class="studio-strip"><h3>${esc(exploring ? page(selected).label : current?.name || '状态')}
      <span>${exploring ? '原稿 + ' + pkg.candidates.length + ' 个方案' : boards.length + ' 个状态'}</span>${exploring || byState ? '' : '<button class="add-state" data-missing="">＋ 补充状态</button>'}</h3>
      <div class="studio-boards">${boards.map((b,i) => {
        const p = exploring ? page(selected) : b;
        const src = exploring && i ? root() + '/studio/' + pkg.id + '/' + (i-1) + '/' + b.sha256 + '.html'
          : root() + '/versions/' + encodeURIComponent(app.viewingVersionId) + '/prototype.html?studio=1';
        return `<article class="artboard ${!exploring && selected === b.id ? 'active-artboard' : ''}">
          <header class="artboard-head"><b>${esc(exploring ? b.label : boardName(b))}</b>${!exploring && suggestions(b.id)?'<em>'+suggestions(b.id)+' 条建议</em>':''}<span class="artboard-size">${w} × 812</span></header>
          <div class="studio-device"><div class="artboard-frame"><iframe title="${esc(b.label)}" ${exploring && i ? 'sandbox="allow-scripts"' : ''}
          data-page="${esc(p.id)}" data-src="${esc(src + (b.hash || pageHash(p)))}" width="${w}" height="812"></iframe></div></div></article>`;
      }).join('') || '<p>暂无状态。</p>'}</div></div></div>
      <aside class="studio-panel"><header>${icon(exploring?'panels':'comment')}${exploring?'组合方案':'状态复审'}
      <button data-back aria-label="关闭侧栏">×</button></header>${exploring ? choices(pkg) : review()}</aside>`;
    const frames = [...pane.querySelectorAll('iframe[data-page]')];
    frames.forEach((frame,i) => {
      const p = exploring ? page(selected) : boards[i];
      frame.onload = () => {
        if (!frame.isConnected || frame.hasAttribute('sandbox')) return;
        const doc = frame.contentDocument;
        if (!doc) return;
        if (issue?.pageId === p.id && width === issue.width) locate(doc, issue);
      };
      frame.src = frame.dataset.src;
      if (frame.hasAttribute('sandbox')) {
        setTimeout(() => {
          if (!frame.isConnected || frame.dataset.ready) return;
          frame.closest('article').querySelector('.artboard-size').textContent = '候选未就绪，请核对证据';
        }, 10000);
      }
    });
    resize();
  }

  function resize() {
    if (pane.hidden) return;
    const canvas = pane.querySelector('.studio-canvas');
    const frames = [...pane.querySelectorAll('iframe[data-page]')];
    if (!frames.length) return;
    const w = Number(frames[0].width);
    const gap = mode === 'compare' ? 28 : 20;
    const fit = (canvas.clientWidth - 56 - gap * (frames.length - 1)) / frames.length / (w + 2);
    const z = Math.max(.65, Math.min(1, fit, (canvas.clientHeight - 114) / 814));
    pane.dataset.zoom = z;
    pane.style.setProperty('--studio-gap', gap + 'px');
    for (const f of frames) {
      const h = Number(f.height);
      f.style.width = w + 'px';
      f.style.height = h + 'px';
      f.parentElement.style.cssText = `width:${w+2}px;height:${h+2}px;transform:scale(${z})`;
      f.closest('article').style.width = (w+2)*z + 'px';
      f.parentElement.parentElement.style.height = (h+2)*z + 'px';
    }
  }
  new ResizeObserver(resize).observe(pane);

  window.addEventListener('message', e => {
    if (!mode || e.data?.type !== 'amo-board') return;
    const frames = [...pane.querySelectorAll('iframe[data-page]')];
    const frame = frames.find(f => f.contentWindow === e.source);
    if (!frame) return;
    const { ready, offset, height } = e.data;
    if (ready) {
      frame.dataset.ready = 'true';
      components.ready(frame);
      const p = mode === 'compare' ? page(selected) : page(frame.dataset.page);
      const spec = resolveWeappNavSpec({ ...p, navStyle: p?.navStyle || (e.data.custom ? 'custom' : 'default') });
      const shell = frame.parentElement;
      shell.querySelectorAll('.wx-chrome,.h5-chrome').forEach(el => el.remove());
      if (surface() !== 'web') shell.insertAdjacentHTML('beforeend',
        surface() === 'weapp' ? renderWechatChromeMarkup(spec) : renderH5ChromeMarkup(spec));
      frame.contentWindow.postMessage({ type:'amo-viewport', surface:surface(), color:spec.navBgColor, custom:spec.navStyle === 'custom', full:full && mode === 'compare' }, '*');
    } else if (mode === 'compare' && sync && !full && Number.isFinite(offset)) {
      frames.filter(f => f !== frame).forEach(f => f.contentWindow.postMessage({ type:'amo-viewport', offset }, '*'));
    } else if (mode === 'compare' && full && Number.isFinite(height) && height > Number(frame.height)) {
      frame.height = Math.min(30000, height);
      frame.closest('article').querySelector('.artboard-size').textContent = frame.width + ' × ' + frame.height;
      resize();
    }
  });

  function locate(doc, item) {
    const mark = () => {
      if (!doc.defaultView) return;
      if (doc.defaultView.previewReady === false) return doc.defaultView.requestAnimationFrame(mark);
      if (item.position === 'bottom') {
        const box = doc.querySelector('[data-amo-scroll]') || doc.scrollingElement;
        box.scrollTop = box.scrollHeight;
      }
      let el;
      if (item.selector) {
        try { el = doc.querySelector(item.selector); } catch { /* 旧报告可能缺少有效选择器 */ }
      }
      if (!el && item.target) el = [...doc.querySelectorAll('button,a,[role=button],[data-amo-action]')]
        .find(n => [n.getAttribute('aria-label'), n.innerText, n.id].some(v => v?.trim().slice(0,40) === item.target));
      if (!el) return;
      el.scrollIntoView({ block:'nearest' });
      el.style.outline = '2px solid #1671ff';
      el.style.outlineOffset = '3px';
    };
    doc.defaultView.requestAnimationFrame(mark);
  }

  function choices(pkg) {
    const labels = ['原稿', ...pkg.candidates.map(c => c.label)];
    if (!picks.length) {
      const prior = model.scoped.findLast(d => d.kind === 'preference' && d.evidence === pkg.evidence);
      const saved = prior?.selection;
      picks = saved?.packId === pkg.id && saved.picks.length === pkg.parts.length && saved.picks.every(i => i < labels.length)
        ? [...saved.picks] : pkg.parts.map(() => 0);
      note = saved?.packId === pkg.id ? prior.reason || '' : '';
    }
    const bound = app.manifest.orcaSessionId;
    return `<div class="studio-body"><b>${esc(page(selected).label)}</b><small>基于 ${esc(app.viewingVersionId)}</small>
      ${pkg.parts.map((part,i) => `<div class="studio-choice" data-part="${i}"><b>${esc(part)}</b>${seg(labels,picks[i],'pick')}</div>`).join('')}
      <label class="studio-choice">补充意见<textarea id="studio-note" placeholder="希望保留或调整的细节">${esc(note)}</textarea></label>
      <div class="studio-meta">${bound ? '接收会话 · ' + esc(app.orcaSessions.find(s => s.id === bound)?.title || bound) : '未绑定 Orca，可复制指令'} <button data-bind>${bound ? '切换会话' : '绑定会话'}</button></div></div>
      ${isEditable() ? `<footer><button class="button primary" data-action="combine">${bound?'发送至 Orca 生成组合预览':'复制组合预览指令'}${icon('chev')}</button>
      <div><button data-action="explore">${icon('refresh')}${bound?'发送再探索请求':'复制再探索指令'}</button>
      <button data-action="retain">${icon('history')}保留原稿</button></div></footer>` : ''}`;
  }

  function review() {
    const report = model.report;
    if (!report) return '<div class="studio-body">此版本暂无复审报告。</div>';
    const list = issues();
    const count = report.issues.filter(i => !i.resolved).length;
    const index = list.findIndex(i => i.key === issue?.key);
    return `<div class="studio-body"><b>${esc(app.viewingVersionId)} · 复审结果</b><small>${report.pending} 项待测</small>
      <div class="studio-choice">${seg(['待处理 ' + count,'已处理 ' + (report.issues.length - count)], Number(resolved),'resolved')}</div>
      ${list.map((item,i) => `<button class="studio-issue ${i===index?'picked':''}" data-issue="${i}">
        <b>${i+1}　${esc(item.type)}</b><p>${esc([item.target || item.selector,item.suggestion || item.message,
          item.pixels && item.pixels+' px',item.actual && item.actual+' → '+item.expected].filter(Boolean).join(' · '))}</p>
        ${esc(page(item.pageId)?.label)} · ${item.width} px · ${item.position === 'bottom'?'底部':'首屏'}</button>`).join('')}
      ${list.length ? `<div class="studio-step"><button data-step="-1" ${index<=0?'disabled':''}>上一条</button>${index+1} / ${list.length}<button data-step="1" ${index===list.length-1?'disabled':''}>下一条</button></div>` : '<p>此分组暂无问题。</p>'}</div>
      <footer><button class="button" data-copy>${icon('copy')}复制复审意见</button>
      ${!resolved && index>=0 && isEditable()?'<button class="button primary" data-action="resolve">标记当前项已处理</button>':''}</footer>`;
  }

  async function copy(value) {
    try { await navigator.clipboard.writeText(value); notify('已复制'); }
    catch { showDialog('复制内容', `<div class="dialog-body"><pre class="fallback-pre">${esc(value)}</pre></div>`); }
  }

  function snapshot() {
    return { task: app.taskId, revision: model.revision, flowRevision: model.flowRevision,
      versionId: app.viewingVersionId, surface: surface(), sessionId: app.manifest.orcaSessionId };
  }

  async function submit(body, basis = snapshot()) {
    if (busy) return;
    if (JSON.stringify(snapshot()) !== JSON.stringify(basis) || app.revision !== basis.revision) {
      notify('任务已变化，请重新核对');
      return;
    }
    busy = true;
    const id = app.taskId;
    try {
      const result = await api(root() + '/studio', { method:'POST', headers:{'If-Match':basis.revision},
        body:JSON.stringify({ ...basis, ...body }) });
      if (id !== app.taskId) return;
      if (result.applied) {
        close();
        notify(result.applied + ' 已生成新草稿' + (result.warning ? ' · ' + result.warning : ''));
        await loadTask(id, { keepFrame:true });
        return;
      }
      if (body.action === 'confirm-page' && $('#studio-confirm')) dialog.close();
      if (body.action === 'retain') close();
      if (result.fallbackPrompt) {
        if (result.error) showDialog('未能确认发送，请核对 Orca 会话',
          `<div class="dialog-body">${esc(result.error)}<pre class="fallback-pre">${esc(result.fallbackPrompt)}</pre></div>`,
          '<button class="button" id="copy-fallback">复制指令</button>');
        if (result.error) $('#copy-fallback').onclick = () => copy(result.fallbackPrompt);
        else await copy(result.fallbackPrompt);
      } else notify(result.dispatched ? '已发送至绑定会话，等待新候选' : result.handoff ? '已确认当前页，整版状态未变' : '已记录');
      await loadTask(id, { keepFrame:true });
    } catch (error) {
      if ($('#studio-error')) $('#studio-error').textContent = error.message;
      else notify(error.message);
    } finally { busy = false; }
  }

  function scopeDialog() {
    const basis = snapshot();
    const id = mode ? selected : app.pageId;
    const p = page(id);
    if (!p) return notify('请选择画板');
    const source = model.scoped.findLast(d => d.kind === 'applied' && d.targets.some(t => t.pageId === id && t.surface === basis.surface));
    showDialog('确认设计范围', `<div class="dialog-body studio-scope">
      <p>${esc(app.manifest.title)}　/　${esc({weapp:'小程序',h5:'H5',web:'网页'}[basis.surface])}　/　${esc(basis.versionId)}</p>
      <label><input name="scope" type="radio" checked value="page">仅确认当前页 · ${esc(p.label)}</label>
      <label><input name="scope" type="radio" value="all">确认整个版本 · ${viewPages().length} 张画板</label>
      <div id="local-fields">${row('选择来源',source?.choice || basis.versionId+' 当前画板')}
      ${row('设计规范',app.designDoc?.exists ? app.designDoc.filename || 'DESIGN.md' : '未关联')}
      <input id="interactions" aria-label="本页交互" placeholder="本页交互（必填，静态页请填无交互）">
      <input id="exception" aria-label="规范例外" placeholder="规范例外与原因（选填）">
      仅确认本页和所填交互，其他画板及整版状态不变。${mode==='compare'?'候选方案尚未应用，不在确认范围内。':''}</div>
      <div id="studio-error" role="alert"></div></div>`,
      `<button class="button" data-close-dialog>取消</button><button id="studio-confirm" class="button primary">仅确认 ${esc(p.label)}</button>`);
    dialog.querySelectorAll('[name=scope]').forEach(r => r.onchange = () => {
      $('#local-fields').hidden = r.value === 'all';
      $('#studio-confirm').textContent = r.value === 'all' ? '继续确认整版' : '仅确认 ' + p.label;
    });
    $('#studio-confirm').onclick = () => {
      if (JSON.stringify(basis) !== JSON.stringify(snapshot())) return $('#studio-error').textContent = '任务已变化，请重新打开';
      if ($('#local-fields').hidden) return confirmOrCreateDraft();
      if (!$('#interactions').value.trim()) return $('#interactions').focus();
      submit({action:'confirm-page', pageId:id, interactions:$('#interactions').value, note:$('#exception').value},basis);
    };
  }

  function addState(missing) {
    const group = groups().find(g => g.pages.some(p => p.id === selected));
    const basis = snapshot();
    const id = selected;
    showDialog('补充页面状态', `<div class="dialog-body studio-scope">${esc(group.name)}
      <input id="required-state" placeholder="状态名称" value="${esc(missing || group.missing[0] || '')}"></div>`,
      '<button class="button primary" id="state-copy">复制设计指令</button>');
    $('#state-copy').onclick = () => {
      const name = $('#required-state').value.trim();
      if (!name) return $('#required-state').focus();
      dialog.close();
      copy(`用 amo-workbench 在 ${basis.task} ${basis.versionId} ${basis.surface} 中为 ${group.name}（${id}）补充「${name}」状态，沿用设计规范与组件，先给预览，不覆盖原稿。`);
    };
  }

  $('#scope').onclick = scopeDialog;
  tabs.onclick = e => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    const target = ['','states','components'][btn.dataset.tab];
    if (target) open(target);
    else close();
  };
  tree.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (mode === 'components') return;
    if ('missing' in b.dataset) return addState(b.dataset.missing);
    const g = groups()[b.dataset.group];
    groupName = g?.name || groupName;
    selected = g?.pages[0].id || b.dataset.board;
    picks = []; note = ''; issue = null;
    draw();
  };
  pane.oninput = e => { if (e.target.id === 'studio-note') note = e.target.value; };
  pane.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    const a = button.dataset;
    if ('back' in a) {
      const id = mode === 'components' ? components.item?.pageId : selected;
      close();
      if (page(id)) activatePage(id, { focus:true });
      return;
    }
    if (mode === 'components') return components.click(a,button);
    if ('missing' in a) return addState('');
    if ('compare' in a) return a.compare === '1' ? openCompare() : undefined;
    if ('bind' in a) return openOrcaPicker();
    if ('sync' in a) { sync = !sync; button.setAttribute('aria-pressed',sync); return; }
    if ('copy' in a) return copy([app.manifest.title,app.viewingVersionId,surface(),...issues().map(i =>
      [page(i.pageId).label,i.width+'px',i.position,i.type,i.target || i.selector,i.suggestion || i.message].filter(Boolean).join(' · '))].join('\n'));
    if ('action' in a) return submit({ action:a.action, pageId:selected, packId:pack()?.id,
      issue:issue?.key, picks, note, delivery:app.manifest.orcaSessionId?'send':'copy' });
    if ('pick' in a) {
      const part = button.closest('[data-part]');
      picks[part.dataset.part] = Number(a.pick);
      part.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',b === button));
      return;
    }
    if ('layout' in a) full = a.layout === '1';
    if ('sort' in a) { byState = a.sort === '1'; groupName = ''; }
    if ('size' in a) { width = (model.report?.widths || [320,375,390])[a.size]; issue = null; }
    if ('resolved' in a) { resolved = a.resolved === '1'; issue = null; if (issues().length) focus(issues()[0]); }
    if ('issue' in a || 'step' in a) {
      const item = issues()[a.issue ?? (issues().findIndex(i => i.key === issue?.key) + Number(a.step))];
      if (!item) return;
      if (!groups().some(g => g.pages.some(p => p.id === item.pageId))) mode = 'states';
      focus(item);
    }
    draw();
  };

  function history() {
    return model.confirmations.map(d => `<div class="list-row"><div class="list-meta"><b>${esc(d.versionId)} · 局部确认</b>
      <small>${esc(d.targets.map(t => [t.surface,t.pageId,t.state,t.interactions].join(' · ')).join(' / '))}</small>
      <small>${esc([d.choice,d.reason].filter(Boolean).join(' · '))}</small></div></div>`).join('');
  }
  const selection = () => mode && mode !== 'components' && page(selected) && pane.querySelector('iframe') ? {
    id: selected, w: mode === 'compare' ? 375 : width, h:812, zoom:Number(pane.dataset.zoom)
  } : null;
  return { close, compare, refresh, pick:components.pick, componentAction:components.action, drawer:() => components.panel(mode), history, selection, scopeDialog, context: () => model.flowRevision ? model.summary : '' };
}
