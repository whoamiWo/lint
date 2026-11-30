import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * 纲领 A1 的机械化守卫：读路径不得依赖 llm 包。
 * 这里用源码文本断言，因为依赖图规则只能覆盖"已 import"的情况，
 * 而动态 import('@lintwiki/llm') 也要拦住。
 */
const serverSourceFiles = [
  'src/routes.ts',
  'src/app.ts',
  'src/static.ts',
  'src/workspace.ts',
  'src/index.ts',
];

describe('读路径零模型守卫', () => {
  it('server 源码不引用 llm 包（含动态 import）', () => {
    for (const file of serverSourceFiles) {
      const content = readFileSync(join(process.cwd(), 'apps/server', file), 'utf8');
      expect(content, file).not.toMatch(/@lintwiki\/llm/);
    }
  });

  it('前端代码不引用 llm 包或 storage', () => {
    const app = readFileSync(join(process.cwd(), 'apps/web/src/App.tsx'), 'utf8');
    const api = readFileSync(join(process.cwd(), 'apps/web/src/api.ts'), 'utf8');
    for (const content of [app, api]) {
      expect(content).not.toMatch(/@lintwiki\/(llm|storage)/);
    }
  });

  it('前端只通过 HTTP API 访问数据，不直接读文件系统', () => {
    const api = readFileSync(join(process.cwd(), 'apps/web/src/api.ts'), 'utf8');
    expect(api).not.toMatch(/node:fs|readFile/);
    expect(api).toMatch(/fetch\(/);
  });
});

describe('GET 接口不触发模型', () => {
  it('handleApi 的 GET 分支不调用 createExtractor', async () => {
    const routes = readFileSync(join(process.cwd(), 'apps/server/src/routes.ts'), 'utf8');
    const getSection = routes.slice(0, routes.indexOf('async function status'));
    expect(getSection).not.toMatch(/createExtractor|withFallback|extract\(/);
  });
});

void vi;
