# Anime-SYNC · MAL Sync FR

Extension de bureau pour suivre sur MyAnimeList les épisodes regardés sur Anime-Sama et Voiranime. L’interface et le guide sont en français.

**Version 2.0.0** · Manifest V3 · Chromium · JavaScript natif

## Installation

1. Télécharge les sources et décompresse l’archive. Garde le dossier `mal-sync-fr` à un emplacement stable.
2. Ouvre `chrome://extensions` ou `edge://extensions`, active le **mode développeur** et sélectionne **Charger l’extension non empaquetée**.
3. Choisis le dossier **mal-sync-fr** contenant `manifest.json`.
4. Dans **Réglages → Compte**, copie l’adresse de redirection et crée un Client ID personnel sur [MyAnimeList](https://myanimelist.net/apiconfig) avec le type **other**. Colle le Client ID dans l’extension et autorise la connexion.
5. Ouvre un épisode. Si la progression reste à zéro, vérifie les lecteurs proposés dans **Épisode** et autorise uniquement le domaine du lecteur que tu utilises.

Le [guide local](mal-sync-fr/guide/guide.html) détaille les réglages, les autorisations et le dépannage. Ouvre-le depuis le navigateur ou depuis les réglages de l’extension. Aucune étape de compilation ni dépendance npm n’est nécessaire pour utiliser l’extension.

## Fonctions

- Détection du titre, de la saison, de la langue et du numéro. Les correspondances incertaines demandent un choix. Le décalage corrige la numérotation entre deux saisons.
- Suivi de la position et du temps de lecture cumulé. Par défaut, la synchronisation demande une position de 85 %, une durée lue de 50 % et une vidéo d’au moins trois minutes.
- Modes automatique, avec confirmation et manuel. Les corrections manuelles à la baisse demandent un accord.
- Liste en cours paginée, filtre local, recherche, ajout manuel et historique avec annulation contrôlée.
- File d’attente locale par compte, renvoi automatique toutes les cinq minutes après une erreur temporaire et confirmation des sauts.
- Panneau compact, quatre thèmes, notifications configurables et mode confidentialité.

## Mise à jour depuis la version 1

Remplace les fichiers du dossier existant puis recharge l’extension et les pages ouvertes. Conserve la clé publique du manifeste pour garder la même adresse de redirection. Vérifie les sites personnalisés et les lecteurs dans **Sites et lecteurs**.

Lors de la première ouverture, la migration rattache l’historique, les mesures conservées et les envois au pseudo déjà connecté. Les anciens envois nécessitent une intervention dans l’historique. Sans compte identifiable, les anciennes données restent locales, sans rattachement automatique au prochain compte. Les réglages et associations restent communs au profil.

## Permissions et données

L’accès permanent couvre MyAnimeList et les domaines de détection par défaut listés dans le manifeste. Pour les sites personnalisés et les lecteurs externes, [les autorisations facultatives de Chromium](https://developer.chrome.com/docs/extensions/reference/api/permissions) sont demandées au moment de l’activation. Les scripts sont enregistrés pour les domaines activés et autorisés. Les vidéos des autres onglets ne sont pas attribuées à un épisode.

Les jetons OAuth, l’historique, les réglages et les associations restent dans le stockage local du profil. La session des onglets est temporaire. Les requêtes de recherche et de synchronisation sont envoyées à MyAnimeList. Aucun service d’analyse d’audience n’est intégré.

## Organisation

| Chemin | Responsabilité |
| --- | --- |
| `mal-sync-fr/background.js` | Événements du navigateur, contrôle des messages et routage |
| `mal-sync-fr/background/` | État des onglets, permissions, migration, file d’attente et historique |
| `mal-sync-fr/content/` | Détection en page et mesures de lecture |
| `mal-sync-fr/lib/` | Analyse des titres, règles de calcul, configuration et client MyAnimeList |
| `mal-sync-fr/ui/` | Thèmes, présentation et panneau partagé |
| `mal-sync-fr/popup/`, `options/`, `guide/` | Interfaces utilisateur et aide intégrée |
| `tests/`, `scripts/` | Vérifications locales et tests du navigateur |

## Développement

Utilise Node.js 22 ou plus récent. Les tests de logique utilisent le lanceur intégré à Node.

```sh
npm run check
```

Pour exécuter le parcours dans Chromium, installe Playwright et son navigateur de test.

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

Le test ouvre un profil temporaire, charge l’extension et simule la connexion, les pages et les réponses MyAnimeList. Il vérifie le panneau, la lecture, les envois et les annulations sans toucher à une vraie liste. Les changements de structure des sites, les lecteurs imbriqués et la connexion réelle restent à vérifier manuellement.

Pour produire l’archive installable depuis le dernier commit Git, exécute `npm run package`. Le résultat se trouve dans `dist/`.
