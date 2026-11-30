import { describe, expect, it } from 'vitest';
import {
  ERROR_HINTS,
  ERROR_MESSAGES,
  LintWikiError,
  type ErrorCode,
  isErrorCode,
  toPublicError,
} from '@lintwiki/core/errors/codes';

const ALL_CODES: ErrorCode[] = [
  'UNAUTHORIZED',
  'NOT_FOUND',
  'CONFIG_INVALID',
  'PAGE_NOT_MANAGED',
  'PLAN_STALE',
  'PLAN_ALREADY_APPLIED',
  'BLOCK_CONFLICT',
  'BLOCK_MALFORMED',
  'IO_ERROR',
  'DB_ERROR',
  'MODEL_UNAVAILABLE',
  'INTERNAL',
];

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
