import { extraOrigins } from '../lib/config.js';

export const $ = id => document.getElementById(id);
export async function send(msg) {
  const response = await chrome.runtime.sendMessage(msg);
  if (!response?.ok) throw new Error(response?.error || 'Actualise l’extension.');
  return response.data;
}

export async function save(settings, tabId) {
  const origins = extraOrigins(settings);
  if (origins.length && !await chrome.permissions.request({ origins })) {
    throw new Error('Autorisation refusée. Les réglages restent inchangés.');
  }
  return send({ type: 'settings', patch: settings, tabId });
}

export function notice(text, error = false) {
  const area = $('notice');
  area.hidden = !text;
  area.classList.toggle('error', error);
  area.textContent = text;
}

export const theme = name => { document.documentElement.dataset.theme = name; };
