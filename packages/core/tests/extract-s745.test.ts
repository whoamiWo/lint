import { describe, expect, it } from 'vitest';
import { extractEntries } from '../src/synth/local-deterministic';

const extract = (raw: string, options?: { maxEntries?: number }): ReturnType<typeof extractEntries> =>
  extractEntries({ relativePath: 'a.md', raw }, options);

describe('抽取规则补齐（S7.45）', () => {
  it('有序列表与 + 号列表同样是要点', () => {
    expect(extract('# T\n1. one\n2. two\n+ plus\n').entries).toEqual([
      { text: 'one', line: 2 },
      { text: 'two', line: 3 },
      { text: 'plus', line: 4 },
    ]);
  });

  it('孤立 CR 也分行：行号与区块解析一致', () => {
    const result = extract('# T\r- one\r- two\r');
    expect(result.title).toBe('T');
    expect(result.entries).toEqual([
      { text: 'one', line: 2 },
      { text: 'two', line: 3 },
    ]);
  });

  it('缩进代码块里的伪列表项不抽取（块内有一行普通代码即成立）', () => {
    expect(extract('# T\n- real\n\n    code line\n    - code list\n').entries).toEqual([
      { text: 'real', line: 2 },
    ]);
    expect(extract('# T\n- real\n\n\tcode line\n\t- tab code\n').entries).toEqual([
      { text: 'real', line: 2 },
    ]);
  });

  it('缩进的列表项是嵌套列表（不是代码块）', () => {
    expect(extract('## 列表\n    - 缩进项\n- 顶级\n').entries).toEqual([
      { text: '缩进项', line: 2 },
      { text: '顶级', line: 3 },
    ]);
  });

  it('setext 标题（=== 下划线）开启要点区并作为标题', () => {
    const result = extract('我的笔记\n=====\n\n- item\n');
    expect(result.title).toBe('我的笔记');
    expect(result.entries).toEqual([{ text: 'item', line: 4 }]);
  });

  it('引用块里的列表项不当作来源要点', () => {
    expect(extract('# T\n> - quoted\n- real\n').entries).toEqual([{ text: 'real', line: 3 }]);
  });

  it('条目里的 snake_case 原样保留', () => {
    expect(extract('# T\n- 使用 snake_case 命名法\n').entries).toEqual([
      { text: '使用 snake_case 命名法', line: 2 },
    ]);
  });

  it('4 个反引号围栏内的伪标记仍然跳过', () => {
    expect(extract('# T\n````\n- fenced\n````\n- real\n').entries).toEqual([{ text: 'real', line: 5 }]);
  });

  it('既有行为不回退：## 要点区、标题前不抽、条数上限', () => {
    expect(extract('前言\n- not yet\n## 要点\n- yes\n').entries).toEqual([{ text: 'yes', line: 4 }]);
    expect(extract('# T\n- a\n- b\n', { maxEntries: 1 }).truncated).toBe(true);
  });
});
