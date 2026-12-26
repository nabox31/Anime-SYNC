/* Client de l'API officielle MyAnimeList v2 (OAuth2 + PKCE « plain »). */
import { lock } from '../background/store.js';

const AUTH = 'https://myanimelist.net/v1/oauth2';
const API = 'https://api.myanimelist.net/v2';
const FIELDS = 'alternative_titles,num_episodes,media_type,start_date,my_list_status{status,num_episodes_watched,is_rewatching,start_date,finish_date,num_times_rewatched,updated_at,score}';

export class MalError extends Error {
  constructor(message, { status = 0, retry = false } = {}) { super(message); this.status = status; this.retry = retry; }
}

const readAuth = async () => (await chrome.storage.local.get('auth')).auth || {};
const writeAuth = (auth) => chrome.storage.local.set({ auth });

export function randomString(length = 96) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => chars[b % chars.length]).join('');
}

async function fetchMal(url, options) {
  try {
    return await fetch(url, {
      ...options, signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit'
    });
  } catch {
    throw new MalError('MyAnimeList ne répond pas.', { retry: true });
  }
}

async function tokenRequest(params) {
  const res = await fetchMal(`${AUTH}/token`, {
    method: 'POST', body: new URLSearchParams(params)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const detail = data.message || data.hint || data.error || `HTTP ${res.status}`;
    throw new MalError(`Connexion refusée par MyAnimeList : ${detail}`, { status: res.status, retry: res.status === 429 || res.status >= 500 });
  }
  return { access: data.access_token, refresh: data.refresh_token, expiresAt: Date.now() + data.expires_in * 1000 };
}

const credentials = (a) => ({ client_id: a.clientId, ...(a.clientSecret ? { client_secret: a.clientSecret } : {}) });

export async function login(clientId, clientSecret = '') {
  const redirect = chrome.identity.getRedirectURL();
  const verifier = randomString();
  const state = randomString(24);
  const url = `${AUTH}/authorize?` + new URLSearchParams({
    response_type: 'code', client_id: clientId, state, redirect_uri: redirect,
    code_challenge: verifier, code_challenge_method: 'plain'
  });
  const answer = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  const back = new URL(answer);
  if (back.origin + back.pathname !== redirect) throw new MalError('Redirection de connexion inattendue.');
  if (back.searchParams.get('state') !== state) throw new MalError('Réponse de connexion invalide (state différent).');
  const code = back.searchParams.get('code');
  if (!code) throw new MalError('Autorisation refusée.');
  const base = { clientId, clientSecret };
  const tokens = await tokenRequest({ ...credentials(base), grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  const response = await fetchMal(`${API}/users/@me`, { headers: { Authorization: `Bearer ${tokens.access}` } });
  const me = await response.json().catch(() => null);
  if (!response.ok || !me?.name) throw new MalError('Impossible de vérifier le compte MyAnimeList.');
  await lock('auth', () => writeAuth({ ...base, ...tokens, user: me.name }));
  return me.name;
}

export async function logout() {
  await lock('auth', async () => writeAuth({ clientId: (await readAuth()).clientId }));
}

export async function account() {
  const a = await readAuth();
  return { connected: Boolean(a.access && a.user), user: a.user || null, clientId: a.clientId || '' };
}

let refreshing = null;
function refresh(access) {
  refreshing ||= lock('auth', async () => {
    const a = await readAuth();
    if (a.access !== access) return;
    try {
      if (!a.refresh) throw new MalError('Session expirée.', { status: 401 });
      const tokens = await tokenRequest({ ...credentials(a), grant_type: 'refresh_token', refresh_token: a.refresh });
      await writeAuth({ ...a, ...tokens, refresh: tokens.refresh || a.refresh });
    } catch (e) {
      if (!e.retry) {
        await writeAuth({ clientId: a.clientId });
        throw new MalError('Session expirée : reconnecte-toi dans les options.', { status: 401 });
      }
      throw e;
    }
  }).finally(() => { refreshing = null; });
  return refreshing;
}

async function request(path, { method = 'GET', body, retried = false } = {}) {
  let a = await readAuth();
  if (!a.access) throw new MalError('Non connecté à MyAnimeList.', { status: 401 });
  if (!retried && a.expiresAt && Date.now() > a.expiresAt - 60000) {
    await refresh(a.access);
    const fresh = await readAuth();
    if (fresh.user !== a.user || !fresh.access) throw new MalError('Compte modifié.', { status: 401 });
    a = fresh;
  }
  const headers = { Authorization: `Bearer ${a.access}` };
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const res = await fetchMal(API + path, { method, headers, body: body ? new URLSearchParams(body) : undefined });
  if (res.status === 401 && !retried) {
    await refresh(a.access);
    if ((await readAuth()).user !== a.user) throw new MalError('Compte modifié.', { status: 401 });
    return request(path, { method, body, retried: true });
  }
  if (res.status === 401) {
    await lock('auth', async () => {
      if ((await readAuth()).access === a.access) await writeAuth({ clientId: a.clientId });
    });
    throw new MalError('Session expirée. Reconnecte-toi.', { status: 401 });
  }
  if (method === 'DELETE' && res.status === 404) return {};
  if (res.status === 204) return {};
  const data = await res.json().catch(() => null);
  if (!data) throw new MalError('Réponse illisible de MyAnimeList.', { status: res.status, retry: true });
  if (!res.ok) {
    throw new MalError(`MyAnimeList : ${data.message || data.error || 'erreur'} (HTTP ${res.status})`,
      { status: res.status, retry: res.status === 429 || res.status >= 500 });
  }
  return data;
}

export async function search(q) {
  try {
    const found = await request('/anime?' + new URLSearchParams({ q, limit: '15', nsfw: 'true', fields: FIELDS }));
    return found.data?.map((d) => d.node) || [];
  } catch (e) {
    if (e.status === 400) return []; // requête que MAL n'accepte pas : essayer la suivante
    throw e;
  }
}
export const details = (id) => request(`/anime/${Number(id)}?` + new URLSearchParams({ fields: FIELDS + ',related_anime' }));
export const update = (id, body) => request(`/anime/${Number(id)}/my_list_status`, { method: 'PATCH', body });
export const remove = (id) => request(`/anime/${Number(id)}/my_list_status`, { method: 'DELETE' });
export async function watchingList(offset = 0) {
  const page = await request('/users/@me/animelist?' + new URLSearchParams({
    status: 'watching', sort: 'list_updated_at', limit: '50', offset: String(offset),
    nsfw: 'true', fields: 'list_status,num_episodes'
  }));
  const items = page.data || [];
  return { items, next: page.paging?.next && items.length ? offset + items.length : null };
}
