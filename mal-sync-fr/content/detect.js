(() => {
  if (globalThis.__msfDetect || window !== window.top) return;
  globalThis.__msfDetect = true;
  let sig = '', current, host, panel, wrap, pill, disabled = false;
  const send = async msg => {
    const reply = await chrome.runtime.sendMessage(msg);
    if (!reply?.ok) throw new Error(reply?.error || 'Actualise la page.');
    return reply.data;
  };

  function removeOverlay() {
    host?.remove();
    host = panel = current = wrap = pill = null;
  }

  function expand(open) {
    wrap.hidden = !open;
    pill.setAttribute('aria-expanded', String(open));
    const mark = { saved: '✓', choose: '?', ask: '?', jump: '?', error: '!', login: '!' }[current.phase] || '';
    pill.textContent = open ? 'Réduire' : `MAL · Ép. ${current.info.episode} ${mark}`;
  }

  function mount() {
    host = document.createElement('div');
    host.id = 'msf-overlay';
    host.style.cssText = 'all:initial;position:fixed;right:14px;bottom:14px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = MSF.colors + MSF.panelCss + `
      .wrap{width:min(350px,calc(100vw - 28px));max-height:70vh;overflow:auto;border-radius:16px;box-shadow:0 12px 40px #0008}
      .pill{all:unset;cursor:pointer;display:block;margin:8px 0 0 auto;padding:9px 15px;border-radius:99px;background:var(--primary);color:white;font:600 13px system-ui;box-shadow:0 4px 16px #0007}
      .pill:focus-visible{outline:2px solid white}`;
    wrap = MSF.el('div', { className: 'wrap', hidden: true });
    pill = MSF.el('button', { type: 'button', className: 'pill', onclick: () => expand(wrap.hidden) });
    root.append(style, wrap, pill);
    for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, e => {
      if (t === 'keydown' && e.key === 'Escape') { expand(false); pill.focus(); }
      e.stopPropagation();
    });
    document.documentElement.append(host);
    panel = MSF.createPanel(wrap, send);
  }

  function render(state) {
    if (!state?.showOverlay) return removeOverlay();
    const fresh = current?.token !== state.token;
    if (!host) mount();
    const needsAction = current?.phase !== state.phase && ['choose', 'ask', 'jump', 'error'].includes(state.phase);
    current = state;
    pill.dataset.theme = state.theme;
    expand((!fresh && !wrap.hidden) || (state.autoOpenPanel && (fresh || needsAction)));
    panel.update(state);
  }

  function scan() {
    if (disabled) return;
    if (!chrome.runtime?.id) { removeOverlay(); return; }
    const info = MSF.detect(location.href, document);
    const next = info ? `${info.key}#${info.episode}` : '';
    if (sig === next) return;
    sig = next;
    removeOverlay();
    if (info) send({ type: 'detected', info }).catch(() => { if (sig === next) sig = ''; });
    else send({ type: 'cleared' }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type === 'state' && msg.state.sig === sig) render(msg.state);
    if (msg.type === 'clear') { removeOverlay(); sig = ''; disabled = msg.disabled; }
    if (msg.type === 'readers') {
      const hosts = [...document.querySelectorAll('iframe[src]')]
        .filter(f => f.clientWidth >= 240 && f.clientHeight >= 130)
        .map(f => { try { return new URL(f.src).hostname; } catch { return ''; } });
      reply([...new Set(hosts.filter(Boolean))].slice(0, 5));
    }
  });

  // Le sélecteur d'Anime-Sama peut changer sans navigation ni événement change.
  let timer;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 90);
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, characterData: true
  });
  document.addEventListener('change', schedule, true);
  window.addEventListener('pageshow', schedule);
  window.addEventListener('popstate', schedule);
  window.addEventListener('pagehide', () => {
    if (sig) send({ type: 'cleared' }).catch(() => {});
    sig = '';
    removeOverlay();
  });
  setInterval(() => { if (!document.hidden) scan(); }, 3000);
  scan();
})();
