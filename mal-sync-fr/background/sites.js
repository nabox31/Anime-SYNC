import { allHosts, extraOrigins, getSettings, normalizeSettings, originFor } from '../lib/config.js';
import { lock } from './store.js';

export const siteScripts = ['lib/parse.js', 'ui/theme.js', 'ui/panel.js', 'content/detect.js'];
export const playerScript = 'content/player.js';

async function configure(settings) {
  const allowed = new Set();
  await Promise.all(allHosts(settings).map(async host => {
    if (await chrome.permissions.contains({ origins: [originFor(host)] })) allowed.add(host);
  }));
  const registry = await chrome.scripting.getRegisteredContentScripts();
  const scripts = [
    { id: 'sites', js: siteScripts, matches: settings.domains.filter(d => allowed.has(d)).map(originFor) },
    { id: 'players', js: [playerScript], allFrames: true, matchOriginAsFallback: true,
      matches: [...allowed].map(originFor) }
  ];
  for (const script of scripts) {
    const exists = registry.some(s => s.id === script.id);
    if (!script.matches.length) {
      if (exists) await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
    } else if (exists) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  }
}

export const registerSites = () => lock('sites', async () => configure(await getSettings()));

export function saveSettings(patch) {
  return lock('sites', async () => {
    const old = await getSettings();
    const settings = normalizeSettings({ ...old, ...patch });
    const requested = extraOrigins(settings);
    if (requested.length && !await chrome.permissions.contains({ origins: requested })) {
      throw new Error('Autorise les domaines supplémentaires dans les réglages.');
    }
    await configure(settings);
    await chrome.storage.local.set({ settings });
    const removed = extraOrigins(old).filter(o => !requested.includes(o));
    if (removed.length) await chrome.permissions.remove({ origins: removed });
    return settings;
  });
}
