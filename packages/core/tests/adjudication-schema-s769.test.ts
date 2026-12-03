import { describe, expect, it } from 'vitest';
import { parseAdjudications } from '../src/adjudication/jsonl';
describe('裁决事件校验（S7.69）', () => {
  it('未知决定不能进入折叠', () => {
    expect(parseAdjudications('{"targetType":"issue","targetKey":"x","decision":"accepted"}\n')).toEqual([]);
  });
});
