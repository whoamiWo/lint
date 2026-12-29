import { describe, expect, it } from 'vitest';
import { extractTocFromBlocks, parseMarkdownBlocks, resolvePageLink, type InlineNode, type MarkdownBlock } from '../src/markdown-view';

const known = new Set(['发布流程', 'topics/缓存', 'topics/sub/page']);

function findInline(nodes: InlineNode[], type: InlineNode['type']): InlineNode[] {
  const result: InlineNode[] = [];
  for (const node of nodes) {
    if (node.type === type) result.push(node);
    if ('children' in node) result.push(...findInline(node.children, type));
  }
  return result;
}

function paragraphInlines(blocks: MarkdownBlock[]): InlineNode[] {
  return blocks.flatMap((block) => (block.type === 'paragraph' ? block.children : []));
}

describe('内部链接解析', () => {
  it('短链接按页面名匹配，带目录的相对路径按当前目录解析', () => {
    expect(resolvePageLink('发布流程', 'topics/缓存', known, 'wiki')).toBe('发布流程');
    expect(resolvePageLink('缓存', '发布流程', known, 'wiki')).toBe('topics/缓存');
    expect(resolvePageLink('不存在', '发布流程', known, 'wiki')).toBeNull();
  });

  it('去掉 .md 后缀，根相对链接从 Wiki 根目录匹配', () => {
    expect(resolvePageLink('/topics/缓存.md', '发布流程', known, 'link', true)).toBe('topics/缓存');
    expect(resolvePageLink('/topics/不存在.md', '发布流程', known, 'link', true)).toBeNull();
  });

  it('Markdown 相对链接按当前页面目录解析，可越级回到根目录', () => {
    expect(resolvePageLink('sub/page.md', 'topics/缓存', known, 'link')).toBe('topics/sub/page');
    expect(resolvePageLink('../发布流程', 'topics/缓存', known, 'link')).toBe('发布流程');
    expect(resolvePageLink('./缓存', 'topics/缓存', known, 'link')).toBe('topics/缓存');
  });

  it('盘符绝对路径与空目标不当作 Wiki 链接', () => {
    expect(resolvePageLink('C:\\notes\\a.md', '发布流程', known, 'wiki')).toBeNull();
    expect(resolvePageLink('', '发布流程', known, 'wiki')).toBeNull();
  });
});

describe('Markdown 块解析', () => {
  const content = [
    '# 缓存策略',
    '',
    '<!-- wiki:auto:start key=summary -->',
    '来源：`缓存策略.md` · 2 条要点',
    '<!-- wiki:auto:end key=summary -->',
    '',
    '## 要点',
    '- 第一条 [[发布流程]]',
    '- 第二条',
    '',
    '```ts',
    'const x = 1;',
    '```',
    '',
    '| 名称 | 说明 |',
    '| --- | --- |',
    '| a | b |',
  ].join('\n');
  const blocks = parseMarkdownBlocks(content, { fromPageKey: '缓存策略', knownPageKeys: known });

  it('标题、列表、代码块与表格都能解析', () => {
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });
    const headings = blocks.filter((block) => block.type === 'heading');
    expect(headings.map((block) => block.level)).toEqual([1, 2]);
    const list = blocks.find((block) => block.type === 'list');
    expect(list).toMatchObject({ type: 'list', ordered: false });
    if (list?.type === 'list') expect(list.items).toHaveLength(2);
    const code = blocks.find((block) => block.type === 'code');
    expect(code).toMatchObject({ type: 'code', language: 'ts', value: 'const x = 1;' });
    const table = blocks.find((block) => block.type === 'table');
    expect(table).toMatchObject({ type: 'table' });
    if (table?.type === 'table') {
      expect(table.header).toHaveLength(2);
      expect(table.rows).toHaveLength(1);
    }
  });

  it('自动生成区域的 HTML 注释标记不会出现在正文里', () => {
    const visible = JSON.stringify(blocks);
    expect(visible).not.toContain('wiki:auto');
  });

  it('列表项里的 Wiki 链接解析出目标页面', () => {
    const list = blocks.find((block) => block.type === 'list');
    if (list?.type !== 'list') throw new Error('缺少列表块');
    const wikilinks = findInline(list.items[0] ?? [], 'wikilink');
    expect(wikilinks[0]).toMatchObject({ target: '发布流程', pageKey: '发布流程', label: '发布流程' });
  });
});

describe('行内解析与安全边界', () => {
  function parse(text: string): InlineNode[] {
    return paragraphInlines(parseMarkdownBlocks(text, { fromPageKey: '缓存策略', knownPageKeys: known }));
  }

  it('Wiki 链接支持别名，不存在的页面标为未解析', () => {
    const resolved = findInline(parse('见 [[发布流程|去发布]]'), 'wikilink');
    expect(resolved[0]).toMatchObject({ pageKey: '发布流程', label: '去发布' });
    const broken = findInline(parse('见 [[还没写]]'), 'wikilink');
    expect(broken[0]).toMatchObject({ pageKey: null, label: '还没写' });
  });

  it('外部链接保留地址，危险协议不生成链接', () => {
    const external = findInline(parse('访问 [示例](https://example.com/a)'), 'link');
    expect(external[0]).toMatchObject({ href: 'https://example.com/a', external: true });
    const dangerous = findInline(parse('[点我](javascript:alert(1))'), 'link');
    expect(dangerous).toHaveLength(0);
  });

  it('行内代码里的 Wiki 链接不被解析成链接', () => {
    const nodes = parse('写法是 `[[发布流程]]`');
    expect(findInline(nodes, 'wikilink')).toHaveLength(0);
    expect(findInline(nodes, 'code')[0]).toMatchObject({ value: '[[发布流程]]' });
  });

  it('图片不自动加载外部资源，只保留替代文字', () => {
    const nodes = parse('![示意图](https://tracker.example.com/pixel.png)');
    expect(findInline(nodes, 'link')).toHaveLength(0);
    expect(JSON.stringify(nodes)).toContain('示意图');
    expect(JSON.stringify(nodes)).not.toContain('tracker.example.com');
  });

  it('原始 HTML 按纯文本保留，不当作标记渲染', () => {
    const nodes = parse('<script>alert(1)</script>');
    expect(nodes.every((node) => node.type === 'text')).toBe(true);
  });
});

describe('页面目录（TOC）', () => {
  it('提取 1-3 级标题并忽略更深层级，锚点 id 稳定对应块序号', () => {
    const blocks = parseMarkdownBlocks('# 概览\n正文\n## 用法 [[发布流程]]\n#### 四级不进目录\n### 细节', { fromPageKey: 'a', knownPageKeys: known });
    const toc = extractTocFromBlocks(blocks);
    expect(toc.map((item) => item.text)).toEqual(['概览', '用法 发布流程', '细节']);
    expect(toc.map((item) => item.level)).toEqual([1, 2, 3]);
    for (const item of toc) {
      const index = Number(item.id.replace('section-', ''));
      const block = blocks[index];
      expect(block?.type).toBe('heading');
    }
  });
});
