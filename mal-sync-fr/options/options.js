import { getSettings, saveSettings, cleanDomain } from '../lib/config.js';
import * as mal from '../lib/mal.js';
const $ = (id) => document.getElementById(id);
const notify = (type) => chrome.runtime.sendMessage({ type });
function status(text) { $('status').textContent = text; $('status').hidden = false; }

$('redirect').textContent = chrome.identity.getRedirectURL();
$('copy').onclick = async () => { await navigator.clipboard.writeText($('redirect').textContent); status('Adresse copiée.'); };

async function showAccount() {
  const a = await mal.account();
  $('account').textContent = a.connected ? `✅ Connecté en tant que ${a.user || '(inconnu)'}` : '❌ Non connecté';
  $('clientId').value = a.clientId;
  $('clientSecret').value = a.clientSecret;
  $('logout').hidden = !a.connected;
}
$('login').onclick = async () => {
  const id = $('clientId').value.trim();
  if (!id) return status('Colle d’abord ton Client ID.');
  status('Fenêtre de connexion ouverte…');
  try {
    const user = await mal.login(id, $('clientSecret').value.trim());
    status(`Connecté : ${user}. Tu peux regarder un épisode !`);
    await notify('accountChanged');
    await showAccount();
  } catch (e) { status(`Échec : ${e.message} — vérifie le Client ID et l’adresse de redirection (voir le tutoriel).`); }
};
$('logout').onclick = async () => { await mal.logout(); await showAccount(); status('Déconnecté.'); };

const NUMBERS = { threshold: [50, 99], minWatched: [0, 95], minDuration: [60, 1200] };
const CHECKS = ['confirmJump', 'setDates', 'showOverlay', 'notifySaved', 'notifyAsk', 'notifyErrors', 'autoOpenPanel', 'overlayCompact', 'privacyMode', 'progressReset'];
async function showSettings() {
  const s = await getSettings();
  $('mode').value = s.mode;
  for (const k of Object.keys(NUMBERS)) $(k).value = s[k];
  for (const k of CHECKS) $(k).checked = s[k];
  $('domains').value = s.domains.join('\n');
  $('theme').value = s.theme || 'violet'; $('keepHistory').value = s.keepHistory || 50;
}
$('save').onclick = async () => {
  const patch = { mode: $('mode').value, theme: $('theme').value, keepHistory: Math.min(200, Math.max(10, Number($('keepHistory').value) || 50)) };
  const old = await getSettings();
  for (const [k, [min, max]] of Object.entries(NUMBERS)) {
    const v = $(k).value === '' ? NaN : Number($(k).value);
    patch[k] = Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : old[k];
  }
  for (const k of CHECKS) patch[k] = $(k).checked;
  const lines = $('domains').value.split(/[\s,]+/).filter(Boolean);
  const invalid = lines.filter((l) => !cleanDomain(l));
  patch.domains = [...new Set(lines.map(cleanDomain).filter(Boolean))];
  await saveSettings(patch);
  await notify('settingsChanged');
  await showSettings();
  status(invalid.length ? `Enregistré. Adresses ignorées : ${invalid.join(', ')}` : 'Réglages enregistrés. Actualise les pages ouvertes.');
};

async function showMappings() {
  const { mappings = {} } = await chrome.storage.local.get('mappings');
  const rows = Object.entries(mappings).map(([key, m]) => {
    const line = document.createElement('div'); line.className = 'line';
    const text = document.createElement('span');
    text.textContent = `${m.source} (${m.site}) → ${m.title}${m.offset ? `, décalage ${m.offset}` : ''}`;
    const del = document.createElement('button'); del.textContent = 'Supprimer';
    del.onclick = async () => {
      const { mappings: now = {} } = await chrome.storage.local.get('mappings');
      delete now[key];
      await chrome.storage.local.set({ mappings: now });
      showMappings();
    };
    line.append(text, del);
    return line;
  });
  $('mappings').replaceChildren(...(rows.length ? rows : [document.createTextNode('Aucune pour le moment.')]));
}
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.mappings) showMappings(); });

showAccount(); showSettings(); showMappings();
