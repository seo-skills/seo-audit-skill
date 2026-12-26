/**
 * Light or dark: the system's, followed as it changes, until the reader picks
 * one with the toggle. Only a pick is stored; storing what the system said on
 * the first visit held the app to it for good.
 */

import { useState, useEffect, useLayoutEffect, useCallback } from 'react';

type Theme = 'light' | 'dark';

/** What the reader picked. The key before it, `seo-audit-theme`, was written without a pick and says nothing. */
const STORAGE_KEY = 'seomator-theme';
const DARK = '(prefers-color-scheme: dark)';

/** Light or dark when the reader picked it, else what the system says */
export function themeOf(stored: string | null, systemDark: boolean): Theme {
  if (stored === 'dark' || stored === 'light') return stored;
  return systemDark ? 'dark' : 'light';
}

function picked(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (typeof window === 'undefined' ? 'light' : themeOf(picked(), window.matchMedia(DARK).matches)));

  useLayoutEffect(() => document.documentElement.setAttribute('data-theme', theme), [theme]);

  useEffect(() => {
    const system = window.matchMedia(DARK);
    const follow = () => setTheme(themeOf(picked(), system.matches));
    system.addEventListener('change', follow);
    return () => system.removeEventListener('change', follow);
  }, []);

  const toggle = useCallback(() => {
    const next = theme === 'light' ? 'dark' : 'light';
    try {
      // Picking what the system says is going back to following it
      if (next === themeOf(null, window.matchMedia(DARK).matches)) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not remembered; it still changes now
    }
    setTheme(next);
  }, [theme]);

  return { theme, toggle };
}
