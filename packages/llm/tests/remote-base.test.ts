import { describe, expect, it } from 'vitest';
import type { ExtractionInput } from '@lintwiki/core/ports/llm';
import { RemoteExtractor } from '../src/remote-base';

const input: ExtractionInput = {
  sourcePath: 'a.md',
  content: '# A\n\n## 要点\n- 一条。\n',
  contentHash: 'hash-1',
  promptVersion: 'claims-v1',
};

class Stub extends RemoteExtractor {
  constructor(private readonly reply: { content: string; inputTokens?: number; outputTokens?: number }) {
    super({ baseUrl: 'http://127.0.0.1:1', model: 'm1', provider: 'openai' });
  }
  protected override async request() {
    return this.reply;
  }
}

const VALID = JSON.stringify({
  claims: [
    {
      subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
      evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: '使用 Redis 缓存。' }],
    },
  ],
});

describe('远端抽取基类', () => {
  it('返回非 JSON 时抛出 MODEL_UNAVAILABLE 且保留中文原因', async () => {
    await expect(new Stub({ content: 'not json' }).extract(input)).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      detailMessage: '模型返回内容无法解析为 JSON。',
    });
  });

  it('返回 JSON 但缺少 claims 结构时抛出 MODEL_UNAVAILABLE', async () => {
    await expect(new Stub({ content: '{"rows":[]}' }).extract(input)).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
    });
  });

  it('解析裸 JSON 响应', async () => {
    const result = await new Stub({ content: VALID }).extract(input);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.text).toBe('使用 Redis 缓存。');
  });

  it('解析 ```json 围栏包裹的响应', async () => {
    const fenced = '```json\n' + VALID + '\n```';
    const result = await new Stub({ content: fenced }).extract(input);
    expect(result.claims).toHaveLength(1);
  });

  it('响应不是 JSON 时给出可读错误', async () => {
    await expect(new Stub({ content: '模型说了一段话' }).extract(input)).rejects.toThrow('无法解析为 JSON');
  });

  it('响应缺少 claims 字段时按 schema 拒绝', async () => {
    await expect(new Stub({ content: '{"rows":[]}' }).extract(input)).rejects.toThrow();
  });

  it('用量缺失时按内容长度估算 token', async () => {
    const result = await new Stub({ content: VALID }).extract(input);
    expect(result.usage.inputTokens).toBe(Math.ceil(input.content.length / 2));
    expect(result.usage.outputTokens).toBe(Math.ceil(VALID.length / 2));
  });

  it('用量存在时优先使用服务端返回值', async () => {
    const result = await new Stub({ content: VALID, inputTokens: 111, outputTokens: 22 }).extract(input);
    expect(result.usage.inputTokens).toBe(111);
    expect(result.usage.outputTokens).toBe(22);
  });

  it('成本按每百万输入 token 单价计算（输出为 0 时只剩输入成本）', async () => {
    const result = await new Stub({ content: VALID, inputTokens: 1_000_000, outputTokens: 0 }).extract(input);
    // openai 默认 0.15 美元/百万输入
    expect(result.usage.estimatedCostUsd).toBeCloseTo(0.15, 6);
    expect(result.provenance.estimatedCostUsd).toBeCloseTo(0.15, 6);
  });

  it('provenance 记录模型、提示词版本与来源哈希', async () => {
    const result = await new Stub({ content: VALID }).extract(input);
    expect(result.provenance).toMatchObject({
      provider: 'openai',
      model: 'm1',
      promptVersion: 'claims-v1',
      sourceHash: 'hash-1',
    });
    expect(result.provenance.inputHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('模型或提示词版本变化会让 inputHash 变化，缓存自然失效', async () => {
    const a = await new Stub({ content: VALID }).extract(input);
    const b = await new Stub({ content: VALID }).extract({ ...input, promptVersion: 'claims-v2' });
    expect(a.provenance.inputHash).not.toBe(b.provenance.inputHash);
  });
});
