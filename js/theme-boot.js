/* Pre-paint theme bootstrap — applies saved theme and theme-color before first paint. */
(function () {
  var DARK_SURFACES = {
    'midnight-slate': '#1E293B',
    'amoled-black': '#161618',
    'forest-night': '#18261E',
    'nordic-dusk': '#222636',
    'espresso-dark': '#261E1B'
  };
  var VALID_THEMES = {
    'classic-light': true,
    'crisp-sky': true,
    'matcha-mint': true,
    'warm-sand': true,
    'rose-quartz': true,
    'midnight-slate': true,
    'amoled-black': true,
    'forest-night': true,
    'nordic-dusk': true,
    'espresso-dark': true
  };
  try {
    var root = document.documentElement;
    var rawTheme = localStorage.getItem('expenseApp_theme_v1');
    var rawAccent = localStorage.getItem('expenseApp_accentColor_v1');
    var theme = rawTheme ? JSON.parse(rawTheme) : null;
    var accent = rawAccent ? JSON.parse(rawAccent) : null;
    var activeTheme = (typeof theme === 'string' && VALID_THEMES[theme] === true) ? theme : 'classic-light';
    if (activeTheme !== 'classic-light') {
      root.setAttribute('data-theme', activeTheme);
    }
    var validAccent = (typeof accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(accent)) ? accent : null;
    if (validAccent) {
      root.style.setProperty('--accent', validAccent);
    }
    var themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      if (DARK_SURFACES[activeTheme]) {
        themeMeta.setAttribute('content', DARK_SURFACES[activeTheme]);
      } else if (validAccent) {
        themeMeta.setAttribute('content', validAccent);
      }
    }
  } catch (error) {
    /* Storage blocked or malformed: leave CSS defaults for Store.init() recovery. */
  }
})();
