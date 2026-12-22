import { pageHash } from './component-model.js';
import { mountStudio } from './studio.js';
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const canvas = $('#canvas');
  const world = $('#canvas-world');
  const panShield = $('#canvas-pan-shield');
  const protoPlayer = $('#proto-player');
  const protoBezel = $('#proto-bezel');
  const protoShell = $('#proto-shell');
  const protoIframe = $('#proto-iframe');
  const protoChromeMount = $('#proto-chrome-mount');
  const dialog = $('#workbench-dialog');

  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const fmtTime = (iso) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
      return '';
    }
  };
  const renderRichText = (text) =>
    esc(text)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

  let toastTimer = null;
  function notify(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('visible'), 3400);
  }

  async function api(url, options = {}) {
    const writing = options.method && options.method !== 'GET';
    const revision = writing && app.revision;
    const res = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(revision ? { 'If-Match': revision } : {}), ...options.headers }
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data.ok === false) {
      if (res.status === 409) notify(data.error);
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    if (revision && app.revision === revision && data.revision) app.revision = data.revision;
    return data;
  }

  const app = {
    revision: '',
    tasks: [],
    taskId: new URLSearchParams(location.search).get('task') || '',
    taskDir: '',
    manifest: null,
    designDoc: { exists: false, path: '', filename: 'DESIGN.md', updatedAt: '' },
    annotations: [],
    rounds: [],
    orcaSessions: [],
    orcaAvailable: false,
    orcaReason: '',

    viewingVersionId: '',
    pageId: '',
    sceneId: 'list',
    platform: 'web',
    device: 'desktop',
    initialViewPref: new URLSearchParams(location.search).get('view') === 'overview' ? 'overview' : 'focus',
    artboardStamp: Date.now(),
    drawerOpen: false,
    mode: 'browse',
    tab: 'annotations',
    noteFilter: 'pending',
    allPages: false,
    selectedNoteId: '',
    activeRoundId: '__new__',
    lastFallbackPrompt: '',
    cam: { x: 0, y: 0, zoom: 1, minZoom: 0.12, maxZoom: 2.0 },
    showFoldLine: true,
    showWechatChrome: false,
    protoOpen: false,
    protoStartHash: '',
    protoHistory: [],
    protoScale: 1,
    spacePressed: false,
    dragging: null,
    suppressCanvasClick: false,
    artboards: new Map(),
    sectionBoxes: new Map(),
    boardGeneration: 0,
    hydrateTimer: null,
    pickedEl: null,
    pickedPageId: '',
    pendingAnchor: null,
    observedHash: '',
    navSerial: 0,
    loadSerial: 0,
    busySending: false,
    eventSource: null
  };

  function currentVersion() {
    return app.manifest?.versions.find((v) => v.id === app.viewingVersionId) || app.manifest?.versions[0] || null;
  }

  function viewPages() {
    return currentVersion()?.pages || app.manifest?.pages || [];
  }

  function isEditable() {
    const v = currentVersion();
    return !!v && v.status === 'draft' && v.id === app.manifest?.currentVersionId;
  }

  function pageMap() {
    const map = {};
    for (const p of viewPages()) map[p.id] = p;
    return map;
  }

  function pageLabel(id) {
    return pageMap()[id]?.label || id || '主页面';
  }

  function sceneLabel(pageId, sceneId) {
    const page = pageMap()[pageId];
    const scene = page?.scenes?.find((s) => s.id === sceneId);
    return scene?.label || (sceneId === 'list' ? '主视图' : sceneId);
  }

  function versionAnnotations() {
    return app.annotations.filter((n) => n.versionId === app.viewingVersionId);
  }

  function activeRound() {
    if (app.activeRoundId === '__new__') return null;
    return app.rounds.find((r) => r.id === app.activeRoundId) || null;
  }

  function setConnection(ok, label) {
    const el = $('#connection-status');
    el.classList.toggle('error', !ok);
    el.querySelector('.conn-state').textContent = label;
  }

  function visible(el) {
    return !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
  }

  function clearTarget() {
    app.pickedEl = null;
    app.pickedPageId = '';
    app.pendingAnchor = null;
    $$('.artboard .selection-box.visible').forEach((el) => el.classList.remove('visible'));
    $('#compose-title').textContent = isEditable() ? '点选页面元素添加局部标注' : '当前为只读确认版本';
  }

  function getViewport(device = app.device) {
    if (device === 'mobile') {
      const mv = app.manifest?.mobileViewport;
      return { w: Number(mv?.width) || 375, h: Number(mv?.height) || 812 };
    }
    return { w: 1440, h: 900 };
  }

  function clampZoom(z) {
    return Math.max(app.cam.minZoom, Math.min(app.cam.maxZoom, z));
  }

  function getArtboard(pageId = app.pageId) {
    return app.artboards.get(pageId) || null;
  }

  function getActiveFrame(pageId = app.pageId) {
    return getArtboard(pageId)?.iframe || null;
  }

  function syncPanShield() {
    // 未超过拖动阈值时让按下、抬起落在同一画板，保留单击选实例和双击聚焦。
    const activePan = app.spacePressed || !!app.dragging &&
      (app.dragging.moved || app.dragging.button === 1 || app.mode === 'annotate');
    panShield.hidden = !activePan;
    panShield.classList.toggle('dragging', !!app.dragging);
    canvas.classList.toggle('pan-ready', app.mode === 'browse' || activePan);
    canvas.classList.toggle('pan-dragging', !!app.dragging);
    canvas.classList.toggle('annotate-mode', app.mode === 'annotate');
  }

  function applyCamera({ animate = false } = {}) {
    world.classList.toggle('animating', !!animate);
    world.style.transform = `translate3d(${app.cam.x}px, ${app.cam.y}px, 0) scale(${app.cam.zoom})`;
    const step = Math.max(10, Math.min(36, 18 * app.cam.zoom));
    canvas.style.backgroundSize = `${step}px ${step}px`;
    canvas.style.backgroundPosition = `${app.cam.x % step}px ${app.cam.y % step}px`;
    $('#zoom-reset').textContent = `${Math.round(app.cam.zoom * 100)}%`;
    scheduleHydration();
  }

  function zoomAt(nextZoom, clientX, clientY, { animate = false } = {}) {
    const rect = canvas.getBoundingClientRect();
    const vx = clientX - rect.left;
    const vy = clientY - rect.top;
    const clamped = clampZoom(nextZoom);
    const wx = (vx - app.cam.x) / app.cam.zoom;
    const wy = (vy - app.cam.y) / app.cam.zoom;
    app.cam.zoom = clamped;
    app.cam.x = vx - wx * clamped;
    app.cam.y = vy - wy * clamped;
    applyCamera({ animate });
  }

  function zoomByWheelDelta(deltaY, clientX, clientY) {
    const factor = Math.exp(-deltaY * 0.0022);
    zoomAt(app.cam.zoom * factor, clientX, clientY, { animate: false });
  }

  const ZOOM_STOPS = [0.15, 0.25, 0.35, 0.5, 0.67, 0.85, 1.0, 1.25, 1.5, 2.0];
  function zoomStep(dir) {
    const cur = app.cam.zoom;
    let next = cur;
    if (dir > 0) {
      next = ZOOM_STOPS.find((s) => s > cur + 0.02) ?? app.cam.maxZoom;
    } else {
      next = [...ZOOM_STOPS].reverse().find((s) => s < cur - 0.02) ?? app.cam.minZoom;
    }
    const rect = canvas.getBoundingClientRect();
    zoomAt(next, rect.left + rect.width / 2, rect.top + rect.height / 2, { animate: true });
  }

  function offsetInWorld(el) {
    let x = 0;
    let y = 0;
    let node = el;
    while (node && node !== world) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  }

  function measureBoardGeometry() {
    let minX = Infinity;
    let maxRight = 0;
    for (const entry of app.artboards.values()) {
      entry.box = offsetInWorld(entry.el);
      if (entry.box.w > 0) {
        minX = Math.min(minX, entry.box.x);
        maxRight = Math.max(maxRight, entry.box.x + entry.box.w);
      }
    }
    app.boardSpan = Number.isFinite(minX) ? { x: minX, w: Math.max(0, maxRight - minX) } : null;
    app.sectionBoxes.clear();
    world.querySelectorAll('.canvas-section[data-group]').forEach((sec) => {
      app.sectionBoxes.set(sec.dataset.group, offsetInWorld(sec));
    });
  }

  function focusArtboard(pageId, { animate = true, targetZoom = null, forceZoom = false } = {}) {
    const entry = app.artboards.get(pageId);
    if (!entry) return;
    if (!entry.box || !entry.box.w) measureBoardGeometry();
    const box = entry.box;
    const { w: baseW, h: baseH } = getViewport(app.device);
    const cw = Math.max(240, canvas.clientWidth);
    const ch = Math.max(240, canvas.clientHeight);
    // 按标准单屏视口计算舒适阅读缩放，避免超长页面被压成看不清的小图
    const fitZoom = clampZoom(Math.min((cw - 96) / Math.max(box.w, baseW), (ch - 96) / (baseH + 34), 1));
    let zoom = app.cam.zoom;
    if (targetZoom != null) {
      zoom = clampZoom(targetZoom);
    } else if (forceZoom || zoom < fitZoom * 0.82 || zoom > 1.35) {
      zoom = fitZoom;
    }
    app.cam.zoom = zoom;

    const edgePad = 36;
    const secEl = entry.el.closest('.canvas-section');
    const gridEl = entry.el.closest('.canvas-grid');
    const secBox = secEl ? offsetInWorld(secEl) : box;
    const rowBox = gridEl ? offsetInWorld(gridEl) : box;
    const boardSpan = app.boardSpan || { x: rowBox.x, w: rowBox.w };
    const centeredX = (cw - box.w * zoom) / 2 - box.x * zoom;

    // 单屏或整盘宽度小于视口时居中；多屏宽画布做边界约束，避免首/尾画板外侧露出大片空白
    if (boardSpan.w * zoom <= cw - edgePad * 2) {
      app.cam.x = (cw - boardSpan.w * zoom) / 2 - boardSpan.x * zoom;
    } else {
      const maxCamX = edgePad - boardSpan.x * zoom;
      if (rowBox.w * zoom > cw - edgePad * 2) {
        const minCamX = cw - edgePad - (rowBox.x + rowBox.w) * zoom;
        app.cam.x = Math.min(maxCamX, Math.max(minCamX, centeredX));
      } else {
        app.cam.x = maxCamX;
      }
    }

    // 首行画板聚焦时保留分组标题在视口顶部可见；长画板顶对齐，短画板垂直居中
    const isFirstRowInSection = box.y - secBox.y < 80;
    const topY = isFirstRowInSection ? secBox.y : box.y;
    const spanH = isFirstRowInSection ? box.y + box.h - secBox.y : box.h;
    app.cam.y = spanH * zoom > ch - 48
      ? 24 - topY * zoom
      : Math.max(24 - topY * zoom, (ch - spanH * zoom) / 2 - topY * zoom);
    applyCamera({ animate });
    ensureArtboardLoaded(pageId);
  }

  function focusGroup(groupName, { animate = true } = {}) {
    let box = app.sectionBoxes.get(groupName);
    if (!box || !box.w) {
      measureBoardGeometry();
      box = app.sectionBoxes.get(groupName);
    }
    if (!box) return;
    const cw = Math.max(240, canvas.clientWidth);
    const ch = Math.max(240, canvas.clientHeight);
    const zoom = clampZoom(Math.min((cw - 80) / box.w, (ch - 96) / box.h, 0.85));
    app.cam.zoom = zoom;
    app.cam.x = (cw - box.w * zoom) / 2 - box.x * zoom;
    app.cam.y = box.h * zoom <= ch - 72 ? (ch - box.h * zoom) / 2 - box.y * zoom : 32 - box.y * zoom;
    applyCamera({ animate });
  }

  function fitAll({ animate = true } = {}) {
    const worldW = Math.max(1, world.scrollWidth);
    const worldH = Math.max(1, world.scrollHeight);
    const cw = Math.max(240, canvas.clientWidth);
    const ch = Math.max(240, canvas.clientHeight);
    const fitBoth = Math.min((cw - 64) / worldW, (ch - 64) / worldH, 1);
    const fitWidth = Math.min((cw - 64) / worldW, 0.65);
    // 屏数较多导致纵向很长时优先按行宽适配，避免缩成过小色块；轻拖或滚轮即可向下浏览其余分组
    const zoom = clampZoom(fitBoth >= 0.28 ? fitBoth : Math.max(fitBoth, fitWidth));
    app.cam.zoom = zoom;
    app.cam.x = (cw - worldW * zoom) / 2;
    app.cam.y = worldH * zoom <= ch - 48 ? (ch - worldH * zoom) / 2 : 24;
    applyCamera({ animate });
  }

  function fit() {
    const { w, h } = getViewport(app.device);
    $('#viewport-label').textContent = `${w} × ${h}`;
    syncFoldToggle();
    renderPlatformViewSwitch();
    if (app.protoOpen) fitProtoPlayer();
    scheduleHydration();
  }

  function inferTaskPlatform(manifest) {
    if (!manifest) return 'web';
    if (['weapp', 'h5', 'web'].includes(manifest.platform)) return manifest.platform;
    if (manifest.defaultDevice === 'mobile') {
      const hint = `${manifest.id || ''} ${manifest.title || ''} ${manifest.subtitle || ''}`.toLowerCase();
      if (/小程序|miniapp|weapp/.test(hint)) return 'weapp';
      return 'h5';
    }
    return 'web';
  }

  function isWechatChromeActive() {
    return app.device === 'mobile' && app.showWechatChrome;
  }

  function isH5ChromeActive() {
    return app.device === 'mobile' && !app.showWechatChrome && (app.platform === 'weapp' || app.platform === 'h5');
  }

  function getSurfaceChromeMode() {
    if (isWechatChromeActive()) return 'weapp';
    if (isH5ChromeActive()) return 'h5';
    return 'none';
  }

  function surfaceLabel() {
    if (app.platform === 'weapp') return app.showWechatChrome ? '小程序' : 'H5';
    if (app.platform === 'h5') return 'H5';
    return app.device === 'mobile' ? '手机' : '电脑';
  }

  function buildSurfaceSwitchMarkup() {
    if (app.platform === 'weapp') {
      return `
        <button type="button" data-surface="weapp" class="${app.showWechatChrome ? 'selected' : ''}" title="微信小程序视图（375×812 + 88px 微信顶栏与胶囊）">${icon('phone')}小程序</button>
        <button type="button" data-surface="h5" class="${!app.showWechatChrome ? 'selected' : ''}" title="H5 手机网页视图（375×812 + 44px 网页导航栏，无状态栏与胶囊）">${icon('globe')}H5</button>
      `;
    }
    return `
      <button type="button" data-surface="desktop" class="${app.device === 'desktop' ? 'selected' : ''}" title="桌面端视图 (1440×900)">${icon('monitor')}电脑</button>
      <button type="button" data-surface="mobile" class="${app.device === 'mobile' ? 'selected' : ''}" title="移动端响应式视图 (375×812)">${icon('phone')}手机</button>
    `;
  }

  // 按任务平台动态呈现视图切换：小程序项目为「小程序 | H5」，Web 项目为「电脑 | 手机」，纯 H5 隐藏多余切换
  function renderPlatformViewSwitch() {
    const wrap = $('#device-switch');
    const divider = $('#device-switch-divider');
    const protoWrap = $('#proto-surface-switch');
    if (app.platform === 'h5') {
      if (wrap) wrap.hidden = true;
      if (divider) divider.hidden = true;
      if (protoWrap) protoWrap.hidden = true;
      return;
    }
    const html = buildSurfaceSwitchMarkup();
    if (wrap) {
      wrap.hidden = false;
      wrap.innerHTML = html;
    }
    if (divider) divider.hidden = false;
    if (protoWrap) {
      protoWrap.hidden = false;
      protoWrap.innerHTML = html;
    }
  }

  function setSurface(surface) {
    if (surface === 'weapp' || surface === 'h5') {
      const nextChrome = surface === 'weapp';
      const changed = app.device !== 'mobile' || app.showWechatChrome !== nextChrome;
      app.device = 'mobile';
      app.showWechatChrome = nextChrome;
      renderPlatformViewSwitch();
      if (!changed) return;
      renderChrome();
      for (const entry of app.artboards.values()) {
        if (entry.ready) expandArtboardToFullHeight(entry);
      }
      if (app.protoOpen) {
        updateProtoHint();
        syncProtoPlayerChrome();
      }
      return;
    }
    if (surface === 'desktop' || surface === 'mobile') {
      app.showWechatChrome = false;
      setDevice(surface);
      if (app.protoOpen) {
        updateProtoHint();
        fitProtoPlayer();
      }
    }
  }

  function syncFoldToggle() {
    const { h } = getViewport(app.device);
    const btn = $('#toggle-fold-line');
    if (btn) {
      btn.textContent = `首屏线 ${h}`;
      btn.classList.toggle('active', app.showFoldLine);
    }
    canvas.classList.toggle('hide-fold-line', !app.showFoldLine);
  }

  function setDrawer(open) {
    app.drawerOpen = !!open;
    $('.workbench').classList.toggle('drawer-open', app.drawerOpen);
    $('#inspector').hidden = !app.drawerOpen;
    studio.drawer();
    requestAnimationFrame(() => scheduleHydration());
  }

  function setMode(next) {
    const allowed = next === 'annotate' ? 'annotate' : 'browse';
    app.mode = allowed === 'annotate' && !isEditable() ? 'browse' : allowed;
    if (app.mode === 'annotate' && !app.drawerOpen) {
      setDrawer(true);
      setTab('annotations');
    }
    $$('[data-mode]').forEach((b) => b.classList.toggle('selected', b.dataset.mode === app.mode));
    syncPanShield();
    const captionSvg = $('#canvas-caption svg use');
    if (captionSvg) {
      captionSvg.setAttribute('href', app.mode === 'annotate' ? '#i-comment' : '#i-hand');
    }
    $('#mode-caption').textContent = !isEditable()
      ? '当前为确认版（只读）· 拖拽/滚轮自由漫游 · ⌘/Ctrl + 滚轮缩放 · 点顶部「交互预览」体验跳转'
      : app.mode === 'annotate'
        ? '标注模式：点击任意长画板中的元素即可选中，再在右侧填写局部标注（按住空格可拖动画布）'
        : '设计画布模式 · 拖拽/滚轮自由漫游 · ⌘/Ctrl + 滚轮缩放 · 点顶部「交互预览」体验完整跳转';
    if (app.mode !== 'annotate') {
      $$('.artboard .selection-box.visible').forEach((el) => el.classList.remove('visible'));
    }
  }

  function setTab(next) {
    app.tab = next;
    $$('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === next));
    $('#pane-discuss').hidden = next !== 'discuss';
    $('#pane-annotations').hidden = next !== 'annotations';
  }

  function setDevice(next, { keepCamera = false } = {}) {
    if (!['desktop', 'mobile'].includes(next)) return;
    const changed = app.device !== next;
    app.device = next;
    clearTarget();
    renderPlatformViewSwitch();
    renderChrome();
    if (changed || !app.artboards.size) {
      renderBoard();
      if (!keepCamera) focusArtboard(app.pageId, { animate: false, forceZoom: true });
    }
  }

  function cssPath(el) {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node.tagName !== 'HTML'; node = node.parentElement) {
      if (node.id && !/^el-id|^el-/.test(node.id)) {
        parts.unshift('#' + CSS.escape(node.id));
        break;
      }
      let part = node.tagName.toLowerCase();
      const classes = [...node.classList].filter((c) => !/^is-|active|hover|focus|selected/.test(c)).slice(0, 2);
      part += classes.map((c) => '.' + CSS.escape(c)).join('');
      const siblings = node.parentElement ? [...node.parentElement.children].filter((n) => n.tagName === node.tagName) : [];
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      parts.unshift(part);
    }
    return parts.join(' > ');
  }

  function currentHash(pageId = app.pageId) {
    try {
      return getActiveFrame(pageId)?.contentWindow?.location.hash || '';
    } catch {
      return '';
    }
  }

  function actualScene(pageId = app.pageId) {
    const doc = getActiveFrame(pageId)?.contentDocument;
    if (!doc) return 'list';
    if (currentHash(pageId).startsWith('#detail/')) return 'detail';
    const title = [...doc.querySelectorAll('.el-dialog__title')].find(visible)?.textContent || '';
    if (title === '标签与归属') return 'ownership';
    if (title.includes('纳入并采集')) return 'batch';
    return 'list';
  }

  function locate(note, pageId = note.page) {
    const doc = getActiveFrame(pageId)?.contentDocument;
    if (!doc || !note.selector) return null;
    try {
      const el = doc.querySelector(note.selector);
      return visible(el) ? el : null;
    } catch {
      return null;
    }
  }

  function highlight(element, number = '＋', label = '', pageId = app.pickedPageId || app.pageId) {
    $$('.artboard .selection-box.visible').forEach((el) => el.classList.remove('visible'));
    const entry = getArtboard(pageId);
    if (!entry || !visible(element)) return;
    const r = element.getBoundingClientRect();
    const box = entry.frameWrap.querySelector('.selection-box');
    if (!box) return;
    box.style.left = `${r.x}px`;
    box.style.top = `${r.y}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    box.querySelector('.selection-number').textContent = number;
    box.querySelector('.selection-label').textContent = `已选中 · ${label || app.pendingAnchor?.title || '页面元素'}`;
    box.classList.add('visible');
  }

  function renderPins(targetPageId = null) {
    const targets = targetPageId ? [getArtboard(targetPageId)].filter(Boolean) : [...app.artboards.values()];
    const allNotes = versionAnnotations();
    for (const entry of targets) {
      const pinLayer = entry.frameWrap.querySelector('.pin-layer');
      if (!pinLayer) continue;
      pinLayer.replaceChildren();
      if (!entry.ready || !entry.iframe) continue;
      const frameEl = entry.iframe;
      const notes = allNotes.filter(
        (n) =>
          n.selector &&
          n.page === entry.page.id &&
          n.device === app.device &&
          (n.scene || 'list') === (entry.page.id === app.pageId ? app.sceneId : 'list')
      );
      for (const note of notes) {
        const target = locate(note, entry.page.id);
        if (!target) continue;
        const rect = target.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > frameEl.clientHeight) continue;
        const pin = document.createElement('button');
        pin.className = `anchor-pin ${note.status === 'resolved' ? 'resolved' : ''} ${note.id === app.selectedNoteId ? 'selected' : ''}`;
        pin.textContent = note.number;
        pin.title = `${note.title}：${note.text}`;
        pin.style.left = `${Math.max(2, Math.min(entry.frameWrap.clientWidth - 26, rect.right - 11))}px`;
        pin.style.top = `${Math.max(2, rect.top - 10)}px`;
        pin.onclick = () => selectNote(note.id);
        pinLayer.append(pin);
      }
    }
  }

  function pickElement(el, pageId = app.pageId) {
    activatePage(pageId, { focus: false });
    app.pickedEl = el;
    app.pickedPageId = pageId;
    const rect = el.getBoundingClientRect();
    const frameEl = getActiveFrame(pageId);
    const title = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.tagName)
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 34);
    app.pendingAnchor = {
      selector: cssPath(el),
      title: title || '页面元素',
      selectedText: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      scroll: frameEl?.contentWindow?.scrollY || 0,
      hash: currentHash(pageId),
      scene: actualScene(pageId)
    };
    app.sceneId = app.pendingAnchor.scene;
    $('#compose-title').textContent = `已选中 · ${app.pendingAnchor.title}`;
    $('#compose-hint').textContent = `${pageLabel(pageId)} · ${app.device === 'mobile' ? '手机' : '电脑'}`;
    $('#feedback-compose').classList.remove('has-error');
    highlight(el, '＋', app.pendingAnchor.title, pageId);
    setTab('annotations');
    $('#comment-input').focus();
  }

  async function waitFor(predicate, timeout = 8000) {
    const start = performance.now();
    return new Promise((resolve, reject) => {
      function tick() {
        try {
          if (predicate()) return resolve();
        } catch {
          // 忽略加载中 DOM 尚未就绪
        }
        if (performance.now() - start > timeout) return reject(new Error('预览页面加载超时'));
        setTimeout(tick, 40);
      }
      tick();
    });
  }

  function findIframeButton(text, pageId = app.pageId) {
    return [...(getActiveFrame(pageId)?.contentDocument?.querySelectorAll('button') || [])].find(
      (b) => visible(b) && b.textContent.trim().replace(/\s+/g, '').startsWith(text)
    );
  }

  async function openScene(scene, pageId = app.pageId) {
    const doc = getActiveFrame(pageId)?.contentDocument;
    if (!doc || scene === 'list') return;
    if (scene === 'detail') {
      const btn = findIframeButton('查看详情', pageId);
      if (btn) btn.click();
      return;
    }
    if (scene === 'ownership') {
      const target = [...doc.querySelectorAll('.inline-tag-trigger,.mobile-tag-trigger')].find(visible) || findIframeButton('标签与归属', pageId);
      if (target) {
        target.click();
        await waitFor(() => [...doc.querySelectorAll('.el-dialog__title')].some((n) => visible(n) && n.textContent === '标签与归属'), 3000).catch(() => {});
      }
      return;
    }
    if (scene === 'batch') {
      const checkbox = [...doc.querySelectorAll('.el-checkbox')].find(
        (el) => visible(el) && el.querySelector('input[type="checkbox"]') && !el.querySelector('input[type="checkbox"]').disabled
      );
      if (checkbox) checkbox.click();
      await new Promise((r) => requestAnimationFrame(r));
      const btn = findIframeButton('批量操作', pageId);
      if (btn) {
        btn.click();
        await waitFor(() => [...doc.querySelectorAll('.el-dialog__title')].some((n) => visible(n) && n.textContent.includes('纳入并采集')), 3000).catch(() => {});
      }
    }
  }

  function syncIframeContext(pageId = app.pageId) {
    const entry = getArtboard(pageId);
    if (!entry?.ready) return;
    const hash = currentHash(pageId);
    const scene = actualScene(pageId);
    if (pageId === app.pageId && (hash !== app.observedHash || scene !== app.sceneId)) {
      app.sceneId = scene;
      app.observedHash = hash;
      clearTarget();
      renderChrome();
      renderAnnotations();
    }
    if (app.pickedEl && app.pickedPageId === pageId) {
      highlight(app.pickedEl, '＋', app.pendingAnchor?.title || '', pageId);
    }
    renderPins(pageId);
  }

  function activatePage(pageId, { focus = false, targetZoom = null, forceZoom = false } = {}) {
    if (!pageId) return;
    const changed = app.pageId !== pageId;
    app.pageId = pageId;
    if (changed) app.sceneId = 'list';
    for (const [id, entry] of app.artboards.entries()) {
      entry.el.classList.toggle('active-artboard', id === pageId);
    }
    if (changed) {
      renderChrome();
      renderAnnotations();
    }
    if (focus) focusArtboard(pageId, { animate: true, targetZoom, forceZoom });
  }

  function startPanDrag(clientX, clientY, button = 0) {
    app.dragging = { startX: clientX, startY: clientY, originX: app.cam.x, originY: app.cam.y, button, moved: false };
    world.classList.remove('animating');
    syncPanShield();
  }

  function isEditableKeyTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function handleGlobalKeyDown(event) {
    if (dialog.open) return;
    if (!$('#studio').hidden) {
      if (event.key === 'Escape') studio.close();
      return;
    }
    if (app.protoOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeProtoPlayer();
      }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      if (event.key === '=' || event.key === '+') {
        event.preventDefault();
        zoomStep(1);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomStep(-1);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        focusArtboard(app.pageId, { animate: true, targetZoom: 1 });
        return;
      }
      if (event.key === '1') {
        event.preventDefault();
        fitAll({ animate: true });
        return;
      }
      if (event.key === '2') {
        event.preventDefault();
        focusArtboard(app.pageId, { animate: true, forceZoom: true });
        return;
      }
    }
    if (isEditableKeyTarget(event.target)) return;
    if (event.code === 'Space' && !event.repeat) {
      event.preventDefault();
      app.spacePressed = true;
      syncPanShield();
      return;
    }
    if (event.key === 'Escape') {
      setMode('browse');
      clearTarget();
      return;
    }
    if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      const k = event.key.toLowerCase();
      if (k === 'v' || k === 'h') setMode('browse');
      else if (k === 'c' && isEditable()) setMode('annotate');
      else if (k === 'p') openProtoPlayer();
    }
  }

  function handleGlobalKeyUp(event) {
    if (event.code === 'Space' && app.spacePressed) {
      app.spacePressed = false;
      syncPanShield();
    }
  }

  function bindArtboardIframe(entry, iframeEl) {
    try {
      const doc = iframeEl.contentDocument;
      const win = iframeEl.contentWindow;
      if (!doc || !win) return;

      // 长画板模式下画板本身不滚动，滚轮与缩放一律桥接到外层画布
      win.addEventListener(
        'wheel',
        (event) => {
          event.preventDefault();
          if (event.ctrlKey || event.metaKey) {
            const r = iframeEl.getBoundingClientRect();
            zoomByWheelDelta(event.deltaY, r.left + event.clientX * app.cam.zoom, r.top + event.clientY * app.cam.zoom);
          } else {
            app.cam.x -= event.deltaX;
            app.cam.y -= event.deltaY;
            applyCamera({ animate: false });
          }
        },
        { passive: false }
      );

      doc.addEventListener('mousedown', (event) => {
        if (event.button === 1) {
          event.preventDefault();
          const r = iframeEl.getBoundingClientRect();
          startPanDrag(r.left + event.clientX * app.cam.zoom, r.top + event.clientY * app.cam.zoom, 1);
          return;
        }
        if (event.button === 0 && app.pageId !== entry.page.id) {
          activatePage(entry.page.id, { focus: false });
        }
      });

      doc.addEventListener(
        'click',
        (event) => {
          if (app.mode !== 'annotate' || !isEditable()) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const target =
            event.target.closest('.el-input,.el-select,.opp-rank-mobile-metrics,.mobile-tag-trigger,.inline-tag-trigger,button,input,label,td,th,article,section,div') ||
            event.target;
          pickElement(target, entry.page.id);
        },
        true
      );

      doc.addEventListener('click', () => setTimeout(() => syncIframeContext(entry.page.id), 80));
      doc.addEventListener(
        'scroll',
        () => {
          if (app.pickedEl && app.pickedPageId === entry.page.id) {
            highlight(app.pickedEl, '＋', app.pendingAnchor?.title || '', entry.page.id);
          }
          renderPins(entry.page.id);
        },
        true
      );
      doc.addEventListener('keydown', handleGlobalKeyDown);
      doc.addEventListener('keyup', handleGlobalKeyUp);
      win.addEventListener('hashchange', () => syncIframeContext(entry.page.id));
    } catch {
      // 忽略非同源异常
    }
  }

  // 新原型只声明语义属性，旧稿的类名兼容集中在这里。:is 避免滚动条件只作用于首个选择器。
  const surface = {
    root: ':is([data-amo-page], .lei-phone)',
    header: ':is([data-amo-custom-header], .lei-app-header)',
    tabs: ':is([data-amo-tabbar], .lei-tabbar)',
    footer: ':is([data-amo-sticky-footer], .lei-sticky-footer)',
    legacyHero: '.lei-app-header.is-overlay'
  };

  // 微信小程序公共壳层：一份逻辑同时驱动长画板与交互预览，优先读取页面显式 navStyle 契约，兼容自动探测历史稿
  function resolveWeappNavSpec(page, doc) {
    const explicitStyle = page?.navStyle === 'custom' || page?.navStyle === 'default' ? page.navStyle : '';
    const hasCustomEl = Boolean(doc?.querySelector(surface.header));
    const navStyle = explicitStyle || (hasCustomEl ? 'custom' : 'default');
    const isOverlayHero = navStyle === 'custom' && Boolean(doc?.querySelector(surface.header + '.is-overlay'));
    const rawLabel = page?.navTitle || page?.label || '页面';
    const navTitle = String(rawLabel).replace(/（Tab\s*\d+）/g, '').split('·')[0].trim() || rawLabel;
    const navTextStyle = page?.navTextStyle === 'white' ? 'white' : 'black';
    const navBgColor = page?.navBgColor || '#ffffff';
    return { navStyle, isOverlayHero, navTitle, navTextStyle, navBgColor };
  }

  function renderWechatChromeMarkup(spec, { interactiveBack = false, showHomeIndicator = false } = {}) {
    const isLight = spec.navTextStyle === 'white';
    const fg = isLight ? '#ffffff' : '#111111';
    const statusIcons = `
      <svg class="wx-status-icons" viewBox="0 0 68 13" fill="none" aria-hidden="true">
        <rect x="0" y="7.5" width="3" height="4.5" rx="1" fill="${fg}"/>
        <rect x="4.5" y="5.5" width="3" height="6.5" rx="1" fill="${fg}"/>
        <rect x="9" y="3.2" width="3" height="8.8" rx="1" fill="${fg}"/>
        <rect x="13.5" y="1" width="3" height="11" rx="1" fill="${fg}"/>
        <path d="M22.2 4.2C25.2 1.7 29.8 1.7 32.8 4.2" stroke="${fg}" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M24.4 6.8C26.1 5.3 28.9 5.3 30.6 6.8" stroke="${fg}" stroke-width="1.5" stroke-linecap="round"/>
        <circle cx="27.5" cy="9.8" r="1.4" fill="${fg}"/>
        <rect x="39" y="1.2" width="23" height="10.6" rx="2.8" stroke="${fg}" stroke-opacity="0.42" stroke-width="1.1"/>
        <rect x="40.8" y="3" width="18.6" height="7" rx="1.4" fill="${fg}"/>
        <path d="M63.5 4.4V8.6C64.6 8.2 65.2 7.4 65.2 6.5C65.2 5.6 64.6 4.8 63.5 4.4Z" fill="${fg}" fill-opacity="0.42"/>
      </svg>`;
    const capsule = `
      <div class="wx-capsule" aria-hidden="true">
        <svg class="wx-cap-more" viewBox="0 0 20 16" fill="none"><circle cx="4" cy="8" r="1.5" fill="${fg}"/><circle cx="10" cy="8" r="2.2" fill="${fg}"/><circle cx="16" cy="8" r="1.5" fill="${fg}"/></svg>
        <span class="wx-capsule-sep"></span>
        <svg class="wx-cap-exit" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="${fg}" stroke-width="1.5"/><circle cx="8" cy="8" r="2.3" fill="${fg}"/></svg>
      </div>`;
    const statusBar = `<div class="wx-status-bar"><span class="wx-status-time">9:41</span>${statusIcons}</div>`;
    const nativeBar =
      spec.navStyle === 'default'
        ? `<div class="wx-native-bar">
            <button type="button" class="wx-native-back ${interactiveBack ? 'is-interactive' : ''}" data-wx-back aria-label="返回上一页">‹</button>
            <span class="wx-native-title">${esc(spec.navTitle)}</span>
          </div>`
        : '';
    const indicator = showHomeIndicator ? '<div class="wx-home-indicator" aria-hidden="true"></div>' : '';
    const classes = [
      'wx-chrome',
      spec.navStyle === 'default' ? 'is-native' : 'is-custom',
      isLight ? 'is-light' : '',
      showHomeIndicator ? 'is-full-viewport' : ''
    ]
      .filter(Boolean)
      .join(' ');
    const headBg =
      spec.navStyle === 'default'
        ? `<div class="wx-chrome-head-bg"${spec.navBgColor ? ` style="background:${esc(spec.navBgColor)}"` : ''}></div>`
        : '';
    return `<div class="${classes}">${headBg}${statusBar}${nativeBar}${capsule}${indicator}</div>`;
  }

  function renderH5ChromeMarkup(spec, { interactiveBack = false } = {}) {
    if (spec.navStyle !== 'default') return '';
    const isLight = spec.navTextStyle === 'white';
    const bgStyle = spec.navBgColor ? ` style="background:${esc(spec.navBgColor)}"` : '';
    return `
      <div class="h5-chrome ${isLight ? 'is-light' : ''}">
        <div class="h5-native-bar"${bgStyle}>
          <button type="button" class="h5-native-back ${interactiveBack ? 'is-interactive' : ''}" data-wx-back aria-label="返回上一页">‹</button>
          <span class="h5-native-title">${esc(spec.navTitle)}</span>
        </div>
      </div>
    `;
  }

  // 根据当前端形态（weapp / h5 / none）与渲染模式（artboard / player）注入顶栏占位与滚动吸顶底色规则
  function applySurfaceChromeStyleToDoc(doc, spec, { chromeMode = 'none', mode = 'artboard' } = {}) {
    if (!doc) return;
    const prev = doc.querySelector('#amo-wx-chrome-style');
    if (chromeMode === 'none') {
      if (prev) prev.remove();
      doc.documentElement?.classList.remove('amo-scrolled');
      return;
    }
    const rules = [];
    const padTarget = doc.querySelector(surface.root) ? surface.root : 'body';
    const customSel = surface.header;
    const customOverlaySel = customSel + '.is-overlay';
    const customSolidSel = customSel + ':not(.is-overlay)';
    const navBg = spec.navBgColor || '#ffffff';

    if (chromeMode === 'weapp') {
      if (spec.navStyle === 'custom') {
        rules.push(`${customSel} { padding-top: 44px !important; box-sizing: border-box !important; }`);
        if (spec.isOverlayHero && doc.querySelector(surface.legacyHero)) {
          rules.push('.hero-stage { height: 222px !important; } .hero-stage img { object-fit: cover !important; }');
        }
      } else {
        rules.push(`${padTarget} { padding-top: 88px !important; }`);
      }
      if (mode === 'player') {
        if (spec.navStyle === 'custom') {
          rules.push(`${customSolidSel} { position: sticky !important; top: 0 !important; left: 0 !important; right: 0 !important; z-index: 40 !important; min-height: 88px !important; background: ${navBg} !important; transition: box-shadow .18s ease, background-color .18s ease !important; }`);
          rules.push(`html.amo-scrolled ${customSolidSel} { box-shadow: 0 1px 0 #ebebeb !important; }`);
          rules.push(`${customOverlaySel} { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; width: 100% !important; z-index: 40 !important; min-height: 88px !important; background: transparent !important; box-shadow: none !important; transition: background-color .2s ease, box-shadow .2s ease !important; }`);
          rules.push(`html.amo-scrolled ${customOverlaySel} { background: ${navBg} !important; box-shadow: 0 1px 0 #ebebeb !important; }`);
        }
        rules.push(`${surface.tabs} { padding-bottom: 18px !important; height: 70px !important; }`);
        rules.push(`${surface.footer} { padding-bottom: 24px !important; }`);
      }
    } else if (chromeMode === 'h5') {
      if (spec.navStyle === 'default') {
        rules.push(`${padTarget} { padding-top: 44px !important; }`);
      }
      if (mode === 'player' && spec.navStyle === 'custom') {
        rules.push(`${customSolidSel} { position: sticky !important; top: 0 !important; left: 0 !important; right: 0 !important; z-index: 40 !important; background: ${navBg} !important; transition: box-shadow .18s ease, background-color .18s ease !important; }`);
        rules.push(`html.amo-scrolled ${customSolidSel} { box-shadow: 0 1px 0 #ebebeb !important; }`);
        rules.push(`${customOverlaySel} { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; width: 100% !important; z-index: 40 !important; background: transparent !important; box-shadow: none !important; transition: background-color .2s ease, box-shadow .2s ease !important; }`);
        rules.push(`html.amo-scrolled ${customOverlaySel} { background: ${navBg} !important; box-shadow: 0 1px 0 #ebebeb !important; }`);
      }
    }

    if (!rules.length) {
      if (prev) prev.remove();
      return;
    }
    const style = prev || doc.createElement('style');
    style.id = 'amo-wx-chrome-style';
    style.textContent = rules.join('\n');
    if (!prev) doc.head.appendChild(style);
  }

  function syncArtboardWechatChrome(entry) {
    if (!entry?.ready || !entry.iframe) return;
    try {
      const doc = entry.iframe.contentDocument;
      if (!doc) return;
      const chromeMode = getSurfaceChromeMode();
      const spec = resolveWeappNavSpec(entry.page, doc);
      applySurfaceChromeStyleToDoc(doc, spec, { chromeMode, mode: 'artboard' });
      entry.frameWrap.querySelectorAll('.wx-chrome, .h5-chrome').forEach((el) => el.remove());
      if (chromeMode === 'weapp') {
        entry.frameWrap.insertAdjacentHTML('beforeend', renderWechatChromeMarkup(spec, { interactiveBack: false, showHomeIndicator: false }));
      } else if (chromeMode === 'h5') {
        const h5Markup = renderH5ChromeMarkup(spec, { interactiveBack: false });
        if (h5Markup) entry.frameWrap.insertAdjacentHTML('beforeend', h5Markup);
      }
    } catch {
      // 忽略非同源异常
    }
  }

  function expandArtboardToFullHeight(entry) {
    const iframeEl = entry?.iframe;
    if (!iframeEl) return;
    try {
      const doc = iframeEl.contentDocument;
      if (!doc) return;
      const { w, h } = getViewport(app.device);

      // 静态长画板样式：取消内部滚动并将吸底栏落于页尾，使整页设计完整可见
      if (!doc.querySelector('#amo-artboard-canvas-style')) {
        const style = doc.createElement('style');
        style.id = 'amo-artboard-canvas-style';
        style.textContent = `
          html, body { overflow: hidden !important; height: auto !important; }
          ${surface.root} { min-height: ${h}px !important; height: auto !important; }
          ${surface.tabs}, ${surface.footer} { position: relative !important; bottom: auto !important; }
        `;
        doc.head.appendChild(style);
      }

      syncArtboardWechatChrome(entry);

      // 重置 iframe 高度到基准高度再测量，确保关闭微信顶栏时画板高度能准确回缩
      iframeEl.style.height = `${h}px`;
      const contentRoot = doc.querySelector(surface.root) || doc.body;
      const measured = Math.ceil(
        Math.max(contentRoot?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0, doc.body?.scrollHeight || 0)
      );
      const realH = Math.min(6000, Math.max(h, measured));

      entry.frameWrap.style.height = `${realH}px`;
      iframeEl.style.height = `${realH}px`;
      const sizeEl = entry.el.querySelector('.artboard-size');
      if (sizeEl) sizeEl.textContent = `${w} × ${realH}`;

      let foldLine = entry.frameWrap.querySelector('.artboard-fold-line');
      if (realH > h + 8) {
        if (!foldLine) {
          foldLine = document.createElement('div');
          foldLine.className = 'artboard-fold-line';
          entry.frameWrap.appendChild(foldLine);
        }
        foldLine.style.top = `${h}px`;
        foldLine.innerHTML = `<span>首屏 ${h}px</span>`;
      } else if (foldLine) {
        foldLine.remove();
      }
      measureBoardGeometry();
    } catch {
      // 忽略非同源异常
    }
  }

  function fitProtoPlayer() {
    if (!app.protoOpen) return;
    const { w, h } = getViewport(app.device);
    const isDesktop = app.device === 'desktop';
    protoBezel.classList.toggle('is-desktop', isDesktop);
    const availW = Math.max(280, window.innerWidth - 72);
    const availH = Math.max(360, window.innerHeight - 138);
    const s = Math.min(1, availW / w, availH / h);
    app.protoScale = s;
    const boxW = Math.round(w * s);
    const boxH = Math.round(h * s);
    protoShell.style.width = `${boxW}px`;
    protoShell.style.height = `${boxH}px`;
    protoIframe.style.width = `${w}px`;
    protoIframe.style.height = `${h}px`;
    protoIframe.style.transform = `scale(${s})`;
    $('#proto-size-label').textContent = `${w} × ${h} · ${Math.round(s * 100)}%`;
    syncProtoPlayerChrome();
  }

  function currentProtoMatchedPage() {
    try {
      const h = protoIframe.contentWindow?.location.hash || '';
      if (h) {
        const matched = viewPages().find((p) => p.hash === h || `#${p.id}` === h);
        if (matched) return matched;
        const base = h.split('?')[0];
        const byBase = viewPages().find((p) => (p.hash || '').split('?')[0] === base || `#${p.id}` === base);
        if (byBase) return byBase;
      }
    } catch {
      // 忽略跨域读取
    }
    return pageMap()[app.pageId] || viewPages()[0] || null;
  }

  function updateProtoHint() {
    const el = $('#proto-hint');
    if (!el) return;
    const chromeMode = getSurfaceChromeMode();
    if (chromeMode === 'weapp') {
      el.textContent = '小程序 375×812 真机视口 · 含微信 88px 顶栏、胶囊与滚动吸顶 · 点 ‹ 返回 · 按 Esc 退出';
    } else if (chromeMode === 'h5') {
      el.textContent = 'H5 375×812 手机视口 · 44px 网页导航栏、无状态栏与胶囊 · 点 ‹ 返回 · 按 Esc 退出';
    } else if (app.device === 'mobile') {
      el.textContent = '手机 375×812 固定视口 · 可直接滚动、点击与操作页面交互 · 按 Esc 返回长画板';
    } else {
      el.textContent = '桌面 1440×900 固定视口 · 可直接滚动、点击与操作页面交互 · 按 Esc 返回长画板';
    }
  }

  function syncProtoScrollState(doc, win, spec) {
    if (!doc?.documentElement || !win) return;
    const y = Math.max(win.scrollY || 0, doc.documentElement.scrollTop || 0, doc.body?.scrollTop || 0);
    const threshold = spec?.isOverlayHero ? 24 : 8;
    doc.documentElement.classList.toggle('amo-scrolled', y > threshold);
  }

  function syncProtoPlayerChrome() {
    if (!app.protoOpen) return;
    const matched = currentProtoMatchedPage();
    $('#proto-page-label').textContent = `/ ${matched?.label || pageLabel(app.pageId)}`;
    updateProtoHint();
    protoChromeMount.innerHTML = '';
    const chromeMode = getSurfaceChromeMode();
    try {
      const doc = protoIframe.contentDocument;
      const win = protoIframe.contentWindow;
      if (!doc || !doc.body || !doc.body.children.length || win?.location?.href === 'about:blank') return;
      const spec = resolveWeappNavSpec(matched, doc);
      app.protoNavSpec = spec;
      applySurfaceChromeStyleToDoc(doc, spec, { chromeMode, mode: 'player' });
      syncProtoScrollState(doc, win, spec);
      if (chromeMode === 'none') return;
      const markup =
        chromeMode === 'weapp'
          ? renderWechatChromeMarkup(spec, { interactiveBack: true, showHomeIndicator: true })
          : renderH5ChromeMarkup(spec, { interactiveBack: true });
      if (!markup) return;
      const { w, h } = getViewport(app.device);
      const wrap = document.createElement('div');
      wrap.style.cssText = `width:${w}px;height:${h}px;transform:scale(${app.protoScale});transform-origin:top left;position:relative;pointer-events:none;`;
      wrap.innerHTML = markup;
      const backBtn = wrap.querySelector('[data-wx-back]');
      if (backBtn) {
        backBtn.onclick = () => {
          try {
            if (app.protoHistory.length > 1 && win) {
              app.protoHistory.pop();
              win.history.back();
              setTimeout(syncProtoPlayerChrome, 140);
            } else {
              const first = viewPages()[0];
              const hash = pageHash(first);
              app.protoHistory = [hash];
              loadProtoPlayer(hash);
            }
          } catch {
            // 忽略异常
          }
        };
      }
      protoChromeMount.appendChild(wrap);
    } catch {
      // 忽略非同源异常
    }
  }

  function loadProtoPlayer(hash) {
    if (!app.taskId || !app.viewingVersionId) return;
    const targetHash = hash || '';
    const src = `/api/tasks/${encodeURIComponent(app.taskId)}/versions/${encodeURIComponent(app.viewingVersionId)}/prototype.html?t=${Date.now()}${targetHash}`;
    protoIframe.onload = async () => {
      try {
        const doc = protoIframe.contentDocument;
        const win = protoIframe.contentWindow;
        if (doc) {
          // 修正原型 overflow-x:hidden 导致 position:sticky 吸底/吸顶栏失效的问题，还原真机体验
          if (!doc.querySelector('#amo-proto-player-style')) {
            const style = doc.createElement('style');
            style.id = 'amo-proto-player-style';
            style.textContent = `${surface.root} { overflow-x: clip !important; }`;
            doc.head.appendChild(style);
          }
          doc.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              closeProtoPlayer();
            }
          });
          doc.addEventListener('click', () => setTimeout(syncProtoPlayerChrome, 100));
        }
        const onProtoScroll = () => syncProtoScrollState(doc, win, app.protoNavSpec);
        win?.addEventListener('scroll', onProtoScroll, { passive: true });
        doc?.addEventListener('scroll', onProtoScroll, { passive: true, capture: true });
        win?.addEventListener('hashchange', () => {
          const curH = win.location.hash || '';
          if (curH && app.protoHistory[app.protoHistory.length - 1] !== curH) {
            app.protoHistory.push(curH);
          }
          setTimeout(syncProtoPlayerChrome, 80);
        });
        // 等待 SPA 原型挂载完成再探测 custom/default 顶栏，避免首帧误判为原生顶栏
        if (win && doc && ('previewReady' in win || doc.querySelector('#app'))) {
          await waitFor(
            () =>
              ('previewReady' in win
                ? win.previewReady === true
                : Boolean(doc.querySelector(surface.header + ', ' + surface.root))),
            3500
          ).catch(() => {});
        }
      } catch {
        // 忽略非同源异常
      }
      if (app.protoOpen) syncProtoPlayerChrome();
    };
    protoIframe.src = src;
  }

  function openProtoPlayer(startPageId = app.pageId) {
    if (!app.manifest || !app.viewingVersionId) return;
    const page = pageMap()[startPageId] || viewPages()[0];
    const hash = pageHash(page);
    app.protoOpen = true;
    app.protoStartHash = hash;
    app.protoHistory = [hash];
    protoPlayer.hidden = false;
    renderPlatformViewSwitch();
    $('#proto-task-title').textContent = app.manifest.title || '预览任务';
    $('#proto-page-label').textContent = `/ ${page?.label || '首页'}`;
    updateProtoHint();
    fitProtoPlayer();
    loadProtoPlayer(hash);
  }

  function closeProtoPlayer() {
    if (!app.protoOpen) return;
    app.protoOpen = false;
    protoPlayer.hidden = true;
    protoChromeMount.innerHTML = '';
    protoIframe.src = 'about:blank';
  }

  function ensureArtboardLoaded(pageId, { hash = '', scene = 'list', scroll = 0, forceReload = false } = {}) {
    const entry = app.artboards.get(pageId);
    if (!entry || !app.taskId || !app.viewingVersionId) return Promise.resolve();
    if (entry.ready && !forceReload && !hash && scene === 'list' && !scroll) return Promise.resolve();
    if (entry.loading && !forceReload && !hash && scene === 'list' && !scroll) return entry.promise;

    const gen = app.boardGeneration;
    const { w, h } = getViewport(app.device);
    const targetHash = hash || pageHash(entry.page);
    const stamp = forceReload ? Date.now() : app.artboardStamp;
    const src = `/api/tasks/${encodeURIComponent(app.taskId)}/versions/${encodeURIComponent(app.viewingVersionId)}/prototype.html?t=${stamp}${targetHash}`;

    entry.loading = true;
    entry.ready = false;
    entry.frameWrap.classList.add('scene-loading');

    let iframeEl = entry.iframe;
    if (!iframeEl) {
      iframeEl = document.createElement('iframe');
      iframeEl.title = entry.page.label || '交互原型预览';
      iframeEl.style.width = `${w}px`;
      iframeEl.style.height = `${h}px`;
      entry.frameWrap.insertBefore(iframeEl, entry.frameWrap.firstChild);
      entry.iframe = iframeEl;
    }

    const p = (async () => {
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('原型加载超时')), 12000);
          iframeEl.onload = () => {
            clearTimeout(timer);
            resolve();
          };
          iframeEl.src = src;
        });
        if (gen !== app.boardGeneration) return;

        if ('previewReady' in iframeEl.contentWindow || iframeEl.contentDocument?.querySelector('#app')) {
          await waitFor(() => iframeEl.contentWindow?.previewReady === true || iframeEl.contentDocument?.body?.children.length > 0, 5000).catch(() => {});
        }
        if (gen !== app.boardGeneration) return;

        entry.ready = true;
        entry.loaded = true;
        const placeholder = entry.frameWrap.querySelector('.artboard-placeholder');
        if (placeholder) placeholder.remove();

        expandArtboardToFullHeight(entry);
        // 图片和异步组件渲染完成后再校准一次高度
        setTimeout(() => {
          if (gen === app.boardGeneration) expandArtboardToFullHeight(entry);
        }, 220);

        bindArtboardIframe(entry, iframeEl);

        if (scene && scene !== 'list' && !(scene === 'detail' && targetHash.startsWith('#detail/'))) {
          await openScene(scene, pageId);
          expandArtboardToFullHeight(entry);
        }
        if (gen !== app.boardGeneration) return;
        if (scroll) iframeEl.contentWindow?.scrollTo(0, scroll);
        if (pageId === app.pageId) {
          app.sceneId = scene;
          app.observedHash = targetHash;
        }
        renderPins(pageId);
      } catch (error) {
        if (gen === app.boardGeneration && pageId === app.pageId) notify(error.message);
      } finally {
        entry.loading = false;
        entry.frameWrap.classList.remove('scene-loading');
      }
    })();

    entry.promise = p;
    return p;
  }

  function hydrateVisibleArtboards() {
    if (!app.artboards.size) return;
    const gen = app.boardGeneration;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    const margin = 320;
    const candidates = [];

    for (const entry of app.artboards.values()) {
      if (entry.loaded || entry.loading) continue;
      const b = entry.box;
      if (!b) continue;
      const sx1 = b.x * app.cam.zoom + app.cam.x;
      const sy1 = b.y * app.cam.zoom + app.cam.y;
      const sx2 = (b.x + b.w) * app.cam.zoom + app.cam.x;
      const sy2 = (b.y + b.h) * app.cam.zoom + app.cam.y;
      const visibleInView = sx2 >= -margin && sx1 <= cw + margin && sy2 >= -margin && sy1 <= ch + margin;
      if (visibleInView || entry.page.id === app.pageId) {
        const cx = (sx1 + sx2) / 2;
        const cy = (sy1 + sy2) / 2;
        const dist = entry.page.id === app.pageId ? -1 : Math.hypot(cx - cw / 2, cy - ch / 2);
        candidates.push({ entry, dist });
      }
    }

    if (!candidates.length) return;
    candidates.sort((a, b) => a.dist - b.dist);

    // 71 屏全览时分批柔和加载，优先可视中心与当前页，避免主线程卡顿
    const batch = candidates.slice(0, 6);
    for (const { entry } of batch) {
      ensureArtboardLoaded(entry.page.id);
    }
    if (candidates.length > batch.length) {
      clearTimeout(app.hydrateTimer);
      app.hydrateTimer = setTimeout(() => {
        if (gen === app.boardGeneration) hydrateVisibleArtboards();
      }, 120);
    }
  }

  function scheduleHydration() {
    clearTimeout(app.hydrateTimer);
    app.hydrateTimer = setTimeout(hydrateVisibleArtboards, 70);
  }

  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'amo-prototype-route') return;
    const matchedEntry = [...app.artboards.values()].find((entry) => entry.iframe?.contentWindow === event.source);
    if (!matchedEntry) return;
    const hash = String(event.data.hash || '');
    if (!hash.startsWith('#')) return;
    app.sceneId = hash.startsWith('#detail/') ? 'detail' : 'list';
    ensureArtboardLoaded(matchedEntry.page.id, { hash, scene: app.sceneId, forceReload: true });
  });

  function renderOrcaPill() {
    const pill = $('#orca-picker-btn');
    const label = $('#orca-session-label');
    const sid = app.manifest?.orcaSessionId || '';
    const matched = app.orcaSessions.find((s) => s.id === sid);
    pill.classList.remove('connected', 'warn');

    if (!app.orcaAvailable) {
      label.textContent = '会话离线';
      return;
    }
    if (matched) {
      pill.classList.add(matched.supportsDirectSend ? 'connected' : 'warn');
      label.textContent = `${matched.agent}`;
      return;
    }
    if (sid) {
      pill.classList.add('warn');
      label.textContent = `${sid.slice(0, 6)}…`;
      return;
    }
    label.textContent = '未绑定';
  }

  function renderDesignIndicators() {
    const doc = app.designDoc || { exists: false, filename: 'DESIGN.md' };
    $('#design-doc-dot').classList.toggle('ready', !!doc.exists);
    const btn = $('#open-design-doc');
    if (btn) {
      btn.title = doc.exists
        ? `查看 ${doc.filename || 'DESIGN.md'} 视觉规范（更新于 ${fmtTime(doc.updatedAt) || '本地文件'}）`
        : `查看 ${doc.filename || 'DESIGN.md'} 规范路径与创建模板（尚未创建）`;
    }
  }

  function renderSidebar() {
    if (!app.manifest) return;
    const m = { ...app.manifest, pages: viewPages() };
    $('#crumb-project').textContent = m.project || '本地任务';
    $('#crumb-task').textContent = m.title;
    $('#sidebar-title').textContent = m.title;
    const v = currentVersion();
    const isHistory = Boolean(v && v.id !== m.currentVersionId);
    const badgeClass = v?.status === 'confirmed' ? 'confirmed' : isHistory ? 'history' : '';
    const badgeText = v ? `${v.id} · ${v.status === 'confirmed' ? '已确认' : isHistory ? '历史' : '草稿'}` : '';
    const subText = v?.summary || v?.subtitle || m.subtitle || '页面与交互设计';
    const subEl = $('#sidebar-subtitle');
    subEl.innerHTML = badgeText
      ? `<span class="sidebar-ver-badge ${badgeClass}">${esc(badgeText)}</span><span class="sidebar-ver-summary">${esc(subText)}</span>`
      : `<span class="sidebar-ver-summary">${esc(subText)}</span>`;
    $('#task-switcher').title = `${m.title}${badgeText ? ` (${badgeText})` : ''}\n${subText}\n点击切换任务或查看全部历史版本`;
    $('#page-count').textContent = m.pages.length;
    $('#overview-count').textContent = m.pages.length;

    const query = ($('#page-search-input').value || '').trim();
    const notes = versionAnnotations();
    const filteredPages = m.pages.filter((p) => !query || p.label.includes(query) || (p.group && p.group.includes(query)));
    const hasGroups = !query && filteredPages.some((p) => p.group);
    const groupCounts = new Map();
    for (const p of filteredPages) {
      const g = p.group || '其他页面';
      groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
    }

    let lastGroup = null;
    const htmlParts = [];
    for (const p of filteredPages) {
      if (hasGroups && (p.group || '其他页面') !== lastGroup) {
        lastGroup = p.group || '其他页面';
        htmlParts.push(
          `<button class="tree-group-label" type="button" data-nav-group="${esc(lastGroup)}" title="点击在画布定位到「${esc(lastGroup)}」"><span>${esc(lastGroup)}</span><em>${groupCounts.get(lastGroup) || 0}</em></button>`
        );
      }
      const active = p.id === app.pageId;
      const pendingCount = notes.filter((n) => n.page === p.id && n.status === 'pending').length;
      const scenesHtml =
        active && Array.isArray(p.scenes) && p.scenes.length && !query
          ? `<div class="tree-children">${p.scenes
              .map(
                (s) =>
                  `<button class="tree-child ${s.id === app.sceneId ? 'current' : ''}" data-nav-page="${esc(p.id)}" data-nav-scene="${esc(s.id)}"><i></i>${esc(s.label)}</button>`
              )
              .join('')}</div>`
          : '';
      htmlParts.push(`
        <button class="tree-parent ${active ? 'current-page' : ''}" data-nav-page="${esc(p.id)}">
          ${icon(active && p.scenes?.length ? 'down' : 'chev')}
          <span>${esc(p.label)}</span>
          ${pendingCount ? `<span class="tiny-count">${pendingCount}</span>` : ''}
        </button>
        ${scenesHtml}
      `);
    }
    $('#page-tree').innerHTML = htmlParts.join('');

    const confirmed = m.versions.find((v) => v.status === 'confirmed');
    const refBtn = $('#open-reference');
    if (confirmed) {
      refBtn.innerHTML = `<div><b>${esc(confirmed.id)}</b><span>${fmtTime(confirmed.confirmedAt || confirmed.createdAt)}</span></div><small>查看已确认版本${icon('arrow')}</small>`;
      refBtn.disabled = false;
    } else {
      refBtn.innerHTML = '<div><b>暂无</b><span></span></div><small>尚未确认定稿</small>';
      refBtn.disabled = true;
    }
  }

  function renderBoard() {
    const m = app.manifest ? { ...app.manifest, pages: viewPages() } : null;
    if (!m || !app.viewingVersionId) return;

    app.boardGeneration += 1;
    clearTimeout(app.hydrateTimer);
    app.artboards.clear();
    app.sectionBoxes.clear();
    clearTarget();

    const { w, h } = getViewport(app.device);
    $('#viewport-label').textContent = `${w} × ${h}`;
    syncFoldToggle();
    renderPlatformViewSwitch();

    const groups = [...new Set(m.pages.map((p) => p.group).filter(Boolean))];
    const sections = [];
    if (groups.length > 0) {
      for (const g of groups) {
        const items = m.pages.filter((p) => p.group === g);
        if (items.length) sections.push({ title: g, items });
      }
      const ungrouped = m.pages.filter((p) => !p.group);
      if (ungrouped.length) sections.push({ title: '其他页面', items: ungrouped });
    } else {
      sections.push({ title: '', items: m.pages });
    }

    const maxGroupSize = Math.max(1, ...sections.map((s) => s.items.length));
    const maxCols = w <= 500 ? Math.min(8, maxGroupSize) : Math.min(3, maxGroupSize);
    const gridMaxW = maxCols * w + (maxCols - 1) * 36;
    const notes = versionAnnotations();

    let globalIdx = 0;
    world.innerHTML = sections
      .map((sec) => {
        const cardsHtml = sec.items
          .map((p) => {
            globalIdx += 1;
            const targetHash = pageHash(p);
            const pendingCount = notes.filter((n) => n.page === p.id && n.status === 'pending').length;
            return `
              <article class="artboard ${p.id === app.pageId ? 'active-artboard' : ''}" data-page-id="${esc(p.id)}" style="width:${w}px">
                <header class="artboard-head" data-artboard-head="${esc(p.id)}" title="点击选中，双击放大聚焦 1:1">
                  <span class="ov-index">${String(globalIdx).padStart(2, '0')}</span>
                  <b title="${esc(p.label)}">${esc(p.label)}</b>
                  ${pendingCount ? `<span class="artboard-note-badge">${pendingCount}</span>` : ''}
                  <span class="artboard-size">${w} × ${h}</span>
                </header>
                <div class="artboard-frame" style="width:${w}px;height:${h}px">
                  <div class="artboard-placeholder">
                    <b>${esc(p.label)}</b>
                    <small>${targetHash ? esc(targetHash) : '进入可视区自动加载'}</small>
                  </div>
                  <div class="artboard-canvas-shield" data-artboard-shield="${esc(p.id)}"></div>
                  <div class="selection-box">
                    <span class="selection-number">＋</span>
                    <div class="selection-label">已选中</div>
                  </div>
                  <div class="pin-layer"></div>
                </div>
              </article>
            `;
          })
          .join('');
        const secCols = Math.min(maxCols, sec.items.length);
        const secW = secCols * w + Math.max(0, secCols - 1) * 36;
        return `
          <section class="canvas-section" ${sec.title ? `data-group="${esc(sec.title)}"` : ''}>
            ${sec.title ? `<h3 class="canvas-section-title">${esc(sec.title)}<span>${sec.items.length} 屏</span></h3>` : ''}
            <div class="canvas-grid" style="width:${secW}px">${cardsHtml}</div>
          </section>
        `;
      })
      .join('');

    for (const p of m.pages) {
      const el = world.querySelector(`.artboard[data-page-id="${CSS.escape(p.id)}"]`);
      if (!el) continue;
      app.artboards.set(p.id, {
        page: p,
        el,
        frameWrap: el.querySelector('.artboard-frame'),
        iframe: null,
        loaded: false,
        loading: false,
        ready: false,
        promise: null,
        box: null
      });
    }

    measureBoardGeometry();
  }

  function renderChrome() {
    const m = app.manifest ? { ...app.manifest, pages: viewPages() } : null;
    const v = currentVersion();
    if (!m || !v) return;
    renderDesignIndicators();
    renderSidebar();
    renderOrcaPill();

    const pendingTotal = versionAnnotations().filter((n) => n.status === 'pending').length;
    const drawerBadge = $('#drawer-note-badge');
    drawerBadge.hidden = !pendingTotal;
    drawerBadge.textContent = pendingTotal;

    $('#status-right').textContent = m.updatedAt ? `更新于 ${fmtTime(m.updatedAt)}` : '';

    const returnBtn = $('#return-draft');
    returnBtn.hidden = app.viewingVersionId === m.currentVersionId;
    returnBtn.textContent = m.currentVersionId ? `返回当前草稿 (${m.currentVersionId})` : '返回当前草稿';
    const otherVersion = m.versions.find((item) => item.id !== app.viewingVersionId);
    $('#compare').disabled = !otherVersion;
    $('#compare').innerHTML = `${icon('panels')}版本对比`;

    const cur = m.versions.find((item) => item.id === m.currentVersionId);
    $('#confirm').innerHTML = isEditable()
      ? `确认这一版${icon('check')}`
      : app.viewingVersionId !== m.currentVersionId && cur?.status === 'draft'
        ? `返回当前草稿${icon('arrow')}`
        : `基于此版新建草稿${icon('arrow')}`;

    $$('[data-mode="annotate"]').forEach((b) => (b.disabled = !isEditable()));
    $('#comment-input').disabled = !isEditable();
    $('#add-note').disabled = !isEditable();
    setMode(app.mode);
    studio.refresh();
  }

  function renderDiscussion() {
    $('#round-count').textContent = app.rounds.length;
    const select = $('#round-select');
    const options = [`<option value="__new__">＋ 新建修改讨论</option>`];
    for (const r of [...app.rounds].reverse()) {
      const statusText = {
        draft: '草稿',
        thinking: 'AI 思考中…',
        proposed: '待确认方案',
        applying: '生成新版中…',
        applied: r.resultVersionId ? `已生成 ${r.resultVersionId}` : '已应用',
        error: '需重试/同步'
      }[r.status] || r.status;
      options.push(`<option value="${esc(r.id)}">第 ${r.number} 轮 (${esc(r.versionId)}) · ${statusText}</option>`);
    }
    select.innerHTML = options.join('');
    if (app.activeRoundId !== '__new__' && !app.rounds.some((r) => r.id === app.activeRoundId)) {
      app.activeRoundId = '__new__';
    }
    select.value = app.activeRoundId;

    const round = activeRound();
    const body = $('#discussion-body');
    const newComposer = $('#composer-new-round');
    const activeComposer = $('#composer-active-round');
    $('#sync-round-btn').disabled = !round;

    const pendingNotes = versionAnnotations().filter((n) => n.status === 'pending');

    if (!round) {
      newComposer.hidden = false;
      activeComposer.hidden = true;
      $('#page-note-label').textContent = `整页 / 布局想法 · ${pageLabel(app.pageId)}`;
      $('#attached-strip').innerHTML = pendingNotes.length
        ? `<span class="attached-pill">将自动附带 ${pendingNotes.length} 条待处理局部标注</span>` +
          pendingNotes.slice(0, 4).map((n) => `<span class="attached-pill">#${n.number} ${esc(n.title.slice(0, 12))}</span>`).join('')
        : '';

      const disabled = !isEditable() || app.busySending;
      $('#page-note-input').disabled = !isEditable();
      $('#btn-ask-proposal').disabled = disabled;
      $('#btn-direct-apply').disabled = disabled;

      body.innerHTML = `
        <div class="empty-discuss">
          ${icon('spark')}
          <b>先让 AI 出方案，确认后再改预览</b>
          <p>在下方直接写整页布局或交互想法，也可以切到「点选标注」圈出具体位置。发送后 AI 会先把修改思路回复到这里，你满意后再一键生成新版。</p>
        </div>
      `;
      return;
    }

    newComposer.hidden = true;
    activeComposer.hidden = false;

    const statusCopy = {
      thinking: 'AI 正在思考修改方案，稍后会自动同步回复…',
      proposed: 'AI 已给出修改方案：可继续追问微调，或直接点击「认可方案，生成新版」',
      applying: 'AI 正在按确认方案修改原型并发布新版本…',
      applied: round.resultVersionId ? `本轮修改已完成，已生成新版本 ${round.resultVersionId}` : '本轮修改已应用',
      error: round.orca?.error || '连接异常：可点击右上角刷新同步，或复制指令发给会话'
    }[round.status] || '讨论进行中';

    const attachedHtml = round.annotations?.length
      ? `<div class="round-attached-notes">${round.annotations
          .map(
            (n) =>
              `<button class="round-note-chip" data-jump-note="${esc(n.id)}"><span class="num">#${n.number}</span><span>${esc(n.title)}：${esc(n.text)}</span></button>`
          )
          .join('')}</div>`
      : '';

    const messagesHtml = (round.messages || [])
      .map((m, idx) => {
        const who = m.role === 'assistant' ? 'AI 方案与回复' : m.role === 'user' ? '你' : '系统状态';
        const kindLabel =
          {
            request: '本轮想法',
            proposal: '修改方案',
            followup: '追问补充',
            approve: '认可执行',
            result: '执行结果',
            error: '提示'
          }[m.kind] || '';
        return `
          <article class="msg-card ${esc(m.role)}">
            <div class="msg-head">
              <div><b>${who}</b>${kindLabel ? `<span class="msg-tag">${kindLabel}</span>` : ''}</div>
              <span>${fmtTime(m.createdAt)}</span>
            </div>
            <div class="msg-body">${renderRichText(m.text)}</div>
            ${idx === 0 && m.role === 'user' ? attachedHtml : ''}
          </article>
        `;
      })
      .join('');

    body.innerHTML = `
      <div class="round-status-banner ${esc(round.status)}">
        <span>${esc(statusCopy)}</span>
        ${round.resultVersionId ? `<button class="small-button" data-open-version="${esc(round.resultVersionId)}">查看 ${esc(round.resultVersionId)}</button>` : ''}
      </div>
      ${messagesHtml}
    `;
    body.scrollTop = body.scrollHeight;

    const locked = app.busySending || round.status === 'thinking' || round.status === 'applying' || round.status === 'applied';
    $('#followup-input').disabled = locked;
    $('#btn-send-followup').disabled = locked;
    $('#btn-approve-apply').disabled = locked;
  }

  function renderAnnotations() {
    const notes = versionAnnotations();
    const scoped = notes.filter((n) => app.allPages || n.page === app.pageId);
    const pendingCount = scoped.filter((n) => n.status === 'pending').length;
    const resolvedCount = scoped.filter((n) => n.status === 'resolved').length;
    const filtered = scoped.filter((n) => n.status === app.noteFilter);

    $('#note-count').textContent = notes.filter((n) => n.status === 'pending').length;
    $('#filter-pending-count').textContent = pendingCount;
    $('#filter-resolved-count').textContent = resolvedCount;
    $('#toggle-all-pages').textContent = app.allPages ? '全部页面' : '当前页';
    $$('[data-filter]').forEach((b) => b.classList.toggle('active', b.dataset.filter === app.noteFilter));

    const list = $('#thread-list');
    if (!filtered.length) {
      list.innerHTML = `
        <div class="empty-notes">
          ${icon('comment')}
          <b>${app.noteFilter === 'resolved' ? '暂无已解决标注' : '当前页面暂无待处理局部标注'}</b>
          <p>${isEditable() ? '如果是整页布局调整，可直接切回「方案讨论」输入；需要精确指代某个按钮或区域时，点下方开始标注。' : '确认版的标注已固定。'}</p>
          ${isEditable() ? '<button class="small-button" id="empty-start-annotate">点选画面元素</button>' : ''}
        </div>
      `;
    } else {
      list.innerHTML = filtered
        .map(
          (n) => `
          <article class="thread ${n.id === app.selectedNoteId ? 'chosen' : ''}" data-status="${esc(n.status)}">
            <button class="thread-content" data-select-note="${esc(n.id)}">
              <div class="thread-top">
                <span class="number">${n.number}</span>
                <b>${esc(n.title)}</b>
                <span class="device-label">${n.device === 'mobile' ? '手机' : '电脑'}</span>
              </div>
              <p class="thread-text">${esc(n.text)}</p>
              <div class="thread-foot">
                <span>${esc(pageLabel(n.page))} · ${fmtTime(n.createdAt)}</span>
                <span>${n.status === 'resolved' ? '已解决' : '待处理'}</span>
              </div>
            </button>
            ${
              isEditable()
                ? `<div class="thread-controls">
                    <button data-note-action="toggle" data-id="${esc(n.id)}">${n.status === 'resolved' ? '重新打开' : '标记已解决'}</button>
                    <button data-note-action="edit" data-id="${esc(n.id)}">编辑</button>
                    <button class="delete-note" data-note-action="delete" data-id="${esc(n.id)}">删除</button>
                  </div>`
                : ''
            }
          </article>
        `
        )
        .join('');
    }
    renderPins();
    renderDiscussion();
  }

  async function selectNote(noteId) {
    const note = app.annotations.find((n) => n.id === noteId);
    if (!note) return;
    app.selectedNoteId = noteId;
    app.pageId = note.page;
    app.sceneId = note.scene || 'list';
    app.noteFilter = note.status;
    setDevice(note.device, { keepCamera: true });
    activatePage(note.page, { focus: true, forceZoom: true });
    renderAnnotations();
    await ensureArtboardLoaded(note.page, {
      hash: note.hash || '',
      scene: app.sceneId,
      scroll: note.scroll || 0,
      forceReload: Boolean(note.hash || (app.sceneId && app.sceneId !== 'list'))
    });
    const target = locate(note, note.page);
    if (target) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((r) => requestAnimationFrame(r));
      app.pickedEl = target;
      app.pickedPageId = note.page;
      highlight(target, note.number, note.title, note.page);
    } else {
      notify('原元素在当前视图暂不可见，可操作页面展开对应状态后再定位');
    }
  }

  async function addAnnotationAction() {
    if (!isEditable()) return;
    const text = $('#comment-input').value.trim();
    if (!text) {
      $('#feedback-compose').classList.add('has-error');
      notify('请填写标注说明');
      return;
    }
    try {
      const payload = {
        versionId: app.viewingVersionId,
        page: app.pageId,
        scene: app.pendingAnchor?.scene || actualScene(),
        device: app.device,
        title: app.pendingAnchor?.title || `${pageLabel(app.pageId)} 局部说明`,
        text,
        selector: app.pendingAnchor?.selector || '',
        selectedText: app.pendingAnchor?.selectedText || '',
        hash: app.pendingAnchor?.hash || currentHash(),
        scroll: app.pendingAnchor?.scroll || getActiveFrame()?.contentWindow?.scrollY || 0,
        rect: app.pendingAnchor?.rect || null
      };
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/annotations`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      app.annotations.push(res.note);
      app.selectedNoteId = res.note.id;
      app.noteFilter = 'pending';
      $('#comment-input').value = '';
      $('#feedback-compose').classList.remove('has-error');
      renderAnnotations();
      renderSidebar();
      if (app.pickedEl) highlight(app.pickedEl, res.note.number, res.note.title, app.pickedPageId || app.pageId);
      notify(`已保存标注 #${res.note.number}（将随下一轮方案讨论一并发给 AI）`);
    } catch (error) {
      notify(error.message);
    }
  }

  async function sendRoundAction(action) {
    if (app.busySending) return;
    const round = activeRound();
    const body = {
      action,
      versionId: app.viewingVersionId,
      page: app.pageId,
      scene: app.sceneId,
      device: app.device,
      orcaSessionId: app.manifest?.orcaSessionId || ''
    };

    if (action === 'proposal' || action === 'direct_apply') {
      const pageNote = $('#page-note-input').value.trim();
      const pendingIds = versionAnnotations().filter((n) => n.status === 'pending').map((n) => n.id);
      if (!pageNote && !pendingIds.length) {
        notify('请先写下整页调整想法，或至少添加 1 条局部标注');
        $('#page-note-input').focus();
        return;
      }
      body.pageNote = pageNote;
      body.annotationIds = pendingIds;
    } else if (action === 'followup') {
      const text = $('#followup-input').value.trim();
      if (!text) {
        notify('请输入追问或方案调整意见');
        $('#followup-input').focus();
        return;
      }
      body.roundId = round.id;
      body.followUpText = text;
    } else if (action === 'approve') {
      body.roundId = round.id;
      body.followUpText = $('#followup-input').value.trim();
    }

    app.busySending = true;
    renderDiscussion();
    try {
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/rounds/send`, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      app.lastFallbackPrompt = res.fallbackPrompt || '';
      const idx = app.rounds.findIndex((r) => r.id === res.round.id);
      if (idx >= 0) app.rounds[idx] = res.round;
      else app.rounds.push(res.round);
      app.activeRoundId = res.round.id;
      if (action === 'proposal' || action === 'direct_apply') $('#page-note-input').value = '';
      if (action === 'followup' || action === 'approve') $('#followup-input').value = '';
      renderDiscussion();
      if (res.dispatched) {
        notify(action === 'approve' || action === 'direct_apply' ? '已发给当前 Orca 会话，AI 正在生成新版…' : '已发给当前 Orca 会话，AI 正在思考修改方案…');
      } else {
        notify(res.error || '已落盘到本地文件，可点击「复制本轮指令」发给会话');
      }
    } catch (error) {
      notify(error.message);
    } finally {
      app.busySending = false;
      renderDiscussion();
    }
  }

  async function syncActiveRound() {
    const round = activeRound();
    if (!round) return;
    try {
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/rounds/${encodeURIComponent(round.id)}/sync`, {
        method: 'POST',
        body: '{}'
      });
      const idx = app.rounds.findIndex((r) => r.id === res.round.id);
      if (idx >= 0) app.rounds[idx] = res.round;
      renderDiscussion();
      notify('已同步 Orca 最新回复');
    } catch (error) {
      notify(error.message);
    }
  }

  function showDialog(title, bodyHtml, footerHtml = '', dialogClass = '') {
    if (dialog.open) dialog.close();
    dialog.className = dialogClass === true ? 'compare-dialog' : String(dialogClass || '');
    dialog.innerHTML = `
      <header class="dialog-header">
        <h2 id="dialog-title">${esc(title)}</h2>
        <button class="close-dialog" aria-label="关闭">×</button>
      </header>
      ${bodyHtml}
      <footer class="dialog-footer">${footerHtml || '<button class="button" data-close-dialog>关闭</button>'}</footer>
    `;
    dialog.querySelector('.close-dialog').onclick = () => dialog.close();
    dialog.querySelectorAll('[data-close-dialog]').forEach((b) => (b.onclick = () => dialog.close()));
    dialog.showModal();
  }

  function decorateInlineTokens(escapedLine) {
    return escapedLine
      .replace(/`([^`\n]+)`/g, (_, code) => {
        const hex = code.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
        return hex
          ? `<span class="color-swatch" style="background:${code}"></span><code>${code}</code>`
          : `<code>${code}</code>`;
      })
      .replace(/(^|[\s(])(#[0-9a-fA-F]{6})\b/g, '$1<span class="color-swatch" style="background:$2"></span><code>$2</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }

  function renderDesignContentHtml(raw) {
    let body = String(raw || '');
    let tokenGridHtml = '';
    const fmMatch = body.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (fmMatch) {
      body = body.slice(fmMatch[0].length);
      const pairs = fmMatch[1]
        .split(/\r?\n/)
        .map((line) => line.match(/^\s*([a-zA-Z0-9_.-]+)\s*:\s*(.+?)\s*$/))
        .filter(Boolean);
      if (pairs.length) {
        tokenGridHtml = `<div class="token-grid">${pairs
          .map(([, k, rawVal]) => {
            const val = rawVal.replace(/^['"]|['"]$/g, '');
            const isHex = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(val);
            return `<div class="token-item"><small>${esc(k)}</small><b>${isHex ? `<span class="color-swatch" style="background:${esc(val)}"></span>` : ''}${esc(val)}</b></div>`;
          })
          .join('')}</div>`;
      }
    }

    const lines = body.split(/\r?\n/);
    const out = [];
    let inCode = false;
    let codeBuf = [];
    let inList = false;

    const closeList = () => {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
    };

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        closeList();
        if (!inCode) {
          inCode = true;
          codeBuf = [];
        } else {
          out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
          inCode = false;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }
      if (trimmed.startsWith('### ')) {
        closeList();
        out.push(`<h3>${decorateInlineTokens(esc(trimmed.slice(4)))}</h3>`);
      } else if (trimmed.startsWith('## ')) {
        closeList();
        out.push(`<h2>${decorateInlineTokens(esc(trimmed.slice(3)))}</h2>`);
      } else if (trimmed.startsWith('# ')) {
        closeList();
        out.push(`<h1>${decorateInlineTokens(esc(trimmed.slice(2)))}</h1>`);
      } else if (/^[-*]\s+/.test(trimmed)) {
        if (!inList) {
          out.push('<ul>');
          inList = true;
        }
        out.push(`<li>${decorateInlineTokens(esc(trimmed.replace(/^[-*]\s+/, '')))}</li>`);
      } else {
        closeList();
        out.push(`<p>${decorateInlineTokens(esc(trimmed))}</p>`);
      }
    }
    closeList();
    if (inCode && codeBuf.length) out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);

    return `${tokenGridHtml}<div class="design-markdown">${out.join('')}</div>`;
  }

  async function openDesignDoc() {
    if (!app.taskId) return;
    try {
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/design`);
      const doc = res.designDoc;
      app.designDoc = doc;
      renderDesignIndicators();

      const bodyHtml = doc.exists
        ? `<div class="dialog-body">
            <div class="design-meta-bar">
              <span>文件路径：<code>${esc(doc.path)}</code></span>
              <span>更新于 ${fmtTime(doc.updatedAt) || '刚刚'}</span>
            </div>
            ${renderDesignContentHtml(doc.content)}
          </div>`
        : `<div class="dialog-body">
            <div class="design-meta-bar">
              <span>约定路径：<code>${esc(doc.path)}</code></span>
              <span>尚未创建</span>
            </div>
            <p>可在任务目录下创建 <code>DESIGN.md</code> 统一约束多页面视觉风格（定稿时会自动快照归档到 <code>confirmed/&lt;版本&gt;/DESIGN.md</code>）：</p>
            <pre class="fallback-pre">---
primary: "#2B5CD9"
accent: "#F07A3F"
bgPage: "#F6F8FB"
radiusCard: "24rpx"
---
# 视觉气质与克制原则
- 保持充足留白与清晰字阶对比，单屏主强调色不超过 1 处
- 禁止高饱和廉价渐变、杂乱装饰图标与多层厚重阴影</pre>
          </div>`;

      const footerHtml = `
        <button class="button" id="copy-design-path">复制规范路径</button>
        ${doc.exists ? '<button class="button" id="copy-design-content">复制全文</button>' : ''}
        <button class="button primary" data-close-dialog>关闭</button>
      `;
      showDialog(`设计规范 · ${doc.filename || 'DESIGN.md'}`, bodyHtml, footerHtml, 'design-doc-dialog');

      $('#copy-design-path').onclick = async () => {
        await navigator.clipboard.writeText(doc.path);
        notify('已复制 DESIGN.md 文件路径');
      };
      const copyContentBtn = $('#copy-design-content');
      if (copyContentBtn) {
        copyContentBtn.onclick = async () => {
          await navigator.clipboard.writeText(doc.content || '');
          notify('已复制 DESIGN.md 全文');
        };
      }
    } catch (error) {
      notify(error.message);
    }
  }

  async function copyContextAction() {
    if (!app.manifest) return;
    const selection = studio.selection();
    const activeId = selection?.id || app.pageId;
    const { w, h } = selection || getViewport(app.device);
    const v = currentVersion();
    const p = pageMap()[activeId];
    const hash = pageHash(p || { id:activeId });
    const lines = [
      `预览任务：${app.manifest.title} (${app.taskId})`,
      `当前画面：${pageLabel(activeId)}${hash ? ' ' + hash : ''}（共 ${viewPages().length} 屏 · 缩放 ${Math.round((selection?.zoom || app.cam.zoom) * 100)}%）· ${surfaceLabel()} (${w}×${h}) · 版本 ${v?.id || app.viewingVersionId}`,
      `任务目录：${app.taskDir}`,
      `版本 HTML：${app.taskDir}/versions/${v?.id || app.viewingVersionId}/index.html`,
      app.designDoc?.path ? `设计规范：${app.designDoc.path}${app.designDoc.exists ? '' : '（待创建）'}` : ''
    ].filter(Boolean);
    if (studio.context()) lines.push(studio.context());
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制当前预览上下文，可直接粘贴到对话中');
    } catch {
      showDialog('当前预览上下文', `<div class="dialog-body"><pre class="fallback-pre">${esc(text)}</pre></div>`);
    }
  }

  async function openOrcaPicker() {
    await refreshOrcaSessions();
    const currentSid = app.manifest?.orcaSessionId || '';
    const rows = app.orcaSessions.length
      ? app.orcaSessions
          .slice(0, 25)
          .map(
            (s) => `
            <div class="list-row clickable ${s.id === currentSid ? 'active' : ''}" data-pick-session="${esc(s.id)}">
              <div class="list-meta">
                <b>${esc(s.title)}</b>
                <small>${esc(s.agent)} · ${s.supportsDirectSend ? 'Chat 直连' : '终端模式'} · ${esc(s.repo || '未知仓库')}${s.workspace ? ' / ' + esc(s.workspace) : ''}</small>
              </div>
              <span class="badge ${s.supportsDirectSend ? (s.state === 'working' ? 'orange' : 'green') : ''}">
                ${s.id === currentSid ? '当前绑定' : s.supportsDirectSend ? (s.state === 'working' ? '运行中' : '可直连') : '仅兜底'}
              </span>
            </div>
          `
          )
          .join('')
      : `<p>${esc(app.orcaReason || '未发现运行中的 Orca 会话')}</p>`;

    showDialog(
      '绑定 Orca 会话',
      `<div class="dialog-body"><p>选择你在 Orca 中正在聊天的会话（Chat 模式支持免复制直接交互，共享全部历史上下文）。</p>${rows}</div>`,
      `<button class="button" id="unbind-session">解除绑定</button><button class="button" data-close-dialog>关闭</button>`
    );

    dialog.querySelectorAll('[data-pick-session]').forEach((el) => {
      el.onclick = async () => {
        try {
          const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ orcaSessionId: el.dataset.pickSession })
          });
          app.manifest = res.manifest;
          renderOrcaPill();
          dialog.close();
          notify('已更新绑定的 Orca 会话');
        } catch (error) {
          notify(error.message);
        }
      };
    });
    $('#unbind-session').onclick = async () => {
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ orcaSessionId: '' })
      });
      app.manifest = res.manifest;
      renderOrcaPill();
      dialog.close();
      notify('已解除 Orca 会话绑定');
    };
  }

  async function openTaskSwitcher() {
    showDialog('切换工作台任务', '<div class="dialog-body task-switch-body" aria-live="polite">正在读取任务记录…</div>', '', 'task-switch-dialog');
    const body = dialog.querySelector('.task-switch-body');
    try {
      // 每次打开读取最新记录；关闭或换弹窗后，迟到的请求不能覆盖新界面。
      const res = await api('/api/tasks');
      if (!dialog.open || !body.isConnected) return;
      app.tasks = res.tasks || [];
      const count = app.tasks.reduce((sum, t) => sum + t.versionCount, 0);
      body.innerHTML = `<div class="task-switch-overview"><span>${app.tasks.length} 个任务 · ${count} 个版本</span><span>最近更新在前</span></div>` + app.tasks.map((t) => {
        const isCurrent = t.id === app.taskId;
        const versions = t.versions.map((v) => {
          const isViewing = isCurrent && v.id === app.viewingVersionId;
          return `<div class="task-version-row ${isViewing ? 'active' : ''}">
            <div class="list-meta">
              <b>${esc(v.id)}${v.id === t.currentVersionId ? ' · 最新' : ''}${isViewing ? ' · 正在查看' : ''}</b>
              ${v.summary ? `<p class="task-version-summary">${esc(v.summary)}</p>` : ''}
              <small>${fmtTime(v.createdAt) || '时间未记录'} · ${v.status === 'confirmed' ? '已确认' : '草稿'}</small>
            </div>
            <button class="small-button" data-switch-task="${esc(t.id)}" data-switch-version="${esc(v.id)}" aria-label="查看${esc(t.title)} ${esc(v.id)}">查看</button>
          </div>`;
        }).join('');
        return `<details class="task-switch-group ${isCurrent ? 'is-current' : ''}" data-task-group="${esc(t.id)}" ${isCurrent ? 'open' : ''}>
          <summary class="task-switch-heading">
            <span class="task-switch-chevron" aria-hidden="true">›</span>
            <span class="list-meta">
              <b>${esc(t.title)}</b>
              <small>更新于 ${fmtTime(t.updatedAt) || '时间未记录'} · ${t.versionCount} 个版本${isCurrent ? ' · 当前任务' : ''}</small>
              <small class="task-switch-path" title="${esc(t.taskDir)}">${esc(t.project || '本地任务')} · ${esc(t.taskDir)}</small>
            </span>
            <span class="badge ${t.confirmedVersionId ? 'green' : ''}">${esc(t.currentVersionId || '—')}</span>
          </summary>
          <div class="task-switch-versions">${versions || '<p class="task-version-empty">暂无可用版本</p>'}</div>
        </details>`;
      }).join('');
      body.querySelectorAll('[data-switch-task]').forEach((button) => {
        button.onclick = async () => {
          button.disabled = true;
          try {
            const nextId = button.dataset.switchTask;
            await loadTask(nextId, { forceVersionId: button.dataset.switchVersion });
            const params = new URLSearchParams(location.search);
            params.set('task', app.taskId);
            history.replaceState(null, '', `/?${params}`);
            if (body.isConnected) dialog.close();
          } catch (error) {
            notify(error.message);
          } finally {
            button.disabled = false;
          }
        };
      });
    } catch (error) {
      if (!dialog.open || !body.isConnected) return;
      body.innerHTML = `<p>读取任务失败：${esc(error.message)}</p><button class="button" data-retry-tasks>重试</button>`;
      body.querySelector('[data-retry-tasks]').onclick = openTaskSwitcher;
    }
  }

  function openVersionHistory() {
    const rows = (app.manifest?.versions || [])
      .map(
        (v) => `
        <div class="list-row ${v.id === app.viewingVersionId ? 'active' : ''}">
          <div class="list-meta">
            <b>${esc(v.id)} ${v.summary ? '· ' + esc(v.summary) : ''}</b>
            <small>${fmtTime(v.confirmedAt || v.createdAt)}${v.origin ? ' · 基于 ' + esc(v.origin) : ''}</small>
          </div>
          <span class="badge ${v.status === 'confirmed' ? 'green' : ''}">${v.status === 'confirmed' ? '已确认' : '草稿'}</span>
          <button class="small-button" data-view-ver="${esc(v.id)}">查看</button>
          <a class="small-button" style="text-decoration:none" href="/api/tasks/${encodeURIComponent(app.taskId)}/versions/${encodeURIComponent(v.id)}/prototype.html?download=1">导出 HTML</a>
        </div>
      `
      )
      .join('');
    showDialog('版本记录', `<div class="dialog-body">${rows}${studio.history()}</div>`);
    dialog.querySelectorAll('[data-view-ver]').forEach((b) => {
      b.onclick = () => {
        dialog.close();
        switchVersion(b.dataset.viewVer);
      };
    });
  }

  function openCompare() {
    const versions = app.manifest?.versions || [];
    const vCur = currentVersion();
    const vOther = versions.find((v) => v.id !== vCur?.id);
    if (!vCur || !vOther) {
      notify('至少需要两个版本才能并排对比');
      return;
    }

    let leftId = vOther.id;
    let rightId = vCur.id;
    let cmpDevice = app.device;

    const buildOptions = (selectedId) =>
      versions
        .map((v) => `<option value="${esc(v.id)}" ${v.id === selectedId ? 'selected' : ''}>${esc(v.id)}${v.summary ? ' · ' + esc(v.summary.slice(0, 18)) : ''}</option>`)
        .join('');

    showDialog(
      '历史版本并排对比',
      `<div class="dialog-body">
        <div class="compare-toolbar">
          <span>左侧基准：</span>
          <select id="cmp-left-ver">${buildOptions(leftId)}</select>
          <span>右侧对比：</span>
          <select id="cmp-right-ver">${buildOptions(rightId)}</select>
          ${
            app.platform === 'web'
              ? `<div class="device-switch" style="margin-left:auto">
                  <button type="button" data-cmp-device="desktop" class="${cmpDevice === 'desktop' ? 'selected' : ''}">电脑</button>
                  <button type="button" data-cmp-device="mobile" class="${cmpDevice === 'mobile' ? 'selected' : ''}">手机</button>
                </div>`
              : ''
          }
        </div>
        <div class="compare-grid">
          <section>
            <div class="compare-label" id="cmp-left-label"></div>
            <div class="compare-frame" id="cmp-left-box"><iframe title="左侧对比版本"></iframe></div>
          </section>
          <section>
            <div class="compare-label" id="cmp-right-label"></div>
            <div class="compare-frame" id="cmp-right-box"><iframe title="右侧对比版本"></iframe></div>
          </section>
        </div>
      </div>`,
      '<button class="button" data-close-dialog>返回预览</button>',
      'compare-dialog'
    );

    const hash = pageHash(pageMap()[app.pageId] || { id:app.pageId });
    const refreshCompareFrames = () => {
      const { w, h } = getViewport(cmpDevice);
      const maxColW = cmpDevice === 'mobile' ? 400 : 590;
      const maxColH = Math.max(420, window.innerHeight - 250);
      const s = Math.min(maxColW / w, maxColH / h, 1);
      const boxW = Math.round(w * s);
      const boxH = Math.round(h * s);

      [
        ['#cmp-left-box', '#cmp-left-label', leftId],
        ['#cmp-right-box', '#cmp-right-label', rightId]
      ].forEach(([boxSel, labelSel, verId]) => {
        const verObj = versions.find((v) => v.id === verId);
        dialog.querySelector(labelSel).innerHTML = `<b>${esc(verId)}</b><span>${esc(verObj?.summary || (verObj?.status === 'confirmed' ? '已确认' : '草稿'))}</span>`;
        const box = dialog.querySelector(boxSel);
        const f = box.querySelector('iframe');
        box.style.width = `${boxW}px`;
        box.style.height = `${boxH}px`;
        f.style.width = `${w}px`;
        f.style.height = `${h}px`;
        f.style.transform = `scale(${s})`;
        const pages = verObj?.pages || app.manifest.pages;
        if (!pages.some(p => p.id === app.pageId)) {
          f.removeAttribute('src');
          f.setAttribute('data-loaded-src', '');
          f.srcdoc = `<html lang="zh-CN"><body style="margin:0;padding:28px;font:14px/1.7 -apple-system,sans-serif;color:#8590a6">${esc(verId)} 未包含「${esc(pageLabel(app.pageId))}」页面。</body></html>`;
          return;
        }
        f.removeAttribute('srcdoc');
        const nextSrc = `/api/tasks/${encodeURIComponent(app.taskId)}/versions/${encodeURIComponent(verId)}/prototype.html${hash}`;
        if (f.getAttribute('data-loaded-src') !== nextSrc) {
          f.setAttribute('data-loaded-src', nextSrc);
          f.src = nextSrc;
        }
      });
    };

    $('#cmp-left-ver').onchange = (e) => {
      leftId = e.target.value;
      refreshCompareFrames();
    };
    $('#cmp-right-ver').onchange = (e) => {
      rightId = e.target.value;
      refreshCompareFrames();
    };
    dialog.querySelectorAll('[data-cmp-device]').forEach((btn) => {
      btn.onclick = () => {
        cmpDevice = btn.dataset.cmpDevice;
        dialog.querySelectorAll('[data-cmp-device]').forEach((b) => b.classList.toggle('selected', b.dataset.cmpDevice === cmpDevice));
        refreshCompareFrames();
      };
    });

    refreshCompareFrames();
  }

  async function confirmOrCreateDraft() {
    const m = app.manifest;
    if (!m) return;
    if (!isEditable()) {
      const cur = m.versions.find((v) => v.id === m.currentVersionId);
      if (app.viewingVersionId !== m.currentVersionId && cur?.status === 'draft') {
        switchVersion(m.currentVersionId);
        return;
      }
      try {
        const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/drafts`, {
          method: 'POST',
          body: JSON.stringify({ baseVersionId: app.viewingVersionId })
        });
        await loadTask(app.taskId, { forceVersionId: res.version.id });
        notify(`已创建新草稿 ${res.version.id}`);
      } catch (error) {
        notify(error.message);
      }
      return;
    }

    const pending = versionAnnotations().filter((n) => n.status === 'pending').length;
    showDialog(
      `确认定稿 ${app.viewingVersionId}？`,
      `<div class="dialog-body">
        <p>${esc(m.title)} · ${esc(app.viewingVersionId)}</p>
        <div class="confirm-list">
          <div>${icon('check')}将当前原型 HTML 冻结写入 confirmed/${esc(app.viewingVersionId)}/</div>
          <div>${icon('check')}自动汇总方案讨论记录与标注清单生成 summary.md</div>
          <div>${icon('check')}可直接作为 amo-implement 正式实施依据</div>
        </div>
        ${pending ? `<div class="confirm-warning">当前仍有 ${pending} 条未标记解决的局部标注，会一并保留在确认文档中。</div>` : ''}
      </div>`,
      `<button class="button" data-close-dialog>继续调整</button><button class="button primary" id="do-confirm">确认定稿</button>`
    );

    const { taskId, viewingVersionId, revision } = app;
    $('#do-confirm').onclick = async () => {
      if (taskId !== app.taskId || viewingVersionId !== app.viewingVersionId || revision !== app.revision) {
        dialog.close();
        return notify('任务已变化，请重新核对确认范围');
      }
      try {
        await api(`/api/tasks/${encodeURIComponent(app.taskId)}/versions/${encodeURIComponent(app.viewingVersionId)}/confirm`, {
          method: 'POST',
          body: JSON.stringify({
            location: { page: app.pageId, scene: app.sceneId, device: app.device, hash: currentHash() }
          })
        });
        dialog.close();
        await loadTask(app.taskId);
        notify(`${app.viewingVersionId} 已确认定稿并写入本地目录`);
      } catch (error) {
        notify(error.message);
      }
    };
  }

  function switchVersion(versionId) {
    app.viewingVersionId = versionId;
    if (!viewPages().some((p) => p.id === app.pageId)) {
      app.pageId = viewPages()[0]?.id || 'index';
      app.sceneId = 'list';
    }
    app.selectedNoteId = '';
    app.artboardStamp = Date.now();
    clearTarget();
    renderChrome();
    renderAnnotations();
    renderBoard();
    focusArtboard(app.pageId, { animate: false });
  }

  function connectEvents(taskId) {
    if (app.eventSource) {
      app.eventSource.close();
      app.eventSource = null;
    }
    const es = new EventSource(`/api/tasks/${encodeURIComponent(taskId)}/events`);
    app.eventSource = es;
    es.addEventListener('connected', () => setConnection(true, '实时同步中'));
    es.addEventListener('round_updated', async () => {
      await loadTask(taskId, { keepFrame: true });
    });
    es.addEventListener('task_updated', async (evt) => {
      const payload = JSON.parse(evt.data || '{}');
      const shouldSwitchNew = payload.newVersionId && app.viewingVersionId === app.manifest?.currentVersionId;
      await loadTask(taskId, {
        keepFrame: !shouldSwitchNew,
        forceVersionId: shouldSwitchNew ? payload.newVersionId : ''
      });
      if (shouldSwitchNew) notify(`AI 已发布新版本 ${payload.newVersionId}，工作台已自动刷新`);
    });
    es.onerror = () => setConnection(false, '重连中…');
  }

  async function refreshOrcaSessions() {
    try {
      const repo = app.manifest?.project || '';
      const res = await api(`/api/orca/sessions?repo=${encodeURIComponent(repo)}`);
      app.orcaAvailable = !!res.available;
      app.orcaReason = res.reason || '';
      app.orcaSessions = res.sessions || [];
    } catch (error) {
      app.orcaAvailable = false;
      app.orcaReason = error.message;
      app.orcaSessions = [];
    }
    renderOrcaPill();
  }

  async function loadTask(taskId, { keepFrame = false, forceVersionId = '' } = {}) {
    const token = ++app.loadSerial;
    const state = await api(`/api/tasks/${encodeURIComponent(taskId)}`);
    if (token !== app.loadSerial) return;

    const prevTask = app.taskId;
    const prevManifest = app.manifest;
    const prevVersion = app.viewingVersionId;
    const switchedTask = !prevManifest || prevTask !== taskId;
    app.taskId = taskId;
    app.taskDir = state.taskDir;
    app.manifest = state.manifest;
    app.revision = state.revision;
    app.designDoc = state.designDoc || { exists: false, path: '', filename: 'DESIGN.md', updatedAt: '' };
    app.annotations = state.annotations || [];
    app.rounds = state.rounds || [];

    if (switchedTask) {
      app.platform = inferTaskPlatform(app.manifest);
      app.device = app.platform === 'web' && app.manifest.defaultDevice !== 'mobile' ? 'desktop' : 'mobile';
      app.showWechatChrome = app.platform === 'weapp';
      renderPlatformViewSwitch();
    }

    // CLI 发布只发刷新事件。跟随当前稿的窗口切到新版本，查看历史时保留原选择。
    if (forceVersionId) {
      app.viewingVersionId = forceVersionId;
    } else if (!switchedTask && prevVersion === prevManifest.currentVersionId && prevVersion !== app.manifest.currentVersionId) {
      app.viewingVersionId = app.manifest.currentVersionId;
    } else if (!app.viewingVersionId || prevTask !== taskId || !app.manifest.versions.some((v) => v.id === app.viewingVersionId)) {
      app.viewingVersionId = app.manifest.currentVersionId;
    }

    if (!app.pageId || prevTask !== taskId || !viewPages().some((p) => p.id === app.pageId)) {
      app.pageId = viewPages()[0]?.id || 'index';
      app.sceneId = 'list';
    }

    // 首次进入若存在进行中的轮次，自动展示该轮；否则停在新建讨论态
    if (prevTask !== taskId || !app.activeRoundId) {
      const latest = app.rounds.at(-1);
      app.activeRoundId = latest && ['thinking', 'proposed', 'applying', 'error'].includes(latest.status) ? latest.id : '__new__';
    }

    renderChrome();
    renderAnnotations();
    if (!keepFrame || switchedTask || prevVersion !== app.viewingVersionId || !app.artboards.size) {
      app.artboardStamp = Date.now();
      renderBoard();
      if (switchedTask && app.initialViewPref === 'overview') {
        fitAll({ animate: false });
      } else {
        focusArtboard(app.pageId, { animate: false, forceZoom: switchedTask });
      }
    } else {
      fit();
    }
    if (prevTask !== taskId || !app.eventSource) {
      connectEvents(taskId);
    }
  }

  async function bootstrap() {
    try {
      const res = await api('/api/tasks');
      app.tasks = res.tasks || [];
      setConnection(true, '已连接');
      if (!app.tasks.length) {
        $('#crumb-task').textContent = '暂无已登记的预览任务';
        $('#sidebar-title').textContent = '暂无任务';
        $('#discussion-body').innerHTML =
          '<div class="empty-discuss"><b>还没有登记任务</b><p>请使用 <code>amo-workbench register</code> 登记任意本地原型目录后刷新。</p></div>';
        return;
      }
      const targetId = app.taskId && app.tasks.some((t) => t.id === app.taskId) ? app.taskId : app.tasks[0].id;
      await loadTask(targetId);
      await refreshOrcaSessions();
    } catch (error) {
      setConnection(false, '连接失败');
      notify(error.message);
    }
  }

  // 事件绑定
  $('#device-switch').onclick = (event) => {
    const btn = event.target.closest('[data-surface]');
    if (btn) setSurface(btn.dataset.surface);
  };
  $('#proto-surface-switch').onclick = (event) => {
    const btn = event.target.closest('[data-surface]');
    if (btn) setSurface(btn.dataset.surface);
  };
  $$('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $$('[data-tab]').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $('#zoom-out').onclick = () => zoomStep(-1);
  $('#zoom-in').onclick = () => zoomStep(1);
  $('#zoom-reset').onclick = () => focusArtboard(app.pageId, { animate: true, targetZoom: 1 });
  $('#zoom-focus').onclick = () => focusArtboard(app.pageId, { animate: true, forceZoom: true });
  $('#zoom-fit-all').onclick = () => fitAll({ animate: true });
  $('#toggle-fold-line').onclick = () => {
    app.showFoldLine = !app.showFoldLine;
    syncFoldToggle();
  };
  $('#open-proto-player').onclick = () => openProtoPlayer(app.pageId);
  $('#proto-close').onclick = closeProtoPlayer;
  $('#proto-go-home').onclick = () => {
    const first = viewPages()[0];
    const hash = pageHash(first);
    loadProtoPlayer(hash);
  };
  $('#proto-reset').onclick = () => loadProtoPlayer(app.protoStartHash);
  protoPlayer.addEventListener('click', (event) => {
    if (event.target === protoPlayer || event.target === $('#proto-stage')) {
      closeProtoPlayer();
    }
  });

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        zoomByWheelDelta(event.deltaY, event.clientX, event.clientY);
      } else {
        app.cam.x -= event.deltaX;
        app.cam.y -= event.deltaY;
        applyCamera({ animate: false });
      }
    },
    { passive: false }
  );

  canvas.addEventListener('mousedown', (event) => {
    const isMiddle = event.button === 1;
    const isBrowseDrag = event.button === 0 && (app.mode === 'browse' || app.spacePressed);
    const isBlankBg = event.button === 0 && !event.target.closest('.artboard');
    if (isMiddle || isBrowseDrag || isBlankBg) {
      event.preventDefault();
      startPanDrag(event.clientX, event.clientY, event.button);
    }
  });

  window.addEventListener('mousemove', (event) => {
    if (!app.dragging) return;
    const dx = event.clientX - app.dragging.startX;
    const dy = event.clientY - app.dragging.startY;
    if (!app.dragging.moved && Math.hypot(dx, dy) >= 4) {
      app.dragging.moved = true;
      syncPanShield();
    }
    if (!app.dragging.moved) return;
    app.cam.x = app.dragging.originX + dx;
    app.cam.y = app.dragging.originY + dy;
    applyCamera({ animate: false });
  });

  window.addEventListener('mouseup', () => {
    if (!app.dragging) return;
    const wasMoved = app.dragging.moved;
    app.dragging = null;
    if (wasMoved) {
      app.suppressCanvasClick = true;
      setTimeout(() => {
        app.suppressCanvasClick = false;
      }, 40);
    }
    syncPanShield();
  });

  window.addEventListener('blur', () => {
    if (app.spacePressed || app.dragging) {
      app.spacePressed = false;
      app.dragging = null;
      syncPanShield();
    }
  });

  window.addEventListener('keydown', handleGlobalKeyDown);
  window.addEventListener('keyup', handleGlobalKeyUp);

  world.addEventListener('click', (event) => {
    if (app.suppressCanvasClick) return;
    const targetArtboard = event.target.closest('[data-artboard-head], [data-artboard-shield]');
    if (targetArtboard) {
      const pid = targetArtboard.dataset.artboardHead || targetArtboard.dataset.artboardShield;
      activatePage(pid, { focus: false });
      ensureArtboardLoaded(pid);
      const frame = app.artboards.get(pid)?.iframe;
      if (targetArtboard.dataset.artboardShield && frame?.contentDocument) {
        const box = frame.getBoundingClientRect();
        const scale = box.width / frame.offsetWidth;
        const node = frame.contentDocument.elementFromPoint((event.clientX-box.left)/scale, (event.clientY-box.top)/scale);
        if (node) studio.pick(pid,node);
      }
    }
  });

  world.addEventListener('dblclick', (event) => {
    const targetArtboard = event.target.closest('[data-artboard-head], [data-artboard-shield]');
    if (targetArtboard) {
      const pid = targetArtboard.dataset.artboardHead || targetArtboard.dataset.artboardShield;
      activatePage(pid, { focus: true, targetZoom: 1 });
    }
  });

  $$('[data-filter]').forEach((b) => {
    b.onclick = () => {
      app.noteFilter = b.dataset.filter;
      renderAnnotations();
    };
  });

  $('#toggle-all-pages').onclick = () => {
    app.allPages = !app.allPages;
    renderAnnotations();
  };
  $('#toggle-page-search').onclick = () => {
    $('#page-search').hidden = !$('#page-search').hidden;
    if (!$('#page-search').hidden) $('#page-search-input').focus();
  };
  $('#page-search-input').oninput = renderSidebar;

  $('#page-tree').onclick = (event) => {
    const groupBtn = event.target.closest('[data-nav-group]');
    if (groupBtn) {
      focusGroup(groupBtn.dataset.navGroup, { animate: true });
      return;
    }
    const btn = event.target.closest('[data-nav-page]');
    if (!btn) return;
    const nextPage = btn.dataset.navPage;
    const nextScene = btn.dataset.navScene || '';
    const prevPage = app.pageId;
    app.pageId = nextPage;
    app.sceneId = nextScene || 'list';
    clearTarget();
    for (const [id, entry] of app.artboards.entries()) {
      entry.el.classList.toggle('active-artboard', id === nextPage);
    }
    renderChrome();
    renderAnnotations();
    focusArtboard(nextPage, { animate: true, forceZoom: prevPage === nextPage && !nextScene });
    if (nextScene) {
      ensureArtboardLoaded(nextPage, { scene: nextScene, forceReload: true });
    }
  };

  $('#quick-pick-btn').onclick = () => {
    setMode('annotate');
    notify('请在左侧画面点击要调整的元素');
  };

  $('#round-select').onchange = (e) => {
    app.activeRoundId = e.target.value;
    renderDiscussion();
  };
  $('#new-round-btn').onclick = () => {
    app.activeRoundId = '__new__';
    renderDiscussion();
    $('#page-note-input').focus();
  };
  $('#btn-start-fresh-round').onclick = () => {
    app.activeRoundId = '__new__';
    renderDiscussion();
    $('#page-note-input').focus();
  };
  $('#sync-round-btn').onclick = syncActiveRound;

  $('#btn-ask-proposal').onclick = () => sendRoundAction('proposal');
  $('#btn-direct-apply').onclick = () => sendRoundAction('direct_apply');
  $('#btn-send-followup').onclick = () => sendRoundAction('followup');
  $('#btn-approve-apply').onclick = () => sendRoundAction('approve');

  $('#btn-copy-fallback').onclick = async () => {
    const round = activeRound();
    const text =
      app.lastFallbackPrompt ||
      (round
        ? `请查看工作台任务 ${app.taskId} 的 ${round.id}（文件：${app.taskDir}/rounds/${round.id}.json），按当前讨论继续处理。`
        : '');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制本轮指令，可直接粘贴给任意会话');
    } catch {
      showDialog('本轮指令（手动复制）', `<div class="dialog-body"><pre class="fallback-pre">${esc(text)}</pre></div>`);
    }
  };

  $('#discussion-body').onclick = (event) => {
    const jump = event.target.closest('[data-jump-note]');
    if (jump) {
      selectNote(jump.dataset.jumpNote);
      return;
    }
    const verBtn = event.target.closest('[data-open-version]');
    if (verBtn) switchVersion(verBtn.dataset.openVersion);
  };

  $('#thread-list').onclick = async (event) => {
    if (event.target.closest('#empty-start-annotate')) {
      setMode('annotate');
      return;
    }
    const sel = event.target.closest('[data-select-note]');
    if (sel) {
      selectNote(sel.dataset.selectNote);
      return;
    }
    const act = event.target.closest('[data-note-action]');
    if (!act || !isEditable()) return;
    const note = app.annotations.find((n) => n.id === act.dataset.id);
    if (!note) return;

    if (act.dataset.noteAction === 'toggle') {
      const nextStatus = note.status === 'pending' ? 'resolved' : 'pending';
      const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/annotations/${encodeURIComponent(note.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      Object.assign(note, res.note);
      renderAnnotations();
      renderSidebar();
      notify(nextStatus === 'resolved' ? '已标记为已解决' : '已重新打开标注');
    } else if (act.dataset.noteAction === 'edit') {
      showDialog(
        '编辑局部标注',
        `<div class="dialog-body"><p>${esc(pageLabel(note.page))} · ${esc(note.title)}</p><textarea id="edit-note-text">${esc(note.text)}</textarea></div>`,
        '<button class="button" data-close-dialog>取消</button><button class="button primary" id="save-edit-note">保存</button>'
      );
      $('#save-edit-note').onclick = async () => {
        const text = $('#edit-note-text').value.trim();
        if (!text) return notify('请填写标注内容');
        const res = await api(`/api/tasks/${encodeURIComponent(app.taskId)}/annotations/${encodeURIComponent(note.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ text })
        });
        Object.assign(note, res.note);
        dialog.close();
        renderAnnotations();
        notify('标注已更新');
      };
    } else if (act.dataset.noteAction === 'delete') {
      await api(`/api/tasks/${encodeURIComponent(app.taskId)}/annotations/${encodeURIComponent(note.id)}`, {
        method: 'DELETE'
      });
      app.annotations = app.annotations.filter((n) => n.id !== note.id);
      if (app.selectedNoteId === note.id) {
        app.selectedNoteId = '';
        clearTarget();
      }
      renderAnnotations();
      renderSidebar();
      notify('标注已删除');
    }
  };

  $('#add-note').onclick = addAnnotationAction;
  $('#comment-input').onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') addAnnotationAction();
  };
  $('#open-design-doc').onclick = openDesignDoc;
  $('#copy-context-btn').onclick = copyContextAction;
  $('#toggle-drawer').onclick = () => { studio.close(); setDrawer(!app.drawerOpen); };
  $('#close-drawer').onclick = () => setDrawer(false);
  $('#orca-picker-btn').onclick = openOrcaPicker;
  $('#task-switcher').onclick = openTaskSwitcher;
  $('#history').onclick = openVersionHistory;
  const studio = mountStudio({ app, api, esc, icon, notify, viewPages, isEditable, showDialog, dialog,
    activatePage, setDrawer, openCompare, openOrcaPicker, confirmOrCreateDraft, getSurfaceChromeMode, resolveWeappNavSpec,
    renderWechatChromeMarkup, renderH5ChromeMarkup, loadTask, ensureArtboardLoaded });
  $('#compare').onclick = studio.compare;
  $('#confirm').onclick = () => studio.componentAction() || (studio.selection() && isEditable() ? studio.scopeDialog() : confirmOrCreateDraft());
  $('#return-draft').onclick = () => switchVersion(app.manifest.currentVersionId);
  $('#open-reference').onclick = () => {
    const confirmed = app.manifest?.versions.find((v) => v.status === 'confirmed');
    if (confirmed) switchVersion(confirmed.id);
  };
  $('#reload-frame').onclick = () => {
    app.artboardStamp = Date.now();
    renderBoard();
    applyCamera({ animate: false });
    ensureArtboardLoaded(app.pageId, { forceReload: true });
    notify('已重新加载画布预览');
  };
  $('#fullscreen').onclick = () => {
    const main = $('.main');
    if (document.fullscreenElement) document.exitFullscreen?.();
    else main.requestFullscreen?.().catch(() => notify('当前浏览器暂不支持全屏'));
  };

  dialog.addEventListener('click', (event) => {
    const r = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) {
      dialog.close();
    }
  });
  addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', () => requestAnimationFrame(fit));

  bootstrap();
})();
