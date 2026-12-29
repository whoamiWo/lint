import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyTheme, nextTheme, resolveInitialTheme, THEME_STORAGE_KEY } from '../src/theme';
import { StatusBar } from '../src/components/StatusBar';

describe('深色/浅色主题切换', () => {
  it('优先读取用户保存的选择，未保存时跟随系统偏好，非法值回落浅色', () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
    expect(resolveInitialTheme(storage, true)).toBe('dark');
    expect(resolveInitialTheme(storage, false)).toBe('light');
    memory.set(THEME_STORAGE_KEY, 'dark');
    expect(resolveInitialTheme(storage, false)).toBe('dark');
    memory.set(THEME_STORAGE_KEY, 'unknown');
    expect(resolveInitialTheme(storage, false)).toBe('light');
  });

  it('切换时同步 html.dark、color-scheme 与持久化；存储抛错也不影响切换', () => {
    const classes = new Set<string>();
    const root = {
      classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); } },
      style: { colorScheme: '' },
    };
    applyTheme('dark', root);
    expect(classes.has('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');
    expect(nextTheme('dark')).toBe('light');
    applyTheme('light', root, { setItem: () => { throw new Error('denied'); } });
    expect(classes.has('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('light');
  });

  it('状态栏显示切换按钮与当前对应文案', () => {
    const lightHtml = renderToStaticMarkup(createElement(StatusBar, { status: {}, onRefresh: () => undefined, theme: 'light', onToggleTheme: () => undefined }));
    const darkHtml = renderToStaticMarkup(createElement(StatusBar, { status: {}, onRefresh: () => undefined, theme: 'dark', onToggleTheme: () => undefined }));
    expect(lightHtml).toContain('深色模式');
    expect(lightHtml).toContain('切换为深色模式');
    expect(darkHtml).toContain('浅色模式');
  });
});
