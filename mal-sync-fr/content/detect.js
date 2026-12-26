/* Page d'un site d'anime : détecte l'épisode et affiche le panneau flottant. */
(() => {
  if (globalThis.__msfDetect || window !== window.top) return;
  globalThis.__msfDetect = true;
  let lastSig = null, panel = null, host = null, collapsed = true, current = null;

  const send = (msg) => new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        r?.ok ? resolve(r.data) : reject(new Error(r?.error || 'Erreur inconnue'));
      });
    } catch { reject(new Error('Extension rechargée : actualise la page.')); }
  });

  function removeOverlay() { host?.remove(); host = panel = current = null; }

  function render(state) {
    if (!state || state.showOverlay === false) return removeOverlay();
    if (!host) {
      host = document.createElement('div');
      host.id = 'msf-overlay';
      host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647';
      const root = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = MSF.panelCss + `
        .wrap{width:320px;max-height:70vh;overflow:auto;border-radius:14px;box-shadow:0 10px 34px #0008}
        .pill{all:unset;cursor:pointer;display:block;margin:8px 0 0 auto;width:max-content;padding:9px 14px;border-radius:99px;background:#5b4bd6;color:#fff;font:600 13px system-ui;box-shadow:0 4px 16px #0007}
        .pill:focus-visible{outline:2px solid #fff}`;
      const wrap = document.createElement('div'); wrap.className = 'wrap';
      const pill = document.createElement('button'); pill.className = 'pill';
      pill.addEventListener('click', () => { collapsed = !collapsed; render(current); });
      root.append(style, wrap, pill);
      // Les raccourcis clavier du site ne doivent pas capter la saisie
      for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation());
      document.documentElement.append(host);
      panel = MSF.createPanel(wrap, send);
    }
    // Ouvre le panneau quand une action est attendue
    const needsUser = ['choose', 'ask', 'jump', 'saved'].includes(state.phase);
    if (needsUser && current?.phase !== state.phase) collapsed = false;
    current = state;
    const root = host.shadowRoot;
    root.querySelector('.wrap').hidden = collapsed;
    const mark = { saved: '✓', choose: '?', ask: '?', jump: '?', error: '!', login: '!' }[state.phase] || '';
    root.querySelector('.pill').textContent = collapsed ? `MAL · Ép. ${state.info.episode} ${mark}` : 'Réduire';
    panel.update(state);
  }

  function scan() {
    let info = null;
    try { info = MSF.detect(location.href, document); } catch (e) { console.warn('[MAL Sync FR]', e); }
    const sig = info ? `${info.key}#${info.episode}` : '';
    if (sig === lastSig) return;
    const had = Boolean(lastSig);
    lastSig = sig;
    if (info) { collapsed = true; send({ type: 'detected', info }).catch(() => { lastSig = null; }); }
    else { removeOverlay(); if (had || lastSig === '') send({ type: 'cleared' }).catch(() => {}); }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'state' && msg.state.sig === lastSig) render(msg.state);
  });
  scan();
  // Anime-Sama change d'épisode sans recharger la page
  setInterval(scan, 1000);
  document.addEventListener('change', () => setTimeout(scan, 50), true);
})();
