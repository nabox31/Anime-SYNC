export const DEFAULT_SETTINGS = {
  mode: 'auto', threshold: 85, minWatched: 50, minDuration: 180,
  confirmJump: true, setDates: true, showOverlay: true, notifySaved: true,
  notifyAsk: true, notifyErrors: true, overlayCompact: false, autoOpenPanel: true,
  theme: 'violet', privacyMode: false, keepHistory: 50, progressReset: true,
  domains: [
    'anime-sama.fr', 'anime-sama.si', 'anime-sama.tv', 'anime-sama.to', 'anime-sama.org', 'anime-sama.eu',
    'voiranime.com', 'voiranime.to', 'voiranime.tv', 'voir-anime.to'
  ],
  readers: []
};

export const RANGES = {
  threshold: [50, 99], minWatched: [0, 95], minDuration: [60, 1200], keepHistory: [10, 200]
};
export const CHECKS = Object.keys(DEFAULT_SETTINGS).filter(k => typeof DEFAULT_SETTINGS[k] === 'boolean');

export function cleanDomain(input) {
  try {
    const raw = String(input).trim();
    if (!raw || /[\s\\*@]/.test(raw)) return null;
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
    if (host.length > 253 || !host.includes('.') || /^\d+(\.\d+)*$/.test(host)) return null;
    return host.split('.').every(p => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p)) ? host : null;
  } catch { return null; }
}

export const domainEnabled = (host, domains) => domains.some(d => host === d || host.endsWith('.' + d));
export const originFor = host => `*://*.${host}/*`;
export const allHosts = settings => [...new Set([...settings.domains, ...settings.readers])];
export const extraOrigins = settings => allHosts(settings)
  .filter(host => !domainEnabled(host, DEFAULT_SETTINGS.domains)).map(originFor);

export function normalizeSettings(input = {}) {
  const out = { ...DEFAULT_SETTINGS };
  if (['auto', 'manual', 'ask'].includes(input.mode)) out.mode = input.mode;
  if (['violet', 'ocean', 'rose', 'emerald'].includes(input.theme)) out.theme = input.theme;
  for (const [k, [min, max]] of Object.entries(RANGES)) {
    if (Number.isFinite(input[k])) out[k] = Math.max(min, Math.min(max, Math.round(input[k])));
  }
  for (const k of CHECKS) if (typeof input[k] === 'boolean') out[k] = input[k];
  for (const k of ['domains', 'readers']) {
    if (Array.isArray(input[k])) out[k] = [...new Set(input[k].map(cleanDomain).filter(Boolean))];
  }
  out.readers = out.readers.filter(host => !domainEnabled(host, out.domains));
  return out;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return normalizeSettings(settings || {});
}
