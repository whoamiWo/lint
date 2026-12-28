import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '@lintwiki/core/config/schema';
import { buildMinerUArgs, cleanMinerUMarkdown } from '../src/mineru-import';
import { importPdfFiles } from '../src/pdf-import';
import { openWorkspace } from '../src/workspace';

const dirs: string[] = [];
const opened: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((w) => w.close()));
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)));
});

const PDF_B64 = Buffer.from('%PDF-1.4 fake bytes').toString('base64');

async function workspaceWithConfig() {
  const root = await mkdtemp(join(tmpdir(), 'lw-mineru-'));
  dirs.push(root);
  await mkdir(join(root, '.lintwiki'), { recursive: true });
  await mkdir(join(root, 'sources'), { recursive: true });
  await mkdir(join(root, 'wiki'), { recursive: true });
  await writeFile(join(root, '.lintwiki', 'config.json'), JSON.stringify({ sources: 'sources', wiki: 'wiki', pdfParser: { mineruCommand: '/custom/bin/mineru' } }));
  const ws = await openWorkspace(root);
  opened.push(ws);
  return { root, ws };
}

describe('MinerU 可选外部转换器适配', () => {
  it('参数与图片清理保持纯函数且安全', () => {
    expect(buildMinerUArgs('/tmp/a b.pdf', '/tmp/out')).toEqual(['-p', '/tmp/a b.pdf', '-o', '/tmp/out']);
    expect(cleanMinerUMarkdown('# 标题\n\n![fig](images/a.png)\n\n\n正文')).toBe('# 标题\n\n（图表见原始 PDF）\n\n正文');
  });

  it('调用用户配置的 mineruCommand、不经 shell、清理临时目录并写入带来源标记的 Markdown', async () => {
    const { ws } = await workspaceWithConfig();
    expect(ws.config.pdfParser?.mineruCommand).toBe('/custom/bin/mineru');
    const calls: Array<{ cmd: string; args: string[]; shell: boolean }> = [];
    const execImpl = (async (cmd: string, args: string[], opts: { shell: false }) => {
      calls.push({ cmd, args, shell: opts.shell });
      const outDir = args[args.length - 1]!;
      await mkdir(join(outDir, 'doc'), { recursive: true });
      await writeFile(join(outDir, 'doc', 'scan.md'), '# 扫描件识别结果\n\n![公式](images/f1.png)\n\n关键参数：28\n');
      return { stdout: 'ok', stderr: '' };
    }) as never;

    const result = await importPdfFiles(ws, [{ name: '论文扫描.pdf', dataBase64: PDF_B64 }], { parser: 'mineru', mineruExec: execImpl });
    expect(result.imported).toBe(1);
    expect(calls[0]?.cmd).toBe('/custom/bin/mineru');
    expect(calls[0]?.shell).toBe(false);
    expect(calls[0]?.args[0]).toBe('-p');
    const { readFile } = await import('node:fs/promises');
    const saved = await readFile(join(ws.sourcesDir, result.results[0]!.outputPath!), 'utf8');
    expect(saved).toContain('关键参数：28');
    expect(saved).not.toContain('images/f1.png');
  });

  it('MinerU 未安装（ENOENT）时返回友好中文原因而非崩溃', async () => {
    const { ws } = await workspaceWithConfig();
    const execImpl = (async () => {
      const err = new Error('spawn mineru ENOENT') as Error & { code: string };
      err.code = 'ENOENT';
      throw err;
    }) as never;
    const result = await importPdfFiles(ws, [{ name: 'a.pdf', dataBase64: PDF_B64 }], { parser: 'mineru', mineruExec: execImpl });
    expect(result.imported).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.results[0]?.reason).toContain('未找到外部 MinerU 命令');
  });

  it('配置 schema 接受可选 pdfParser 且默认关闭', () => {
    expect(parseConfig({ sources: 'sources', wiki: 'wiki' }).pdfParser).toBeUndefined();
    expect(parseConfig({ sources: 'sources', wiki: 'wiki', pdfParser: {} }).pdfParser?.mineruCommand).toBe('mineru');
  });
});
