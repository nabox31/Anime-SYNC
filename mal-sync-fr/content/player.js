/* Suit la lecture des vidéos, y compris dans les lecteurs intégrés (iframes). */
(() => {
  if (globalThis.__msfPlayer) return;
  globalThis.__msfPlayer = true;
  const videos = new WeakMap();
  let pausedUntil = 0;

  function onEvent(event) {
    const v = event.target;
    if (!(v instanceof HTMLVideoElement) || !Number.isFinite(v.duration) || v.duration < 60) return;
    let s = videos.get(v);
    if (!s) videos.set(v, (s = { last: v.currentTime, acc: 0, sentAt: 0 }));
    const step = v.currentTime - s.last;
    // Seule la lecture continue compte : les sauts dans la barre sont ignorés
    if (!v.seeking && step > 0 && step < 2 * Math.max(1, v.playbackRate)) s.acc += step;
    s.last = v.currentTime;
    const now = Date.now();
    if (event.type === 'timeupdate' && (now - s.sentAt < 4000 || s.acc === 0)) return;
    if (now < pausedUntil) return;
    const delta = s.acc;
    s.acc = 0; s.sentAt = now;
    try {
      chrome.runtime.sendMessage({ type: 'progress', delta, time: v.currentTime, duration: v.duration }, (r) => {
        if (chrome.runtime.lastError) return;
        // Onglet sans anime détecté : on se tait pendant un moment
        if (r?.data && r.data.tracked === false) { pausedUntil = Date.now() + 15000; s.acc += delta; }
      });
    } catch { /* extension rechargée : recharger la page */ }
  }
  for (const type of ['timeupdate', 'pause', 'ended']) document.addEventListener(type, onEvent, true);
})();
