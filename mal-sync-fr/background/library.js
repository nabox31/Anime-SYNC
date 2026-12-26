import * as mal from '../lib/mal.js';
import { computeUpdate, restoreBody } from '../lib/sync.js';
import { getSettings } from '../lib/config.js';
import { lock, readUser, saveUser } from './store.js';

export function validId(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Fiche MyAnimeList invalide.');
  return id;
}

export async function activeUser(expected) {
  const { user, connected } = await mal.account();
  if (!connected || (expected && user !== expected)) {
    throw new mal.MalError('Reconnecte le bon compte MyAnimeList.', { status: 401 });
  }
  return user;
}

export async function overview() {
  const account = await mal.account();
  const [settings, history, pending] = await Promise.all([
    getSettings(), readUser(account.user, 'history'), readUser(account.user, 'pending')
  ]);
  return { account, settings, history, pending };
}

function today() {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

async function applyEpisode(user, { animeId, episode, manual, force }) {
  const settings = await getSettings();
  const anime = await mal.details(validId(animeId));
  if (anime.id !== animeId) throw new Error('Fiche introuvable sur MyAnimeList.');
  const previous = anime.my_list_status || null;
  const plan = computeUpdate({
    list: previous, total: anime.num_episodes, episode, manual, setDates: settings.setDates, today: today()
  });
  const watched = previous?.num_episodes_watched ?? null;
  if (plan.skip) return { skipped: true, message: plan.skip, watched };
  if (!force && manual && episode < plan.current) {
    return { needsConfirm: true, message: `Revenir de ${plan.current} à ${episode} épisodes vus${plan.rewatch ? ' et lancer un revisionnage' : ''} ?` };
  }
  if (!force && !manual && settings.confirmJump && plan.jump) {
    return { needsConfirm: true, message: `Tu passes de ${plan.current} à ${episode} épisodes vus. Confirmer ?` };
  }
  const after = await mal.update(animeId, plan.body);
  const entry = {
    uid: crypto.randomUUID(), at: Date.now(), animeId, title: anime.title, episode,
    previous, changes: plan.body, updated: after.updated_at, undone: false
  };
  const history = await readUser(user, 'history');
  await saveUser(user, 'history', [entry, ...history].slice(0, settings.keepHistory));
  const suffix = plan.body.status === 'completed' ? ' · série terminée' : plan.rewatch ? ' · revisionnage' : '';
  return { ok: true, uid: entry.uid, watched: episode, message: `Épisode ${episode} enregistré${suffix}.` };
}

async function schedule(pending) {
  if (pending.some(item => !item.blocked)) {
    if (!await chrome.alarms.get('retry')) await chrome.alarms.create('retry', { periodInMinutes: 5 });
  } else await chrome.alarms.clear('retry');
}

async function saveQueue(user, pending) {
  await saveUser(user, 'pending', pending);
  await schedule(pending);
}

// Le verrou couvre la lecture MAL, la modification et l'historique, y compris les annulations.
export function record(input) {
  return lock('library', async () => {
    const user = await activeUser(input.user);
    if (!Number.isSafeInteger(input.episode) || input.episode < (input.manual ? 0 : 1)) {
      return { skipped: true, message: 'Vérifie le numéro. Seuls les épisodes entiers sont acceptés.' };
    }
    const pending = await readUser(user, 'pending');
    const others = pending.filter(p => p.animeId !== input.animeId || p.episode !== input.episode);
    try {
      const result = await applyEpisode(user, input);
      if ((result.ok || result.skipped) && others.length !== pending.length) await saveQueue(user, others);
      return result;
    } catch (e) {
      if (!e.retry || input.episode < 1) throw e;
      if (others.length >= 50) throw new Error('File pleine. Vérifie les envois dans l’historique.');
      const item = {
        uid: crypto.randomUUID(), at: Date.now(), animeId: input.animeId, episode: input.episode,
        title: input.title || `Anime n° ${input.animeId}`, message: e.message
      };
      await saveQueue(user, [...others, item]);
      return { queued: true, message: 'En attente de connexion. Nouvel essai automatique dans 5 min.' };
    }
  });
}

export function flushPending({ uid, cancel = false, force = false } = {}) {
  return lock('library', async () => {
    const account = await mal.account();
    if (!account.connected) {
      await chrome.alarms.clear('retry');
      if (uid) throw new Error('Connecte-toi pour gérer les envois.');
      return [];
    }
    const pending = await readUser(account.user, 'pending');
    const results = [];
    // Chaque tentative relit l'état distant. Un renvoi ne fait jamais reculer un compteur.
    for (const item of [...pending]) {
      if (uid ? uid !== item.uid : item.blocked) continue;
      let result;
      if (cancel) result = { cancelled: true, message: 'Envoi retiré.' };
      else {
        try {
          result = await applyEpisode(account.user, { ...item, manual: false, force: Boolean(uid && force) });
        } catch (error) {
          result = { message: error.message, retry: error.retry || error.status === 401, error: true };
        }
      }
      if (result.ok || result.skipped || result.cancelled) pending.splice(pending.indexOf(item), 1);
      else Object.assign(item, { blocked: !result.retry, confirm: !!result.needsConfirm, message: result.message });
      results.push({ ...result, item, user: account.user });
      await saveUser(account.user, 'pending', pending);
      if (result.retry) break;
    }
    await schedule(pending);
    return results;
  });
}

export function undo(uid) {
  return lock('library', async () => {
    const user = await activeUser();
    const history = await readUser(user, 'history');
    const entry = history.find(h => h.uid === uid && !h.undone);
    if (!entry) throw new Error('Action déjà annulée ou introuvable.');
    const recent = history.filter(h => h.animeId === entry.animeId && !h.undone);
    if (recent[0] !== entry) throw new Error('Annule d’abord la modification la plus récente de cet anime.');
    const current = (await mal.details(entry.animeId)).my_list_status;
    if (current?.num_episodes_watched !== entry.episode ||
        (entry.updated && current.updated_at !== entry.updated) ||
        (entry.changes?.status && current.status !== entry.changes.status) ||
        (!entry.previous && (current.score || 0) > 0)) {
      throw new Error('La fiche a changé sur MyAnimeList. Vérifie-la avant de la modifier.');
    }
    const body = restoreBody(entry.previous, entry.changes);
    if (body) {
      const restored = await mal.update(entry.animeId, body);
      if (recent[1]) recent[1].updated = restored.updated_at;
    } else await mal.remove(entry.animeId);
    entry.undone = true;
    await saveUser(user, 'history', history);
    return { message: 'Modification annulée.', watched: entry.previous?.num_episodes_watched ?? null };
  });
}

export function trimHistory(limit) {
  return lock('library', async () => {
    const { user } = await mal.account();
    if (!user) return;
    const history = await readUser(user, 'history');
    if (history.length > limit) await saveUser(user, 'history', history.slice(0, limit));
  });
}
