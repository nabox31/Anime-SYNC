import { CHECKS, DEFAULT_SETTINGS, RANGES, cleanDomain, normalizeSettings } from '../lib/config.js';
import { $, notice, save, send, theme } from '../ui/client.js';

let saved;
const nav = [...document.querySelectorAll('nav a')];
function navigate() {
  const section = nav.find(a => a.hash === location.hash)?.hash || '#compte';
  for (const link of nav) {
    if (link.hash === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    $(link.hash.slice(1)).hidden = link.hash !== section;
  }
  $('toolbar').hidden = !['#lecture', '#interface', '#sites'].includes(section);
  notice('');
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);
navigate();

$('version').textContent = 'Version ' + chrome.runtime.getManifest().version;
$('redirect').textContent = chrome.identity.getRedirectURL();
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('redirect').textContent);
    notice('Adresse copiée.');
  } catch { notice('Sélectionne l’adresse pour la copier manuellement.', true); }
};

function showAccount(account) {
  $('account').textContent = account.user || 'MyAnimeList';
  $('state').textContent = account.connected ? 'Compte connecté' : 'Non connecté';
  $('connection').classList.toggle('online', account.connected);
  $('clientId').value = account.clientId;
  $('clientSecret').value = '';
  $('logout').hidden = !account.connected;
  $('auth').hidden = account.connected;
}

async function connection(type) {
  $('login').disabled = $('logout').disabled = true;
  try {
    const clientId = $('clientId').value.trim();
    if (type === 'login' && !clientId) throw new Error('Renseigne ton Client ID.');
    notice(type === 'login' ? 'Autorise l’accès dans la fenêtre MyAnimeList…' : 'Déconnexion…');
    await send({ type, clientId, secret: $('clientSecret').value.trim() });
    showAccount((await send({ type: 'overview' })).account);
    notice(type === 'login' ? 'Ton compte est connecté.' : 'Compte déconnecté.');
  } catch (e) { notice(e.message, true); }
  finally { $('login').disabled = $('logout').disabled = false; }
}
$('auth').onsubmit = e => { e.preventDefault(); connection('login'); };
$('logout').onclick = () => connection('logout');

function preview() {
  theme($('preferences').elements.theme.value);
  for (const key of ['autoOpenPanel', 'overlayCompact']) $(key).disabled = !$('showOverlay').checked;
  const time = percent => {
    const sec = Math.round(24 * 60 * percent / 100);
    return `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')} s`;
  };
  $('example').textContent = $('mode').value === 'manual' ? 'Seul le bouton de validation met à jour ta liste.' :
    `Sur un épisode de 24 min, atteins ${time($('threshold').value)} et regarde au moins ${time($('minWatched').value)}.`;
}

function populate(settings) {
  saved = settings;
  $('mode').value = settings.mode;
  $('preferences').elements.theme.value = settings.theme;
  for (const [k, [min, max]] of Object.entries(RANGES)) Object.assign($(k), { min, max, value: settings[k] });
  for (const k of CHECKS) $(k).checked = settings[k];
  for (const k of ['domains', 'readers']) $(k).value = settings[k].join('\n');
  $('dirty').textContent = '';
  preview();
}

function changed() {
  notice('');
  $('dirty').textContent = 'Modifications non enregistrées';
  preview();
}
$('preferences').oninput = changed;
$('reset').onclick = () => { populate(saved); notice('Modifications annulées.'); };
$('defaults').onclick = () => {
  $('domains').value = DEFAULT_SETTINGS.domains.join('\n');
  $('readers').value = '';
  changed();
};

function invalid(field, message) {
  const hash = '#' + field.closest('section').id;
  if (location.hash !== hash) {
    history.replaceState(null, '', hash);
    navigate();
  }
  field.focus();
  throw new Error(message);
}

$('preferences').onsubmit = async event => {
  event.preventDefault();
  $('save').disabled = true;
  try {
    const patch = { mode: $('mode').value, theme: $('preferences').elements.theme.value };
    for (const [key, [min, max]] of Object.entries(RANGES)) {
      if (!$(key).validity.valid) invalid($(key), `Saisis un nombre entier entre ${min} et ${max}.`);
      patch[key] = $(key).valueAsNumber;
    }
    for (const k of CHECKS) patch[k] = $(k).checked;
    for (const k of ['domains', 'readers']) {
      const values = $(k).value.split(/[\s,]+/).filter(Boolean);
      const bad = values.find(v => !cleanDomain(v));
      if (bad) invalid($(k), `Adresse invalide « ${bad} ».`);
      patch[k] = values;
    }
    const settings = normalizeSettings(patch);
    const sitesChanged = ['domains', 'readers'].some(k => settings[k].join() !== saved[k].join());
    populate(await save(settings));
    notice('Réglages enregistrés.' + (sitesChanged ? ' Recharge les pages concernées.' : ''));
  } catch (e) { notice(e.message, true); }
  finally { $('save').disabled = false; }
};

async function showMappings() {
  const { mappings = {} } = await chrome.storage.local.get('mappings');
  const rows = Object.entries(mappings).map(([key, m]) => {
    const line = document.createElement('div');
    line.className = 'line';
    const label = document.createElement('span');
    label.className = 'grow';
    label.textContent = `${m.source} (${m.site}) → ${m.title}${m.offset ? ` · décalage ${m.offset}` : ''}`;
    const del = document.createElement('button');
    del.textContent = 'Oublier';
    del.onclick = () => send({ type: 'forget', key }).catch(e => notice(e.message, true));
    line.append(label, del);
    return line;
  });
  $('mappings').replaceChildren(...(rows.length ? rows : ['Aucune fiche mémorisée pour le moment.']));
}

try {
  const { settings, account } = await send({ type: 'overview' });
  showAccount(account);
  populate(settings);
  await showMappings();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.mappings) showMappings();
    if (changes.settings && !$('dirty').textContent) populate(normalizeSettings(changes.settings.newValue));
    if (changes.auth) send({ type: 'overview' }).then(o => showAccount(o.account));
  });
} catch (e) { notice(e.message, true); }
