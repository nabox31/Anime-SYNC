const queues = new Map();

// Une écriture échouée ne doit pas bloquer les suivantes.
export async function lock(key, fn) {
  const task = (queues.get(key) || Promise.resolve()).then(fn, fn);
  queues.set(key, task);
  try { return await task; }
  finally { if (queues.get(key) === task) queues.delete(key); }
}

export const stored = async (key, fallback) => (await chrome.storage.local.get(key))[key] ?? fallback;
export const tabKey = id => `tab:${id}`;
export const getTab = async id => (await chrome.storage.session.get(tabKey(id)))[tabKey(id)] || null;
export const allTabs = async () => Object.entries(await chrome.storage.session.get(null))
  .filter(([k]) => k.startsWith('tab:')).map(([k, state]) => [Number(k.slice(4)), state]);

// Les anciennes écritures ne sont attribuables que si le compte v1 est encore connecté.
export async function migrate() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { auth, dataVersion, history, pending, progress } = await chrome.storage.local.get([
    'auth', 'dataVersion', 'history', 'pending', 'progress'
  ]);
  if (dataVersion === 2) return;
  const data = { dataVersion: 2 };
  if (auth?.user && auth.access) {
    if (history) data[userKey(auth.user, 'history')] = history;
    if (pending) data[userKey(auth.user, 'pending')] = pending.map(item => ({
      ...item, uid: crypto.randomUUID(), title: `Anime n° ${item.animeId}`, at: Date.now(),
      blocked: true, message: 'Envoi de la version précédente. Vérifie le numéro avant de confirmer.'
    }));
    if (progress) data[userKey(auth.user, 'progress')] = progress;
  }
  await chrome.storage.local.set(data);
  if (auth?.user && auth.access) await chrome.storage.local.remove(['history', 'pending', 'progress']);
}

export const userKey = (user, field) => `user:${user.toLowerCase()}:${field}`;
export const readUser = (user, field, fallback = []) => user ? stored(userKey(user, field), fallback) : fallback;
export const saveUser = (user, field, value) => chrome.storage.local.set({ [userKey(user, field)]: value });
