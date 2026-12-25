export type AppTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "spinsense.theme";
export const THEME_COOKIE_NAME = "spinsense_theme";
export const DEFAULT_APP_THEME: AppTheme = "light";

export function normalizeAppTheme(raw: string | null | undefined): AppTheme {
  return raw === "dark" ? "dark" : "light";
}
