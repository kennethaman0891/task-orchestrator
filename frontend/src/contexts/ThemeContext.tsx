'use client';

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { darkTheme, getThemeByName, ALL_THEMES, type Theme } from '@/lib/theme';

interface ThemeContextValue {
  theme: Theme;
  themeName: string;
  setTheme: (name: string) => void;
  availableThemes: { name: string; label: string }[];
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: darkTheme,
  themeName: 'dark',
  setTheme: () => {},
  availableThemes: [],
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeName, setThemeName] = useState<string>('dark');

  useEffect(() => {
    try {
      const saved = localStorage.getItem('tto-theme');
      if (saved) setThemeName(saved);
    } catch {}
  }, []);

  const setTheme = useCallback((name: string) => {
    setThemeName(name);
    try { localStorage.setItem('tto-theme', name); } catch {}
  }, []);

  const theme = getThemeByName(themeName);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        themeName,
        setTheme,
        availableThemes: ALL_THEMES.map((t) => ({ name: t.name, label: t.name })),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
