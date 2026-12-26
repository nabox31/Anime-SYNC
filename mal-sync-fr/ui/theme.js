(() => {
  const MSF = (globalThis.MSF ||= {});
  MSF.colors = `
    :root,[data-theme] {
      color-scheme:dark; --bg:#101118; --card:#191b25; --raised:#242735; --edge:#313442;
      --ink:#f6f6fc; --muted:#aeb3c9; --green:#77e9b9; --accent:#b8abff; --primary:#6150d5;
      --tint:color-mix(in srgb,var(--accent) 12%,transparent);
      --line:color-mix(in srgb,var(--accent) 35%,transparent)
    }
    [data-theme="ocean"] { --primary:#086b96; --accent:#73d8ff }
    [data-theme="rose"] { --primary:#ac3a68; --accent:#ff9bc6 }
    [data-theme="emerald"] { --primary:#107656; --accent:#77e9b9 }`;
  if (['chrome-extension:', 'file:'].includes(location.protocol)) {
    const style = document.createElement('style');
    style.textContent = MSF.colors;
    document.head.append(style);
  }
})();
