import * as mal from './lib/mal.js';
import { allHosts, domainEnabled, getSettings } from './lib/config.js';
import { getTab, lock, migrate, stored } from './background/store.js';
import { flushPending, overview, record, trimHistory, undo, validId } from './background/library.js';
import { registerSites, saveSettings, siteScripts, playerScript } from './background/sites.js';
import { clearTab, detected, episodeAction, onProgress, refreshTabs, slim, syncRetried, undoTab } from './background/episodes.js';

const ready = migrate();
const run = task => task.catch(error => console.warn('[MAL Sync FR]', error.message));

async function retryPending(action) {
  const results = await flushPending(action);
  await syncRetried(results);
  return results;
}

async function authorizePage(sender, type) {
  const { tab, frameId, documentId } = sender;
  const settings = await getSettings();
  const host = new URL(sender.origin && sender.origin !== 'null' ? sender.origin : sender.url).hostname;
  if (!tab || !host) throw new Error('Onglet inconnu.');
  if (type === 'progress' || type === 'track') {
    const current = await getTab(tab.id);
    if (!current?.user || !domainEnabled(host, allHosts(settings)) ||
        !domainEnabled(current.host, settings.domains) ||
        (frameId === 0 && current.documentId !== documentId) ||
        (tab.url && new URL(tab.url).hostname !== current.host)) return null;
    return current;
  }
  if (frameId !== 0 || !domainEnabled(host, settings.domains)) throw new Error('Site non activé.');
  return { host };
}

async function handle(msg, sender) {
  await ready;
  if (sender.id !== chrome.runtime.id) throw new Error('Expéditeur inconnu.');
  const page = !sender.url?.startsWith(chrome.runtime.getURL(''));
  const id = page ? sender.tab?.id : msg.tabId;
  if (page) {
    const context = await authorizePage(sender, msg.type);
    if (!context) return { tracked: false };
    switch (msg.type) {
      case 'track': return { token: context.token };
      case 'progress': return onProgress(id, msg);
      case 'detected': return detected(id, msg.info, context.host, sender.documentId);
      case 'cleared': return clearTab(id, sender.documentId);
    }
    const current = await getTab(id);
    if (!current || current.documentId !== sender.documentId || current.token !== msg.token) {
      throw new Error('Épisode inactif.');
    }
    if (msg.type === 'undo' && current.uid !== msg.uid) throw new Error('Action non autorisée.');
  }

  switch (msg.type) {
    case 'mark': case 'dismiss': case 'choose': case 'retry': return episodeAction(id, msg);
    case 'search': {
      const query = String(msg.query || '').trim().slice(0, 64);
      if (query.length < 3) throw new Error('Saisis au moins 3 caractères.');
      return (await mal.search(query)).map(slim);
    }
    case 'undo': {
      const result = await undo(msg.uid);
      await undoTab(msg.uid, result);
      return result;
    }
    case 'openOptions': return chrome.runtime.openOptionsPage();
  }
  if (page) throw new Error('Action non autorisée.');

  switch (msg.type) {
    case 'getState': return getTab(id);
    case 'overview': return overview();
    case 'list': return mal.watchingList(msg.offset);
    case 'direct': return record({
      animeId: validId(msg.animeId), title: msg.title, episode: msg.episode,
      user: msg.user, manual: true, force: !!msg.force
    });
    case 'pending': {
      if (!msg.uid) throw new Error('Envoi inconnu.');
      return (await retryPending(msg))[0];
    }
    case 'login': case 'logout': {
      const name = await lock('library', () => msg.type === 'login' ? mal.login(msg.clientId, msg.secret) : mal.logout());
      run(retryPending());
      return name;
    }
    case 'forget': return lock('mappings', async () => {
      const mappings = await stored('mappings', {});
      delete mappings[msg.key];
      await chrome.storage.local.set({ mappings });
    });
    case 'settings': {
      const settings = await saveSettings(msg.patch);
      await trimHistory(settings.keepHistory);
      await refreshTabs();
      if (Number.isInteger(id)) {
        const tab = await chrome.tabs.get(id);
        if (tab.url && domainEnabled(new URL(tab.url).hostname, settings.domains)) {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: siteScripts });
          await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: [playerScript] })
            .catch(() => {}); // Les lecteurs sans autorisation restent inactifs.
        }
      }
      return settings;
    }
    default: throw new Error('Message inconnu.');
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(data => reply({ ok: true, data }), e => reply({ ok: false, error: e.message }));
  return true;
});
chrome.storage.onChanged.addListener((changes, area) => {
  const auth = changes.auth;
  if (area === 'local' && auth && auth.oldValue?.user !== auth.newValue?.user) run(refreshTabs(true));
});
chrome.tabs.onRemoved.addListener(id => run(clearTab(id)));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading' && !change.url) run(clearTab(id));
  else if (change.url) run(getTab(id).then(state => {
    if (state && new URL(change.url).hostname !== state.host) return clearTab(id, state.documentId);
  }));
});
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === 'retry') run(ready.then(() => retryPending()));
});
chrome.permissions.onRemoved.addListener(() => run(registerSites()));
chrome.runtime.onInstalled.addListener(({ reason }) => {
  run(ready.then(registerSites));
  if (reason === 'install') run(chrome.runtime.openOptionsPage());
});
chrome.runtime.onStartup.addListener(() => {
  run(ready.then(registerSites));
  run(ready.then(() => retryPending()));
});
