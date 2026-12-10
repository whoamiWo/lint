import { describe, expect, it } from 'vitest';
import { configSchema, parseConfig, DEFAULT_CONFIG } from '@lintwiki/core/config/schema';

describe('配置 schema', () => {
  it('最小配置即可通过，并填充默认值', () => {
    const parsed = configSchema.parse({ sources: 'sources', wiki: 'wiki' });

    expect(parsed.version).toBe(1);
    expect(parsed.ignore).toEqual([]);
    expect(parsed.blockKeys).toEqual(['summary', 'entries']);
    expect(parsed.providers.default).toBe('local-deterministic');
    expect(parsed.pageMapping.strategy).toBe('frontmatter');
    expect(parsed.pageMapping.frontmatterKey).toBe('wiki_page');
  });

  it('默认后端是本地确定性实现，不要求任何 API key', () => {
    expect(DEFAULT_CONFIG.providers.default).toBe('local-deterministic');
    expect(JSON.stringify(DEFAULT_CONFIG)).not.toMatch(/apiKey/);
  });

  it('拒绝空路径', () => {
    expect(configSchema.safeParse({ sources: '', wiki: 'wiki' }).success).toBe(false);
    expect(configSchema.safeParse({ sources: 'sources', wiki: '   ' }).success).toBe(false);
  });

  it('拒绝未知字段，避免拼写错误被静默忽略', () => {
    const result = configSchema.safeParse({
      sources: 'sources',
      wiki: 'wiki',
      unknowField: true,
    });
    expect(result.success).toBe(false);
  });

  it('blockKeys 必须是小写 slug，保证标记可被稳定解析', () => {
    expect(configSchema.safeParse({ sources: 's', wiki: 'w', blockKeys: ['Summary'] }).success).toBe(false);
    expect(configSchema.safeParse({ sources: 's', wiki: 'w', blockKeys: ['has space'] }).success).toBe(false);
    expect(configSchema.safeParse({ sources: 's', wiki: 'w', blockKeys: ['-lead'] }).success).toBe(false);
    expect(configSchema.safeParse({ sources: 's', wiki: 'w', blockKeys: ['summary', 'faq-2'] }).success).toBe(true);
  });

  it('blockKeys 不允许重复', () => {
    expect(configSchema.safeParse({ sources: 's', wiki: 'w', blockKeys: ['a', 'a'] }).success).toBe(false);
  });

  it('未知 provider 被拒绝，防止静默回退到默认实现', () => {
    const result = configSchema.safeParse({
      sources: 's',
      wiki: 'w',
      providers: { default: 'gpt-9' },
    });
    expect(result.success).toBe(false);
  });

  it('openai 等远端 provider 必须显式给出 model，避免运行期才失败', () => {
    expect(
      configSchema.safeParse({
        sources: 's',
        wiki: 'w',
        providers: { default: 'openai' },
      }).success,
    ).toBe(false);

    expect(
      configSchema.safeParse({
        sources: 's',
        wiki: 'w',
        providers: { default: 'openai', model: 'gpt-4o-mini' },
      }).success,
    ).toBe(true);
  });

  it('远端密钥 provider 拒绝非 loopback 的明文 HTTP 地址，但允许本机 HTTP', () => {
    for (const provider of ['openai', 'anthropic'] as const) {
      const providers = { default: provider, model: 'm' };
      expect(configSchema.safeParse({ sources: 's', wiki: 'w', providers: { ...providers, baseUrl: 'http://api.example.com' } }).success).toBe(false);
      expect(configSchema.safeParse({ sources: 's', wiki: 'w', providers: { ...providers, baseUrl: 'https://api.example.com' } }).success).toBe(true);
      expect(configSchema.safeParse({ sources: 's', wiki: 'w', providers: { ...providers, baseUrl: 'http://127.0.0.1:11434' } }).success).toBe(true);
      expect(configSchema.safeParse({ sources: 's', wiki: 'w', providers: { ...providers, baseUrl: 'http://localhost:11434' } }).success).toBe(true);
      expect(configSchema.safeParse({ sources: 's', wiki: 'w', providers: { ...providers, baseUrl: 'http://[::1]:11434' } }).success).toBe(true);
    }
  });

  it('显式映射表拒绝绝对路径与目录逃逸', () => {
    const base = { sources: 's', wiki: 'w', pageMapping: { strategy: 'explicit' as const } };
    expect(
      configSchema.safeParse({ ...base, pageMapping: { strategy: 'explicit', explicit: { 'a.md': '../evil' } } })
        .success,
    ).toBe(false);
    expect(
      configSchema.safeParse({ ...base, pageMapping: { strategy: 'explicit', explicit: { 'a.md': '/abs/x' } } })
        .success,
    ).toBe(false);
    expect(
      configSchema.safeParse({ ...base, pageMapping: { strategy: 'explicit', explicit: { 'a.md': 'topics/a' } } })
        .success,
    ).toBe(true);
  });

  it('parseConfig 把校验失败转成带错误码的领域错误', () => {
    expect(() => parseConfig({ sources: 42 })).toThrowError(/配置/);
  });
});
