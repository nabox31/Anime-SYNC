import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, originFor } from '../mal-sync-fr/lib/config.js';
import { siteScripts, playerScript } from '../mal-sync-fr/background/sites.js';

const root = 'mal-sync-fr';
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json')));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, JSON.parse(readFileSync('package.json')).version);
assert.deepEqual(manifest.host_permissions, [
  'https://myanimelist.net/*', 'https://api.myanimelist.net/*', ...DEFAULT_SETTINGS.domains.map(originFor)
]);
for (const path of [
  ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
  manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, ...siteScripts, playerScript
]) assert.ok(existsSync(join(root, path)), path);
for (const file of readdirSync(root, { recursive: true })) {
  if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', join(root, file)]);
}
console.log('Manifeste, permissions, points d’entrée et syntaxe validés.');
