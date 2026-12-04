import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LintWikiConfig } from '../config/schema.js';
import { LintWikiError } from '../errors/codes.js';
import { parseBlocks, replaceBlockContent } from '../markdown/block.js';
import { parseFrontmatter } from '../markdown/frontmatter.js';
import { isIgnored, scanMarkdown, sha256 } from '../markdown/scan.js';
import { resolvePageKey } from '../mapping/page-key.js';
import { isRealPathWithin } from '../fs/path-guard.js';
import { renderEntries, renderPageSkeleton, renderSummary } from '../page/render.js';
import type { SourceSnapshot, StorePort } from '../ports/store.js';
import { extractEntries } from '../synth/local-deterministic.js';

export type SkipReason = 'unmapped' | 'not_managed' | 'invalid_page_key' | 'read_error';

export interface SkippedSource {
  path: string;
  reason: SkipReason;
}

export interface ApplySliceOptions {
  config: LintWikiConfig;
  store: StorePort;
  /** scan 只建索引，不写 Wiki。 */
  mode?: 'scan' | 'apply';
  /** 相对路径配置的解析基准，默认 process.cwd()。 */
  baseDir?: string;
  now?: () => Date;
}

export interface SourceChange {
  path: string;
  kind: 'added' | 'modified';
}

export interface ApplySliceResult {
  runId: string;
  scanned: number;
  changedSources: SourceChange[];
  createdPages: string[];
  updatedPages: string[];
  writtenFiles: string[];
  skipped: SkippedSource[];
  blocksTouched: number;
}

/** 同目录临时文件 + rename，保证写到一半失败不会留下截断文件。 */
async function writeFileAtomic(target: string, content: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.lintwiki-tmp-${randomUUID()}`;
  try {
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error instanceof LintWikiError
      ? error
      : new LintWikiError('IO_ERROR', { cause: error, details: { path: target } });
  }
}

function blockContentFor(
  blockKey: string,
  parts: { summary: string; entries: string },
): string {
  if (blockKey === 'summary') return parts.summary;
  if (blockKey === 'entries') return parts.entries;
  return parts.summary;
}

/**
 * S1 垂直切片：
 * 扫描 → 变更判定 → 映射 → 确定性抽取 → 渲染 → 原子写入 → 更新索引。
 * 不做 plan 审查、不做区块基线比较（S3 补齐），但绝不覆盖未托管页面。
 */
export async function applySlice(options: ApplySliceOptions): Promise<ApplySliceResult> {
  const { config, store } = options;
  const mode = options.mode ?? 'apply';
  if (config.blockKeys.some((key) => key !== 'summary' && key !== 'entries')) {
    throw new LintWikiError('CONFIG_INVALID', {
      details: { blockKeys: config.blockKeys, supported: ['summary', 'entries'] },
    });
  }
  const clock = options.now ?? (() => new Date());
  const baseDir = options.baseDir ?? process.cwd();
  const sourcesDir = resolve(baseDir, config.sources);
  const wikiDir = resolve(baseDir, config.wiki);

  const runId = randomUUID();
  const startedAt = clock().toISOString();
  await store.startRun({ id: runId, mode, startedAt, finishedAt: null, status: 'running', summary: {} });

  const result: ApplySliceResult = {
    runId,
    scanned: 0,
    changedSources: [],
    createdPages: [],
    updatedPages: [],
    writtenFiles: [],
    skipped: [],
    blocksTouched: 0,
  };

  try {
    const scanned = await scanMarkdown(sourcesDir, { ignore: config.ignore });
    result.scanned = scanned.length;

    // 先按 pageKey 收集全部来源：同一 Wiki 页有多个来源时，必须一次性合并
    // 渲染再写盘；逐来源处理会让后写的覆盖先写的，且二次运行因页面已被
    // 改成单来源内容而显示「无变更」（build-plan 早已按同样方式分组）。
    const groups = new Map<
      string,
      Array<{ file: (typeof scanned)[number]; extraction: ReturnType<typeof extractEntries>; changed: boolean }>
    >();

    for (const file of scanned) {
      if (isIgnored(file.path, config.ignore)) continue;

      const existing = await store.getSource(file.path);
      const needsSynthesis = mode === 'apply' && existing !== undefined && existing.pageKey === null;
      const changed = existing === undefined || existing.contentHash !== file.contentHash || needsSynthesis;

      if (changed) {
        result.changedSources.push({
          path: file.path,
          kind: existing === undefined || existing.pageKey === null ? 'added' : 'modified',
        });
      }

      if (mode === 'scan') {
        await store.upsertSource({
          path: file.path,
          contentHash: file.contentHash,
          size: file.size,
          mtimeMs: file.mtimeMs,
          title: existing?.title ?? null,
          pageKey: existing?.pageKey ?? null,
        });
        continue;
      }

      // apply 模式：未变更来源也要读入并参与同页合并渲染（否则合并结果残缺），
      // 但只有分组内至少一个来源变更时才落盘。
      let raw: string;
      try {
        raw = await readFile(join(sourcesDir, file.path), 'utf8');
      } catch (error) {
        if (changed) result.skipped.push({ path: file.path, reason: 'read_error' });
        if (!(error instanceof Error)) throw error;
        continue;
      }

      const frontmatter = parseFrontmatter(raw);
      const mapping = resolvePageKey({ relativePath: file.path, frontmatter: frontmatter.data, config });
      if ('failure' in mapping) {
        if (changed) {
          result.skipped.push({
            path: file.path,
            reason: mapping.failure === 'INVALID_PAGE_KEY' ? 'invalid_page_key' : 'unmapped',
          });
        }
        // 不把 unmapped 来源写成已处理：修复配置后，下次运行必须重新尝试。
        continue;
      }
      if (!isRealPathWithin(wikiDir, join(wikiDir, `${mapping.pageKey}.md`))) {
        if (changed) result.skipped.push({ path: file.path, reason: 'invalid_page_key' });
        continue;
      }

      const extraction = extractEntries({ relativePath: file.path, raw });
      const members = groups.get(mapping.pageKey) ?? [];
      members.push({ file, extraction, changed });
      groups.set(mapping.pageKey, members);
    }

    // 按 pageKey 排序处理，保证多来源合并顺序与 pageKey 无关、可复现。
    const orderedGroups = [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [pageKey, members] of orderedGroups) {
      if (!members.some((member) => member.changed)) continue;
      const ordered = [...members].sort((a, b) =>
        a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0,
      );
      const parts = {
        summary: ordered.map((member) => renderSummary(member.file.path, member.extraction.entries.length)).join(''),
        entries: ordered.map((member) => renderEntries(member.file.path, member.extraction.entries)).join(''),
      };

      const pageRelative = `${pageKey}.md`;
      const pageAbsolute = join(wikiDir, pageRelative);

      let current: string | undefined;
      try {
        current = await readFile(pageAbsolute, 'utf8');
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
          current = undefined;
        } else {
          throw new LintWikiError('IO_ERROR', { cause: error, details: { path: pageAbsolute } });
        }
      }

      let nextContent: string;
      if (current === undefined) {
        nextContent = renderPageSkeleton({
          title: ordered[0]?.extraction.title ?? '未命名页面',
          summary: parts.summary,
          entries: parts.entries,
        });
        result.createdPages.push(pageKey);
        result.blocksTouched += config.blockKeys.length;
      } else {
        const parsed = parseBlocks(current);
        if (parsed.errors.length > 0) {
          for (const member of ordered) {
            if (member.changed) result.skipped.push({ path: member.file.path, reason: 'not_managed' });
          }
          continue;
        }
        const managed = config.blockKeys.every((key) => parsed.blocks.some((block) => block.key === key));
        if (!managed) {
          for (const member of ordered) {
            if (member.changed) result.skipped.push({ path: member.file.path, reason: 'not_managed' });
          }
          continue;
        }

        let working = current;
        for (const blockKey of config.blockKeys) {
          const replaced = replaceBlockContent(working, blockKey, blockContentFor(blockKey, parts));
          if (replaced.changed) result.blocksTouched += 1;
          working = replaced.output;
        }
        nextContent = working;
      }

      const contentChanged = current === undefined || nextContent !== current;
      if (contentChanged) {
        await mkdir(dirname(pageAbsolute), { recursive: true });
        if (!isRealPathWithin(wikiDir, dirname(pageAbsolute))) {
          for (const member of ordered) {
            if (member.changed) result.skipped.push({ path: member.file.path, reason: 'invalid_page_key' });
          }
          continue;
        }
        await writeFileAtomic(pageAbsolute, nextContent);
        result.writtenFiles.push(pageRelative);
        if (current !== undefined) result.updatedPages.push(pageKey);
      }

    await store.transaction?.(async () => {
      await store.upsertPage({
        pageKey,
        path: pageRelative,
        contentHash: sha256(nextContent),
        updatedAt: clock().toISOString(),
      });

      const parsedNext = parseBlocks(nextContent);
      for (const blockKey of config.blockKeys) {
        const span = parsedNext.blocks.find((block) => block.key === blockKey);
        if (!span) continue;
        const content = nextContent.slice(span.contentStart, span.contentEnd);
        await store.upsertBlock({ pageKey, blockKey, contentHash: sha256(content) });
      }

      for (const member of ordered) {
      await store.upsertSource({
          path: member.file.path,
          contentHash: member.file.contentHash,
          size: member.file.size,
          mtimeMs: member.file.mtimeMs,
          title: member.extraction.title,
          pageKey,
        });
      }
    });
    }

    // 已从磁盘删除的来源：仅清理索引，不删除 Wiki 页面（S3 再由 Lint 提示）。
    const known = await store.listSources();
    const seen = new Set(scanned.map((file) => file.path));
    for (const source of known) {
      if (!seen.has(source.path)) await store.deleteSource(source.path);
    }

    await store.finishRun(runId, 'success', {
      scanned: result.scanned,
      changed: result.changedSources.length,
      created: result.createdPages.length,
      updated: result.updatedPages.length,
      skipped: result.skipped.length,
    });

    return result;
  } catch (error) {
    await store.finishRun(runId, 'failed', { message: '运行失败' }).catch(() => undefined);
    if (error instanceof LintWikiError) throw error;
    throw new LintWikiError('IO_ERROR', { cause: error, details: { runId } });
  }
}
