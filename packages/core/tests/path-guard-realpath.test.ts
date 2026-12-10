import { describe, expect, it, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRealPathWithin } from '../src/fs/path-guard';

const roots: string[] = [];
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'lintwiki-guard-s744-'));
  roots.push(root);
  return root;
}
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('符号链接边界（S7.44）', () => {
  it('wiki 里的符号链接指向工作区外时拒绝', () => {
    const root = tempRoot();
    const wiki = join(root, 'wiki');
    const outside = join(root, 'outside');
    mkdirSync(wiki);
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.md'), '秘密');
    symlinkSync(outside, join(wiki, 'link'), 'junction');

    expect(isRealPathWithin(wiki, join(wiki, 'link', 'secret.md'))).toBe(false);
  });

  it('普通文件仍然放行', () => {
    const root = tempRoot();
    const wiki = join(root, 'wiki');
    mkdirSync(wiki);
    writeFileSync(join(wiki, 'page.md'), '正常');
    expect(isRealPathWithin(wiki, join(wiki, 'page.md'))).toBe(true);
  });

  it('目标文件尚不存在（新建写入）时，用最近存在的祖先判定', () => {
    const root = tempRoot();
    const wiki = join(root, 'wiki');
    const outside = join(root, 'outside');
    mkdirSync(join(wiki, 'linked'), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, 'x.md'), 'x');
    symlinkSync(outside, join(wiki, 'linked', 'out'), 'junction');

    expect(isRealPathWithin(wiki, join(wiki, 'linked', 'out', 'new.md'))).toBe(false);
    expect(isRealPathWithin(wiki, join(wiki, 'new.md'))).toBe(true);
  });
});

describe('wiki 目录本身还不存在时（S7.185）', () => {
  it('首次导入的新页面仍然放行', () => {
    const root = tempRoot();
    // 全新工作区：wiki/ 还没被创建，preview 就要判断 page 路径是否越界。
    const wiki = join(root, 'wiki');
    expect(isRealPathWithin(wiki, join(wiki, 'topics', 'a.md'))).toBe(true);
  });

  it('parent 不存在时也不能被 .. 或兄弟前缀骗过', () => {
    const root = tempRoot();
    const wiki = join(root, 'wiki');
    mkdirSync(join(root, 'wiki-evil'), { recursive: true });
    expect(isRealPathWithin(wiki, join(wiki, '..', 'outside', 'a.md'))).toBe(false);
    expect(isRealPathWithin(wiki, join(root, 'wiki-evil', 'a.md'))).toBe(false);
  });
});
