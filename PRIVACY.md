# Confidentialité de MAL Sync FR

Version 2.0.0 · 26 décembre 2026

MAL Sync FR est une extension indépendante. Elle sert à mettre à jour le nombre d’épisodes vus dans ta liste MyAnimeList. Elle ne contient ni publicité, ni outil de mesure d’audience. L’extension ne transmet aucune donnée à un serveur de son développeur.

## Informations utilisées

Sur les domaines de détection activés, l’extension lit l’adresse et les éléments utiles de la page pour reconnaître la série, sa saison, la langue et l’épisode. Elle mesure la position, la durée de la vidéo et le temps de lecture cumulé. Pour suggérer un lecteur externe, elle examine les domaines des cadres vidéo visibles. Elle ne récupère pas le contenu audio ou vidéo.

Sur les lecteurs autorisés, les mesures de lecture servent à calculer la progression de l’épisode de l’onglet concerné. Le suivi des sites personnalisés et des lecteurs supplémentaires dépend des autorisations que tu accordes. Ces autorisations incluent les sous-domaines.

## Échanges avec MyAnimeList

La connexion utilise une autorisation OAuth auprès de MyAnimeList. Ton mot de passe est saisi sur le site de MyAnimeList. L’extension utilise le Client ID, le secret facultatif des applications web et les jetons de connexion pour accéder à ton compte.

Lors de la détection et des recherches manuelles, elle adresse des requêtes à MyAnimeList avec le titre ou l’identifiant d’une série. Elle peut lire ton pseudo, les informations des fiches et les données de ta liste. La synchronisation transmet le nombre d’épisodes vus, le statut de la série, les informations de revisionnage et, selon tes réglages, les dates de début et de fin. Les requêtes passent par les domaines myanimelist.net et api.myanimelist.net. Les mesures détaillées de la lecture et les adresses des pages d’épisodes ne sont pas envoyées à MyAnimeList.

## Stockage et conservation

- Les réglages, les associations manuelles et les informations de connexion sont conservés dans le profil local du navigateur.
- Les informations relatives à la page active sont stockées temporairement pour chaque onglet.
- L’historique des modifications, séparé par pseudo, conserve par défaut les 50 dernières actions. Cette limite est réglable entre 10 et 200. L’état précédent de la fiche permet de proposer une annulation.
- Si la reprise de la progression est activée, le temps cumulé est conservé localement pour les 200 épisodes les plus récents par compte.
- Les envois en attente restent dans le profil jusqu’à leur traitement ou leur retrait. La file accepte jusqu’à 50 entrées par compte.

## Tes choix

Choisis le mode manuel pour décider de chaque mise à jour. Pour empêcher aussi la détection et les recherches automatiques sur un site, retire son domaine des réglages et recharge les onglets concernés. Tu peux couper les notifications ou y masquer les titres et les numéros. Dans l’historique, tu peux retirer un envoi en attente. Dans les associations, tu peux oublier un choix.

La déconnexion retire les jetons et le secret éventuel. Le Client ID et les données locales de suivi sont conservés pour une prochaine connexion. Pour supprimer les données de ce profil, désinstalle l’extension depuis le gestionnaire du navigateur. Les entrées déjà enregistrées sur MyAnimeList sont gérées séparément sur ce service.

## Contact

Signale les problèmes sur [le dépôt du projet](https://github.com/nabox31/Anime-SYNC/issues). Les tickets sont publics. N’y publie jamais de jeton, de secret, de code de connexion ni de capture contenant des données personnelles.
