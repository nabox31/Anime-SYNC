import { cleanDomain, domainEnabled } from '../lib/config.js';
const { el } = MSF;
const $ = (id) => document.getElementById(id);

async function send(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r?.ok) throw new Error(r?.error || 'Erreur inconnue');
  return r.data;
}
function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }
const empty = (...children) => el('div', { className: 'empty' }, ...children);

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let overview = await send({ type: 'overview' });
$('user').textContent = overview.account.connected ? overview.account.user || 'Connecté' : 'Non connecté';
$('options').onclick = () => chrome.runtime.openOptionsPage();
if (overview.pending) notice(`${overview.pending} épisode(s) en attente d’envoi.`);

/* Onglet « Épisode » */
const style = document.createElement('style');
style.textContent = MSF.panelCss;
document.head.append(style);
let panel = null, emptyShown = false;
async function refreshNow() {
  const state = await send({ type: 'getState', tabId: tab.id });
  if (state) {
    emptyShown = false;
    panel ||= MSF.createPanel($('now'), (m) => send({ ...m, tabId: tab.id }));
    return panel.update(state);
  }
  if (emptyShown) return;
  emptyShown = true; panel = null;
  const parts = [el('div', { textContent: 'Aucun épisode détecté sur cet onglet. Ouvre la page d’un épisode, ou utilise « Ajouter ».' })];
  const host = tab.url?.startsWith('http') ? cleanDomain(tab.url) : null;
  if (host && !domainEnabled(host, overview.settings.domains)) {
    parts.push(el('button', {
      textContent: `Activer sur ${host}`,
      onclick: async () => {
        try { await send({ type: 'addSite', domain: host, tabId: tab.id }); overview = await send({ type: 'overview' }); notice(`${host} activé.`); emptyShown = false; setTimeout(refreshNow, 400); }
        catch (e) { notice(e.message); }
      }
    }));
  } else if (host) parts.push(el('div', { textContent: 'Ce site est activé. Si tu es sur un épisode, actualise la page.' }));
  $('now').replaceChildren(empty(...parts));
}

/* Ligne « anime + nombre d'épisodes » (liste et ajout manuel) */
function animeRow(anime, watched) {
  const total = anime.total || 0;
  const input = el('input', { type: 'number', min: 0, step: 1, value: String(total ? Math.min(watched + 1, total) : watched + 1) });
  if (total) input.max = total;
  input.setAttribute('aria-label', `Épisodes vus pour ${anime.title}`);
  const info = el('small', { textContent: `Vus : ${watched}/${total || '?'}` });
  const save = el('button', {
    textContent: 'Valider',
    onclick: async () => {
      if (input.value === '') return notice('Entre un numéro.');
      save.disabled = true;
      try {
        const r = await send({ type: 'direct', animeId: anime.id, episode: Number(input.value) });
        notice(`${anime.title} : ${r.message}`);
        if (r.ok) { info.textContent = `Vus : ${input.value}/${total || '?'}`; input.value = String(total ? Math.min(Number(input.value) + 1, total) : Number(input.value) + 1); }
      } catch (e) { notice(e.message); }
      save.disabled = false;
    }
  });
  return el('div', { className: 'item' }, el('div', { className: 'grow' }, anime.title, info), input, save);
}

async function showList() {
  $('list').replaceChildren(el('div', { textContent: 'Chargement…' }));
  try {
    const rows = await send({ type: 'list' });
    $('list').replaceChildren(...(rows.length
      ? rows.map((r) => animeRow({ id: r.node.id, title: r.node.title, total: r.node.num_episodes }, r.list_status.num_episodes_watched))
      : [el('div', { textContent: 'Aucun anime « en cours » dans ta liste.' })]));
  } catch (e) { $('list').replaceChildren(el('div', { textContent: e.message })); }
}

$('searchForm').onsubmit = async (e) => {
  e.preventDefault();
  $('results').replaceChildren(el('div', { textContent: 'Recherche…' }));
  try {
    const found = await send({ type: 'search', query: $('query').value.trim() });
    $('results').replaceChildren(...(found.length ? found.map((a) => animeRow(a, a.watched ?? 0)) : [el('div', { textContent: 'Aucun résultat.' })]));
  } catch (err) { $('results').replaceChildren(el('div', { textContent: err.message })); }
};

async function showHistory() {
  const { history } = await send({ type: 'overview' });
  $('history').replaceChildren(...(history.length ? history.map((h) => {
    const row = el('div', { className: 'item' }, el('div', { className: 'grow' }, h.title,
      el('small', { textContent: `Épisode ${h.episode} · ${new Date(h.at).toLocaleString('fr-FR')}${h.undone ? ' · annulé' : ''}` })));
    if (!h.undone) row.append(el('button', { textContent: 'Annuler', onclick: async () => {
      try { await send({ type: 'undo', uid: h.uid, tabId: tab.id }); notice('Modification annulée.'); showHistory(); }
      catch (e) { notice(e.message); }
    } }));
    return row;
  }) : [el('div', { textContent: 'Rien pour le moment.' })]));
}

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => {
    for (const b of document.querySelectorAll('nav button')) {
      b.setAttribute('aria-selected', b === button);
      $(b.dataset.tab).hidden = b !== button;
    }
    notice('');
    if (button.dataset.tab === 'list') showList();
    if (button.dataset.tab === 'history') showHistory();
  };
}

await refreshNow();
setInterval(() => refreshNow().catch(() => {}), 1000);
