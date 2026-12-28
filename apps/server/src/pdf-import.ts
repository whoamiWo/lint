import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { isWithinPath, LintWikiError } from '@lintwiki/core';
import { writeFileWithinRoot } from '@lintwiki/core/fs/atomic-write';
import type { Workspace } from './workspace.js';

/** 写入 sources/imported/*.md 的自有标记：带标记的文件允许再次导入覆盖，用户手写笔记绝不覆盖。 */
export const PDF_IMPORT_MARKER = '<!-- 由 LintWiki 从 PDF 导入';

export const MAX_PDF_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_PDF_PAGES = 300;

export interface PdfImportFileInput {
  name: string;
  dataBase64: string;
}

export interface PdfImportFileResult {
  file: string;
  ok: boolean;
  outputPath?: string;
  pages?: number;
  reason?: string;
}

export interface PdfImportResult {
  ok: true;
  imported: number;
  failed: number;
  results: PdfImportFileResult[];
}

export function sanitizePdfBaseName(rawName: string): string {
  const base = basename(rawName.trim()).replace(/\.pdf$/i, '');
  // 去掉路径分隔与 Windows 非法字符、控制字符；保留中文。
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') return '未命名文档';
  return cleaned.slice(0, 80);
}

export function decodePdfInput(input: PdfImportFileInput): Uint8Array {
  if (typeof input.name !== 'string' || typeof input.dataBase64 !== 'string' || input.dataBase64.length === 0) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: 'PDF 导入参数不完整。' });
  }
  if (extname(input.name).toLowerCase() !== '.pdf') {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `只支持 .pdf 文件：${input.name}` });
  }
  const buffer = Buffer.from(input.dataBase64, 'base64');
  if (buffer.byteLength === 0) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `PDF 文件为空：${input.name}` });
  }
  if (buffer.byteLength > MAX_PDF_FILE_BYTES) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `PDF 超过 ${MAX_PDF_FILE_BYTES / 1024 / 1024}MB 上限：${input.name}` });
  }
  // %PDF- 魔数检查，避免改后缀的非 PDF 文件白跑一次解析。
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `文件不是有效的 PDF：${input.name}` });
  }
  return new Uint8Array(buffer);
}

interface TextItemLike {
  str?: unknown;
  hasEOL?: unknown;
}

/** 抽取单个 PDF 的逐页文本（纯文本层，无文本层页返回空串）。 */
export async function extractPdfPages(data: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // 单文件 bundle 里没有外置 pdf.worker.mjs；挂载主线程 worker 实现让 pdfjs 走内联 LoopbackPort。
  const globalWithWorker = globalThis as typeof globalThis & { pdfjsWorker?: unknown };
  if (!globalWithWorker.pdfjsWorker) {
    globalWithWorker.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  // legacy Node 入口默认在主线程运行；静默缺字体度量告警。
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const pageCount = Math.min(doc.numPages, MAX_PDF_PAGES);
    const pages: string[] = [];
    for (let pageNo = 1; pageNo <= pageCount; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const parts: string[] = [];
      for (const raw of content.items as TextItemLike[]) {
        if (typeof raw.str !== 'string') continue;
        parts.push(raw.str);
        parts.push(raw.hasEOL === true ? '\n' : ' ');
      }
      // 合并横向碎片留下的连续空格，压缩 3 个以上空行。
      const text = parts
        .join('')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      pages.push(text);
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export function renderPdfMarkdown(originalName: string, pages: string[]): string {
  const blocks: string[] = [
    `${PDF_IMPORT_MARKER}：${originalName}，共 ${pages.length} 页。请勿手工改写本行标记，重新导入会按此文件更新。 -->`,
    '',
  ];
  pages.forEach((text, index) => {
    blocks.push(`## 第 ${index + 1} 页`, '', `> 来源：${originalName} 第 ${index + 1} 页`, '');
    blocks.push(text.length > 0 ? text : '（本页未提取到文字，可能是图片或图表。）', '');
  });
  return blocks.join('\n');
}

/**
 * 把一批 PDF 转成 Markdown 写入 sources/imported/。
 * 单个文件解析失败或无文本层时记入该文件失败原因，不影响同批其他文件。
 */
export interface PdfImportOptions {
  parser?: 'builtin' | 'mineru';
  mineruExec?: import('./mineru-import.js').ExecFileLike;
}

async function writeImportedMarkdown(
  sourcesRoot: string,
  importDir: string,
  originalName: string,
  body: string,
): Promise<string> {
  const stem = sanitizePdfBaseName(originalName);
  let candidate = `${stem}.md`;
  let target = join(importDir, candidate);
  // 已有同名文件且不是本功能生成的，自动加序号，绝不覆盖用户手写笔记。
  if (existsSync(target)) {
    const { readFile } = await import('node:fs/promises');
    const existing = await readFile(target, 'utf8');
    if (!existing.startsWith(PDF_IMPORT_MARKER)) {
      let seq = 2;
      while (existsSync(join(importDir, `${stem}-${seq}.md`))) seq += 1;
      candidate = `${stem}-${seq}.md`;
      target = join(importDir, candidate);
    }
  }
  await mkdir(importDir, { recursive: true });
  await writeFileWithinRoot(sourcesRoot, target, body);
  return `imported/${candidate}`;
}

export async function importPdfFiles(
  workspace: Workspace,
  inputs: PdfImportFileInput[],
  options: PdfImportOptions = {},
): Promise<PdfImportResult> {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 20) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '每次请导入 1–20 个 PDF 文件。' });
  }
  const sourcesRoot = resolve(workspace.sourcesDir);
  if (!isWithinPath(workspace.root, sourcesRoot)) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '来源目录越出工作区。' });
  }
  const importDir = join(sourcesRoot, 'imported');
  const results: PdfImportFileResult[] = [];

  const useMinerU = options.parser === 'mineru';
  for (const input of inputs) {
    let data: Uint8Array;
    try {
      data = decodePdfInput(input);
    } catch (error) {
      results.push({ file: String(input?.name ?? ''), ok: false, reason: error instanceof Error ? error.message : '参数无效' });
      continue;
    }
    try {
      if (useMinerU) {
        const { convertPdfWithMinerU } = await import('./mineru-import.js');
        const markdown = await convertPdfWithMinerU({
          executable: workspace.config.pdfParser?.mineruCommand ?? 'mineru',
          pdfBytes: data,
          fileName: input.name,
          ...(options.mineruExec ? { execImpl: options.mineruExec } : {}),
        });
        const output = await writeImportedMarkdown(
          sourcesRoot,
          importDir,
          input.name,
          `${PDF_IMPORT_MARKER}（MinerU）：${input.name} -->\n\n${markdown}\n`,
        );
        results.push({ file: input.name, ok: true, outputPath: output, pages: 0 });
        continue;
      }
      const pages = await extractPdfPages(data);
      if (pages.every((text) => text.length < 10)) {
        results.push({
          file: input.name,
          ok: false,
          reason: '未提取到文字层（疑似扫描件或纯图片 PDF）。请先用 OCR 识别，或点「MinerU 深度导入」（需本机已安装 MinerU）。',
        });
        continue;
      }
      const output = await writeImportedMarkdown(sourcesRoot, importDir, input.name, renderPdfMarkdown(input.name, pages));
      results.push({
        file: input.name,
        ok: true,
        outputPath: output,
        pages: pages.length,
      });
    } catch (error) {
      results.push({
        file: input.name,
        ok: false,
        reason: `PDF 解析失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const imported = results.filter((item) => item.ok).length;
  return { ok: true, imported, failed: results.length - imported, results };
}
