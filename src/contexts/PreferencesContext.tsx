import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { setActiveFormatLocale } from '../lib/format';

export type AppTheme = 'light' | 'dark';
export type AppLang = 'tr' | 'en';

const THEME_STORAGE_KEY = 'crossyapi_theme';
const LANG_STORAGE_KEY = 'crossyapi_lang';

interface PreferencesContextValue {
  theme: AppTheme;
  lang: AppLang;
  isDark: boolean;
  isEn: boolean;
  locale: 'tr-TR' | 'en-US';
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  setLang: (lang: AppLang) => void;
  toggleLang: () => void;
  L: (trText: string, enText: string) => string;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readInitialTheme(): AppTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'light';
}

function readInitialLang(): AppLang {
  if (typeof window === 'undefined') return 'tr';
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'tr') return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'tr';
}

export function getStoredAppLang(): AppLang {
  return readInitialLang();
}

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(readInitialTheme);
  const [lang, setLangState] = useState<AppLang>(readInitialLang);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    setActiveFormatLocale(lang === 'en' ? 'en-US' : 'tr-TR');
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage write errors
    }
  }, [lang]);

  // Ensure initial sync on first render
  setActiveFormatLocale(lang === 'en' ? 'en-US' : 'tr-TR');

  const setTheme = useCallback((next: AppTheme) => setThemeState(next), []);
  const toggleTheme = useCallback(
    () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark')),
    [],
  );

  const setLang = useCallback((next: AppLang) => setLangState(next), []);
  const toggleLang = useCallback(
    () => setLangState((prev) => (prev === 'tr' ? 'en' : 'tr')),
    [],
  );

  const L = useCallback(
    (trText: string, enText: string) => (lang === 'en' ? enText : trText),
    [lang],
  );

  return (
    <PreferencesContext.Provider
      value={{
        theme,
        lang,
        isDark: theme === 'dark',
        isEn: lang === 'en',
        locale: lang === 'en' ? 'en-US' : 'tr-TR',
        setTheme,
        toggleTheme,
        setLang,
        toggleLang,
        L,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used inside PreferencesProvider');
  }
  return ctx;
}
