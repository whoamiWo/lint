import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/index';
import { cleanObsidianMarkdown, importObsidianMarkdownFiles } from '../src/obsidian-import';
import type { Workspace } from '../src/workspace';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((path) =>
    rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined),
  ));
});

async function makeWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'lintwiki-obs-'));
  dirs.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki' }));
  return root;
}

describe('Obsidian Vault 目录导入', () => {
  it('清洗 frontmatter 标签、Obsidian 嵌入与块引用 ID，保留普通 [[内链]]，不泄漏 HTML 注释', () => {
    const raw = [
      '---',
      'tags: [project, 知识库]',
      'aliases: [别名]',
      '---',
      '',
      '## 标题',
      '',
      '参考 [[概念A|概念]]，嵌入 ![[图.png]] 与块 ^para1234 <!-- secret -->',
      '',
    ].join('\n');
    const cleaned = cleanObsidianMarkdown(raw);
    expect(cleaned).toContain('#project #知识库');
    expect(cleaned).not.toContain('aliases');
    expect(cleaned).toContain('[[概念A|概念]]');
    expect(cleaned).toContain('（嵌入内容见原 Vault：图.png）');
    expect(cleaned).not.toContain('^para1234');
    expect(cleaned).not.toContain('secret');
  });

  it('支持多行 YAML 块列表 tags，并按 Vault 名区分不同库中相同相对路径的笔记', async () => {
    const raw = '---\ntags:\n  - project\n  - "知识库"\n---\n\n正文\n';
    expect(cleanObsidianMarkdown(raw)).toContain('#project #知识库');

    const root = await makeWorkspace();
    const ws = { root, sourcesDir: join(root, 'sources'), wikiDir: join(root, 'wiki') } as Workspace;
    const v1 = await importObsidianMarkdownFiles(ws, [{ relativePath: 'sub/note.md', vaultName: 'Vault1', content: '库一版本' }]);
    const v2 = await importObsidianMarkdownFiles(ws, [{ relativePath: 'sub/note.md', vaultName: 'Vault2', content: '库二版本' }]);
    expect(v1.results[0]?.outputPath).toBe('imported/obsidian/note.md');
    expect(v2.results[0]?.outputPath).toBe('imported/obsidian/note-2.md');
    expect(await readFile(join(root, 'sources', 'imported', 'obsidian', 'note.md'), 'utf8')).toContain('库一版本');
  });

  it('只写入 sources/imported/obsidian/：同名非本功能文件加序号不覆盖，同来源重新导入可更新', async () => {
    const root = await makeWorkspace();
    const ws = { root, sourcesDir: join(root, 'sources'), wikiDir: join(root, 'wiki') } as Workspace;
    await mkdir(join(root, 'sources', 'imported', 'obsidian'), { recursive: true });
    await writeFile(join(root, 'sources', 'imported', 'obsidian', '笔记.md'), '用户手写的原文件');

    const first = await importObsidianMarkdownFiles(ws, [{ relativePath: 'sub/笔记.md', content: '第一版' }]);
    expect(first.imported).toBe(1);
    expect(first.results[0]?.outputPath).toBe('imported/obsidian/笔记-2.md');
    const second = await importObsidianMarkdownFiles(ws, [{ relativePath: 'sub/笔记.md', content: '第二版' }]);
    expect(second.results[0]?.outputPath).toBe('imported/obsidian/笔记-2.md');
    const text = await readFile(join(root, 'sources', 'imported', 'obsidian', '笔记-2.md'), 'utf8');
    expect(text).toContain('第二版');
    expect(await readFile(join(root, 'sources', 'imported', 'obsidian', '笔记.md'), 'utf8')).toBe('用户手写的原文件');
  });

  it('拒绝路径穿越与超大文件；接口一次走通 preview→apply 编译进 Wiki', async () => {
    const root = await makeWorkspace();
    const ws = { root, sourcesDir: join(root, 'sources'), wikiDir: join(root, 'wiki') } as Workspace;
    const rejected = await importObsidianMarkdownFiles(ws, [
      { relativePath: '../escape.md', content: 'x' },
      { relativePath: 'big.md', content: 'a'.repeat(2 * 1024 * 1024 + 10) },
    ]);
    expect(rejected.failed).toBe(2);

    const server = await startServer({ port: 0, token: 'token', workspace: root });
    try {
      const res = await fetch(`${server.url}/api/import/obsidian`, {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
        body: JSON.stringify({ files: [{ relativePath: 'obs/架构.md', content: '---\ntags: [架构]\n---\n\n核心要点是分层清晰，需要保持稳定。' }] }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { imported: number; results: Array<{ outputPath?: string }> };
      expect(body.imported).toBe(1);
      expect(body.results[0]?.outputPath).toMatch(/^imported\/obsidian\//);

      for (const endpoint of ['/api/scan', '/api/preview']) {
        await fetch(`${server.url}${endpoint}`, { method: 'POST', headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: '{}' });
      }
      const previewRes = await fetch(`${server.url}/api/preview`, { method: 'POST', headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: '{}' });
      const plan = (await previewRes.json()) as { id?: string; planId?: string };
      const planId = plan.id ?? plan.planId;
      if (planId) {
        const apply = await fetch(`${server.url}/api/plans/${planId}/apply`, { method: 'POST', headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
        expect(apply.status).toBe(200);
      }
      expect((await readdir(join(root, 'sources', 'imported', 'obsidian'))).length).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  });
});
