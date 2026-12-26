if (location.protocol === 'chrome-extension:') {
  document.getElementById('settings').hidden = false;
  document.getElementById('redirect').textContent = chrome.identity.getRedirectURL();
  chrome.storage.local.get('settings').then(({ settings }) => {
    document.documentElement.dataset.theme = settings?.theme || 'violet';
  });
}
