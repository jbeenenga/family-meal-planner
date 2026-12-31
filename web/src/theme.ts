export type Theme = 'auto' | 'light' | 'dark';

const KEY = 'wochenplaner:theme';

export const storedTheme = (): Theme => (localStorage.getItem(KEY) as Theme) || 'auto';

export function applyTheme(theme: Theme = storedTheme()): void {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(KEY, theme);
}
