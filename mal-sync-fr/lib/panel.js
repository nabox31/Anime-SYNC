/* Panneau « épisode en cours », partagé par le popup et l'affichage sur la page. */
(() => {
  const MSF = (globalThis.MSF ||= {});

  MSF.panelCss = `
    .msf{background:#16151f;color:#ecebf5;font:13px/1.45 system-ui,sans-serif;padding:14px;display:grid;gap:10px;text-align:left}
    .msf *{box-sizing:border-box;font-family:inherit}
    .msf .site{color:#9e9bb8;font-size:11px}
    .msf .name{font-weight:700;font-size:15px;overflow-wrap:anywhere}
    .msf .muted{color:#9e9bb8}
    .msf .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .msf button{all:unset;box-sizing:border-box;cursor:pointer;padding:7px 12px;border-radius:8px;background:#2a2839;color:#ecebf5;font:600 13px system-ui;text-align:center}
    .msf button.main{background:#5b4bd6;color:#fff;flex:1}
    .msf button:focus-visible,.msf input:focus-visible{outline:2px solid #a99cff}
    .msf input{background:#0f0e16;color:#ecebf5;border:1px solid #3a3750;border-radius:8px;padding:6px 8px;font-size:13px;min-width:0}
    .msf input[type=number]{width:76px}
    .msf input[type=search]{flex:1}
    .msf .cand{display:block;width:100%;text-align:left;font-weight:500}
    .msf .cand small{display:block;color:#9e9bb8}
    .msf .bar{height:5px;border-radius:9px;background:#2a2839;overflow:hidden}
    .msf .bar i{display:block;height:100%;background:#6ee7a0}
    .msf .msg{padding:8px 10px;border-radius:8px;background:#232136}`;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== false && c !== undefined));
    return node;
  }
  MSF.el = el;

  MSF.createPanel = (container, send) => {
    const box = el('div', { className: 'msf' });
    container.replaceChildren(box);
    let state = null, signature = '', ui = {};

    const act = async (msg) => {
      try { await send({ sig: state.sig, ...msg }); }
      catch (e) { ui.error = e.message; draw(); }
    };
    const button = (label, onclick, className = '') => el('button', { type: 'button', textContent: label, onclick, className });

    function candidate(a, suggestedOffset) {
      const b = button('', () => {
        const offset = parseInt(ui.offset ?? '', 10);
        ui.open = false;
        act({ type: 'choose', animeId: a.id, offset: Number.isInteger(offset) ? offset : suggestedOffset });
      }, 'cand');
      const meta = [a.type.toUpperCase(), a.year, a.total ? `${a.total} ép.` : 'en cours', a.en].filter(Boolean).join(' · ');
      b.append(a.title, el('small', { textContent: meta }));
      return b;
    }

    function chooser() {
      const { match, info } = state;
      const input = el('input', { type: 'search', placeholder: 'Chercher sur MyAnimeList', value: ui.query ?? info.title });
      input.setAttribute('aria-label', 'Chercher sur MyAnimeList');
      input.oninput = () => { ui.query = input.value; };
      const go = async () => {
        const query = input.value.trim();
        if (query.length < 3) { ui.error = 'Tape au moins 3 caractères.'; return draw(); }
        try { ui.results = await send({ type: 'search', query }); ui.error = ui.results.length ? '' : 'Aucun résultat.'; }
        catch (e) { ui.error = e.message; }
        draw();
      };
      input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      const offset = el('input', { type: 'number', step: '1', value: ui.offset ?? String(match?.offset || 0) });
      offset.setAttribute('aria-label', 'Décalage d’épisodes');
      offset.oninput = () => { ui.offset = offset.value; };
      const list = ui.results || match?.candidates || [];
      return [
        el('div', { className: 'muted', textContent: 'Choisis la bonne fiche (mémorisée pour les prochains épisodes) :' }),
        ...list.map((a) => candidate(a, a.id === match?.anime?.id ? match.offset : 0)),
        el('div', { className: 'row' }, input, button('Chercher', go)),
        el('label', { className: 'row muted' }, 'Décalage', offset, el('span', { textContent: `ex. -12 : l’ép. 13 du site = ép. 1 sur MAL` }))
      ];
    }

    function draw() {
      if (!state) return;
      const { info, match, phase, message } = state;
      const parts = [
        el('div', { className: 'site', textContent: [info.site, info.lang, info.season > 1 ? `Saison ${info.season}` : '', info.label || `Épisode ${info.episode}`].filter(Boolean).join(' · ') }),
        el('div', { className: 'name', textContent: match?.anime && phase !== 'choose' ? match.anime.title : info.title })
      ];
      if (phase === 'searching') parts.push(el('div', { className: 'muted', textContent: 'Recherche sur MyAnimeList…' }));
      if (phase === 'saving') parts.push(el('div', { className: 'muted', textContent: 'Enregistrement…' }));
      if (phase === 'login') parts.push(el('div', { textContent: 'Connecte ton compte MyAnimeList pour synchroniser.' }), button('Ouvrir les options', () => act({ type: 'openOptions' }), 'main'));
      if (phase === 'error') parts.push(button('Réessayer', () => act({ type: 'retry' }), 'main'));

      if (match?.anime && ['ready', 'saved', 'ask', 'jump'].includes(phase)) {
        const target = info.episode + match.offset;
        const seen = match.anime.watched;
        parts.push(el('div', { className: 'muted', textContent: (seen === null ? 'Pas encore dans ta liste' : `Ta liste : ${seen}/${match.anime.total || '?'}`) + (match.offset ? ` · décalage ${match.offset}` : '') }));
        const bar = el('div', { className: 'bar', title: 'Progression de la vidéo' }, el('i'));
        bar.firstChild.style.width = `${state.progress}%`;
        parts.push(bar);
      }
      if (message) parts.push(el('div', { className: 'msg', textContent: message, role: 'status' }));
      if (ui.error) parts.push(el('div', { className: 'msg', textContent: ui.error, role: 'alert' }));

      if (match?.anime && phase === 'ready') {
        const num = el('input', { type: 'number', min: '0', step: '1', value: ui.episode ?? String(Math.floor(info.episode + match.offset)) });
        num.setAttribute('aria-label', 'Nombre d’épisodes vus');
        num.oninput = () => { ui.episode = num.value; };
        parts.push(el('div', { className: 'row' }, num, button('Marquer comme vu', () => {
          const episode = Number(num.value);
          if (num.value === '' || !Number.isInteger(episode) || episode < 0) { ui.error = 'Entre un numéro entier.'; return draw(); }
          ui.error = '';
          act({ type: 'mark', episode, manual: true });
        }, 'main')));
      }
      if (phase === 'ask' || phase === 'jump') {
        parts.push(el('div', { className: 'row' },
          button('Oui, enregistrer', () => act({ type: 'mark', force: true }), 'main'),
          button('Non', () => act({ type: 'dismiss' }))));
      }
      if (phase === 'saved' && state.uid) parts.push(button('Annuler', () => act({ type: 'undo', uid: state.uid })));
      if (phase === 'choose' || ui.open) parts.push(...chooser());
      else if (match && ['ready', 'saved', 'ask', 'jump'].includes(phase)) parts.push(button('Ce n’est pas le bon anime ?', () => { ui.open = true; draw(); }));
      box.replaceChildren(...parts);
    }

    return {
      update(next) {
        if (next.sig !== state?.sig) ui = {};
        state = next;
        const { progress, finished, showOverlay, ...rest } = next;
        const s = JSON.stringify(rest);
        // La progression seule ne redessine pas le panneau (la saisie reste intacte)
        if (s === signature) { const i = box.querySelector('.bar i'); if (i) i.style.width = `${progress}%`; return; }
        signature = s;
        ui.error = '';
        draw();
      }
    };
  };
})();
