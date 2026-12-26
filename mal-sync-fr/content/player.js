/* Chaque échantillon appartient à une détection précise, même si le lecteur est réutilisé. */
(() => {
  if (globalThis.__msfPlayer) return;
  globalThis.__msfPlayer = true;
  const videos = new WeakMap();

  async function report(event) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || !Number.isFinite(video.duration) || video.duration < 60) return;
    let s = videos.get(video);
    if (!s || s.source !== video.currentSrc) {
      s = { source: video.currentSrc, last: video.currentTime, seconds: 0, next: 0 };
      videos.set(video, s);
    }
    const step = video.currentTime - s.last;
    s.last = video.currentTime;
    if (event.type === 'seeking' || video.seeking) return;
    if (s.token && step > 0 && step < 2 * Math.max(1, video.playbackRate)) s.seconds += step;
    const now = Date.now();
    if (s.busy || (event.type === 'timeupdate' && now < s.next)) return;
    s.busy = true;
    try {
      if (!s.token) {
        const reply = await chrome.runtime.sendMessage({ type: 'track' });
        s.token = reply?.data?.token;
        s.next = now + (s.token ? 4000 : 8000);
        return;
      }
      const delta = s.seconds;
      s.seconds = 0;
      s.next = now + 4000;
      const reply = await chrome.runtime.sendMessage({
        type: 'progress', token: s.token, delta, time: video.currentTime, duration: video.duration
      });
      if (!reply?.data?.tracked || reply.data.stop) {
        s.token = null;
        s.seconds = 0;
        s.next = now + (reply?.data?.stop ? 8000 : 0);
      }
    } catch { s.next = now + 15000; }
    finally { s.busy = false; }
  }
  for (const type of ['playing', 'seeking', 'timeupdate', 'pause', 'ended']) document.addEventListener(type, report, true);
})();
