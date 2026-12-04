(function () {
  try {
    var saved =
      localStorage.getItem('siteseeing-theme') || localStorage.getItem('sightline-theme');
    var pref = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
    var prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved = pref === 'system' ? (prefersDark ? 'dark' : 'light') : pref;
    var root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    root.setAttribute('data-theme-pref', pref);
  } catch (_e) {
    var fallbackDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.add(fallbackDark ? 'dark' : 'light');
  }
})();
