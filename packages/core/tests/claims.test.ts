import { describe, expect, it } from 'vitest';
import { normalizeClaims } from '@lintwiki/core/claims/normalize';
import { detectConflicts } from '@lintwiki/core/claims/conflict';
import type { Claim } from '@lintwiki/core/claims/types';

const content = ['# 缓存决策', '', '## 决定', '- 使用本地缓存。', '- 十分钟过期。'].join('\n');

const provenance = {
  provider: 'openai' as const,
  model: 'gpt-4o-mini',
  promptVersion: 'claims-v1',
  inputHash: 'ih',
  sourceHash: 'sh',
  inputTokens: 10,
  outputTokens: 5,
  estimatedCostUsd: 0.0001,
};

function claim(overrides: Record<string, unknown> = {}) {
  return {
    subject: '缓存',
    predicate: '过期时间',
    object: '十分钟',
    text: '缓存十分钟过期。',
    evidence: [{ sourcePath: 'a.md', startLine: 5, endLine: 5, quote: '十分钟过期。' }],
    ...overrides,
  };
}

describe('候选主张归一化', () => {
  it('合法候选被保留，并生成稳定 claimKey', () => {
    const result = normalizeClaims({ claims: [claim()], sourcePath: 'a.md', sourceContent: content, provenance });
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.claimKey).toMatch(/^[a-f0-9]{64}$/);
    expect(result.claims[0]?.evidence[0]?.startLine).toBe(5);
    expect(result.claims[0]?.provider).toBe('openai');
    expect(result.dropped).toEqual([]);
  });

  it('缺少证据的候选被丢弃，不进入页面', () => {
    const result = normalizeClaims({ claims: [claim({ evidence: [] })], sourcePath: 'a.md', sourceContent: content, provenance });
    expect(result.claims).toEqual([]);
    expect(result.dropped[0]?.reason).toBe('INVALID_SCHEMA');
  });

  it('证据指向其他来源路径时丢弃', () => {
    const result = normalizeClaims({
      claims: [claim({ evidence: [{ sourcePath: 'other.md', startLine: 1, endLine: 1, quote: 'x' }] })],
      sourcePath: 'a.md', sourceContent: content, provenance,
    });
    expect(result.dropped[0]?.reason).toBe('INVALID_PATH');
  });

  it('行号越界时丢弃', () => {
    for (const lines of [[0, 1], [4, 3], [9, 9]]) {
      const result = normalizeClaims({
        claims: [claim({ evidence: [{ sourcePath: 'a.md', startLine: lines[0], endLine: lines[1], quote: '十分钟过期。' }] })],
        sourcePath: 'a.md', sourceContent: content, provenance,
      });
      expect(result.dropped[0]?.reason).toBe('INVALID_LINE');
    }
  });

  it('引用在源文件中找不到时丢弃', () => {
    const result = normalizeClaims({
      claims: [claim({ evidence: [{ sourcePath: 'a.md', startLine: 5, endLine: 5, quote: '这句话不存在。' }] })],
      sourcePath: 'a.md', sourceContent: content, provenance,
    });
    expect(result.dropped[0]?.reason).toBe('QUOTE_NOT_FOUND');
  });

  it('拒绝标准化后为空的证据引用（S7.162）', () => {
    const result = normalizeClaims({
      claims: [claim({ text: '原文没有这条结论。', evidence: [{ sourcePath: 'a.md', startLine: 2, endLine: 2, quote: ' ' }] })],
      sourcePath: 'a.md', sourceContent: content, provenance,
    });
    expect(result.claims).toEqual([]);
    expect(result.dropped[0]?.reason).toBe('QUOTE_NOT_FOUND');
  });

  it('拒绝路径逃逸', () => {
    const result = normalizeClaims({
      claims: [claim({ evidence: [{ sourcePath: '../a.md', startLine: 1, endLine: 1, quote: 'x' }] })],
      sourcePath: '../a.md', sourceContent: content, provenance,
    });
    expect(result.dropped[0]?.reason).toBe('INVALID_PATH');
  });

  it('拒绝主证据之外携带的伪造引用', () => {
    const result = normalizeClaims({
      claims: [claim({ evidence: [
        { sourcePath: 'a.md', startLine: 5, endLine: 5, quote: '十分钟过期。' },
        { sourcePath: '../outside.md', startLine: 1, endLine: 1, quote: '伪造' },
      ] })],
      sourcePath: 'a.md', sourceContent: content, provenance,
    });
    expect(result.claims).toEqual([]);
    expect(result.dropped[0]?.reason).toBe('INVALID_PATH');
  });

  it('非法结构被单独计量，不导致整批失败', () => {
    const result = normalizeClaims({
      claims: [claim(), { subject: 1 }, claim({ subject: '鉴权' })],
      sourcePath: 'a.md', sourceContent: content, provenance,
    });
    expect(result.claims).toHaveLength(2);
    expect(result.dropped).toHaveLength(1);
  });
});

describe('冲突候选检测', () => {
  const base: Omit<Claim, 'claimKey' | 'object'> = {
    subject: '缓存',
    predicate: '过期时间',
    text: 't',
    evidence: [{ sourcePath: 'a.md', startLine: 1, endLine: 1, quote: 'q' }],
    confidence: 0.9,
    provider: 'openai',
    sourceHash: 'h',
  };

  it('同主题互斥结论生成一个冲突候选', () => {
    const conflicts = detectConflicts([
      { ...base, claimKey: 'k1', object: '十分钟' },
      { ...base, claimKey: 'k2', object: '二十分钟' },
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.claims).toHaveLength(2);
    expect(conflicts[0]?.subject).toBe('缓存');
  });

  it('结论一致时不产生冲突', () => {
    expect(detectConflicts([
      { ...base, claimKey: 'k1', object: '十分钟' },
      { ...base, claimKey: 'k2', object: '十分钟' },
    ])).toEqual([]);
  });

  it('不同 predicate 不误判为冲突', () => {
    expect(detectConflicts([
      { ...base, claimKey: 'k1', object: '十分钟' },
      { ...base, claimKey: 'k2', object: '二十分钟', predicate: '缓存位置' },
    ])).toEqual([]);
  });

  it('冲突指纹稳定，与顺序无关', () => {
    const a = detectConflicts([
      { ...base, claimKey: 'k1', object: '十分钟' },
      { ...base, claimKey: 'k2', object: '二十分钟' },
    ])[0]?.conflictKey;
    const b = detectConflicts([
      { ...base, claimKey: 'k2', object: '二十分钟' },
      { ...base, claimKey: 'k1', object: '十分钟' },
    ])[0]?.conflictKey;
    expect(a).toBe(b);
  });
});

describe('证据行号必须真实可核对', () => {
  const markdownContent = ['# 缓存', '', '## 决定', '- 使用 **Redis** 缓存。', '- 十分钟后过期。'].join('\n');

  it('引用只出现在别处时，行号不符仍要丢弃', () => {
    // 回归：quoteExists 末尾的 `|| content.includes(quote)` 让「整文件出现」也算通过，
    // 行号区间校验形同虚设——模型把行号写错也照样入库，证据不可核对。
    const result = normalizeClaims({
      claims: [{
        subject: '缓存', predicate: '过期', object: '十分钟', text: '十分钟后过期。',
        // quote 真实存在于第 5 行，却声称是第 3 行。
        evidence: [{ sourcePath: 'a.md', startLine: 3, endLine: 3, quote: '十分钟后过期。' }],
      }],
      sourcePath: 'a.md', sourceContent: markdownContent, provenance,
    });
    expect(result.claims).toEqual([]);
    expect(result.dropped[0]?.reason).toBe('QUOTE_NOT_FOUND');
  });

  it('带强调标记的条目被抽取后，其真实引用不被丢弃', () => {
    // 回归：本地抽取会去掉 ** 等标记，逐行比对原文时对不上，
    // 真实条目在 extract --persist 时被当成 QUOTE_NOT_FOUND 丢掉。
    const result = normalizeClaims({
      claims: [{
        subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
        evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: '使用 Redis 缓存。' }],
      }],
      sourcePath: 'a.md', sourceContent: markdownContent, provenance,
    });
    expect(result.claims).toHaveLength(1);
    expect(result.dropped).toEqual([]);
  });

  it('跨多行的引用按行区间核对，忽略标记差异', () => {
    const result = normalizeClaims({
      claims: [{
        subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存，十分钟后过期。',
        evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 5, quote: '使用 Redis 缓存。 十分钟后过期。' }],
      }],
      sourcePath: 'a.md', sourceContent: markdownContent, provenance,
    });
    expect(result.claims).toHaveLength(1);
  });

  it('行号区间内的引用仍需完整出现，截断的引用被拒绝', () => {
    const result = normalizeClaims({
      claims: [{
        subject: '缓存', predicate: '实现', object: 'Redis', text: '使用 Redis 缓存。',
        evidence: [{ sourcePath: 'a.md', startLine: 4, endLine: 4, quote: '使用 Redis 缓存。十分钟后过期。' }],
      }],
      sourcePath: 'a.md', sourceContent: markdownContent, provenance,
    });
    expect(result.dropped[0]?.reason).toBe('QUOTE_NOT_FOUND');
  });
});
