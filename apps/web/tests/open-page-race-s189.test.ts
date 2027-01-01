import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

describe('打开页面竞态防护（S7.189）', () => {
  it('openPage 使用单调递增 requestId，过期响应不得覆盖最后一次选择', () => {
    const start = source.indexOf('async function openPage(');
    const end = source.indexOf('async function openSourceSnippet(', start);
    const body = source.slice(start, end);
    expect(body).toContain('const requestId = pageRequest.current + 1');
    expect(body.indexOf('api.page(pageKey)')).toBeLessThan(body.indexOf('pageRequest.current !== requestId'));
    expect(body.indexOf('setPage(')).toBeGreaterThan(body.indexOf('pageRequest.current !== requestId'));
  });
});
