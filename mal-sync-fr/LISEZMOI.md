# MAL Sync FR

Extension (Chrome, Edge, Brave, Opera) qui synchronise les épisodes vus sur Anime-Sama et Voiranime avec MyAnimeList.

**Tutoriel complet : ouvre `guide/guide.html`** (double-clic).

En bref :
1. `chrome://extensions` → Mode développeur → « Charger l'extension non empaquetée » → ce dossier.
2. Sur https://myanimelist.net/apiconfig : Create ID, type `other`, redirection
   `https://gilapipobjaliehamhengjachjdoohho.chromiumapp.org/`
3. Options de l'extension → coller le Client ID → Se connecter.

## Fichiers
| Fichier | Rôle |
|---|---|
| `manifest.json` | Déclaration de l'extension |
| `background.js` | Synchronisation, file d'attente, historique |
| `content/detect.js` | Détection de l'épisode et panneau sur la page |
| `content/player.js` | Suivi de la lecture vidéo |
| `lib/parse.js` | Lecture des titres et numéros (à adapter si un site change) |
| `lib/match.js` | Association avec la fiche MAL |
| `lib/mal.js` | Connexion et API MyAnimeList |
| `lib/sync.js` | Règles de mise à jour de la liste |
| `popup/`, `options/` | Interfaces |
