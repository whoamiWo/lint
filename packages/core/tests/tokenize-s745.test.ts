import { describe, expect, it } from 'vitest';
import { buildMatchQuery, hasCjk, spaceCjk } from '../src/search/tokenize';

describe('buildMatchQuery：分隔而非拼接（S7.45）', () => {
  it('node.js 应拆成 node 与 js，而不是拼成 nodejs', () => {
    expect(buildMatchQuery('node.js')).toBe('"node js"');
  });

  it('key:value 拆成两个词', () => {
    expect(buildMatchQuery('key:value')).toBe('"key value"');
  });

  it('C++ 只剩 C 时不应产生过宽的裸词', () => {
    // 清洗后只有一个字母：保留单字但不再拼接其它片段。
    expect(buildMatchQuery('C++')).toBe('"C"');
  });

  it('日文假名参与逐字分词', () => {
    expect(buildMatchQuery('キャッシュ')).toBe('"キ ャ ッ シ ュ"');
    expect(hasCjk('キャッシュ')).toBe(true);
  });

  it('韩文谚文参与逐字分词', () => {
    expect(buildMatchQuery('캐시')).toBe('"캐 시"');
  });

  it('CJK 片假名长音保持为整体的一部分', () => {
    expect(spaceCjk('キャッシュ')).toBe('キ ャ ッ シ ュ');
  });

  it('中文内部空格仍表示相邻短语', () => {
    expect(buildMatchQuery('缓 存')).toBe('"缓 存"');
  });

  it('引号等语法字符被剔除，不产生 FTS 语法错误', () => {
    expect(buildMatchQuery('"缓存"')).toBe('"缓 存"');
    expect(buildMatchQuery('缓存*')).toBe('"缓 存"');
  });
});
