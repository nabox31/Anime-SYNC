/* Calcule la modification à envoyer à MyAnimeList (fonction pure). */
export function computeUpdate({ list, total, episode, manual = false, setDates = true, today }) {
  if (!Number.isSafeInteger(episode) || episode < (manual ? 0 : 1)) return { skip: 'Numéro d’épisode non entier : à ajouter à la main.' };
  if (total > 0 && episode > total) return { skip: `Cette fiche n’a que ${total} épisodes : vérifie l’anime ou le décalage.` };
  const current = list?.num_episodes_watched ?? 0;
  const finished = total > 0 && episode === total;

  if (list?.is_rewatching) {
    if (episode === current || (!manual && episode < current)) return { skip: `Déjà à jour (${current}).` };
    const body = { num_watched_episodes: episode };
    if (finished) Object.assign(body, { status: 'completed', is_rewatching: false, num_times_rewatched: (list.num_times_rewatched || 0) + 1 });
    return { body, jump: episode - current > 1, current };
  }
  if (list?.status === 'completed') {
    if (!manual || finished) return { skip: 'Anime déjà marqué comme terminé.' };
    return { body: { is_rewatching: true, num_watched_episodes: episode }, jump: false, current, rewatch: true };
  }
  if (!manual && list && episode <= current) return { skip: `Déjà à jour (${current} épisodes vus).` };
  if (manual && list?.status === 'watching' && episode === current) return { skip: `Déjà à jour (${current} épisodes vus).` };

  const body = { status: finished ? 'completed' : 'watching', num_watched_episodes: episode };
  if (setDates && today) {
    if (!list?.start_date && current === 0 && episode === 1) body.start_date = today;
    if (finished && !list?.finish_date) body.finish_date = today;
  }
  return { body, jump: episode - current > 1, current };
}

/** Valeurs à renvoyer pour annuler ; null = l'anime n'était pas dans la liste. */
export function restoreBody(previous, changes = {}) {
  if (!previous) return null;
  return {
    status: previous.status,
    num_watched_episodes: previous.num_episodes_watched ?? 0,
    is_rewatching: Boolean(previous.is_rewatching),
    num_times_rewatched: previous.num_times_rewatched ?? 0,
    ...(changes.start_date ? { start_date: previous.start_date || '' } : {}),
    ...(changes.finish_date ? { finish_date: previous.finish_date || '' } : {})
  };
}
