import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('界面配色', () => {
  it('未提供深色配色时不让浏览器把浅色界面渲染成深色', async () => {
    const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
    expect(css).toContain('color-scheme: light;');
    expect(css).not.toContain('color-scheme: light dark;');
  });
});
