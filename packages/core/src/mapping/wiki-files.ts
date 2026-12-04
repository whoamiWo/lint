import { LintWikiError } from '../errors/codes.js';

export interface MarkdownPageFile {
  path: string;
}

export function pageKeyFromMarkdownPath(path: string): string {
  return path.replace(/\.md$/i, '');
}

export function assertUniquePageKeys(files: readonly MarkdownPageFile[]): void {
  const pathsByKey = new Map<string, string[]>();
  for (const file of files) {
    const key = pageKeyFromMarkdownPath(file.path);
    pathsByKey.set(key, [...(pathsByKey.get(key) ?? []), file.path]);
  }
  for (const [pageKey, paths] of pathsByKey) {
    if (paths.length < 2) continue;
    throw new LintWikiError('CONFIG_INVALID', {
      detailMessage: `页面 ${pageKey} 对应多个文件：${paths.join('、')}。请重命名后再重建索引或检查。`,
      details: { pageKey, paths: paths.join(', ') },
    });
  }
}
