import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, readUser, saveUser } from '../mal-sync-fr/background/store.js';
import { flushPending, overview, record, undo, trimHistory } from '../mal-sync-fr/background/library.js';
import { details, account } from '../mal-sync-fr/lib/mal.js';

let data, remote, writes, alarms, offline, refreshes;
const input = { animeId: 1, title: 'Sillage', user: 'Sora', episode: 3 };

beforeEach(() => {
  data = { auth: { access: 'a', refresh: 'r', user: 'Sora', clientId: 'id' } };
  remote = { status: 'watching', num_episodes_watched: 2, updated_at: 'before' };
  writes = [];
  refreshes = 0;
  alarms = new Map();
  offline = false;
  globalThis.chrome = {
    storage: { local: {
      setAccessLevel: async () => {},
      get: async keys => structuredClone(Object.fromEntries([keys].flat().map(k => [k, data[k]]))),
      set: async patch => Object.assign(data, structuredClone(patch)),
      remove: async keys => keys.forEach(k => delete data[k])
    } },
    alarms: {
      get: async k => alarms.get(k), create: async (k, v) => alarms.set(k, v), clear: async k => alarms.delete(k)
    }
  };
  globalThis.fetch = async (url, opts) => {
    if (offline) throw new Error('offline');
    if (url.endsWith('/token')) {
      refreshes++;
      return Response.json({ access_token: 'fresh', expires_in: 3600 });
    }
    if (opts.method === 'PATCH') {
      const body = Object.fromEntries(opts.body);
      writes.push(body);
      remote = { ...remote, status: body.status, num_episodes_watched: Number(body.num_watched_episodes), updated_at: String(writes.length) };
      return Response.json(remote);
    }
    if (opts.method === 'DELETE') {
      writes.push('delete');
      remote = null;
      return new Response(null, { status: 204 });
    }
    return Response.json({ id: 1, title: 'Sillage', num_episodes: 100, my_list_status: remote });
  };
});

test('migration v1 répétable, anciens envois bloqués avant confirmation', async () => {
  data.pending = [{ episode: 8, animeId: 1 }];
  data.history = [{ uid: 'old' }];
  await migrate();
  await migrate();
  assert.equal((await overview()).history[0].uid, 'old');
  assert.equal((await overview()).pending[0].blocked, true);
  await flushPending();
  assert.equal(writes.length, 0);
});
test('migration sans compte identifié, aucune reprise sous le compte suivant', async () => {
  data.auth = {};
  data.pending = [input];
  await migrate();
  data.auth = { user: 'New', access: 'x' };
  assert.deepEqual((await overview()).pending, []);
});
test('deux validations simultanées produisent une seule écriture', async () => {
  const [a, b] = await Promise.all([record(input), record(input)]);
  assert.ok(a.ok && b.skipped);
  assert.equal(writes.length, 1);
});
test('limite configurée appliquée immédiatement et aux nouvelles entrées', async () => {
  data.settings = { keepHistory: 10 };
  await saveUser('Sora', 'history', Array(33).fill({ uid: 'a' }));
  await trimHistory(10);
  assert.equal((await readUser('Sora', 'history')).length, 10);
  await record(input);
  assert.equal((await overview()).history.length, 10);
});
test('renvoi hors ligne dédoublonné, saut suspendu puis confirmé explicitement', async () => {
  offline = true;
  await record({ ...input, episode: 7 });
  await record({ ...input, episode: 7 });
  assert.equal((await overview()).pending.length, 1);
  assert.equal(alarms.get('retry').periodInMinutes, 5);
  offline = false;
  const [result] = await flushPending();
  assert.ok(result.needsConfirm);
  assert.equal(writes.length, 0);
  assert.equal(alarms.size, 0);
  await flushPending({ uid: result.item.uid, force: true });
  assert.equal(remote.num_episodes_watched, 7);
  assert.equal((await overview()).pending.length, 0);
});
test('changement de compte, aucun envoi ni historique croisé', async () => {
  await record(input);
  offline = true;
  await record({ ...input, episode: 4 });
  offline = false;
  data.auth.user = 'Aki';
  await flushPending();
  assert.equal(writes.length, 1);
  assert.deepEqual((await overview()).history, []);
  await assert.rejects(record(input), /bon compte/);
  data.auth.user = 'Sora';
  const [item] = (await overview()).pending;
  await flushPending({ uid: item.uid, cancel: true });
  assert.equal((await overview()).pending.length, 0);
  assert.equal(writes.length, 1);
});
test('une correction manuelle à la baisse nécessite confirmation', async () => {
  const correction = { ...input, episode: 1, manual: true };
  assert.ok((await record(correction)).needsConfirm);
  assert.equal(writes.length, 0);
  await record({ ...correction, force: true });
  assert.equal(remote.num_episodes_watched, 1);
});
test('une modification externe bloque l’annulation', async () => {
  const result = await record(input);
  remote.updated_at = 'changed';
  await assert.rejects(undo(result.uid), /fiche a changé/);
  assert.equal(writes.length, 1);
});
test('deux annulations successives respectent la chronologie', async () => {
  const first = await record(input);
  const second = await record({ ...input, episode: 4 });
  await assert.rejects(undo(first.uid), /récente/);
  await undo(second.uid);
  await undo(first.uid);
  assert.equal(remote.num_episodes_watched, 2);
});
test('annuler l’ajout d’un anime absent retire la nouvelle entrée', async () => {
  remote = null;
  const first = await record({ ...input, episode: 1 });
  await undo(first.uid);
  assert.equal(writes.at(-1), 'delete');
});
test('une session expirée sans jeton de renouvellement déconnecte le compte', async () => {
  delete data.auth.refresh;
  data.auth.expiresAt = Date.now() - 1000;
  await assert.rejects(details(1), /expirée/);
  assert.equal((await account()).connected, false);
});

test('renouvellement partagé et conservation du jeton de renouvellement', async () => {
  data.auth.expiresAt = Date.now() - 1000;
  await Promise.all([details(1), details(1), details(1)]);
  assert.equal(refreshes, 1);
  assert.equal(data.auth.refresh, 'r');
  assert.ok((await account()).connected);
  assert.equal((await account()).access, undefined);
});
