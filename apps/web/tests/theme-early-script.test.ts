import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('深色模式启动不闪烁且符合 CSP', () => {
  it('入口脚本在首屏渲染前先解析主题，且 index.html 不含会被 CSP 拦截的内联脚本', () => {
    const webRoot = resolve(import.meta.dirname, '..');
    const mainSource = readFileSync(resolve(webRoot, 'src/main.tsx'), 'utf8');
    expect(mainSource).toContain('resolveInitialTheme');
    expect(mainSource.indexOf('applyTheme')).toBeLessThan(mainSource.indexOf('createRoot('));

    const html = readFileSync(resolve(webRoot, 'index.html'), 'utf8');
    expect(html).not.toContain('<script>\n');
  });
});
