import { getSettings, saveSettings, cleanDomain, domainEnabled } from './lib/config.js';
import * as mal from './lib/mal.js';
import { resolveAnime, findOverflow } from './lib/match.js';
import { computeUpdate, restoreBody } from './lib/sync.js';

/* Notifications natives, réglables depuis les options */
async function msfNotify(kind, title, message) {
  const settings = await getSettings();
  const enabled = kind === 'saved' ? settings.notifySaved : kind === 'ask' ? settings.notifyAsk : settings.notifyErrors;
  if (!enabled || !chrome.notifications) return;
  const safeTitle = settings.privacyMode ? 'MAL Sync FR' : title;
  try { await chrome.notifications.create(`msf-${kind}-${Date.now()}`, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: safeTitle, message, priority: 1 }); } catch {}
}

/* ---------- utilitaires ---------- */
const queues = new Map();
function lock(name, fn) {
  const run = (queues.get(name) || Promise.resolve()).then(fn, fn);
  queues.set(name, run.catch(() => {}));
  return run;
}
const stored = async (key, fallback) => (await chrome.storage.local.get(key))[key] ?? fallback;
const tabKey = (id) => `tab:${id}`;
const getTab = async (id) => (await chrome.storage.session.get(tabKey(id)))[tabKey(id)] || null;
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const slim = (a) => a && {
  id: a.id, title: a.title, en: a.alternative_titles?.en || '', total: a.num_episodes || 0,
  type: a.media_type || '', year: String(a.start_date || '').slice(0, 4),
  picture: a.main_picture?.medium || '', watched: a.my_list_status?.num_episodes_watched ?? null
};

async function publish(tabId, state) {
  await chrome.storage.session.set({ [tabKey(tabId)]: state });
  const settings = await getSettings();
  chrome.tabs.sendMessage(tabId, { type: 'state', state: { ...state, showOverlay: settings.showOverlay, theme: settings.theme, overlayCompact: settings.overlayCompact, autoOpenPanel: settings.autoOpenPanel } }, { frameId: 0 }).catch(() => {});
}

/** Modifie l'état d'un onglet seulement s'il affiche toujours le même épisode. */
const patchTab = (tabId, sig, patch) => lock(tabKey(tabId), async () => {
  const state = await getTab(tabId);
  if (!state || state.sig !== sig) return null;
  const next = { ...state, ...patch };
  await publish(tabId, next);
  return next;
});

/* ---------- enregistrement des sites ---------- */
function registerSites() {
  return lock('register', async () => {
    const { domains } = await getSettings();
    await chrome.scripting.unregisterContentScripts({ ids: ['sites'] }).catch(() => {});
    if (!domains.length) return;
    await chrome.scripting.registerContentScripts([{
      id: 'sites', js: ['lib/parse.js', 'lib/panel.js', 'content/detect.js'], runAt: 'document_idle',
      matches: domains.map((d) => `*://*.${d}/*`)
    }]);
  });
}

/* ---------- association avec MAL ---------- */
async function identify(info) {
  const mappings = await stored('mappings', {});
  const saved = mappings[info.key];
  if (saved) {
    const anime = await mal.details(saved.id);
    // Numérotation continue : l'épisode dépasse la fiche mémorisée
    const over = info.kind === 'tv' ? await findOverflow(anime, info.episode + saved.offset, mal.details) : null;
    if (over) return { anime: slim(over.anime), offset: saved.offset + over.offset, sure: false, candidates: [slim(over.anime), slim(anime)] };
    return { anime: slim(anime), offset: saved.offset, sure: true, candidates: [slim(anime)] };
  }
  const r = await resolveAnime(info, { search: mal.search, details: mal.details });
  return { anime: slim(r.anime), offset: r.offset, sure: r.sure, candidates: r.candidates.map(slim) };
}

async function onDetected(tabId, info, host) {
  const sig = `${info.key}#${info.episode}`;
  const fresh = await lock(tabKey(tabId), async () => {
    const old = await getTab(tabId);
    // Les états interrompus (erreur, recherche ou envoi coupé) sont relancés
    if (old?.sig === sig && !['error', 'login', 'searching', 'saving'].includes(old.phase)) { await publish(tabId, old); return null; }
    const state = { sig, info, host, phase: 'searching', match: null, message: '', progress: 0, done: false };
    await publish(tabId, state);
    return state;
  });
  if (fresh) await runIdentify(tabId, sig, info);
}

async function runIdentify(tabId, sig, info) {
  if (!(await mal.account()).connected) return patchTab(tabId, sig, { phase: 'login' });
  try {
    const match = await identify(info);
    const phase = match.anime && match.sure ? 'ready' : 'choose';
    await patchTab(tabId, sig, { phase, match, message: '' });
    // Épisode terminé pendant la recherche
    const state = await getTab(tabId);
    if (state?.sig === sig && state.finished && phase === 'ready') await autoFinish(tabId, sig);
  } catch (e) {
    await patchTab(tabId, sig, { phase: e.status === 401 ? 'login' : 'error', message: e.message });
  }
}

/* ---------- écriture sur MAL ---------- */
function applyEpisode({ animeId, episode, manual, force }) {
  return lock(`anime:${animeId}`, async () => {
    const settings = await getSettings();
    const anime = await mal.details(animeId);
    const previous = anime.my_list_status || null;
    const plan = computeUpdate({ list: previous, total: anime.num_episodes, episode, manual, setDates: settings.setDates, today: today() });
    if (plan.skip) return { ok: false, skipped: true, message: plan.skip };
    if (!manual && !force && settings.confirmJump && plan.jump) {
      return { ok: false, needsConfirm: true, message: `Tu passes de ${plan.current} à ${episode} épisodes vus. Confirmer ?` };
    }
    await mal.update(animeId, plan.body);
    const entry = { uid: crypto.randomUUID(), at: Date.now(), animeId, title: anime.title, episode, previous, undone: false };
    await lock('history', async () => chrome.storage.local.set({ history: [entry, ...(await stored('history', []))].slice(0, 50) }));
    const suffix = plan.body.status === 'completed' ? ' — anime terminé 🎉' : plan.rewatch ? ' (revisionnage)' : '';
    return { ok: true, uid: entry.uid, message: `Épisode ${episode} enregistré sur MAL${suffix}` };
  });
}

async function queueRetry(item) {
  await lock('pending', async () => {
    const pending = (await stored('pending', [])).filter((p) => !(p.animeId === item.animeId && p.episode === item.episode));
    await chrome.storage.local.set({ pending: [...pending, item].slice(-50) });
  });
  await chrome.alarms.create('retry', { periodInMinutes: 5 });
}

async function flushPending() {
  await lock('pending', async () => {
    const keep = [];
    for (const item of await stored('pending', [])) {
      try { await applyEpisode({ ...item, manual: false, force: true }); }
      catch (e) { if (e.retry || e.status === 401) keep.push(item); }
    }
    await chrome.storage.local.set({ pending: keep });
    if (!keep.length) await chrome.alarms.clear('retry');
  });
}

/** Marque l'épisode affiché dans un onglet. */
async function markTab(tabId, { sig, episode, manual, force }) {
  const state = await getTab(tabId);
  if (!state || state.sig !== sig || !state.match?.anime || state.phase === 'saving') return;
  const animeId = state.match.anime.id;
  const target = episode ?? state.info.episode + state.match.offset;
  await patchTab(tabId, sig, { phase: 'saving', message: '' });
  try {
    const r = await applyEpisode({ animeId, episode: target, manual, force });
    const match = { ...state.match, anime: { ...state.match.anime, watched: r.ok ? target : state.match.anime.watched } };
    await patchTab(tabId, sig, {
      match, message: r.message, uid: r.uid || null, done: r.ok || r.skipped,
      phase: r.needsConfirm ? 'jump' : r.ok ? 'saved' : 'ready'
    });
    if (r.ok) await msfNotify('saved', state.match.anime.title, `Épisode ${target} synchronisé avec MyAnimeList${r.message.includes('terminé') ? ' · série terminée !' : ''}`);
    else if (r.needsConfirm) await msfNotify('ask', 'Confirmation nécessaire', r.message);
  } catch (e) {
    if (e.retry) await queueRetry({ animeId, episode: target });
    await patchTab(tabId, sig, {
      phase: 'ready', done: Boolean(e.retry),
      message: e.retry ? `${e.message} Nouvel essai automatique dans quelques minutes.` : e.message
    });
    await msfNotify('error', 'Synchronisation échouée', e.message || 'Une erreur est survenue.');
  }
}

async function autoFinish(tabId, sig) {
  const state = await getTab(tabId);
  if (!state || state.sig !== sig || state.done) return;
  const { mode } = await getSettings();
  if (mode === 'manual') return;
  if (state.phase === 'choose') return patchTab(tabId, sig, { message: 'Épisode terminé : confirme l’anime pour l’enregistrer.' });
  if (state.phase !== 'ready') return;
  if (mode === 'ask') { await patchTab(tabId, sig, { phase: 'ask', message: 'Épisode terminé. L’ajouter à ta liste ?' }); await msfNotify('ask', 'Épisode prêt à synchroniser', 'Confirme dans le panneau MAL Sync FR pour enregistrer cet épisode.'); return; }
  await markTab(tabId, { sig, manual: false });
}

async function onProgress(tabId, p) {
  const settings = await getSettings();
  const state = await getTab(tabId);
  if (!state) return { tracked: false };
  if (!(p.duration >= settings.minDuration)) return { tracked: true };
  const sig = state.sig;
  const watched = await lock('progress', async () => {
    const all = await stored('progress', {});
    const seconds = Math.min(p.duration, (all[sig]?.s || 0) + Math.min(Math.max(p.delta || 0, 0), 60));
    all[sig] = { s: seconds, at: Date.now() };
    const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 200);
    await chrome.storage.local.set({ progress: Object.fromEntries(entries) });
    return seconds;
  });
  const percent = Math.min(100, Math.floor((p.time / p.duration) * 100));
  const finished = percent >= settings.threshold && watched >= (p.duration * settings.minWatched) / 100;
  const next = await patchTab(tabId, sig, { progress: percent, finished: state.finished || finished });
  if (next && finished && !state.finished) await autoFinish(tabId, sig);
  return { tracked: true };
}

async function choose(tabId, { sig, animeId, offset }) {
  const state = await getTab(tabId);
  if (!state || state.sig !== sig) return;
  const anime = slim(await mal.details(animeId));
  const shift = Number.isInteger(offset) ? offset : 0;
  await lock('mappings', async () => {
    const mappings = await stored('mappings', {});
    mappings[state.info.key] = { id: anime.id, offset: shift, title: anime.title, site: state.info.site, source: state.info.title };
    await chrome.storage.local.set({ mappings });
  });
  await patchTab(tabId, sig, { phase: 'ready', done: false, message: 'Association enregistrée.', match: { anime, offset: shift, sure: true, candidates: [anime] } });
  if (state.finished) await autoFinish(tabId, sig);
}

async function undo(uid) {
  return lock('history', async () => {
    const history = await stored('history', []);
    const entry = history.find((h) => h.uid === uid && !h.undone);
    if (!entry) throw new Error('Action déjà annulée ou introuvable.');
    if (history.find((h) => h.animeId === entry.animeId && !h.undone) !== entry) throw new Error('Annule d’abord la modification la plus récente de cet anime.');
    const body = restoreBody(entry.previous);
    if (body) await mal.update(entry.animeId, body); else await mal.remove(entry.animeId);
    entry.undone = true;
    await chrome.storage.local.set({ history });
    return { message: 'Modification annulée.' };
  });
}

/* ---------- messages ---------- */
async function handle(msg, sender) {
  const fromPage = !sender.url?.startsWith(chrome.runtime.getURL(''));
  const tabId = fromPage ? sender.tab?.id : msg.tabId;

  switch (msg.type) {
    case 'detected': return onDetected(tabId, msg.info, new URL(sender.url).hostname);
    case 'cleared': return lock(tabKey(tabId), () => chrome.storage.session.remove(tabKey(tabId)));
    case 'progress': return onProgress(tabId, msg);
    case 'getState': {
      const state = await getTab(tabId);
      return state && { ...state, showOverlay: (await getSettings()).showOverlay };
    }
    case 'mark': return markTab(tabId, { sig: msg.sig, episode: msg.episode, manual: Boolean(msg.manual), force: Boolean(msg.force) });
    case 'dismiss': return patchTab(tabId, msg.sig, { phase: 'ready', done: true, message: 'Épisode non enregistré.' });
    case 'choose': return choose(tabId, msg);
    case 'retry': {
      const state = await getTab(tabId);
      if (state?.sig !== msg.sig) return;
      await patchTab(tabId, msg.sig, { phase: 'searching', message: '' });
      return runIdentify(tabId, msg.sig, state.info);
    }
    case 'search': return (await mal.search(String(msg.query).slice(0, 64))).map(slim);
    case 'undo': {
      const r = await undo(msg.uid);
      const state = tabId != null ? await getTab(tabId) : null;
      if (state?.uid === msg.uid) await patchTab(tabId, state.sig, { phase: 'ready', uid: null, done: true, message: r.message });
      return r;
    }
    case 'openOptions': return chrome.runtime.openOptionsPage();
  }

  // Actions réservées aux pages de l'extension
  if (fromPage) throw new Error('Action non autorisée.');
  switch (msg.type) {
    case 'overview': return {
      account: await mal.account().then(({ connected, user }) => ({ connected, user })),
      settings: await getSettings(), history: await stored('history', []), pending: (await stored('pending', [])).length
    };
    case 'list': return mal.watchingList();
    case 'direct': return applyEpisode({ animeId: msg.animeId, episode: msg.episode, manual: true });
    case 'addSite': {
      const domain = cleanDomain(msg.domain);
      if (!domain) throw new Error('Adresse invalide.');
      const { domains } = await getSettings();
      if (!domainEnabled(domain, domains)) await saveSettings({ domains: [...domains, domain] });
      await registerSites();
      if (tabId != null) await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/parse.js', 'lib/panel.js', 'content/detect.js'] });
      return { domain };
    }
    case 'settingsChanged': {
      await registerSites();
      return;
    }
    case 'accountChanged': {
      // Relance la détection des onglets ouverts après connexion
      const all = await chrome.storage.session.get(null);
      for (const [key, state] of Object.entries(all)) {
        if (key.startsWith('tab:') && ['login', 'error'].includes(state.phase)) {
          const id = Number(key.slice(4));
          await patchTab(id, state.sig, { phase: 'searching' });
          runIdentify(id, state.sig, state.info);
        }
      }
      flushPending();
      return;
    }
    default: throw new Error('Message inconnu.');
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then((data) => reply({ ok: true, data }), (e) => reply({ ok: false, error: e.message }));
  return true;
});
chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove(tabKey(id)));
// Si l'onglet part vers un autre site, ses vidéos ne doivent plus compter pour l'épisode
chrome.tabs.onUpdated.addListener((id, change) => {
  if (!change.url) return;
  lock(tabKey(id), async () => {
    const state = await getTab(id);
    if (state && new URL(change.url).hostname !== state.host) await chrome.storage.session.remove(tabKey(id));
  });
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'retry') flushPending(); });
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await registerSites();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => { registerSites(); flushPending(); });
// Les jetons ne doivent pas être lisibles par les scripts injectés dans les pages.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
