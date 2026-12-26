import { cleanDomain, domainEnabled, allHosts } from '../lib/config.js';
import { normalize } from '../lib/match.js';
import { $, notice, send, save, theme } from '../ui/client.js';

const { el } = MSF;
const action = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
const empty = (...parts) => el('div', { className: 'empty' }, ...parts);
const status = text => el('div', { className: 'muted', role: 'status' }, text);
const artwork = () => el('img', { src: 'horizon.svg', alt: '' });
document.head.append(el('style', { textContent: MSF.panelCss }));
$('options').onclick = () => chrome.runtime.openOptionsPage();

let tab, overview, panel, readerToken;
async function refreshOverview() {
  overview = await send({ type: 'overview' });
  const { settings, account, pending } = overview;
  theme(settings.theme);
  $('account').classList.toggle('online', account.connected);
  $('user').textContent = account.user || 'Non connecté';
  $('count').hidden = !pending.length;
  $('count').textContent = pending.length;
  if (!$('history').hidden) renderHistory();
}

async function activate(host, field) {
  try {
    const settings = { ...overview.settings, [field]: [...overview.settings[field], host] };
    await save(settings, tab.id);
    await refreshOverview();
    notice(`${host} activé. Recharge l’épisode si nécessaire.`);
    readerToken = null;
    renderNow(await send({ type: 'getState', tabId: tab.id }));
  } catch (e) { notice(e.message, true); }
}

async function suggestReaders(state) {
  $('readers').hidden = true;
  if (!state?.user || state.done || state.progress || state.mode === 'manual') return;
  const hosts = await chrome.tabs.sendMessage(tab.id, { type: 'readers' }, { frameId: 0 }).catch(() => []);
  if (state.token !== readerToken) return;
  const missing = (hosts || []).map(cleanDomain).filter(h => h && !domainEnabled(h, allHosts(overview.settings)));
  if (!missing.length) return;
  $('readers').replaceChildren(
    status('La progression reste à zéro ? Autorise uniquement le domaine de ton lecteur vidéo.'),
    ...missing.map(h => action(`Autoriser ${h}`, () => activate(h, 'readers')))
  );
  $('readers').hidden = false;
}

function renderNow(state) {
  if (readerToken !== state?.token || state?.done || (state?.progress && !$('readers').hidden)) {
    readerToken = state?.token;
    suggestReaders(state);
  }
  if (state) {
    panel ||= MSF.createPanel($('episode'), msg => send({ ...msg, tabId: tab.id }));
    panel.update(state);
    return;
  }
  panel = null;
  const host = /^https?:/.test(tab.url) ? cleanDomain(tab.url) : null;
  const parts = [artwork()];
  if (!overview.account.connected) {
    parts.push(el('strong', {}, 'Connecte ta liste'),
      'Relie ton compte MyAnimeList pour suivre tes épisodes sur Anime-Sama et Voiranime.',
      action('Configurer MyAnimeList', $('options').onclick, 'main'));
  } else {
    parts.push(el('strong', {}, 'Aucun épisode détecté'));
    if (host && !domainEnabled(host, overview.settings.domains)) {
      parts.push('Sur un nouveau site d’anime ? Active la détection pour ce domaine.',
        action(`Activer sur ${host}`, () => activate(host, 'domains'), 'main'));
    } else {
      parts.push(host ? 'Ce site est activé. Ouvre un épisode ou actualise la page.' :
        'Ouvre un épisode sur un site activé pour suivre sa progression.');
    }
    parts.push(action('Voir ma liste', () => $('listTab').click()));
  }
  $('episode').replaceChildren(empty(...parts));
}

function animeRow(anime, watched) {
  const total = anime.total || 0;
  const input = el('input', { type: 'number', min: 0, step: 1, required: true });
  if (total) input.max = total;
  input.setAttribute('aria-label', `Épisodes vus pour ${anime.title}`);
  const meta = el('small');
  const progress = el('progress', { max: total || 1, hidden: !total });
  progress.setAttribute('aria-label', 'Épisodes vus');
  function update(n) {
    input.value = total ? Math.min(n + 1, total) : n + 1;
    meta.textContent = [`${n} / ${total || '?'} ép.`, anime.year, anime.type?.toUpperCase()].filter(Boolean).join(' · ');
    progress.value = n;
  }
  update(watched);
  const submit = action('Valider', async () => {
    if (!input.reportValidity()) return;
    submit.disabled = true;
    try {
      const msg = { type: 'direct', animeId: anime.id, title: anime.title, episode: input.valueAsNumber, user: overview.account.user };
      let result = await send(msg);
      if (result.needsConfirm) {
        if (!confirm(result.message)) return;
        result = await send({ ...msg, force: true });
      }
      notice(`${anime.title} · ${result.message}`);
      if (Number.isInteger(result.watched)) update(result.watched);
      await refreshOverview();
    } catch (e) { notice(e.message, true); }
    finally { submit.disabled = false; }
  }, 'main');
  input.onkeydown = e => { if (e.key === 'Enter') submit.click(); };
  return el('div', { className: 'item line' }, el('div', { className: 'grow' }, el('b', {}, anime.title), meta, progress), input, submit);
}

let list = [], pageRequest = 0, searchRequest = 0;
function renderList() {
  const filter = normalize($('filter').value);
  const visible = list.filter(a => normalize(a.title).includes(filter));
  $('watching').replaceChildren(...(visible.length
    ? visible.map(a => animeRow(a, a.watched))
    : [empty(filter ? 'Aucun titre correspondant parmi les séries chargées.' : 'Aucune série en cours.')]));
}

async function loadList(offset = 0) {
  const request = ++pageRequest;
  $('more').disabled = true;
  if (!offset) {
    list = [];
    $('more').hidden = true;
    $('watching').replaceChildren(status('Chargement…'));
  }
  try {
    const { items, next } = await send({ type: 'list', offset });
    if (request !== pageRequest) return;
    for (const { node, list_status } of items) {
      if (!list.some(a => a.id === node.id)) list.push({
        id: node.id, title: node.title, total: node.num_episodes, watched: list_status.num_episodes_watched
      });
    }
    renderList();
    $('more').hidden = next == null;
    $('more').onclick = () => loadList(next);
  } catch (e) {
    if (!offset) $('watching').replaceChildren(action('Réessayer', () => loadList()));
    notice(e.message, true);
  } finally { $('more').disabled = false; }
}

$('filter').oninput = renderList;
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  if (!overview.account.connected) {
    $('results').replaceChildren(empty('Connecte ton compte pour ajouter des épisodes.', action('Ouvrir les réglages', $('options').onclick)));
    return;
  }
  const request = ++searchRequest;
  $('results').replaceChildren(status('Recherche…'));
  try {
    const found = await send({ type: 'search', query: $('query').value });
    if (request !== searchRequest) return;
    $('results').replaceChildren(...(found.length ? found.map(a => animeRow(a, a.watched ?? 0)) : [empty('Aucun résultat.')]));
  } catch (e) {
    if (request === searchRequest) $('results').replaceChildren(status(e.message));
  }
};

async function historyAction(msg, event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await send(msg);
    notice(result?.message || 'Historique actualisé.', !!result?.error);
    await refreshOverview();
  } catch (e) { notice(e.message, true); }
  finally { button.disabled = false; }
}

function renderHistory() {
  const rows = [];
  if (overview.pending.length) {
    rows.push(el('h2', {}, 'En attente'));
    for (const p of overview.pending) {
      const retry = action(p.confirm ? 'Confirmer' : 'Réessayer',
        e => historyAction({ type: 'pending', uid: p.uid, force: !!p.confirm }, e), 'main');
      const cancel = action('Retirer', e => historyAction({ type: 'pending', uid: p.uid, cancel: true }, e));
      rows.push(el('div', { className: 'pending item' },
        el('b', {}, `${p.title} · Ép. ${p.episode}`), status(p.message), el('div', { className: 'line' }, retry, cancel)));
    }
  }
  if (overview.history.length) rows.push(el('h2', {}, 'Activité récente'));
  for (const entry of overview.history) {
    const date = new Date(entry.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
    const details = el('small', {}, `Ép. ${entry.episode} · ${date}${entry.undone ? ' · annulé' : ''}`);
    const row = el('div', { className: 'item line' }, el('div', { className: 'grow' }, entry.title, details));
    if (!entry.undone) row.append(action('Annuler', e => historyAction({ type: 'undo', uid: entry.uid }, e)));
    rows.push(row);
  }
  $('history').replaceChildren(...(rows.length ? rows : [empty('Les épisodes enregistrés apparaîtront ici.')]));
}

const tabs = [...document.querySelectorAll('[role=tab]')];
for (const [index, button] of tabs.entries()) {
  button.onclick = () => {
    for (const item of tabs) {
      item.tabIndex = item === button ? 0 : -1;
      item.setAttribute('aria-selected', String(item === button));
      $(item.getAttribute('aria-controls')).hidden = item !== button;
    }
    notice('');
    document.querySelector('main').scrollTop = 0;
    if (button === $('historyTab')) refreshOverview().catch(e => notice(e.message, true));
    if (button === $('listTab')) {
      if (overview.account.connected) loadList();
      else {
        $('watching').replaceChildren(empty('Connecte ton compte pour afficher tes séries.', action('Ouvrir les réglages', $('options').onclick)));
        $('filter').hidden = true;
      }
    }
    if (button === $('addTab')) $('query').focus();
  };
  button.onkeydown = e => {
    const dest = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (dest == null) return;
    e.preventDefault();
    const next = tabs[(dest + tabs.length) % tabs.length];
    next.click();
    next.focus();
  };
}

try {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await refreshOverview();
  chrome.storage.onChanged.addListener((changes, area) => {
    const key = `tab:${tab.id}`;
    if (area === 'session' && changes[key]) renderNow(changes[key].newValue);
    if (area === 'local' && changes.auth && changes.auth.oldValue?.user !== changes.auth.newValue?.user) {
      location.reload();
      return;
    }
    if (area === 'local' && Object.keys(changes).some(k => k === 'settings' || k.endsWith(':pending'))) {
      refreshOverview().catch(e => notice(e.message, true));
    }
  });
  renderNow(await send({ type: 'getState', tabId: tab.id }));
} catch (e) { notice(e.message, true); }
