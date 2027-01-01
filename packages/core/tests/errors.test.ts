import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  ERROR_HINTS,
  ERROR_MESSAGES,
  LintWikiError,
  type ErrorCode,
  isErrorCode,
  toPublicError,
} from '@lintwiki/core/errors/codes';

// 直接以单一来源为准，避免新增错误码时漏更新测试清单。
const ALL_CODES: ErrorCode[] = [...ERROR_CODES];

describe('错误码契约', () => {
  it('每个错误码都必须有用户可读文案和下一步提示', () => {
    for (const code of ALL_CODES) {
      expect(ERROR_MESSAGES[code], `缺少文案: ${code}`).toBeTruthy();
      expect(ERROR_HINTS[code], `缺少提示: ${code}`).toBeTruthy();
      expect(ERROR_MESSAGES[code]).not.toMatch(/undefined|null/);
    }
  });

  it('用户文案不得泄露内部堆栈或英文异常名', () => {
    for (const code of ALL_CODES) {
      expect(ERROR_MESSAGES[code]).not.toMatch(/Error:|at \w+ \(|ENOENT|EPERM/);
    }
  });

  it('isErrorCode 只接受已定义错误码', () => {
    expect(isErrorCode('PLAN_STALE')).toBe(true);
    expect(isErrorCode('NOPE')).toBe(false);
  });

  it('LintWikiError 保留错误码并可从 cause 构造', () => {
    const cause = new Error('disk full');
    const error = new LintWikiError('IO_ERROR', { cause, details: { path: 'a.md' } });
    expect(error.code).toBe('IO_ERROR');
    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ path: 'a.md' });
  });

  it('对外序列化只暴露稳定字段，不包含 cause 与堆栈', () => {
    const error = new LintWikiError('BLOCK_CONFLICT', {
      cause: new Error('internal stack'),
      details: { page: 'wiki/a.md', block: 'summary' },
    });
    const pub = toPublicError(error);

    expect(pub).toEqual({
      code: 'BLOCK_CONFLICT',
      message: ERROR_MESSAGES.BLOCK_CONFLICT,
      hint: ERROR_HINTS.BLOCK_CONFLICT,
      details: { page: 'wiki/a.md', block: 'summary' },
    });
    expect(JSON.stringify(pub)).not.toContain('internal stack');
  });

  it('toPublicError 对未知异常退化为 INTERNAL 且不透传原始 message', () => {
    const pub = toPublicError(new Error('ECONNREFUSED 127.0.0.1:443'));
    expect(pub.code).toBe('INTERNAL');
    expect(JSON.stringify(pub)).not.toContain('ECONNREFUSED');
  });
});

describe('S7.188 detailMessage 透传', () => {
  it('detailMessage 作为 details.reason 暴露给界面，且不覆盖已有 reason', () => {
    const plain = new LintWikiError('CONFIG_INVALID', { detailMessage: '配置文件不是合法的 JSON（第 2 行）。' });
    const pub = toPublicError(plain);
    expect(pub.details).toEqual({ reason: '配置文件不是合法的 JSON（第 2 行）。' });

    const explicit = new LintWikiError('PLAN_STALE', { details: { reason: '来源发生变化。' }, detailMessage: '内部原因' });
    expect(toPublicError(explicit).details).toEqual({ reason: '来源发生变化。' });
  });
});

it('S7.195 裁决历史损坏时抛 DB_ERROR 而非裸 Error', async () => {
  const { parseAdjudicationsStrict } = await import('../src/adjudication/jsonl');
  expect(() => parseAdjudicationsStrict('{broken\n')).toThrowError(expect.objectContaining({ code: 'DB_ERROR' }));
});
