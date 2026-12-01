// Darstellung: Solarized hell (Standard), dunkel oder automatisch nach System – nach „picker“.
// index.html setzt data-theme schon vor dem ersten Zeichnen; hier Umschalten und Farbe der Browser-Leiste.
const KEY = 'theme';
export const THEMES = { light: 'Hell', dark: 'Dunkel', auto: 'Automatisch' };

export function getTheme() {
  try { const t = localStorage.getItem(KEY); return t in THEMES ? t : 'light'; } catch { return 'light'; }
}

export function setTheme(t) {
  try { localStorage.setItem(KEY, t); } catch { /* egal */ }
  applyTheme();
}

export function nextTheme() {
  const keys = Object.keys(THEMES);
  setTheme(keys[(keys.indexOf(getTheme()) + 1) % keys.length]);
}

export function applyTheme() {
  document.documentElement.dataset.theme = getTheme();
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
