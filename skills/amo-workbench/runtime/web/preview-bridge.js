// 独立候选在无同源权限的沙箱内运行，只同步可视范围，不向候选传任务或会话信息。
export function previewBridge() {
  const send = data => parent.postMessage({ ...data, type: 'amo-board' }, '*');
  const scroll = () => document.querySelector('[data-amo-scroll]') || document.scrollingElement;
  let muted = false;
  addEventListener('message', e => {
    if (e.source !== parent || e.data?.type !== 'amo-viewport') return;
    const { offset, surface, custom, full } = e.data;
    if (Number.isFinite(offset)) {
      muted = true;
      scroll()?.scrollTo({ top: offset, behavior: 'instant' });
      requestAnimationFrame(() => { muted = false; });
    }
    if (!surface) return;
    const style = document.createElement('style');
    style.id = 'amo-wx-chrome-style';
    document.documentElement.dataset.amoDisplay = full ? 'canvas' : 'player';
    style.textContent = 'html,body,[data-amo-scroll]{scrollbar-width:none}' + (surface === 'weapp' ? (custom
      ? ':is([data-amo-custom-header],.lei-app-header){padding-top: 44px!important;box-sizing:border-box!important}'
      : (document.querySelector('[data-amo-page],.lei-phone') ? ':is([data-amo-page],.lei-phone)' : 'body') + '{padding-top:88px!important}')
      : surface === 'h5' && !custom ? 'body{padding-top: 44px!important}' : '') +
      (full ? 'html,body,[data-amo-page],[data-amo-scroll]{height:auto!important;max-height:none!important;overflow:visible!important}[data-amo-tabbar],[data-amo-sticky-footer]{position:relative!important}' : '');
    if (!full && custom && surface !== 'web') {
      const color = /^#[a-f0-9]{3,8}$/i.test(e.data.color) ? e.data.color : '#fff';
      style.textContent += ':is([data-amo-custom-header],.lei-app-header):not(.is-overlay){position:sticky!important;top:0!important;z-index:40!important;background:' + color + '!important}';
    }
    if (!full) style.textContent += 'html body :is([data-amo-tabbar],.lei-tabbar){position:fixed!important;bottom:0!important;left:0!important;right:0!important;transform:none!important;width:100%!important;z-index:52!important}';
    document.head.append(style);
    if (full) {
      const resize = () => send({ height: document.documentElement.scrollHeight });
      new ResizeObserver(resize).observe(document.body);
      resize();
    }
  });
  addEventListener('scroll', () => {
    if (!muted) send({ offset: scroll()?.scrollTop || 0 });
  }, true);
  const ready = () => {
    if (window.previewReady === false) return requestAnimationFrame(ready);
    send({ ready: true, custom: !!document.querySelector('[data-amo-custom-header],.lei-app-header') });
  };
  if (document.readyState === 'complete') ready();
  else addEventListener('load', ready, { once: true });
}

// 旧原型可能在启动时直接读取浏览器存储，沙箱内为每份方案单独提供内存副本。
export function temporaryStorage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    const values = new Map();
    Object.defineProperty(window, name, { configurable: true, value: {
      get length() { return values.size; },
      key: n => [...values.keys()][n] ?? null,
      getItem: k => values.get(String(k)) ?? null,
      setItem: (k, v) => { values.set(String(k), String(v)); },
      removeItem: k => { values.delete(String(k)); },
      clear: () => values.clear()
    } });
  }
}
