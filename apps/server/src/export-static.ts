import { lstat, readdir, readFile, unlink } from 'node:fs/promises';
import { join, posix, relative } from 'node:path';
import { isRealPathWithin } from '@lintwiki/core/fs/path-guard';
import { writeFileWithinRoot } from '@lintwiki/core/fs/atomic-write';
import { renderStaticSite, type StaticExportPage, type StaticSiteFile } from '@lintwiki/core/export/static-site';

export interface StaticExportResult {
  dir: string;
  pageCount: number;
  files: string[];
  indexFile: string;
}

/**
 * 把当前 wiki/ 下的 Markdown 页面导出成纯离线 HTML 静态站点。
 * - 只读取 wikiDir 内真实路径仍在其中的 .md 文件（忽略符号链接越界）；
 * - 输出目录固定为 `<workspace>/export/`（index.html + 各页面 .html），
 *   不写入 sources/ 或 wiki/，因此不会触发来源变更或修改索引；
 * - 全部文件经 writeFileWithinRoot 校验后原子落盘。
 */
export async function exportStaticSite(workspace: { root: string; wikiDir: string }): Promise<StaticExportResult> {
  const pages: StaticExportPage[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (!isRealPathWithin(workspace.wikiDir, full)) continue;
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const rel = relative(workspace.wikiDir, full).replaceAll('\\', '/');
        const pageKey = posix.normalize(rel.slice(0, -3));
        const markdown = await readFile(full, 'utf8').catch(() => null);
        if (markdown !== null) pages.push({ pageKey, markdown });
      }
    }
  }
  await walk(workspace.wikiDir);

  const site = renderStaticSite(pages);
  const exportDir = join(workspace.root, 'export');
  for (const file of site.files as StaticSiteFile[]) {
    await writeFileWithinRoot(exportDir, join(exportDir, file.relativePath), file.content);
  }

  // 清理上次导出留下、但本次已删除/改名的旧 HTML；不动用户放进 export/ 的其他文件或目录。
  const currentHtml = new Set(site.files.map((file) => file.relativePath.toLowerCase()));
  const existing = await readdir(exportDir).catch(() => [] as string[]);
  for (const name of existing) {
    if (!name.toLowerCase().endsWith('.html') || currentHtml.has(name.toLowerCase())) continue;
    const full = join(exportDir, name);
    try {
      const stat = await lstat(full);
      if (stat.isFile()) await unlink(full);
    } catch {
      // 文件被外部阅读器占用或权限受限时不阻塞整次导出
    }
  }
  return {
    dir: exportDir,
    pageCount: pages.length,
    files: site.files.map((file) => file.relativePath),
    indexFile: join(exportDir, site.indexFileName),
  };
}
