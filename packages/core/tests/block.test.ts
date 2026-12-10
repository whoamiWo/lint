import { describe, expect, it } from 'vitest';
import { parseBlocks, replaceBlockContent } from '@lintwiki/core/markdown/block';
import { LintWikiError } from '@lintwiki/core/errors/codes';

const start = (key: string) => `<!-- wiki:auto:start key=${key} -->`;
const end = (key: string) => `<!-- wiki:auto:end key=${key} -->`;

describe('Markdown 自动区块契约', () => {
  it('解析 CRLF 区块并保留精确 offset/行号', () => {
    const raw = `标题\r\n${start('summary')}\r\n这是内容。\r\n${end('summary')}\r\n尾部\r\n`;
    const result = parseBlocks(raw);
    expect(result.errors).toEqual([]);
    expect(result.blocks).toHaveLength(1);
    const block = result.blocks[0]!;
    expect(block.key).toBe('summary');
    expect(block.startLine).toBe(2);
    expect(block.endLine).toBe(4);
    expect(raw.slice(block.contentStart, block.contentEnd)).toBe('这是内容。\r\n');
  });

  it('空替换保留 CRLF、BOM、中文和文件末尾字节', () => {
    const raw = `\uFEFF# 知识库\r\n${start('summary')}\r\n中文：全角（测试）。\r\n${end('summary')}\r\n* 人工列表\r\n`;
    const parsed = parseBlocks(raw);
    expect(parsed.errors).toEqual([]);
    const block = parsed.blocks[0]!;
    const current = raw.slice(block.contentStart, block.contentEnd);
    const result = replaceBlockContent(raw, 'summary', current);
    expect(Buffer.from(result.output, 'utf8').compare(Buffer.from(raw, 'utf8'))).toBe(0);
    expect(result.changed).toBe(false);
  });

  it('替换只修改自动区块内容，区块外内容逐字节不变', () => {
    const before = '人工前缀\r\n';
    const after = '\r\n人工后缀\r\n';
    const raw = `${before}${start('entries')}\r\n旧值\r\n${end('entries')}${after}`;
    const result = replaceBlockContent(raw, 'entries', '新值\r\n');
    expect(result.output).toBe(`${before}${start('entries')}\r\n新值\r\n${end('entries')}${after}`);
    expect(result.changed).toBe(true);
    expect(result.output.slice(0, before.length)).toBe(before);
    expect(result.output.slice(-after.length)).toBe(after);
  });

  it('忽略 fenced code block 内的伪标记', () => {
    const raw = [
      '```md',
      start('fake'),
      '伪内容',
      end('fake'),
      '```',
      start('real'),
      '真内容',
      end('real'),
    ].join('\n');
    const result = parseBlocks(raw);
    expect(result.errors).toEqual([]);
    expect(result.blocks.map((block) => block.key)).toEqual(['real']);
  });

  it('忽略 4 空格缩进代码块内的伪标记', () => {
    // Markdown 的缩进代码块与 fenced 一样是代码：页面里用缩进示例展示
    // 标记时，不能被当作真实自动区块（否则会被更新覆写、或因缺 end 整页 skipped）。
    const raw = [
      start('summary'),
      '真内容',
      end('summary'),
      '',
      '下面是示例：',
      '',
      `    ${start('fake')}`,
      '    伪内容',
      `    ${end('fake')}`,
    ].join('\n');
    const result = parseBlocks(raw);
    expect(result.errors).toEqual([]);
    expect(result.blocks.map((block) => block.key)).toEqual(['summary']);
  });

  it('忽略 tab 缩进代码块内的伪标记', () => {
    const raw = [
      start('summary'),
      '真内容',
      end('summary'),
      '',
      '示例：',
      '',
      `\t${start('fake')}`,
      `\t${end('fake')}`,
    ].join('\n');
    const result = parseBlocks(raw);
    expect(result.errors).toEqual([]);
    expect(result.blocks.map((block) => block.key)).toEqual(['summary']);
  });

  it('fenced 代码块结束后的缩进伪标记仍按缩进代码处理', () => {
    const raw = [
      '```md',
      ' fenced 示例',
      '```',
      '',
      `    ${start('fake')}`,
      `    ${end('fake')}`,
      start('real'),
      end('real'),
    ].join('\n');
    const result = parseBlocks(raw);
    expect(result.errors).toEqual([]);
    expect(result.blocks.map((block) => block.key)).toEqual(['real']);
  });

  it('缩进代码里的伪 fence 不会吞掉后续真实区块', () => {
    for (const indent of ['    ', '\t']) {
      const raw = [
        '示例：',
        '',
        `${indent}\`\`\`md`,
        `${indent}${start('fake')}`,
        `${indent}${end('fake')}`,
        '',
        start('real'),
        '真内容',
        end('real'),
      ].join('\n');
      const result = parseBlocks(raw);
      expect(result.errors).toEqual([]);
      expect(result.blocks.map((block) => block.key)).toEqual(['real']);
      expect(result.blocks[0]?.startLine).toBe(7);
    }
  });

  it('忽略 tilde fenced code block 内的伪标记', () => {
    const raw = ['~~~md', start('fake'), end('fake'), '~~~', start('real'), end('real')].join('\n');
    expect(parseBlocks(raw).blocks.map((block) => block.key)).toEqual(['real']);
  });

  it('解析多个区块且保留各自顺序', () => {
    const raw = `${start('summary')}\na\n${end('summary')}\n中间\n${start('entries')}\nb\n${end('entries')}`;
    expect(parseBlocks(raw).blocks.map((block) => block.key)).toEqual(['summary', 'entries']);
  });

  it('标记错序时返回 ORPHAN_END，不尝试修复', () => {
    const result = parseBlocks(`${end('x')}\n${start('x')}\n内容`);
    expect(result.blocks).toEqual([]);
    expect(result.errors.map((error) => error.code)).toContain('ORPHAN_END');
  });

  it('缺少 key 时报告 MISSING_KEY', () => {
    const result = parseBlocks('<!-- wiki:auto:start -->\nx\n<!-- wiki:auto:end -->');
    expect(result.errors.map((error) => error.code)).toContain('MISSING_KEY');
  });

  it('只有结束标记缺 key 时不算作区块，并定位到该行', () => {
    const raw = `${start('entries')}\n- 一条\n<!-- wiki:auto:end -->\n`;
    const result = parseBlocks(raw);
    // 区块不计入 blocks 是安全的：写入层看到 errors 会拒绝，不会把残缺区块当正常新区块。
    expect(result.blocks).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'MISSING_KEY', line: 3 });
  });

  it('结束标记缺 key 时拒绝替换，文件不会被改写', () => {
    const raw = `${start('entries')}\n- 一条\n<!-- wiki:auto:end -->\n`;
    let caught: LintWikiError | undefined;
    try {
      replaceBlockContent(raw, 'entries', '- 覆盖\n');
    } catch (error) {
      caught = error as LintWikiError;
    }
    // 没抛错时 caught 为 undefined，下面的断言会失败，不会静默通过。
    expect(caught?.code).toBe('BLOCK_MALFORMED');
    expect((caught?.details as { blockKey?: string } | undefined)?.blockKey).toBe('entries');
  });

  it('未闭合区块报告 UNCLOSED', () => {
    const result = parseBlocks(`${start('x')}\n未闭合`);
    expect(result.errors.map((error) => error.code)).toContain('UNCLOSED');
  });

  it('重复 key、嵌套和 end key 不匹配均报告结构错误', () => {
    const duplicate = parseBlocks(`${start('x')}\n${end('x')}\n${start('x')}\n${end('x')}`);
    expect(duplicate.errors.map((error) => error.code)).toContain('DUPLICATE_KEY');

    const nested = parseBlocks(`${start('x')}\n${start('y')}\n${end('y')}\n${end('x')}`);
    expect(nested.errors.map((error) => error.code)).toContain('NESTED');

    const mismatch = parseBlocks(`${start('x')}\n${end('y')}`);
    expect(mismatch.errors.map((error) => error.code)).toContain('KEY_MISMATCH');
  });

  it('结构错误页面不可通过 replace 写入', () => {
    const raw = `${start('x')}\n内容`;
    expect(() => replaceBlockContent(raw, 'x', '覆盖')).toThrow();
  });

  it('未知区块 key 不会静默追加或全页重写', () => {
    const raw = '# 手工页面\n保持原样\n';
    expect(() => replaceBlockContent(raw, 'missing', '新内容')).toThrow();
  });
});
