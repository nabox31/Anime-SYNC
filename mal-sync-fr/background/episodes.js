import { domainEnabled, getSettings } from '../lib/config.js';
import * as mal from '../lib/mal.js';
import { resolveAnime, findOverflow } from '../lib/match.js';
import { measure, remember } from '../lib/progress.js';
import { allTabs, getTab, lock, readUser, saveUser, stored, tabKey } from './store.js';
import { record, validId } from './library.js';

export const slim = (a) => a && {
  id: a.id, title: a.title, en: a.alternative_titles?.en || '', total: a.num_episodes || 0,
  type: a.media_type || '', year: String(a.start_date || '').slice(0, 4),
  picture: a.main_picture?.medium || '', watched: a.my_list_status?.num_episodes_watched ?? null
};

async function identify(info) {
  const mappings = await stored('mappings', {});
  const saved = mappings[info.key] || Object.entries(mappings).find(([key, m]) =>
    key.startsWith('gen:') && m.site === info.site && m.source === info.title &&
    key.endsWith(`:s${info.season}`) && info.key.startsWith('gen:')
  )?.[1];
  if (saved && info.episode + saved.offset > 0) {
    const anime = await mal.details(saved.id);
    // Numérotation continue : l'épisode dépasse la fiche mémorisée
    const over = info.kind === 'tv' ? await findOverflow(anime, info.episode + saved.offset, mal.details) : null;
    if (over) return { anime: slim(over.anime), offset: saved.offset + over.offset, sure: false, candidates: [slim(over.anime), slim(anime)] };
    return { anime: slim(anime), offset: saved.offset, sure: true, candidates: [slim(anime)] };
  }
  const r = await resolveAnime(info, { search: mal.search, details: mal.details });
  return { anime: slim(r.anime), offset: r.offset, sure: r.sure, candidates: r.candidates.map(slim) };
}


async function notify(kind, title, message) {
  const settings = await getSettings();
  const enabled = { saved: settings.notifySaved, ask: settings.notifyAsk, error: settings.notifyErrors };
  if (!enabled[kind]) return;
  await chrome.notifications.create(`msf-${crypto.randomUUID()}`, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'),
    title: settings.privacyMode ? 'MAL Sync FR' : title,
    message: settings.privacyMode ? { saved: 'Épisode enregistré.', ask: 'Confirmation nécessaire.', error: 'Envoi à vérifier.' }[kind] : message
  }).catch(() => {});
}

const badges = { ask: '?', jump: '?', choose: '?', error: '!', saved: '✓' };
function badge(id, phase) {
  chrome.action.setBadgeText({ tabId: id, text: badges[phase] || '' }).catch(() => {});
}

async function publish(id, state, progressOnly = false) {
  const { theme, showOverlay, overlayCompact, autoOpenPanel, mode, threshold, minWatched } = await getSettings();
  const next = { ...state, theme, showOverlay, overlayCompact, autoOpenPanel, mode, threshold, minWatched };
  await chrome.storage.session.set({ [tabKey(id)]: next });
  if (!progressOnly) badge(id, state.phase);
  chrome.tabs.sendMessage(id, { type: 'state', state: next }, { documentId: state.documentId }).catch(() => {});
  return next;
}

export function clearTab(id, documentId, disabled = false) {
  return lock(tabKey(id), async () => {
    const state = await getTab(id);
    if (!state || (documentId && documentId !== state.documentId)) return;
    await chrome.storage.session.remove(tabKey(id));
    badge(id);
    chrome.tabs.sendMessage(id, { type: 'clear', disabled }, { documentId: state.documentId }).catch(() => {});
  });
}

// Un résultat asynchrone n'est appliqué qu'à la détection qui l'a déclenché.
function patch(id, token, update) {
  return lock(tabKey(id), async () => {
    const state = await getTab(id);
    if (!state || state.token !== token) return;
    const changes = typeof update === 'function' ? update(state) : update;
    if (changes) return publish(id, { ...state, ...changes });
  });
}

export async function detected(id, info, host, documentId, reset = false) {
  if (!info?.key || typeof info.title !== 'string' || !Number.isFinite(info.episode)) return;
  const sig = `${info.key}#${info.episode}`;
  const state = await lock(tabKey(id), async () => {
    const old = await getTab(id);
    if (!reset && old?.sig === sig && old.documentId === documentId) {
      await publish(id, old);
      return;
    }
    const { user, connected } = await mal.account();
    return publish(id, {
      sig, info, host, documentId, user, token: crypto.randomUUID(),
      phase: connected ? 'searching' : 'login', match: null, message: '',
      progress: 0, watched: 0, seconds: 0, done: false, finished: false
    });
  });
  if (state?.phase === 'searching') await runIdentify(id, state);
}

async function runIdentify(id, { token, info }) {
  try {
    const match = await identify(info);
    const phase = match.anime && match.sure ? 'ready' : 'choose';
    const state = await patch(id, token, { phase, match, message: '' });
    if (state?.finished) await autoFinish(id, state);
  } catch (e) {
    await patch(id, token, { phase: e.status === 401 ? 'login' : 'error', message: e.message });
  }
}

export async function refreshTabs(accountChanged = false) {
  const settings = await getSettings();
  for (const [id, state] of await allTabs()) {
    if (!domainEnabled(state.host, settings.domains)) await clearTab(id, state.documentId, true);
    else if (accountChanged) await detected(id, state.info, state.host, state.documentId, true);
    else await patch(id, state.token, {});
  }
}

export async function choose(id, { token, animeId, offset }) {
  if (!Number.isSafeInteger(offset)) throw new Error('Décalage invalide.');
  const anime = slim(await mal.details(validId(animeId)));
  const next = await patch(id, token, state => {
    if (state.phase === 'saving') return;
    return {
      phase: 'ready', done: false, uid: null, queued: null, message: 'Association enregistrée.',
      match: { anime, offset, sure: true, candidates: [anime] }
    };
  });
  if (!next) return;
  await lock('mappings', async () => {
    const mappings = await stored('mappings', {});
    mappings[next.info.key] = { id: anime.id, offset, title: anime.title, site: next.info.site, source: next.info.title };
    await chrome.storage.local.set({ mappings });
  });
  if (next.finished) await autoFinish(id, next);
}

export async function syncRetried(results) {
  if (!results.length) return;
  for (const [id, state] of await allTabs()) {
    const result = results.find(r => r.user === state.user && r.item.animeId === state.match?.anime?.id &&
      r.item.episode === state.queued);
    if (!result) continue;
    const match = { ...state.match, anime: { ...state.match.anime, watched: result.watched ?? state.match.anime.watched } };
    await patch(id, state.token, {
      match, message: result.needsConfirm ? 'Confirme cet envoi dans l’historique.' : result.message,
      phase: result.ok ? 'saved' : 'ready', uid: result.uid || null,
      queued: result.error || result.needsConfirm ? state.queued : null
    });
  }
}

export async function undoTab(uid, result) {
  for (const [id, state] of await allTabs()) {
    if (state.uid !== uid) continue;
    const match = { ...state.match, anime: { ...state.match.anime, watched: result.watched } };
    await patch(id, state.token, { phase: 'ready', uid: null, done: true, message: result.message, match });
  }
}

export async function mark(id, { token, manual = false, episode, force = false }) {
  const state = await patch(id, token, s => {
    if (!s.match?.anime || !['ready', 'ask', 'jump'].includes(s.phase)) return;
    if (force && !['ask', 'jump'].includes(s.phase)) return;
    if (!force && !manual && s.done) return;
    if (force && s.confirm) ({ episode, manual } = s.confirm);
    return { phase: 'saving', message: '', confirm: null };
  });
  if (!state) return;
  const { anime, offset } = state.match;
  const target = episode ?? state.info.episode + offset;
  try {
    const result = await record({ user: state.user, animeId: anime.id, title: anime.title, episode: target, manual, force });
    const match = { ...state.match, anime: { ...anime, watched: result.watched ?? anime.watched } };
    await patch(id, token, {
      match, message: result.message, uid: result.uid || null, done: !result.needsConfirm,
      queued: result.queued ? target : null,
      confirm: result.needsConfirm ? { episode: target, manual } : null,
      phase: result.needsConfirm ? 'jump' : result.ok ? 'saved' : 'ready'
    });
    if (result.ok) await notify('saved', anime.title, result.message);
    if (result.needsConfirm) await notify('ask', 'Confirmation nécessaire', result.message);
    if (result.queued) await notify('error', 'Envoi différé', result.message);
  } catch (e) {
    await patch(id, token, { phase: e.status === 401 ? 'login' : 'ready', message: e.message });
    await notify('error', 'Échec de la synchronisation', e.message);
  }
}

async function autoFinish(id, state) {
  const { token, phase, mode } = state;
  if (mode === 'manual' || state.done) return;
  if (phase === 'choose') return patch(id, token, { message: 'Confirme la fiche pour enregistrer l’épisode.' });
  if (phase !== 'ready') return;
  if (mode === 'ask') {
    await patch(id, token, { phase: 'ask', message: 'Épisode terminé. L’ajouter à ta liste ?' });
    return notify('ask', 'Épisode terminé', 'Confirme dans le panneau MAL Sync FR.');
  }
  await mark(id, { token });
}

export async function onProgress(id, sample) {
  const settings = await getSettings();
  let fire = false;
  const next = await lock(tabKey(id), async () => {
    const state = await getTab(id);
    if (!state || state.token !== sample.token || !state.user) return;
    if (state.done || state.finished) return state;
    const persistent = !settings.progressReset;
    return lock('progress', async () => {
      const all = persistent ? await readUser(state.user, 'progress', {}) : {};
      const current = persistent ? all[state.sig] : { s: state.seconds };
      const m = measure(current, sample, settings);
      if (!m) return state;
      if (persistent) await saveUser(state.user, 'progress', remember(all, state.sig, m.seconds));
      fire = m.finished;
      return publish(id, {
        ...state, seconds: m.seconds, watched: m.watched, progress: m.position, finished: m.finished
      }, true);
    });
  });
  if (fire && next) await autoFinish(id, next);
  return { tracked: !!next, stop: !!(next?.finished || next?.done) };
}

export async function episodeAction(id, msg) {
  const state = await getTab(id);
  if (!state || state.token !== msg.token) throw new Error('L’épisode a changé. Vérifie le nouvel onglet.');
  switch (msg.type) {
    case 'choose': return choose(id, msg);
    case 'mark': return mark(id, msg);
    case 'dismiss': return patch(id, msg.token, { phase: 'ready', done: true, message: 'Épisode non enregistré.' });
    case 'retry': {
      const next = await patch(id, msg.token, { phase: 'searching', message: '' });
      if (next) await runIdentify(id, next);
      return;
    }
    default: throw new Error('Action inconnue.');
  }
}
