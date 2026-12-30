import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { isWithinPath, LintWikiError, parseFrontmatter } from '@lintwiki/core';
import { writeFileWithinRoot } from '@lintwiki/core/fs/atomic-write';
import { sanitizePdfBaseName } from './pdf-import.js';
import type { Workspace } from './workspace.js';

/**
 * Obsidian Vault 导入：只读取用户选中的 .md 文件，把清洗后的 Markdown 复制到
 * sources/imported/obsidian/ 下。绝不向 Vault 原目录写任何文件，也不直接改写 Wiki。
 *
 * 清洗规则：
 * 1. 剥掉 YAML frontmatter，但把 aliases/tags 转为普通文本行保留（aliases 不进正文以免误触编译，tags 保留为 #tag 行）；
 * 2. `![[嵌入]]` 附件/图片嵌入替换成「（嵌入内容见原 Vault：目标）」说明，避免产生必然断链的图片链接；
 * 3. 普通 `[[目标|别名]]` 保留原样（与 LintWiki 内链语法兼容）；
 * 4. 原生 HTML 注释与 Obsidian 块引用标记 `^blockid` 去除。
 */
export const OBSIDIAN_IMPORT_MARKER = '<!-- 由 LintWiki 从 Obsidian 导入';
export const MAX_OBSIDIAN_FILES_PER_BATCH = 50;
export const MAX_OBSIDIAN_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_OBSIDIAN_FILE_CHARS = 1_500_000;

export interface ObsidianImportFileInput {
  /** 相对 Vault 的路径（用于去除 Vault 前缀，仅作记录）；只取文件主名落盘，避免深目录树污染 sources。 */
  relativePath: string;
  content: string;
  /** 可选：Vault 顶层文件夹名。用于区分不同 Vault 里相同相对路径的笔记，避免互相覆盖副本。 */
  vaultName?: string;
}

/**
 * 专门补齐 Obsidian 常见的多行 YAML 块列表 tags（`tags:\n  - a\n  - "b,c"`）：
 * parseFrontmatter 只读单行 `key: value`，块列表会拿到空字符串导致标签丢失。
 */
function extractObsidianTags(raw: string): string[] {
  const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines[0]?.trim() !== '---') return [];
  const tags: string[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^---\s*$/.test(line)) break;
    const inlineMatch = /^tags\s*:\s*(.*)$/.exec(line);
    if (inlineMatch) {
      const value = (inlineMatch[1] ?? '').replace(/[#'"]/g, '').trim();
      if (value) {
        tags.push(...value.replace(/^\[|\]$/g, '').split(',').map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean));
      }
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = /^\s+-\s+(.+)$/.exec(lines[j] ?? '');
        if (!item) break;
        const tag = (item[1] ?? '').trim().replace(/^['"]|['"]$/g, '').replace(/^#/, '');
        if (tag) tags.push(tag);
      }
      break;
    }
  }
  return [...new Set(tags)];
}

export interface ObsidianImportFileResult {
  file: string;
  ok: boolean;
  outputPath?: string;
  reason?: string;
}

export interface ObsidianImportResult {
  ok: true;
  imported: number;
  failed: number;
  results: ObsidianImportFileResult[];
}

export function cleanObsidianMarkdown(markdown: string): string {
  const { body, closed } = parseFrontmatter(markdown);
  const tagsLine = extractObsidianTags(markdown).map((tag) => `#${tag}`).join(' ');

  let text = closed ? body : markdown;
  text = text
    .replace(/<!--[\s\S]*?-->/g, '')
    // 嵌入链接（图片/笔记片段）不写入不存在的本地路径，改为可读说明
    .replace(/!\[\[([^\]]+)\]\]/g, (_match, inner: string) => {
      const target = (inner.split('|')[0] ?? '').trim();
      return `（嵌入内容见原 Vault：${target}）`;
    })
    // 去掉块末尾的 Obsidian 块引用 ID（如 "段落 ^abc123"）
    .replace(/[ \t]+\^[A-Za-z0-9-]{4,}(?=\s*$)/gm, '');

  const cleaned = `${tagsLine ? `${tagsLine}\n\n` : ''}${text.trim()}`.replace(/\n{3,}/g, '\n\n').trim();
  return `${cleaned}\n`;
}

export function obsidianRelativePathSafe(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > 1024) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '文件路径不能为空。' });
  }
  if (/[\u0000-\u001f]/.test(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('\\') || raw.includes('..')) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `相对路径不合法：${raw}` });
  }
  return raw.replaceAll('\\', '/');
}

export async function importObsidianMarkdownFiles(
  workspace: Workspace,
  inputs: readonly ObsidianImportFileInput[],
): Promise<ObsidianImportResult> {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > MAX_OBSIDIAN_FILES_PER_BATCH) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: `每次请导入 1–${MAX_OBSIDIAN_FILES_PER_BATCH} 个 Markdown 文件。` });
  }
  const sourcesRoot = resolve(workspace.sourcesDir);
  if (!isWithinPath(workspace.root, sourcesRoot)) {
    throw new LintWikiError('CONFIG_INVALID', { detailMessage: '来源目录越出工作区。' });
  }
  const importDir = join(sourcesRoot, 'imported', 'obsidian');
  const results: ObsidianImportFileResult[] = [];

  for (const input of inputs) {
    const label = typeof input?.relativePath === 'string' ? input.relativePath : '';
    try {
      obsidianRelativePathSafe(label);
      const content = input.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new LintWikiError('CONFIG_INVALID', { detailMessage: '文件内容为空。' });
      }
      if (Buffer.byteLength(content, 'utf8') > MAX_OBSIDIAN_FILE_BYTES || content.length > MAX_OBSIDIAN_FILE_CHARS) {
        throw new LintWikiError('CONFIG_INVALID', { detailMessage: '单个 Markdown 文件超过 2MB 上限。' });
      }
      const base = sanitizePdfBaseName(basename(label.replaceAll('\\', '/')).replace(/\.md$/i, ''));
      // Vault 内文件统一放到 imported/obsidian/ 下；同名冲突若非本功能导入则加序号
      const firstName = `${base}.md`;
      let candidate = firstName;
      const vaultPrefix = typeof input.vaultName === 'string' && input.vaultName.trim()
        ? `${input.vaultName.trim().replace(/[\\/]/g, '_')}::`
        : '';
      const identity = `${vaultPrefix}${label}`;
      const header = `${OBSIDIAN_IMPORT_MARKER}：${identity}。原 Vault 未做任何修改；更新请重新导入。 -->`;
      const body = `${header}\n\n${cleanObsidianMarkdown(content)}`;

      let target = join(importDir, candidate);
      // 同名文件：只有带「同一个原始来源（含 Vault 名）」标记才覆盖更新，否则追加序号，绝不覆盖其他笔记。
      const canReuseExisting = async (filePath: string): Promise<boolean> => {
        if (!existsSync(filePath)) return true;
        const existing = await readFile(filePath, 'utf8').catch(() => '');
        return existing.startsWith(`${OBSIDIAN_IMPORT_MARKER}：${identity}。`);
      };

      if (!(await canReuseExisting(target))) {
        let seq = 2;
        while (!(await canReuseExisting(join(importDir, `${base}-${seq}.md`)))) seq += 1;
        candidate = `${base}-${seq}.md`;
        target = join(importDir, candidate);
      }

      await mkdir(importDir, { recursive: true });
      await writeFileWithinRoot(sourcesRoot, target, body);
      const relativeOut = `imported/obsidian/${candidate}`;
      results.push({ file: label, ok: true, outputPath: relativeOut });
    } catch (error) {
      results.push({ file: label || '未知文件', ok: false, reason: error instanceof Error ? error.message : '导入失败' });
    }
  }

  const imported = results.filter((item) => item.ok).length;
  return { ok: true, imported, failed: results.length - imported, results };
}
