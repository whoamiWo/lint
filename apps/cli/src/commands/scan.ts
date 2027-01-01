import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LintWikiError, parseConfigText, type LintWikiConfig } from '@lintwiki/core';
import type { StorePort } from '@lintwiki/core/ports/store';

export interface ScanCommandOptions {
  cwd: string;
  store: StorePort;
  loadConfig?: (cwd: string) => Promise<LintWikiConfig>;
  out: (text: string) => void;
}

export async function loadConfigFromWorkspace(cwd: string): Promise<LintWikiConfig> {
  const path = join(cwd, '.lintwiki', 'config.json');
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      throw new LintWikiError('CONFIG_INVALID', { detailMessage: '未找到配置文件，请先创建 .lintwiki/config.json。', details: { configPath: path } });
    }
    throw error;
  }
  return parseConfigText(raw, path);
}

/** 只读命令：扫描并建立索引，不写任何 Wiki 页面。 */
export async function runScanCommand(options: ScanCommandOptions): Promise<number> {
  const loadConfig = options.loadConfig ?? loadConfigFromWorkspace;
  const config = await loadConfig(options.cwd);
  const { applySlice } = await import('@lintwiki/core/slice/apply');
  const result = await applySlice({ config, store: options.store, mode: 'scan', baseDir: options.cwd });

  options.out(`已扫描 ${result.scanned} 个文件，索引已更新（未写入 Wiki）。\n`);
  return 0;
}
