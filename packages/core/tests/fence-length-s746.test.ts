import { describe, expect, it } from 'vitest';
import { extractEntries } from '../src/synth/local-deterministic';

describe('代码围栏长度（S7.46）', () => {
  it('四反引号围栏里的三反引号示例不能提前关闭', () => {
    const result = extractEntries({ relativePath: 'a.md', raw: '# 标题\n\n````md\n- 示例内部\n```\n- 仍是示例\n````\n- 真正要点\n' });
    expect(result.entries).toEqual([{ text: '真正要点', line: 8 }]);
  });

  it('更长围栏可包含短围栏，关闭长度不足时继续跳过', () => {
    const result = extractEntries({ relativePath: 'a.md', raw: '# 标题\n\n~~~~~md\n- 内部\n~~~~\n- 仍内部\n~~~~~\n- 外部\n' });
    expect(result.entries).toEqual([{ text: '外部', line: 8 }]);
  });
});
