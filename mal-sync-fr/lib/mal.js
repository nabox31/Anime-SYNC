/* Client de l'API officielle MyAnimeList v2 (OAuth2 + PKCE « plain »). */
const AUTH = 'https://myanimelist.net/v1/oauth2';
const API = 'https://api.myanimelist.net/v2';
const FIELDS = 'alternative_titles,num_episodes,media_type,start_date,my_list_status{status,num_episodes_watched,is_rewatching,start_date,finish_date,num_times_rewatched}';

export class MalError extends Error {
  constructor(message, { status = 0, retry = false } = {}) { super(message); this.status = status; this.retry = retry; }
}

const readAuth = async () => (await chrome.storage.local.get('auth')).auth || {};
const writeAuth = (auth) => chrome.storage.local.set({ auth });

export function randomString(length = 96) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => chars[b % chars.length]).join('');
}

async function tokenRequest(params) {
  let res;
  try {
    res = await fetch(`${AUTH}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  } catch { throw new MalError('Impossible de joindre MyAnimeList.', { retry: true }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const detail = data.message || data.hint || data.error || `HTTP ${res.status}`;
    throw new MalError(`Connexion refusée par MyAnimeList : ${detail}`, { status: res.status, retry: res.status >= 500 });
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
  if (back.searchParams.get('state') !== state) throw new MalError('Réponse de connexion invalide (state différent).');
  const code = back.searchParams.get('code');
  if (!code) throw new MalError('Autorisation refusée.');
  const base = { clientId, clientSecret };
  const tokens = await tokenRequest({ ...credentials(base), grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  await writeAuth({ ...base, ...tokens });
  const me = await request('/users/@me');
  await writeAuth({ ...(await readAuth()), user: me.name });
  return me.name;
}

export async function logout() {
  const { clientId, clientSecret } = await readAuth();
  await writeAuth({ clientId, clientSecret });
}

export async function account() {
  const a = await readAuth();
  return { connected: Boolean(a.access), user: a.user || null, clientId: a.clientId || '', clientSecret: a.clientSecret || '' };
}

let refreshing = null;
function refresh() {
  refreshing ||= (async () => {
    const a = await readAuth();
    if (!a.refresh) throw new MalError('Non connecté à MyAnimeList.', { status: 401 });
    try {
      const tokens = await tokenRequest({ ...credentials(a), grant_type: 'refresh_token', refresh_token: a.refresh });
      await writeAuth({ ...a, ...tokens });
    } catch (e) {
      if (!e.retry) {
        await logout();
        throw new MalError('Session expirée : reconnecte-toi dans les options.', { status: 401 });
      }
      throw e;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function request(path, { method = 'GET', body, retried = false } = {}) {
  let a = await readAuth();
  if (!a.access) throw new MalError('Non connecté à MyAnimeList.', { status: 401 });
  if (a.expiresAt && Date.now() > a.expiresAt - 60000) { await refresh(); a = await readAuth(); }
  const headers = { Authorization: `Bearer ${a.access}` };
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  let res;
  try {
    res = await fetch(API + path, { method, headers, body: body ? new URLSearchParams(body) : undefined });
  } catch { throw new MalError('Impossible de joindre MyAnimeList.', { retry: true }); }
  if (res.status === 401 && !retried) { await refresh(); return request(path, { method, body, retried: true }); }
  if (method === 'DELETE' && res.status === 404) return {};
  const data = await res.json().catch(() => ({}));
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
export const watchingList = async () => (await request('/users/@me/animelist?' + new URLSearchParams({
  status: 'watching', sort: 'list_updated_at', limit: '100', nsfw: 'true', fields: 'list_status,num_episodes'
}))).data || [];
