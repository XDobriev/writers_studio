export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'as-theme';
export const THEME_EVENT = 'as-theme-change';

export function getStoredTheme(): Theme {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === 'light' || raw === 'dark' ? raw : 'dark';
}

export function applyTheme(theme: Theme) {
  if (theme === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  localStorage.setItem(STORAGE_KEY, theme);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: theme }));
  }
}

/** На Windows стили заменяют инвертирующий системный «I» в тексте главы своим курсором. */
export function markWindows(userAgent = navigator.userAgent) {
  if (userAgent.includes('Windows')) document.documentElement.classList.add('os-windows');
}
