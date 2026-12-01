import { describe, expect, it } from 'vitest';
import { splitHighlight } from '../src/components/HighlightText';

describe('splitHighlight', () => {
  it('中文命中被切出来', () => {
    const parts = splitHighlight('使用 Redis 缓存十分钟过期', ['缓存']);
    expect(parts).toEqual([
      { text: '使用 Redis ', hit: false },
      { text: '缓存', hit: true },
      { text: '十分钟过期', hit: false },
    ]);
  });

  it('英文匹配大小写不敏感，但保留原文大小写', () => {
    const parts = splitHighlight('使用 Redis 缓存', ['redis']);
    const hit = parts.find((part) => part.hit);
    expect(hit?.text).toBe('Redis');
  });

  it('同一词多次出现都高亮', () => {
    const parts = splitHighlight('缓存与缓存策略', ['缓存']);
    expect(parts.filter((part) => part.hit)).toHaveLength(2);
  });

  it('无命中返回单段', () => {
    expect(splitHighlight('无关内容', ['缓存'])).toEqual([{ text: '无关内容', hit: false }]);
  });

  it('空查询不切分', () => {
    expect(splitHighlight('内容', [])).toEqual([{ text: '内容', hit: false }]);
    expect(splitHighlight('内容', ['   '])).toEqual([{ text: '内容', hit: false }]);
  });

  it('正则元字符按字面处理', () => {
    const parts = splitHighlight('a.b*c', ['.b*']);
    expect(parts.find((part) => part.hit)?.text).toBe('.b*');
  });

  it('重叠命中被合并，拼回原文不丢字符', () => {
    const text = '缓存策略';
    const parts = splitHighlight(text, ['缓存', '存策']);
    expect(parts.map((part) => part.text).join('')).toBe(text);
  });

  it('HTML 特殊字符保持为纯文本', () => {
    const parts = splitHighlight('<script>缓存</script>', ['缓存']);
    expect(parts.map((part) => part.text).join('')).toBe('<script>缓存</script>');
    expect(parts.find((part) => part.hit)?.text).toBe('缓存');
  });

  it('空文本安全返回', () => {
    expect(splitHighlight('', ['缓存'])).toEqual([{ text: '', hit: false }]);
  });
});

describe('搜索词拆分', () => {
  it('多词查询拆成多个高亮词，而不是一个整串', async () => {
    const { queryNeedles } = await import('../src/components/SearchPanel');
    expect(queryNeedles('redis 缓存')).toEqual(['redis', '缓存']);
    expect(queryNeedles('  多个   空格  ')).toEqual(['多个', '空格']);
    expect(queryNeedles('')).toEqual([]);
  });

  it('拆分后的词分别命中摘要中的文本', async () => {
    const { queryNeedles } = await import('../src/components/SearchPanel');
    const parts = splitHighlight('使用 Redis 缓存十分钟', queryNeedles('redis 缓存'));
    expect(parts.filter((part) => part.hit).map((part) => part.text)).toEqual(['Redis', '缓存']);
  });
});
