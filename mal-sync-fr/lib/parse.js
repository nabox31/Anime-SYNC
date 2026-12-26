/* Détection de l'anime et de l'épisode. Script classique (content script + tests). */
(() => {
  const MSF = (globalThis.MSF ||= {});
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const fromSlug = (slug) => clean(slug.replace(/-/g, ' ')).replace(/\b\w/g, (c) => c.toUpperCase());
  const stripLang = (s) => clean(s.replace(/[\s([-]*\b(vostfr|vf)\b[\])]*\s*$/i, ''));
  const text = (doc, sel) => clean(doc.querySelector(sel)?.textContent);
  const toNumber = (s) => Number(String(s).replace(',', '.'));

  function seasonFromText(s) {
    const m = String(s).match(/\b(?:saison|season)\s*(\d{1,2})\b/i) || String(s).match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i);
    return m ? Number(m[1]) : null;
  }

  // anime-sama : /catalogue/<slug>/<saison>/<langue>/ , épisode choisi dans une liste déroulante
  function animeSama(url, doc) {
    const m = url.pathname.match(/^\/catalogue\/([^/]+)\/([^/]+)\/([^/]+)\/?/);
    if (!m) return null;
    const [, slug, section, lang] = m;
    if (/scan/i.test(section)) return null;
    const select = doc.querySelector('#selectEpisodes');
    if (!select || select.selectedIndex < 0) return null;
    const option = select.options[select.selectedIndex];
    if (!option || option.disabled) return null;
    const label = clean(option.textContent);
    const num = label.match(/(?:[ée]pisode|[ée]p\.?)\s*(\d+(?:[.,]\d+)?)/i) || label.match(/(\d+(?:[.,]\d+)?)/);

    let kind = 'tv', season = 1, part = 1;
    const sm = section.match(/^saison(\d+)(?:-(\d+))?$/i);
    if (sm) { season = Number(sm[1]); part = sm[2] ? Number(sm[2]) : 1; }
    else if (/^film/i.test(section)) kind = 'film';
    else if (/^(oav|ova)/i.test(section)) kind = 'ova';
    else kind = 'special';
    if (!num && kind !== 'film') return null;

    const title = stripLang(text(doc, '#titreOeuvre')) || fromSlug(slug);
    const number = num ? toNumber(num[1]) : select.selectedIndex + 1;
    // Chaque film est une fiche séparée sur MAL : il compte comme épisode 1.
    const key = `as:${slug}:${section}` + (kind === 'film' ? `:${number}` : '');
    return {
      site: 'Anime-Sama', key, title, altTitle: fromSlug(slug), kind, season, part,
      episode: kind === 'film' ? 1 : number, lang: lang.toUpperCase(),
      label: kind === 'film' ? label || 'Film' : null
    };
  }

  // voiranime : /anime/<slug>/<slug>-<numéro>-<langue>/
  function voiranime(url, doc) {
    const m = url.pathname.match(/^\/anime\/([^/]+)\/([^/]+)\/?$/);
    if (!m) return null;
    let slug, epSlug;
    try { slug = decodeURIComponent(m[1]); epSlug = decodeURIComponent(m[2]); } catch { return null; }
    const lang = /-vf(?:-|$)/i.test(epSlug) ? 'VF' : /vostfr/i.test(epSlug) ? 'VOSTFR' : '';
    const baseSlug = slug.replace(/-(vf|vostfr)$/i, '');
    const bare = epSlug.replace(/-(vostfr|vf)(-\d+)?$/i, '').replace(/-(fin|final-episode|end)$/i, '');
    let rest = null;
    for (const prefix of [slug, baseSlug]) if (bare.startsWith(prefix + '-')) { rest = bare.slice(prefix.length + 1); break; }
    const n = rest !== null
      ? rest.match(/^(?:[ée]pisode-|[ée]p-)?(\d{1,4})(?:[-.,](5))?(?:-|$)/i)
      : bare.match(/-(\d{1,4})$/);
    const isFilm = !n && /(^|-)(film|movie)(-|$)/i.test(epSlug);
    if (!n && !isFilm) return null;

    const crumb = [...doc.querySelectorAll('.breadcrumb a[href]')]
      .find((a) => a.getAttribute('href').replace(/\/$/, '').endsWith('/anime/' + m[1]));
    const title = stripLang(clean(crumb?.textContent) || fromSlug(baseSlug));
    return {
      site: 'Voiranime', key: `va:${baseSlug}`, title, altTitle: fromSlug(baseSlug),
      kind: isFilm ? 'film' : 'tv', season: seasonFromText(title) || 1, part: 1,
      episode: n ? Number(n[2] ? `${n[1]}.5` : n[1]) : 1, lang
    };
  }

  // Autres miroirs : on lit « ... Saison X ... Épisode Y » dans le titre de la page
  function generic(url, doc) {
    const sources = [text(doc, 'h1'), clean(doc.title)];
    for (const source of sources) {
      const src = source.replace(/\bS(\d{1,2})\s*E(\d{1,4})\b/i, 'Saison $1 Épisode $2');
      // \b ne reconnaît pas « É » : on vérifie à la main qu'aucune lettre ne précède
      const m = src.match(/^(.*?)(?<!\p{L})(?:[ée]pisode|[ée]p\.?)\s*(\d{1,4}(?:[.,]5)?)(?!\d)/iu);
      if (!m) continue;
      const season = seasonFromText(src) || 1;
      const title = stripLang(clean(m[1]
        .replace(/^(voir(\s+anime)?|regarder)\s+/i, '')
        .replace(/[\s\-–—|:,]*\b(?:saison|season)\s*\d+\b/i, '')
        .replace(/[\s\-–—|:,]+$/, '')));
      if (title.length < 2) continue;
      const slug = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
      return {
        site: url.hostname, key: `gen:${url.hostname}:${slug}:s${season}`, title, altTitle: title, kind: 'tv', season, part: 1,
        episode: toNumber(m[2]), lang: /\bvf\b/i.test(src) ? 'VF' : /vostfr/i.test(src) ? 'VOSTFR' : ''
      };
    }
    return null;
  }

  MSF.detect = (href, doc) => {
    const url = new URL(href);
    // Sur les pages au format anime-sama, on n'utilise jamais la lecture générique.
    if (/^\/catalogue\/[^/]+\/[^/]+\/[^/]+/.test(url.pathname)) return animeSama(url, doc);
    if (url.pathname === '/' || /^\/(catalogue|anime\/[^/]+\/?$|search|planning)/.test(url.pathname)) return null;
    return voiranime(url, doc) || generic(url, doc);
  };
})();
