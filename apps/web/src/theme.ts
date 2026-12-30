export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'lintwiki.theme';

/** 纯本地偏好：优先用户上次选择，其次跟随系统 prefers-color-scheme；非法存储值一律回落 light。 */
export function resolveInitialTheme(storage?: Pick<Storage, 'getItem'> | null, prefersDark = false): ThemeMode {
  let saved: string | null = null;
  try {
    saved = storage?.getItem(THEME_STORAGE_KEY) ?? null;
  } catch {
    saved = null;
  }
  if (saved === 'dark' || saved === 'light') return saved;
  return prefersDark ? 'dark' : 'light';
}

export function nextTheme(current: ThemeMode): ThemeMode {
  return current === 'dark' ? 'light' : 'dark';
}

export interface ThemeRootLike {
  classList: { toggle(name: string, force: boolean): void };
  style: { colorScheme: string };
}

export function applyTheme(
  theme: ThemeMode,
  root: ThemeRootLike = document.documentElement,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // 隐私模式或存储被禁用时仅保持本次会话生效，不阻塞界面。
  }
}
