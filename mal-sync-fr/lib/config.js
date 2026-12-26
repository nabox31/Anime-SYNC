export const DEFAULT_SETTINGS = {
  mode: 'auto',            // 'auto' | 'ask' | 'manual'
  threshold: 85,           // % de la vidéo à atteindre
  minWatched: 50,          // % réellement lu (empêche de valider en avançant à la fin)
  minDuration: 180,        // secondes : ignore pubs et bandes-annonces
  confirmJump: true,       // demander si on saute des épisodes
  setDates: true,          // remplir les dates de début et de fin
  showOverlay: true,       // panneau flottant sur les sites
  notifySaved: true,       // notification après synchronisation
  notifyAsk: true,         // notification lorsque confirmation requise
  notifyErrors: true,      // notification en cas d'erreur
  overlayCompact: false,    // affichage compact du panneau
  autoOpenPanel: true,     // ouvre le panneau lors d'une détection
  theme: 'violet',         // violet | ocean | rose | emerald
  privacyMode: false,      // masquer les titres dans les notifications
  keepHistory: 50,         // limite historique (10-200)
  progressReset: true,     // remise à zéro du suivi si changement d'épisode
  domains: [
    'anime-sama.fr', 'anime-sama.si', 'anime-sama.tv', 'anime-sama.to', 'anime-sama.org', 'anime-sama.eu',
    'voiranime.com', 'voiranime.to', 'voiranime.tv', 'voir-anime.to'
  ]
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

/** "https://www.Exemple.com/x" -> "exemple.com" ; null si invalide */
export function cleanDomain(input) {
  try {
    const raw = String(input).trim().toLowerCase();
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
    const host = url.hostname.replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
  } catch { return null; }
}

export function domainEnabled(hostname, domains) {
  return domains.some((d) => hostname === d || hostname.endsWith('.' + d));
}
