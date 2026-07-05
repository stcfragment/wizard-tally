const KEY = 'wizard:theme';

/** 'auto' follows the system preference (the default). */
export type ThemePref = 'auto' | 'light' | 'dark';

const media = matchMedia('(prefers-color-scheme: light)');

export function themePref(): ThemePref {
  const stored = localStorage.getItem(KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'auto';
}

function resolved(pref: ThemePref): 'light' | 'dark' {
  if (pref !== 'auto') return pref;
  return media.matches ? 'light' : 'dark';
}

export function applyTheme(pref: ThemePref = themePref()): void {
  // Auto = no attribute: the stylesheet follows the system natively
  // (color-scheme: light dark + light-dark() tokens). Explicit prefs pin it.
  if (pref === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
  const theme = resolved(pref);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'light' ? '#f4f1fb' : '#1a1333');
  // Keep the color-scheme meta honest — dark-mode extensions read it.
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', pref === 'auto' ? 'dark light' : pref);
}

export function setThemePref(pref: ThemePref): void {
  if (pref === 'auto') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  applyTheme(pref);
}

// Follow live system changes while in auto mode.
media.addEventListener('change', () => {
  if (themePref() === 'auto') applyTheme();
});
