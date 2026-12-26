import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const path = resolve('mal-sync-fr');
const browser = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
  viewport: { width: 1140, height: 900 }
});
const errors = [];
browser.on('weberror', err => errors.push(err.error().message));
browser.setDefaultTimeout(6000);

try {
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  assert.equal(id, 'gilapipobjaliehamhengjachjdoohho');
  const root = `chrome-extension://${id}/`;
  const options = await browser.newPage();
  await options.goto(root + 'options/options.html');
  await options.locator('#state').getByText('Non connecté').waitFor();
  assert.equal(await options.locator('#redirect').textContent(), `https://${id}.chromiumapp.org/`);

  // Aucun accès à un compte réel. Simule la redirection et le serveur dans le worker de test.
  await worker.evaluate(() => {
    globalThis.fixture = { watched: 2, writes: [], offline: false };
    chrome.identity.launchWebAuthFlow = async ({ url }) => {
      const query = new URL(url).searchParams;
      return query.get('redirect_uri') + '?code=test&state=' + query.get('state');
    };
    globalThis.fetch = async (href, { method, body }) => {
      const url = new URL(href);
      const data = globalThis.fixture;
      const node = {
        id: 21, title: 'Les Étoiles', media_type: 'tv', num_episodes: 12,
        my_list_status: { status: 'watching', num_episodes_watched: data.watched, updated_at: String(data.writes.length) }
      };
      if (data.offline) throw new TypeError('offline');
      if (url.pathname === '/v1/oauth2/token') return Response.json({ access_token: 'mock', expires_in: 3600 });
      if (url.pathname === '/v2/users/@me') return Response.json({ name: 'Sora' });
      if (url.pathname === '/v2/anime') return Response.json({ data: [{ node }] });
      if (url.pathname === '/v2/users/@me/animelist') {
        return Response.json({ data: [{ node, list_status: node.my_list_status }] });
      }
      if (method === 'PATCH') {
        data.watched = Number(body.get('num_watched_episodes'));
        data.writes.push(data.watched);
        return Response.json({ updated_at: String(data.writes.length) });
      }
      if (url.pathname === '/v2/anime/21') return Response.json(node);
      throw new Error('URL non simulée');
    };
  });

  await options.fill('#clientId', 'client-de-test');
  await options.click('#login');
  await options.getByText('Compte connecté', { exact: true }).waitFor();
  await options.click('[href="#lecture"]');
  await options.fill('#threshold', '20');
  await options.click('#save');
  await options.locator('#notice.error').waitFor();
  await options.fill('#threshold', '85');
  await options.fill('#minDuration', '60');
  await options.fill('#minWatched', '0');
  await options.click('[href="#interface"]');
  await options.click('[value="ocean"]');
  await options.uncheck('#notifySaved');
  await options.uncheck('#notifyAsk');
  await options.uncheck('#notifyErrors');
  await options.click('#save');
  await options.getByText('Réglages enregistrés.', { exact: true }).waitFor();
  await options.reload();
  await options.locator('html[data-theme=ocean]').waitFor();
  assert.equal(await options.inputValue('#minDuration'), '60');
  console.log('OK · Installation, connexion simulée et réglages persistants');

  const episode = await browser.newPage();
  await episode.route('https://anime-sama.fr/**', route => route.fulfill({
    contentType: 'text/html', body: `<!doctype html><meta charset="UTF-8"><h1 id="titreOeuvre">Les Étoiles</h1>
      <select id="selectEpisodes"><option>Épisode 3</option><option>Épisode 6</option><option>Épisode 8</option></select>
      <video></video><iframe width="420" height="250" src="https://lecteur.example/media"></iframe>`
  }));
  await episode.route('https://lecteur.example/**', route => route.fulfill({ contentType: 'text/html', body: '<video></video>' }));
  await episode.goto('https://anime-sama.fr/catalogue/les-etoiles/saison1/vostfr/');
  await episode.locator('#msf-overlay').waitFor();
  const popup = await browser.newPage();
  await popup.setViewportSize({ width: 400, height: 590 });
  await episode.bringToFront();
  await popup.goto(root + 'popup/popup.html');
  await popup.bringToFront();
  await popup.locator('.msf .name').getByText('Les Étoiles').waitFor();
  await popup.locator('#readers').getByText('Autoriser lecteur.example').waitFor();
  if (process.env.PREVIEW) {
    await popup.screenshot({ path: '../episode.png' });
    await episode.screenshot({ path: '../overlay.png' });
  }
  await popup.getByRole('button', { name: 'Marquer comme vu' }).click();
  await popup.locator('#now').getByText('Épisode 3 enregistré.').waitFor();
  await popup.locator('#now').getByText('Annuler').click();
  await popup.getByText('Modification annulée.', { exact: true }).waitFor();
  const writes = () => worker.evaluate(() => globalThis.fixture.writes);
  assert.deepEqual(await writes(), [3, 2]);
  console.log('OK · Détection, lecteur externe, écriture et annulation');

  await episode.selectOption('select', { index: 1 });
  await popup.locator('.site').getByText(/Épisode 6/).waitFor();
  await popup.locator('.msf .bar').waitFor();
  // Un flux PCM silencieux donne une vraie durée au lecteur dans les deux mondes JS.
  await episode.evaluate(async () => {
    const v = document.querySelector('video');
    const wav = new Uint8Array(44 + 800000);
    const header = new DataView(wav.buffer);
    for (const [at, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) wav.set(new TextEncoder().encode(text), at);
    for (const [at, value] of [[4, 800036], [16, 16], [24, 8000], [28, 8000], [40, 800000]]) header.setUint32(at, value, true);
    for (const [at, value] of [[20, 1], [22, 1], [32, 1], [34, 8]]) header.setUint16(at, value, true);
    wav.fill(128, 44);
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    await v.play();
    v.currentTime = 91;
  });
  await episode.waitForTimeout(200);
  await episode.evaluate(() => document.querySelector('video').dispatchEvent(new Event('ended')));
  await popup.locator('#now').getByText(/Tu passes de 2 à 6/).waitFor();
  assert.deepEqual(await writes(), [3, 2]);
  await popup.getByText('Oui, enregistrer').click();
  await popup.getByText('Épisode 6 enregistré.').waitFor();
  console.log('OK · Changement sans rechargement, progression et saut confirmé');

  await popup.click('#listTab');
  await popup.locator('#watching b').waitFor();
  assert.equal(await popup.inputValue('#watching input'), '7');
  await popup.fill('#filter', 'inconnu');
  await popup.getByText(/Aucun titre correspondant/).waitFor();
  await popup.fill('#filter', 'etoiles');
  await popup.locator('#watching b').waitFor();
  await popup.click('#addTab');
  await popup.fill('#query', 'Les Etoiles');
  await popup.click('#searchForm button');
  await popup.locator('#results b').waitFor();
  await worker.evaluate(() => { globalThis.fixture.offline = true; });
  await popup.click('#results button');
  await popup.locator('#notice').getByText(/En attente/).waitFor();
  await popup.click('#historyTab');
  await popup.locator('.pending').waitFor();
  await worker.evaluate(() => { globalThis.fixture.offline = false; });
  await popup.getByText('Réessayer').click();
  await popup.locator('.pending').waitFor({ state: 'detached' });
  await popup.locator('#history').getByText(/Ép. 7/).waitFor();
  assert.deepEqual(await writes(), [3, 2, 6, 7]);
  console.log('OK · Liste, filtre, recherche, mise en attente et renvoi');

  await popup.click('#episodeTab');
  await episode.selectOption('select', { index: 2 });
  await popup.locator('.site').getByText(/Épisode 8/).waitFor();
  await popup.locator('.msf .bar').waitFor();
  await worker.evaluate(() => { globalThis.fixture.offline = true; });
  await popup.getByRole('button', { name: 'Marquer comme vu' }).click();
  await popup.locator('#now').getByText(/En attente de connexion/).waitFor();
  await worker.evaluate(() => { globalThis.fixture.offline = false; });
  await popup.click('#historyTab');
  await popup.getByText('Réessayer').click();
  await popup.locator('.pending').waitFor({ state: 'detached' });
  await popup.click('#episodeTab');
  await popup.locator('#now').getByText('Épisode 8 enregistré.').waitFor();
  assert.deepEqual(await writes(), [3, 2, 6, 7, 8]);
  console.log('OK · Actualisation du panneau après un renvoi');

  await options.bringToFront();
  await options.click('[href="#sites"]');
  await options.fill('#domains', 'bad*domain');
  await options.click('#save');
  await options.getByText(/Adresse invalide/).waitFor();
  await options.fill('#domains', 'voiranime.com');
  await options.click('#save');
  await options.locator('#notice').getByText(/Réglages enregistrés/).waitFor();
  await episode.locator('#msf-overlay').waitFor({ state: 'detached' });
  await options.click('[href="#compte"]');
  await options.click('#logout');
  await options.getByText('Non connecté', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('OK · Retrait de domaine, fermeture du panneau et déconnexion');
} catch (e) {
  for (const page of browser.pages()) console.error(page.url(), (await page.locator('body').innerText()).slice(0, 500));
  console.error(errors);
  throw e;
} finally {
  await browser.close();
}
