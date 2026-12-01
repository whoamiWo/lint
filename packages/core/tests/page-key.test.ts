import { describe, expect, it } from 'vitest';
import { resolvePageKey, slugSegment } from '@lintwiki/core/mapping/page-key';
import type { LintWikiConfig } from '@lintwiki/core/config/schema';

const base: LintWikiConfig = {
  version: 1,
  sources: 'sources',
  wiki: 'wiki',
  ignore: [],
  blockKeys: ['summary', 'entries'],
  pageMapping: { strategy: 'frontmatter', frontmatterKey: 'wiki_page', explicit: {} },
  providers: { default: 'local-deterministic' },
  batch: { maxPagesPerBatch: 20, confirmAboveTokens: 50_000 },
  extraction: { maxEntriesPerSource: 50, maxEntryLength: 400 },
};

describe('pageKey 映射', () => {
  it('explicit 优先级最高', () => {
    const config: LintWikiConfig = {
      ...base,
      pageMapping: { ...base.pageMapping, strategy: 'explicit', explicit: { 'a/note.md': 'topics/fixed' } },
    };
    const result = resolvePageKey({
      relativePath: 'a/note.md',
      frontmatter: { wiki_page: 'from/frontmatter' },
      config,
    });
    expect(result).toEqual({ pageKey: 'topics/fixed', via: 'explicit' });
  });

  it('frontmatter 策略读取指定键', () => {
    const result = resolvePageKey({
      relativePath: 'a/note.md',
      frontmatter: { wiki_page: 'topics/cache' },
      config: base,
    });
    expect(result).toEqual({ pageKey: 'topics/cache', via: 'frontmatter' });
  });

  it('frontmatter 缺失时不回退猜测，返回失败', () => {
    const result = resolvePageKey({ relativePath: 'a/note.md', frontmatter: {}, config: base });
    expect(result).toEqual({ failure: 'MISSING_FRONTMATTER_KEY' });
  });

  it('directory 策略由路径推导并保留层级', () => {
    const config: LintWikiConfig = {
      ...base,
      pageMapping: { ...base.pageMapping, strategy: 'directory' },
    };
    expect(resolvePageKey({ relativePath: 'docs/Decision Note.md', frontmatter: {}, config })).toEqual({
      pageKey: 'docs/decision-note',
      via: 'directory',
    });
  });

  it('拒绝逃逸路径与绝对路径', () => {
    const config: LintWikiConfig = {
      ...base,
      pageMapping: { ...base.pageMapping, strategy: 'directory' },
    };
    expect(resolvePageKey({ relativePath: '../evil.md', frontmatter: {}, config })).toEqual({
      failure: 'INVALID_PAGE_KEY',
    });
    expect(resolvePageKey({ relativePath: '/abs/evil.md', frontmatter: {}, config })).toEqual({
      failure: 'INVALID_PAGE_KEY',
    });
  });

  it('拒绝 frontmatter 提供的逃逸 pageKey', () => {
    const result = resolvePageKey({
      relativePath: 'a.md',
      frontmatter: { wiki_page: '../../etc/passwd' },
      config: base,
    });
    expect(result).toEqual({ failure: 'INVALID_PAGE_KEY' });
  });

  it('拒绝 Windows 盘符与反斜杠逃逸', () => {
    for (const candidate of ['C:/x', 'c:x', 'a\\..\\b']) {
      const result = resolvePageKey({
        relativePath: 'a.md',
        frontmatter: { wiki_page: candidate },
        config: base,
      });
      expect(result).toEqual({ failure: 'INVALID_PAGE_KEY' });
    }
  });

  it('slugSegment 保留中文、折叠空格、剔除路径分隔符', () => {
    expect(slugSegment('Decision Note')).toBe('decision-note');
    expect(slugSegment('缓存 决策')).toBe('缓存-决策');
    expect(slugSegment('a/b')).toBe('a-b');
    expect(slugSegment('  多  空格  ')).toBe('多-空格');
    expect(slugSegment('###')).toBe('section');
  });
});
