import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDomain, domainEnabled, normalizeSettings, extraOrigins, DEFAULT_SETTINGS } from '../mal-sync-fr/lib/config.js';
import { computeUpdate, restoreBody } from '../mal-sync-fr/lib/sync.js';
import { measure, remember } from '../mal-sync-fr/lib/progress.js';
import { resolveAnime, findOverflow, parseTitle } from '../mal-sync-fr/lib/match.js';
import '../mal-sync-fr/lib/parse.js';

test('adresses valides, sous-domaines et faux suffixes', () => {
  assert.equal(cleanDomain('https://www.Exemple.fr/anime/'), 'exemple.fr');
  for (const host of ['foo', '*.fr', '127.0.0.1', '-ex.fr', 'a..fr', 'ftp://site.fr', 'https://a.fr@b.fr', 'file:///path']) {
    assert.equal(cleanDomain(host), null);
  }
  assert.ok(domainEnabled('v2.voiranime.com', ['voiranime.com']));
  assert.ok(!domainEnabled('fauxvoiranime.com', ['voiranime.com']));
});

test('réglages hérités, dédoublonnage et permissions supplémentaires', () => {
  const settings = normalizeSettings({
    keepHistory: 300, mode: 'bad', threshold: 1, readers: ['anime-sama.fr', 'https://video.exemple.fr/a', 'video.exemple.fr']
  });
  assert.equal(settings.keepHistory, 200);
  assert.equal(settings.mode, 'auto');
  assert.equal(settings.threshold, 50);
  assert.deepEqual(settings.readers, ['video.exemple.fr']);
  assert.deepEqual(extraOrigins(settings), ['*://*.video.exemple.fr/*']);
  assert.deepEqual(extraOrigins(DEFAULT_SETTINGS), []);
});

const detect = (path, label = 'Épisode 12', title = 'Les Étoiles') =>
  MSF.detect('https://site.test' + path, {
    title, querySelectorAll: () => [],
    querySelector: sel => sel === '#selectEpisodes'
      ? { selectedIndex: 0, options: [{ textContent: label }] } : { textContent: title }
  });

test('Anime-Sama reconnaît saison, partie et numéro sans confondre les chiffres du titre', () => {
  const result = detect('/catalogue/test/saison2-3/vf/', 'Saison 2 - Épisode 19');
  assert.equal(result.episode, 19);
  assert.equal(result.season, 2);
  assert.equal(result.part, 3);
  assert.equal(result.lang, 'VF');
});
test('les films ont des associations distinctes, les scans sont ignorés', () => {
  const film = detect('/catalogue/test/film/vf/', 'Film 2');
  assert.equal(film.episode, 1);
  assert.equal(film.key, 'as:test:film:2');
  assert.equal(detect('/catalogue/test/scans/vf/'), null);
});
test('Voiranime distingue la langue, la saison et les demi-épisodes', () => {
  const result = detect('/anime/test-saison-2-vf/test-saison-2-12-5-vf/');
  assert.equal(result.season, 2);
  assert.equal(result.lang, 'VF');
  assert.equal(result.episode, 12.5);
});
test('détection générique S02E03 et titres non latins', () => {
  const result = detect('/watch', '', '星空 S02E03 VOSTFR');
  assert.equal(result.episode, 3);
  assert.equal(result.season, 2);
  assert.ok(result.key.includes('星空'));
});
test('pas de détection sur les index', () => {
  for (const path of ['/', '/anime/test/', '/search', '/planning']) {
    assert.equal(detect(path, '', 'Les Étoiles Épisode 3'), null);
  }
});

const anime = { id: 1, title: 'Les Étoiles', media_type: 'tv', num_episodes: 12 };
const info = { title: 'Les Etoiles', kind: 'tv', episode: 3 };
test('une correspondance exacte est requise et les remakes ambigus demandent un choix', async () => {
  assert.equal((await resolveAnime(info, { search: async () => [anime] })).sure, true);
  assert.equal((await resolveAnime(info, { search: async () => [anime, { ...anime, id: 2 }] })).sure, false);
  assert.equal((await resolveAnime({ ...info, episode: 2.5 }, { search: async () => [anime] })).sure, false);
  assert.deepEqual(parseTitle('Les Étoiles II'), { base: 'les etoiles', season: 2, part: 1 });
});
test('numérotation continue et protection contre les chaînes cycliques', async () => {
  const details = async id => ({
    ...anime, id, related_anime: [{ relation_type: 'sequel', node: { id: id === 1 ? 2 : 1 } }]
  });
  assert.equal((await findOverflow(anime, 13, details)).offset, -12);
  assert.equal(await findOverflow(anime, 33, details), null);
});
test('pas de validation en avançant directement à la fin ou sur une publicité', () => {
  const sample = { duration: 1200, time: 1190, delta: 1 };
  assert.equal(measure(null, sample, DEFAULT_SETTINGS).finished, false);
  assert.equal(measure({ s: 599 }, sample, DEFAULT_SETTINGS).finished, true);
  assert.equal(measure({ s: 900 }, { ...sample, time: 700 }, DEFAULT_SETTINGS).finished, false);
  assert.equal(measure(null, { ...sample, duration: 90, time: 50 }, DEFAULT_SETTINGS), null);
  assert.equal(measure(null, { ...sample, delta: NaN }, DEFAULT_SETTINGS), null);
});
test('progression limitée aux 200 épisodes les plus récents', () => {
  const data = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i, { at: i }]));
  const next = remember(data, 'nouvel', 10);
  assert.equal(Object.keys(next).length, 200);
  assert.ok(next.nouvel && !next[0]);
});
test('numéros impossibles et régressions automatiques refusés', () => {
  for (const episode of [0, -1, 0.5, 13, NaN, 2]) {
    assert.ok(computeUpdate({ list: { num_episodes_watched: 3 }, total: 12, episode }).skip);
  }
});
test('dates et statut de fin pour les films', () => {
  const today = '2026-03-10';
  const { body } = computeUpdate({ total: 1, episode: 1, today });
  assert.deepEqual(body, { status: 'completed', num_watched_episodes: 1, start_date: today, finish_date: today });
  assert.equal(restoreBody(null), null);
  assert.equal(restoreBody({ status: 'watching' }, body).finish_date, '');
});
test('revisionnage explicite et fin du revisionnage', () => {
  const list = { status: 'completed', num_episodes_watched: 12 };
  assert.ok(computeUpdate({ list, total: 12, episode: 1 }).skip);
  assert.ok(computeUpdate({ list, total: 12, episode: 1, manual: true }).rewatch);
  const end = computeUpdate({ list: { is_rewatching: true, num_episodes_watched: 11 }, total: 12, episode: 12 });
  assert.equal(end.body.num_times_rewatched, 1);
  assert.equal(end.body.is_rewatching, false);
});
