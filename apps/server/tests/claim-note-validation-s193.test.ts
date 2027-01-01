import { describe, expect, it } from 'vitest';
import { handleApi } from '../src/routes';

describe('claims 裁决请求参数校验（S7.193）', () => {
  it('note 为非字符串时返回 CONFIG_INVALID 而不是静默落盘', async () => {
    const result = await handleApi({} as never, {
      method: 'POST',
      path: '/api/claims/adjudicate',
      body: { claimKey: 'abc', decision: 'accept', note: 123 },
    });
    expect(result.status).toBe(400);
  });
});
