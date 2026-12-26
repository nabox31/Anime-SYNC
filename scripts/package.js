import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
if (git('status', '--porcelain', '--', 'mal-sync-fr').trim()) {
  throw new Error('Enregistre les modifications de mal-sync-fr dans un commit avant de créer l’archive.');
}
const { version } = JSON.parse(git('show', 'HEAD:mal-sync-fr/manifest.json'));
const archive = `dist/MAL-Sync-FR-${version}.zip`;
mkdirSync('dist', { recursive: true });
git('archive', '--format=zip', '--output=' + archive, 'HEAD', 'mal-sync-fr');
console.log(archive);
