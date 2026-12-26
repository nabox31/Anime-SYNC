/* Association entre le titre vu sur le site et la fiche MyAnimeList. */
const ROMAN = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };

export function normalize(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function parseTitle(raw) {
  let s = normalize(raw).replace(/\b(vostfr|vf)\b/g, ' ');
  let season = null, part = 1;
  s = s.replace(/\b(?:part|partie|cour) (\d+)\b/, (_, n) => { part = Number(n); return ' '; });
  s = s.replace(/\b(\d+)(?:st|nd|rd|th|eme|e) (?:season|saison)\b|\b(?:season|saison) (\d+)\b/, (_, a, b) => { season = Number(a || b); return ' '; });
  s = s.replace(/\s+/g, ' ').trim();
  if (season === null) {
    let m;
    if ((m = s.match(/^(.+) (ii|iii|iv|v|vi)$/))) { s = m[1]; season = ROMAN[m[2]]; }
    else if ((m = s.match(/^(.+?) s?([2-9])$/)) && !/ no$/.test(m[1])) { s = m[1]; season = Number(m[2]); }
  }
  return { base: s, season: season || 1, part };
}

export function similarity(a, b) {
  if (!a || !b) return 0;
  const x = a.replace(/ /g, ''), y = b.replace(/ /g, '');
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); grams.set(g, (grams.get(g) || 0) + 1); }
  let hit = 0;
  for (let i = 0; i < y.length - 1; i++) { const g = y.slice(i, i + 2); const c = grams.get(g); if (c) { hit++; grams.set(g, c - 1); } }
  return Math.min(0.99, (2 * hit) / (x.length + y.length - 2));
}

export function titlesOf(anime) {
  const alt = anime.alternative_titles || {};
  return [anime.title, alt.en, alt.ja, ...(alt.synonyms || [])].filter(Boolean);
}

const SERIES = ['tv', 'ona'];
const typeFits = (kind, type) => kind === 'tv' ? SERIES.includes(type)
  : kind === 'film' ? type === 'movie'
  : kind === 'ova' ? ['ova', 'special', 'ona'].includes(type) : true;

export function wantedFrom(info) {
  return [info.title, info.altTitle].filter(Boolean).map((t) => {
    const p = parseTitle(t);
    return { base: p.base, season: Math.max(p.season, info.season || 1), part: Math.max(p.part, info.part || 1) };
  });
}

export function scoreCandidate(info, anime) {
  let score = -1, exact = false;
  for (const w of wantedFrom(info)) {
    for (const t of titlesOf(anime).map(parseTitle)) {
      const sim = similarity(w.base, t.base);
      let s = sim - (t.season === w.season ? 0 : 0.35) - (t.part === w.part ? 0 : 0.1);
      s += typeFits(info.kind, anime.media_type) ? 0.03 : -0.1;
      score = Math.max(score, s);
      if (sim === 1 && t.season === w.season && t.part === w.part) exact = true;
    }
  }
  return { anime, score, exact: exact && typeFits(info.kind, anime.media_type) };
}

export function buildQueries(info) {
  const main = parseTitle(info.title);
  const season = Math.max(main.season, info.season || 1);
  const list = [];
  if (season > 1) list.push(`${main.base} season ${season}`);
  list.push(info.title, main.base, parseTitle(info.altTitle || '').base);
  const seen = new Set();
  return list.map((q) => String(q || '').slice(0, 64).trim())
    .filter((q) => q.length >= 3 && !seen.has(normalize(q)) && seen.add(normalize(q)));
}

/** Suit la chaîne des suites (sequel) à partir d'une fiche. */
async function* sequels(start, details) {
  const seen = new Set([start.id]);
  let current = start.related_anime ? start : await details(start.id);
  for (let i = 0; i < 25; i++) {
    const links = (current.related_anime || []).filter((r) => r.relation_type === 'sequel' && !seen.has(r.node.id));
    if (!links.length) return;
    const nodes = [];
    for (const link of links.slice(0, 4)) nodes.push(await details(link.node.id));
    current = nodes.find((n) => SERIES.includes(n.media_type)) || nodes[0];
    seen.add(current.id);
    yield current;
  }
}

/** Si l'épisode dépasse la fiche (numérotation continue), cherche la bonne suite. */
export async function findOverflow(anime, episode, details) {
  let total = anime.num_episodes, offset = 0;
  if (!total || episode <= total) return null;
  for await (const next of sequels(anime, details)) {
    if (!SERIES.includes(next.media_type)) continue;
    offset -= total;
    total = next.num_episodes;
    if (!total || episode + offset <= total) return { anime: next, offset };
  }
  return null;
}

async function seasonByChain(base, season, details) {
  let count = 1;
  for await (const next of sequels(base, details)) {
    if (!SERIES.includes(next.media_type) || parseTitle(next.title).part > 1) continue;
    if (++count === season) return next;
  }
  return null;
}

/**
 * Retourne { anime, offset, sure, candidates }.
 * sure = true : titre identique et sans ambiguïté, la synchro peut être automatique.
 */
export async function resolveAnime(info, { search, details }) {
  const found = new Map();
  let ranked = [];
  for (const q of buildQueries(info)) {
    for (const a of await search(q)) found.set(a.id, a);
    ranked = [...found.values()].map((a) => scoreCandidate(info, a)).sort((x, y) => y.score - x.score);
    if (ranked.some((r) => r.exact)) break;
  }
  const exact = ranked.filter((r) => r.exact);
  let anime = exact[0]?.anime || null;
  let sure = exact.length === 1 && info.kind === 'tv' && Number.isSafeInteger(info.episode) && info.episode > 0;
  let offset = 0;

  const season = Math.max(parseTitle(info.title).season, info.season || 1);
  if (!anime && info.kind === 'tv' && season > 1) {
    const first = { ...info, season: 1, part: 1, title: parseTitle(info.title).base, altTitle: parseTitle(info.altTitle || '').base };
    const bases = [];
    for (const q of buildQueries(first)) for (const a of await search(q)) bases.push(scoreCandidate(first, a));
    const base = bases.filter((r) => r.exact).sort((x, y) => String(x.anime.start_date).localeCompare(String(y.anime.start_date)))[0];
    if (base) anime = await seasonByChain(base.anime, season, details);
  }
  if (!anime && ranked[0]?.score >= 0.5) anime = ranked[0].anime;

  if (anime && info.kind === 'tv') {
    const over = await findOverflow(anime, info.episode, details);
    if (over) { anime = over.anime; offset = over.offset; sure = false; }
    else if (anime.num_episodes && info.episode > anime.num_episodes) sure = false;
  }
  const candidates = [anime, ...ranked.map((r) => r.anime)].filter(Boolean)
    .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i).slice(0, 6);
  return { anime, offset, sure, candidates };
}
