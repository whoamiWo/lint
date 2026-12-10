import { describe, expect, it } from 'vitest';
import { parseConfigText } from '@lintwiki/core/config/load';
import { LintWikiError } from '@lintwiki/core/errors/codes';

function capture(raw: string): LintWikiError {
  try {
    parseConfigText(raw, '/tmp/ws/.lintwiki/config.json');
  } catch (error) {
    return error as LintWikiError;
  }
  throw new Error('期望抛错但没有抛');
}

describe('配置文件文本解析（S7.173）', () => {
  it('JSON 语法错报告 json_syntax 并指出行列', () => {
    const error = capture('{\n  "sources": "sources",\n}');
    expect(error.code).toBe('CONFIG_INVALID');
    expect(error.details?.problem).toBe('json_syntax');
    expect(error.details?.configPath).toBe('/tmp/ws/.lintwiki/config.json');
    // Node 的 JSON.parse 会给出行列，文案里应当带上，否则用户只能盯着整份文件看。
    expect(error.message).toMatch(/第 \d+ 行/);
  });

  it('字段不合法报告 schema 与字段名，不冒充「JSON 不合法」', () => {
    // 合法 JSON，只是 providers 用了 openai 却没给 model。
    const raw = JSON.stringify({ sources: 'sources', wiki: 'wiki', providers: { default: 'openai' } });
    const error = capture(raw);
    expect(error.code).toBe('CONFIG_INVALID');
    expect(error.details?.problem).toBe('schema');
    expect(error.details?.field).toBe('providers.model');
    expect(String(error.details?.reason)).toContain('model');
    expect(error.details?.issueCount).toBeGreaterThanOrEqual(1);
    expect(error.message).toContain('providers.model');
    // 关键词：这句话不能再让人以为文件本身不是 JSON。
    expect(error.message).not.toContain('不是合法的 JSON');
  });

  it('未知键被 strict 拒绝时指出是哪个键，而不是一句「不合法」', () => {
    const raw = JSON.stringify({ sources: 'sources', wiki: 'wiki', providerTypo: 1 });
    const error = capture(raw);
    expect(error.details?.problem).toBe('schema');
    // zod 对未知键给的 path 是对象根（空串），键名只出现在 message 里。
    expect(error.details?.field).toBe('providerTypo');
    expect(error.message).toContain('providerTypo');
    expect(error.message).not.toContain('Unrecognized');
  });

  it('合法配置原样通过', () => {
    const config = parseConfigText(
      JSON.stringify({ sources: 'sources', wiki: 'wiki', pageMapping: { strategy: 'directory' } }),
      '/tmp/ws/.lintwiki/config.json',
    );
    expect(config.sources).toBe('sources');
    expect(config.wiki).toBe('wiki');
  });
});
