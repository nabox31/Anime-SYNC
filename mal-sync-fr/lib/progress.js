export function measure(progress, sample, settings) {
  const { time, duration, delta } = sample;
  if (![time, duration, delta].every(Number.isFinite) || time < 0 || time > duration + 1 ||
      duration < settings.minDuration || delta < 0) return null;
  const seconds = Math.min(duration, (progress?.s || 0) + Math.min(delta, 60));
  const position = Math.min(100, Math.floor(100 * time / duration));
  const watched = Math.floor(100 * seconds / duration);
  return {
    seconds, position, watched,
    finished: position >= settings.threshold && seconds * 100 >= duration * settings.minWatched
  };
}

export function remember(all, key, seconds) {
  const next = { ...all, [key]: { s: seconds, at: Date.now() } };
  return Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, 200));
}
