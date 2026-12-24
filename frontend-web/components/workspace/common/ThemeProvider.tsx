"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type AppTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "spinsense.theme";
export const THEME_COOKIE_NAME = "spinsense_theme";
export const DEFAULT_APP_THEME: AppTheme = "light";

export interface ThemeContextValue {
  theme: AppTheme;
  setTheme: (next: AppTheme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_APP_THEME,
  setTheme: () => {},
  toggleTheme: () => {},
});

export function normalizeAppTheme(raw: string | null | undefined): AppTheme {
  return raw === "dark" ? "dark" : "light";
}

function readStoredTheme(): AppTheme {
  if (typeof window === "undefined") return DEFAULT_APP_THEME;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  return DEFAULT_APP_THEME;
}

function persistTheme(theme: AppTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
    try {
      document.cookie = `${THEME_COOKIE_NAME}=${theme}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // Ignore cookie write restrictions.
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors.
    }
  }
}

export function ThemeProvider({
  initialTheme = DEFAULT_APP_THEME,
  children,
}: {
  initialTheme?: AppTheme;
  children?: React.ReactNode;
}) {
  const [theme, setThemeState] = useState<AppTheme>(() =>
    normalizeAppTheme(initialTheme),
  );

  useEffect(() => {
    const resolved = readStoredTheme();
    document.documentElement.dataset.theme = resolved;
    const frame = window.requestAnimationFrame(() => {
      setThemeState(resolved);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const setTheme = useCallback((next: AppTheme) => {
    const safe = normalizeAppTheme(next);
    setThemeState(safe);
    persistTheme(safe);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AppTheme = prev === "dark" ? "light" : "dark";
      persistTheme(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, toggleTheme }),
    [theme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
