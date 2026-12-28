import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { LintWikiError } from '@lintwiki/core';
import { sanitizePdfBaseName } from './pdf-import.js';

const execFileAsync = promisify(execFile);

/** MinerU 本地推理可能较慢；限制单文件最长 5 分钟，超时即终止子进程并回报原因。 */
export const MINERU_TIMEOUT_MS = 5 * 60 * 1000;

export type ExecFileLike = (
  command: string,
  args: string[],
  options: { shell: false; timeout: number; windowsHide: true; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

/** 组装 MinerU 命令行参数：绝不走 shell，参数逐个作为独立 argv 传递。 */
export function buildMinerUArgs(pdfPath: string, outDir: string): string[] {
  return ['-p', pdfPath, '-o', outDir];
}

/** 去掉 MinerU 输出里的本地图片链接（图片未一并入库，避免生成必然失效的链接检查项）。 */
export function cleanMinerUMarkdown(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '（图表见原始 PDF）')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface MinerUConvertOptions {
  executable: string;
  pdfBytes: Uint8Array;
  fileName: string;
  timeoutMs?: number;
  execImpl?: ExecFileLike;
}

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await collectMarkdownFiles(full)));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) found.push(full);
  }
  return found;
}

/**
 * 调用外部已安装的 MinerU CLI 把单个 PDF 转成 Markdown。
 * MinerU 本体是 AGPL-3.0 且依赖 GB 级权重：这里只做「用户机器上已有 mineru 命令」的可选外部适配，
 * 不下载、不内置、不把 mineru 加进 package.json 依赖。
 */
export async function convertPdfWithMinerU(options: MinerUConvertOptions): Promise<string> {
  const { executable, pdfBytes, fileName } = options;
  const timeoutMs = options.timeoutMs ?? MINERU_TIMEOUT_MS;
  const run: ExecFileLike = options.execImpl ?? (async (cmd, args, opts) => execFileAsync(cmd, args, opts));

  const tempDir = await mkdtemp(join(tmpdir(), 'lintwiki-mineru-'));
  try {
    const pdfPath = join(tempDir, `${sanitizePdfBaseName(fileName)}.pdf`);
    const outDir = join(tempDir, 'out');
    await writeFile(pdfPath, pdfBytes);
    try {
      await run(executable, buildMinerUArgs(pdfPath, outDir), {
        shell: false,
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      const code = (error as { code?: string | number }).code;
      const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
      throw new LintWikiError('CONFIG_INVALID', {
        detailMessage:
          code === 'ENOENT'
            ? '未找到外部 MinerU 命令（mineru）。请确认已安装 MinerU CLI，或在 .lintwiki/config.json 配置 pdfParser.mineruCommand。'
            : `外部 MinerU 转换未完成：${detail}`,
      });
    }
    const markdownFiles = await collectMarkdownFiles(outDir).catch(() => []);
    if (markdownFiles.length === 0) {
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: 'MinerU 运行结束但未产出 Markdown 文件。' });
    }
    const contents = await Promise.all(markdownFiles.map(async (path) => readFile(path, 'utf8')));
    const merged = cleanMinerUMarkdown(contents.join('\n\n'));
    if (merged.length === 0) {
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: 'MinerU 产出的 Markdown 为空。' });
    }
    return merged;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
